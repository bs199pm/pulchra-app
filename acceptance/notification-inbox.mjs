import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';
test('central signed social inbox through installed SDK',{timeout:150000},async t=>{
 const dir=await testDirectory(t,'fe-notification-inbox-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/notification-inbox-allowlist/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile('vendor/pulchra-standard-library-0.2.18.tgz')).digest('hex'),limits:'Social inbox producer proof; other notification families and rendered views pending.'};
 const actors=[],identities=[];let corrupt=false;
 onCleanup(t,async attempt=>{for(const actor of actors){if(actor.created)await attempt(async()=>{await actor.session.client.account.unlock({passphrase:actor.password});await actor.session.client.account.remove();});await attempt(()=>actor.session.stop());}await attempt(()=>writeFile('test-results/fe-notification-inbox.json',JSON.stringify(report,null,2)+'\n'));});
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{if(corrupt&&direction==='response'&&path.startsWith('/v1/account/notifications')&&status===200){const value=JSON.parse(body);if(value.items.length){const bytes=Buffer.from(value.items[0].source.ed25519,'base64');bytes[0]^=1;value.items[0].source.ed25519=bytes.toString('base64');return Buffer.from(JSON.stringify(value));}}}});
 for(let i=0;i<3;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'host-'+i),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config},session=await startCentralHost(launch),password='Inbox-Password!9-'+randomBytes(12).toString('hex');const actor={launch,session,password,created:false};actors.push(actor);
  await session.client.account.create({username:'inbox_'+i,passphrase:password});actor.created=true;identities.push(await session.client.server.enroll());await session.client.identity.publish({username:'inbox_'+i,displayName:'Inbox '+i,listed:true});
 }
 let [a,b,c]=actors.map(v=>v.session.client);const list=(client,before=null)=>client.inbox.list({before,limit:4});
 assert.deepEqual(await list(b),{items:[],cursor:null});
 const follow={requestId:newRequestId(),kind:'follow.set',targetIdentity:identities[1].identityId,revision:0,value:true};await a.social.change(follow);await a.social.change(follow);
 const page=await list(b);assert.equal(page.items.length,1);const row=page.items[0];assert.equal(row.kind,'follow');assert.equal(row.actorId,identities[0].identityId);assert.equal(row.read,false);assert.equal(row.pending,false);assert.ok(row.occurredAt>0);assert.equal(page.cursor,null);
 assert.deepEqual(await list(a),{items:[],cursor:null});assert.deepEqual(await list(c),{items:[],cursor:null});
 corrupt=true;await assert.rejects(list(b),e=>e.status===403);corrupt=false;
 await b.inbox.update({action:'read',ids:[row.id]});assert.equal((await list(b)).items[0].read,true);
 await actors[1].session.stop();await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;
 await assert.rejects(list(b),e=>e.status===403);await b.account.unlock({passphrase:actors[1].password});assert.deepEqual((await list(b)).items[0],{...row,read:true});
 await b.inbox.update({action:'clear',ids:[]});assert.deepEqual(await list(b),{items:[],cursor:null});
 await b.social.change({requestId:newRequestId(),kind:'follow.policy',targetIdentity:identities[1].identityId,revision:0,value:true});
 await c.social.change({requestId:newRequestId(),kind:'follow.set',targetIdentity:identities[1].identityId,revision:0,value:true});
 const requested=(await list(b)).items[0];assert.equal(requested.kind,'follow_request');assert.equal(requested.pending,true);assert.equal(requested.read,false);assert.ok(BigInt(requested.id)>BigInt(row.id));
 await b.social.change({requestId:newRequestId(),kind:'follow.decide',targetIdentity:identities[2].identityId,revision:1,value:true});assert.equal((await list(b)).items[0].pending,false);
 await b.social.change({requestId:newRequestId(),kind:'block.set',targetIdentity:identities[2].identityId,revision:2,value:true});assert.deepEqual(await list(b),{items:[],cursor:null});
 await assert.rejects(b.inbox.update({action:'read',ids:['9223372036854775807']}),e=>e.status===403);
 const realFetch=globalThis.fetch;try{globalThis.fetch=(url,init)=>{const headers=new Headers(init.headers);headers.set('Authorization','Bearer '+'0'.repeat(64));return realFetch(url,{...init,headers});};await assert.rejects(list(b),e=>e.status===401||e.status===403);}finally{globalThis.fetch=realFetch;}
 let revision=1;
 for(let i=0;i<5;i++){
  await a.social.change({requestId:newRequestId(),kind:'follow.set',targetIdentity:identities[1].identityId,revision:revision++,value:false});
  await a.social.change({requestId:newRequestId(),kind:'follow.set',targetIdentity:identities[1].identityId,revision:revision++,value:true});
 }
 const first=await list(b);assert.equal(first.items.length,4);assert.ok(first.cursor);const second=await list(b,first.cursor);assert.equal(second.items.length,1);assert.equal(second.cursor,null);assert.equal(new Set([...first.items,...second.items].map(v=>v.id)).size,5);
 await b.inbox.update({action:'read_all',ids:[]});assert.ok((await list(b)).items.every(v=>v.read));
 report.status='PASS';report.checks=['Legitimate signed follow, exact retry produces one notification','Recipient-only inbox isolation','Corrupted hybrid signature rejected','Protected read flags across host/server restart','Clear preserves future notifications','Follow request current decision and block filtering','Locked, future-ack and wrong-token denial','Ordered bounded pagination with five distinct source operations and read-all'];
});
