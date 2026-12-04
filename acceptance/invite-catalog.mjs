import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';
const exec=promisify(execFile);
test('central invitation catalog through packed SDK and actual hosts',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-invite-catalog-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/invite-removal/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.37.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer invitation-catalog API only; retained administration UI acceptance remains pending.'};
 let injectToken=false;
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{
  if(injectToken&&direction==='response'&&path.includes('/invites?')&&status===200){const page=JSON.parse(body);if(page.items.length)page.items[0].invite={token:'untrusted'};return Buffer.from(JSON.stringify(page));}
 }});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/fe-invite-catalog.json',JSON.stringify(report,null,2)+'\n'));
 });
 await writeFile(path.join(dir,'package.json'),JSON.stringify({private:true,type:'module'}));
 const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 await exec(process.execPath,[npm,'install','--offline','--ignore-scripts','--omit=dev','--no-audit','--no-fund',archive],{cwd:dir,windowsHide:true,timeout:30000});
 const installed=createRequire(path.join(dir,'package.json'));
 const {startCentralHost}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library/central/node')));
 const {newRequestId}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library')));
 for(let i=0;i<3;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'host-'+i),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config},session=await startCentralHost(launch),password='Capabilities!9-'+randomUUID();
  const a={session,password,launch,created:false};actors.push(a);await session.client.account.create({username:'capability_'+i,passphrase:password});a.created=true;
  a.identity=await session.client.server.enroll();await session.client.identity.publish({username:'capability_'+i,displayName:'Capability '+i,listed:true});
 }
 let [a,b,c]=actors.map(v=>v.session.client);
 await a.identity.get(actors[1].identity.identityId);await b.identity.get(actors[0].identity.identityId);
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Capabilities',visibility:'private'});

 const request={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId},offer=await b.prekey.publish(request);
 await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:offer.prekeyId});
 await b.community.join({scopeId,prekeyRequestId:request.requestId});
 report.stage='catalog authorization, paging and secret isolation';
 await a.message.sync(scopeId);
 assert.deepEqual((await a.invite.catalog({scopeId,after:''})).items,[]);
 await assert.rejects(b.invite.catalog({scopeId,after:''}),e=>e.status===403);
 await assert.rejects(c.invite.catalog({scopeId,after:''}),e=>e.status===403);
 let revision=Number((await a.invite.policy(scopeId)).revision);
 await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:3600,maxUses:5,defaultDuration:1800,defaultUses:1,noExpiry:false,unlimited:false}});
 const created=[];
 for(let i=0;i<5;i++){const row=await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'create',duration:1800,maxUses:5,automatic:false}});created.push(row.invite);}
 const first=await a.invite.catalog({scopeId,after:''});assert.equal(first.items.length,4);assert.ok(first.next);
 const second=await a.invite.catalog({scopeId,after:first.next});assert.equal(second.items.length,1);assert.equal(second.next,null);
 const rows=[...first.items,...second.items];assert.equal(new Set(rows.map(v=>v.inviteId)).size,5);
 for(const row of rows){const source=created.find(v=>v.inviteId===row.inviteId);assert.deepEqual(row.invite,source);assert.equal(row.uses,0);assert.equal(row.revoked,false);}
 const roleId='role_'+'b'.repeat(51)+'a';
 await a.roles.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'put',roleId,roleRevision:0,position:1,permissions:4096,name:'Invite viewer'}});
 await a.roles.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'assign',roleId,roleRevision:1,identityId:actors[1].identity.identityId}});
 const viewed=await b.invite.catalog({scopeId,after:''});assert.equal(viewed.items.length,4);assert.ok(viewed.items.every(v=>v.invite===null));
 injectToken=true;await assert.rejects(a.invite.catalog({scopeId,after:''}),e=>e.status===403);injectToken=false;
 await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'revoke',inviteId:first.items[0].inviteId}});
 assert.equal((await a.invite.catalog({scopeId,after:''})).items[0].revoked,true);
 report.stage='revoked invitation removal';
 for(let i=0;i<8;i++){const page=await b.message.sync(scopeId);if(!page.hasMore)break;if(i===7)throw Error('Fixture sync bound');}
 const removal={requestId:newRequestId(),scopeId,revision,change:{kind:'remove',inviteId:first.items[0].inviteId}};
 await assert.rejects(b.invite.change({...removal,requestId:newRequestId()}),e=>e.status===403);
 await assert.rejects(a.invite.change({...removal,requestId:newRequestId(),change:{kind:'remove',inviteId:first.items[1].inviteId}}),e=>e.status===403);
 const removed=await a.invite.change(removal);revision++;
 assert.deepEqual(await a.invite.change(removal),removed);
 const remaining=await a.invite.catalog({scopeId,after:''});assert.equal(remaining.items.length,4);assert.equal(remaining.next,null);assert.ok(remaining.items.every(v=>v.inviteId!==removal.change.inviteId));
 const deletedToken=first.items[0].invite;
 await assert.rejects(c.invite.change({requestId:newRequestId(),scopeId,revision:0,change:{kind:'redeem',serverUrl:deletedToken.serverUrl,networkId:deletedToken.networkId,token:deletedToken.token}}),e=>e.status===403);
 await actors[0].session.stop();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});await remote.restart();
 const restarted=await a.invite.catalog({scopeId,after:''});assert.deepEqual(restarted,remaining);assert.deepEqual(await a.invite.change(removal),removed);
 await a.account.lock();await assert.rejects(a.invite.catalog({scopeId,after:''}),e=>e.status===403);
 report.status='PASS';report.checks=['Empty catalog','Ordinary member/outsider denied','4+1 bounded stable pagination','Locally issued tokens match receipts','Delegated viewer sees metadata without issuer secrets','Injected server token rejected','Revocation reflected','Host/server restart retains local token','Locked denial','View-only actor cannot remove','Active invitation cannot be removed before revocation','Exact removal retry survives restart','Removed invite absent and cannot redeem'];
});
