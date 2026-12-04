import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('cleanup authority and offline recipient through installed SDK',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-cleanup-authorization-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_CLEANUP_ARTIFACTS??'../pulchra-host-v2/test-results/cleanup-delete/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(process.env.PULCHRA_CLEANUP_SDK??'vendor/pulchra-standard-library-0.2.57.tgz')).digest('hex'),checks:[]};
 const denials=[],actors=[],publicCleanupRecords=[];
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{
  if(direction==='response'&&status===403)denials.push({path,status});
  if(direction==='response'&&status===200&&/\/v1\/scopes\/[^/]+\/events\?/.test(path)){
   for(const event of JSON.parse(body).events){for(const value of [event,event.tombstone]){if(value?.record){const raw=Buffer.from(value.record,'base64');if(raw.includes(Buffer.from('message.react-cleanup')))publicCleanupRecords.push(raw);}}}
  }
 }});
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{
   if(actor.stopped){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
   if(actor.created)await actor.session.client.account.remove();
  });await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-cleanup-authorization.json',JSON.stringify(report,null,2)+'\n'));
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
 let reactionCleanup;
 if(process.env.PULCHRA_REACTION_CLEANUP==='1'){
  report.stage='administrator cleanup of another member reaction';
  const roleId='role_'+'a'.repeat(51)+'q',base=Number((await a.roles.list(scopeId)).revision);
  await a.roles.change({requestId:newRequestId(),scopeId,revision:base,change:{kind:'put',roleId,roleRevision:0,position:1,permissions:4,name:'React only'}});
  await a.roles.change({requestId:newRequestId(),scopeId,revision:base+1,change:{kind:'assign',roleId,roleRevision:1,identityId:actors[1].identity.identityId}});await sync(a);await sync(b);
  if(process.env.PULCHRA_ANON_CLEANUP==='1')await b.message.anonymous({requestId:newRequestId(),scopeId,text:'Keep reaction parent'});
  else await a.message.send({requestId:newRequestId(),scopeId,text:'Keep reaction parent'});
  await sync(a);await sync(b);
  const parent=(await a.message.read(scopeId)).messages.find(row=>row.text==='Keep reaction parent');
  const memberReaction=await b.message.react({requestId:newRequestId(),scopeId,operationId:parent.operationId,revision:0,active:true,reaction:'remove-member'});
  await a.message.react({requestId:newRequestId(),scopeId,operationId:parent.operationId,revision:0,active:true,reaction:'retain'});await sync(a);await sync(b);
  reactionCleanup={requestId:newRequestId(),scopeId,operationId:parent.operationId,revision:1,active:false,reaction:'remove-member',cleanupSequence:Number(memberReaction.sequence),cleanupRevision:Number((await a.roles.list(scopeId)).revision)};
  const before=denials.length;
  await assert.rejects(b.message.react({...reactionCleanup,requestId:newRequestId()}),e=>e.status===403);assert.ok(denials.length>before);
  await assert.rejects(a.message.react({...reactionCleanup,requestId:newRequestId(),cleanupRevision:reactionCleanup.cleanupRevision+1}),e=>e.status===403);
  await actors[1].session.stop();actors[1].stopped=true;
  const unseen=await a.message.react({requestId:newRequestId(),scopeId,operationId:parent.operationId,revision:0,active:true,reaction:'remove-unseen'});await sync(a);
  const receipt=await a.message.react(reactionCleanup);assert.equal(receipt.active,false);assert.equal(receipt.revision,'2');
  await a.message.react({...reactionCleanup,requestId:newRequestId(),reaction:'remove-unseen',cleanupSequence:Number(unseen.sequence)});
  await remote.restart();assert.deepEqual(await a.message.react(reactionCleanup),receipt);
  actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});await sync(a);await sync(b);
  for(const client of [a,b]){
   const state=await client.message.reactions({scopeId,operationId:parent.operationId});assert.deepEqual(Object.fromEntries(Object.entries(state.counts).filter(([,count])=>count>0)),{retain:1});
   assert.ok((await client.message.read(scopeId)).messages.some(row=>row.operationId===parent.operationId));
  }
  report.checks.push('Legitimate react-only role; member and stale cleanup denial; administrator removes another member reaction plus unseen reaction; offline redacted history and exact restart retry; parent and unrelated reaction retained');
  if(process.env.PULCHRA_REACTIVATE==='1'){
   await b.message.react({requestId:newRequestId(),scopeId,operationId:parent.operationId,revision:2,active:true,reaction:'remove-member'});await sync(a);await sync(b);
   assert.deepEqual(await a.message.react(reactionCleanup),receipt);await sync(a);await sync(b);
   for(const client of [a,b])assert.deepEqual(Object.fromEntries(Object.entries((await client.message.reactions({scopeId,operationId:parent.operationId})).counts).filter(([,count])=>count>0)),{'remove-member':1,retain:1});
   report.checks.push('Author reactivates cleaned reaction at next revision; exact old cleanup retry preserves the new reaction');
  }
  if(process.env.PULCHRA_ANON_CLEANUP==='1'){
   const bytes=id=>{const bits=[...id.slice(id.indexOf('_')+1)].map(c=>'abcdefghijklmnopqrstuvwxyz234567'.indexOf(c).toString(2).padStart(5,'0')).join('');return Buffer.from(bits.slice(0,256).match(/.{8}/g).map(v=>parseInt(v,2)));};
   assert.ok(publicCleanupRecords.length>=2);
   for(const raw of publicCleanupRecords){assert.equal(raw.includes(bytes(actors[1].identity.identityId)),false);assert.equal(raw.includes(bytes(actors[1].identity.deviceId)),false);assert.equal(raw.includes(Buffer.from('remove-member')),false);}
   const publication=await a.anonymous.read({scopeId,operationId:parent.operationId}),state=await a.message.reactions({scopeId,operationId:parent.operationId});
   for(const id of [actors[1].identity.identityId,actors[1].identity.deviceId])assert.equal(JSON.stringify({publication,state}).includes(id),false);
   report.checks.push('Anonymous publication/reaction responses and public cleanup records omit private member identity/device and plaintext reaction label');
  }
  if(process.env.PULCHRA_REACTION_ONLY==='1'){report.status='PASS';delete report.stage;return;}
 }
 if(process.env.PULCHRA_SELECTIVE_BLOB==='1'){
  report.stage='selective file cleanup retains text and unrelated references';
  const shared=await a.file.create({requestId:newRequestId(),scopeId,filename:'shared.txt',mimeType:'text/plain',contentBase64:Buffer.from('Still referenced').toString('base64')});
  for(let step=0;step<4;step++){if((await a.file.upload(shared.fileId)).availableRemotely)break;assert.ok(step<3);}
  await a.message.send({requestId:newRequestId(),scopeId,text:'Remove only this attachment',attachments:[shared.fileId]});
  await a.message.send({requestId:newRequestId(),scopeId,text:'Keep this attachment',attachments:[shared.fileId]});await sync(a);await sync(b);
  const selected=(await a.message.read(scopeId)).messages.find(row=>row.text==='Remove only this attachment');assert.ok(selected);
  const source=Number((await a.file.remote(shared.fileId)).sourceSequence);
  const cleanup={requestId:newRequestId(),action:'cleanup',cleanupRevision:Number((await a.roles.list(scopeId)).revision),references:[source,Number(selected.sequence)].sort((a,b)=>a-b)};
  await a.file.references(shared.fileId,cleanup);await sync(a);await sync(b);
  for(const client of [a,b]){
   const rows=(await client.message.read(scopeId)).messages;
   assert.deepEqual(rows.find(row=>row.text==='Remove only this attachment').attachments,[]);
   assert.deepEqual(rows.find(row=>row.text==='Keep this attachment').attachments,[shared.fileId]);
   assert.deepEqual((await client.message.search({scopeId,query:'Remove only',after:0})).items[0].attachments,[]);
   assert.deepEqual((await client.message.page({scopeId,after:'0'})).messages.find(row=>row.operationId===selected.operationId).attachments,[]);
  }
  assert.equal(Buffer.from((await a.file.content(shared.fileId)).contentBase64,'base64').toString(),'Still referenced');
  report.checks.push('Selective cleanup removes only chosen message attachment, preserves both texts and other attachment reference, and retains shared content access');
  if(process.env.PULCHRA_CLEANUP_ORDER==='1'){
   report.stage='message deletion after last attachment reference cleanup';
   const remaining=(await a.message.read(scopeId)).messages.find(row=>row.text==='Keep this attachment');
   await a.file.references(shared.fileId,{...cleanup,requestId:newRequestId(),references:[Number(remaining.sequence)]});await sync(a);await sync(b);
   await assert.rejects(a.file.content(shared.fileId),e=>e.status===403);
   await a.message.remove({requestId:newRequestId(),scopeId,operationId:remaining.operationId,objectRevision:Number(remaining.objectRevision),cleanupRevision:cleanup.cleanupRevision});
   await sync(a);await sync(b);
   for(const client of [a,b])assert.equal((await client.message.read(scopeId)).messages.some(row=>row.operationId===remaining.operationId),false);
   report.checks.push('Later message deletion after last-reference cleanup synchronizes without resurrecting the file');
  }
 }
 report.stage='member cannot mark own deletion as community cleanup';
 await b.message.send({requestId:newRequestId(),scopeId,text:'Member retained'});await sync(b);await sync(a);
 const memberMessage=(await b.message.read(scopeId)).messages.find(row=>row.text==='Member retained');assert.ok(memberMessage);
 const cleanupRevision=Number((await a.roles.list(scopeId)).revision);
 const before=denials.length;
 await assert.rejects(b.message.remove({requestId:newRequestId(),scopeId,operationId:memberMessage.operationId,objectRevision:Number(memberMessage.objectRevision),cleanupRevision}),e=>e.status===403);
 assert.ok(denials.length>before,'The real server must reject insufficient cleanup authority');
 assert.ok((await b.message.read(scopeId)).messages.some(row=>row.operationId===memberMessage.operationId));
 report.checks.push('Legitimately admitted ordinary member cannot cleanup even their own message; actual server403 and content retained');
 report.stage='offline recipient consumes owner cleanup after server restart';
 await a.message.send({requestId:newRequestId(),scopeId,text:'Keep unrelated'});await sync(a);await sync(b);
 const file=await a.file.create({requestId:newRequestId(),scopeId,filename:'cleanup-owned.txt',mimeType:'text/plain',contentBase64:Buffer.from('Delete with the message').toString('base64')});
 for(let step=0;step<4;step++){if((await a.file.upload(file.fileId)).availableRemotely)break;assert.ok(step<3);}
 await sync(a);await sync(b);
 const sourceSequence=Number((await a.file.remote(file.fileId)).sourceSequence);
 const fileCleanup={requestId:newRequestId(),action:'cleanup',cleanupRevision,references:[sourceSequence]};
 if(process.env.PULCHRA_BLOB_CLEANUP==='1'){
  const count=denials.length;
  await assert.rejects(b.file.references(file.fileId,{...fileCleanup,requestId:newRequestId()}),e=>e.status===403);
  assert.ok(denials.length>count,'Member blob cleanup must reach real server denial');
  await assert.rejects(a.file.references(file.fileId,{...fileCleanup,requestId:newRequestId(),cleanupRevision:cleanupRevision+1}),e=>e.status===403);
 }
 await actors[1].session.stop();actors[1].stopped=true;
 await a.message.send({requestId:newRequestId(),scopeId,text:'Never fetched by recipient',attachments:[file.fileId]});await sync(a);
 const unseen=(await a.message.read(scopeId)).messages.find(row=>row.text==='Never fetched by recipient');assert.ok(unseen);
 const unseenReceipt=await a.message.remove({requestId:newRequestId(),scopeId,operationId:unseen.operationId,objectRevision:Number(unseen.objectRevision),cleanupRevision});assert.equal(unseenReceipt.deleted,true);
 const deletion={requestId:newRequestId(),scopeId,operationId:memberMessage.operationId,objectRevision:Number(memberMessage.objectRevision),cleanupRevision};
 const receipt=await a.message.remove(deletion);assert.equal(receipt.deleted,true);
 let fileReceipt;
 if(process.env.PULCHRA_BLOB_CLEANUP==='1')fileReceipt=await a.file.references(file.fileId,fileCleanup);
 await remote.restart();assert.deepEqual(await a.message.remove(deletion),receipt);
 if(fileReceipt)assert.deepEqual(await a.file.references(file.fileId,fileCleanup),fileReceipt);
 actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;
 await b.account.unlock({passphrase:actors[1].password});await sync(b);
 const messages=(await b.message.read(scopeId)).messages;
 assert.equal(messages.some(row=>row.operationId===memberMessage.operationId),false);
 assert.equal(messages.some(row=>row.operationId===unseen.operationId),false);
 assert.equal(messages.filter(row=>row.text==='Keep unrelated').length,1);
 await sync(a);
 await assert.rejects(a.file.content(file.fileId),e=>e.status===403);
 await assert.rejects(b.file.download(file.fileId),e=>e.status===403);
 report.checks.push('Deleting the message removes its encrypted attachment access from uploader cache and remote recipient download');
 report.checks.push('Offline recipient host restarted after owner cleanup/server restart; normal SDK sync removes cached selected message, verifies redacted history never previously fetched, and retains unrelated plaintext');
 report.stage='former owner cannot replay cleanup after losing authority';
 await sync(a);const revision=Number((await a.roles.list(scopeId)).revision);
 const authorization=await a.community.authorizeTransfer({scopeId,revision,identityId:actors[1].identity.identityId,passphrase:actors[0].password,code:null});
 await a.community.transfer({requestId:newRequestId(),scopeId,revision,identityId:actors[1].identity.identityId,authorization:authorization.authorization});
 const beforeReplay=denials.length;
 await assert.rejects(a.message.remove(deletion),e=>e.status===403);
 assert.ok(denials.length>beforeReplay,'Receipt replay must still check current server authority');
 if(fileReceipt)await assert.rejects(a.file.references(file.fileId,fileCleanup),e=>e.status===403);
 if(reactionCleanup)await assert.rejects(a.message.react(reactionCleanup),e=>e.status===403);
 report.checks.push('Ownership transferred through password-authorized SDK workflow; former owner exact cleanup replay denied by server');
 report.status='PASS';delete report.stage;
});
