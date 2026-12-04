import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('atomic encrypted channel creation through installed SDK',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-cleanup-authorization-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/channel-creation/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile('vendor/pulchra-standard-library-0.2.70.tgz')).digest('hex'),checks:[]};
 let corrupt=false;const actors=[];
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{
  if(direction==='response'&&status>=400)report.lastServerDenial={path,status};
  if(corrupt&&direction==='response'&&path.includes('/channels?')&&status===200){const v=JSON.parse(body);for(const row of v.channels)row.metadata=Buffer.from('tampered metadata').toString('base64');return Buffer.from(JSON.stringify(v));}
 }});
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{
   if(actor.stopped){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
   if(actor.created)await actor.session.client.account.remove();
  });await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-channel-creation.json',JSON.stringify(report,null,2)+'\n'));
 });
 for(let i=0;i<2;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,'vault-'+i),allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config};const session=await startCentralHost(launch);
  const actor={session,launch,password:'Cleanup!9-'+randomUUID(),created:false,stopped:false};actors.push(actor);
  await session.client.account.create({username:'cleanup_authority_'+i,passphrase:actor.password});actor.created=true;
  actor.identity=await session.client.server.enroll();await session.client.identity.publish({username:'cleanup_authority_'+i,displayName:'Cleanup '+i,listed:true});
 }
 let [a,b]=actors.map(actor=>actor.session.client);
 await a.identity.get(actors[1].identity.identityId);await b.identity.get(actors[0].identity.identityId);
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Cleanup authority',visibility:'private'});
 const offer={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};
 const prekey=await b.prekey.publish(offer);
 await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:prekey.prekeyId});
 await b.community.join({scopeId,prekeyRequestId:offer.requestId});
 async function sync(client){for(let i=0;i<16;i++){const page=await client.message.sync(scopeId);if(page.hasMore===false)return;assert.equal(page.hasMore,true);}throw Error('Bounded sync did not complete');}
 await sync(a);await sync(b);
 const rootRevision=Number((await a.roles.list(scopeId)).revision);
 const creation={requestId:newRequestId(),parentScopeId:scopeId,parentRevision:rootRevision,name:'Retention',description:'Encrypted from first creation',nsfw:true,private:true};
 await assert.rejects(a.channel.create({...creation,requestId:newRequestId(),description:'x'.repeat(4097)}),e=>e.status===403);
 await assert.rejects(a.channel.create({...creation,requestId:newRequestId(),name:'   '}),e=>e.status===403);
 const channel=await a.channel.create(creation);const target=channel.scopeId;assert.deepEqual(await a.channel.create(creation),channel);
 await assert.rejects(a.channel.create({...creation,description:'Changed retry'}),e=>e.status===403);
 assert.deepEqual(await a.channel.retention(target),{scopeId:target,scopeRevision:'1',days:null,sequence:null,canManage:true});
 await assert.rejects(b.channel.retention(target),e=>e.status===403);
 const offerChild={requestId:newRequestId(),scopeId:target,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};const bundle=await b.prekey.publish(offerChild);
 await a.channel.grant({requestId:newRequestId(),scopeId:target,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:bundle.prekeyId});await b.channel.join({scopeId:target,prekeyRequestId:offerChild.requestId});
 const read=async client=>{
  for(let i=0;i<16;i++){const page=await client.message.sync(target);if(page.hasMore===false)break;assert.ok(i<15);}
  const page=await client.channel.list({parentScopeId:scopeId});const row=page.channels.find(row=>row.scopeId===target);assert.equal(row?.keyStatus,'available');return row;
 };
 const initial=await read(a);const recipientInitial=await read(b);for(const row of [initial,recipientInitial]){assert.equal(row.description,creation.description);assert.equal(row.nsfw,true);assert.equal(row.name,creation.name);}
 await remote.restart();const initialAfterRestart=await read(b);assert.equal(initialAfterRestart.description,creation.description);assert.equal(initialAfterRestart.nsfw,true);
 assert.equal((await a.channel.list({parentScopeId:scopeId})).channels.length,1);const input={requestId:newRequestId(),scopeId:target,revision:Number(initial.revision),details:{name:'Renamed private channel',description:'Encrypted description '+randomUUID(),nsfw:true,nsfwMessage:'Custom private warning',mentionColor:'#12abef'}};
 report.stage='authorized update';await assert.rejects(b.channel.setMetadata({...input,requestId:newRequestId()}),e=>e.status===403);
 await assert.rejects(a.channel.setMetadata({...input,requestId:newRequestId(),details:{...input.details,nsfwMessage:'x'.repeat(1001)}}),e=>e.status===403);
 await assert.rejects(a.channel.setMetadata({...input,requestId:newRequestId(),details:{...input.details,mentionColor:'url(https://invalid.test)'}}),e=>e.status===403);
 const receipt=await a.channel.setMetadata(input);assert.deepEqual(await a.channel.setMetadata(input),receipt);
 await assert.rejects(a.channel.setMetadata({...input,details:{...input.details,name:'changed retry'}}),e=>e.status===403);
 await assert.rejects(a.channel.setMetadata({...input,requestId:newRequestId(),details:{...input.details,name:'stale edit'}}),e=>e.status===403);
 for(const client of [a,b]){const row=await read(client);assert.equal(row.name,input.details.name);assert.equal(row.description,input.details.description);assert.equal(row.nsfw,true);assert.equal(row.nsfwMessage,input.details.nsfwMessage);assert.equal(row.mentionColor,input.details.mentionColor);assert.equal(row.private,true);}
 corrupt=true;const poisoned=await b.channel.list({parentScopeId:scopeId});assert.ok(poisoned.channels.every(row=>row.keyStatus!=='available'&&!('name' in row)));corrupt=false;
 report.stage='restart';await actors[1].session.stop();await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});const restored=await read(b);assert.equal(restored.description,input.details.description);assert.equal(restored.nsfwMessage,input.details.nsfwMessage);assert.equal(restored.mentionColor,input.details.mentionColor);
 const latest=await read(a);await a.channel.setMetadata({requestId:newRequestId(),scopeId:target,revision:Number(latest.revision),details:{name:'Newest name',description:'',nsfw:false}});await read(a);
 assert.deepEqual(await a.channel.setMetadata(input),receipt);const cleared=await read(b);assert.equal(cleared.name,'Newest name');assert.equal(cleared.nsfwMessage,'');assert.equal(cleared.mentionColor,null);
 report.stage='delegated permissions';
 const memberSubject={kind:'member',identityId:actors[1].identity.identityId};
 let current=await read(a);await a.channel.access({requestId:newRequestId(),scopeId:target,revision:Number(current.revision),subject:memberSubject,allow:32,deny:16});
 current=await read(b);await assert.rejects(b.channel.setMetadata({requestId:newRequestId(),scopeId:target,revision:Number(current.revision),details:{name:'Member management is insufficient',description:'',nsfw:false}}),e=>e.status===403);
 current=await read(a);await a.channel.access({requestId:newRequestId(),scopeId:target,revision:Number(current.revision),subject:memberSubject,allow:16,deny:32});
 current=await read(b);await b.channel.setMetadata({requestId:newRequestId(),scopeId:target,revision:Number(current.revision),details:{name:'Delegated channel editor',description:'',nsfw:false}});assert.equal((await read(a)).name,'Delegated channel editor');
 report.checks=['Initial owner/recipient catalogs expose encrypted description and NSFW immediately, including after server restart; exact creation retry produces one channel and changed metadata retry is denied','Member edit denied; delegated Manage channels permits editing while Manage channel members alone does not; owner signed encrypted metadata accepted; recipient decrypts name/description/NSFW/custom warning/mention color; oversized warning and unsafe color rejected; clearing values preserved while private audience preserved; exact retry stable, changed retry and stale CAS denied; tampered catalog ciphertext remains pending without exposing a name; server/recipient restart retains state; old exact retry does not restore stale metadata'];report.status='PASS';
});
