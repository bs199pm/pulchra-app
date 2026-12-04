import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('channel deletion through installed SDK',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-channel-deletion-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/channel-delete/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile('vendor/pulchra-standard-library-0.2.68.tgz')).digest('hex'),checks:[]};
 const actors=[];
 const remote=await centralServer(t,artifacts.server);
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{
   if(actor.stopped){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
   if(actor.created)await actor.session.client.account.remove();
  });await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-channel-deletion.json',JSON.stringify(report,null,2)+'\n'));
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
 const channel=await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:rootRevision,name:'Retention',private:true});const target=channel.scopeId;
 assert.deepEqual(await a.channel.retention(target),{scopeId:target,scopeRevision:'1',days:null,sequence:null,canManage:true});
 await assert.rejects(b.channel.retention(target),e=>e.status===403);
 const offerChild={requestId:newRequestId(),scopeId:target,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};const bundle=await b.prekey.publish(offerChild);
 await a.channel.grant({requestId:newRequestId(),scopeId:target,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:bundle.prekeyId});await b.channel.join({scopeId:target,prekeyRequestId:offerChild.requestId});
 const read=async client=>{
  for(let i=0;i<16;i++){const page=await client.message.sync(target);if(page.hasMore===false)break;assert.ok(i<15);}
  const page=await client.channel.list({parentScopeId:scopeId});const row=page.channels.find(row=>row.scopeId===target);assert.equal(row?.keyStatus,'available');return row;
 };
 const initial=await read(a);
 const input={requestId:newRequestId(),scopeId:target,revision:Number(initial.revision)};
 report.stage='denials';
 await assert.rejects(b.channel.delete({...input,requestId:newRequestId()}),e=>e.status===403);
 await assert.rejects(a.channel.delete({requestId:newRequestId(),scopeId,revision:rootRevision}),e=>e.status===403);
 await a.channel.setMetadata({requestId:newRequestId(),scopeId:target,revision:Number(initial.revision),details:{name:'Still live',description:'',nsfw:false}});
 await read(a);await assert.rejects(a.channel.delete(input),e=>e.status===403);
 const sibling=await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:rootRevision,name:'Keep sibling',private:false});
 await a.message.send({requestId:newRequestId(),scopeId:sibling.scopeId,text:'Sibling content survives'});
 const attached=await a.file.create({requestId:newRequestId(),scopeId:target,filename:'deleted.txt',mimeType:'text/plain',contentBase64:Buffer.from('Encrypted deleted bytes').toString('base64')});
 for(let page=0;page<4;page++){if((await a.file.upload(attached.fileId)).availableRemotely)break;assert.ok(page<3);}
 await a.message.send({requestId:newRequestId(),scopeId:target,text:'Deleted channel content',attachments:[attached.fileId]});
 await read(a);await read(b);await b.file.download(attached.fileId);
 assert.equal(Buffer.from((await b.file.content(attached.fileId)).contentBase64,'base64').toString(),'Encrypted deleted bytes');
 let current=await read(a);const memberSubject={kind:'member',identityId:actors[1].identity.identityId};
 await a.channel.access({requestId:newRequestId(),scopeId:target,revision:Number(current.revision),subject:memberSubject,allow:32,deny:16});
 current=await read(b);await assert.rejects(b.channel.delete({requestId:newRequestId(),scopeId:target,revision:Number(current.revision)}),e=>e.status===403);
 current=await read(a);await a.channel.access({requestId:newRequestId(),scopeId:target,revision:Number(current.revision),subject:memberSubject,allow:16,deny:32});
 current=await read(b);const remove={requestId:newRequestId(),scopeId:target,revision:Number(current.revision)};
 report.stage='delegated deletion';const receipt=await b.channel.delete(remove);assert.deepEqual(await b.channel.delete(remove),receipt);
 await assert.rejects(b.channel.delete({...remove,revision:remove.revision+1}),e=>e.status===403);
 await assert.rejects(b.message.read(target),e=>e.status===403);
 await assert.rejects(a.message.sync(target),e=>e.code==='scope_deleted');
 await assert.rejects(a.message.read(target),e=>e.status===403);
 await assert.rejects(a.file.content(attached.fileId),e=>e.status===403);
 await assert.rejects(b.file.content(attached.fileId),e=>e.status===403);
 await assert.rejects(b.file.download(attached.fileId),e=>e.status===403);
 await assert.rejects(a.message.send({requestId:newRequestId(),scopeId:target,text:'Cannot restore'}),e=>e.status===403);
 report.stage='restart';await actors[1].session.stop();await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
 assert.deepEqual(await b.channel.delete(remove),receipt);await assert.rejects(b.message.read(target),e=>e.status===403);
 await assert.rejects(b.file.content(attached.fileId),e=>e.status===403);await assert.rejects(b.file.download(attached.fileId),e=>e.status===403);
 assert.ok((await a.community.list()).communities.some(row=>row.scopeId===scopeId));
 const remaining=(await a.channel.list({parentScopeId:scopeId})).channels;assert.deepEqual(remaining.map(row=>row.scopeId),[sibling.scopeId]);
 await a.message.sync(sibling.scopeId);assert.equal((await a.message.read(sibling.scopeId)).messages[0]?.text,'Sibling content survives');
 report.stage='shared community deletion regression';
 const rootDelete={requestId:newRequestId(),scopeId,revision:rootRevision};const rootReceipt=await a.community.delete(rootDelete);assert.deepEqual(await a.community.delete(rootDelete),rootReceipt);
 report.checks=['Ordinary member and Manage channel members alone denied; root rejected; stale revision denied; delegated Manage channels deletes only target; identical retry before/after restart returns same receipt; changed retry denied; sender/recipient cannot read or append deleted content; decrypted attachment cache and download are denied after deletion and restart; parent and sibling survive with decrypted content; reused community deletion and exact retry still work'];
 report.limits='This API run does not qualify rendered confirmation or physical deletion of stored ciphertext bytes; deleted blob access is denied.';report.status='PASS';
});
