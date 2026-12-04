import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('shared signed channel retention policy through installed SDK',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-cleanup-authorization-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_RETENTION_ARTIFACTS??'../pulchra-host-v2/test-results/retention-policy/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(process.env.PULCHRA_RETENTION_SDK??'vendor/pulchra-standard-library-0.2.64.tgz')).digest('hex'),checks:[]};
 let corrupt=false;const actors=[];
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{
  if(direction==='response'&&status>=400)report.lastServerDenial={path,status};
  if(corrupt&&direction==='response'&&path.endsWith('/retention')&&status===200){const v=JSON.parse(body);v.days=99;return Buffer.from(JSON.stringify(v));}
 }});
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{
   if(actor.stopped){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
   if(actor.created)await actor.session.client.account.remove();
  });await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-retention-policy.json',JSON.stringify(report,null,2)+'\n'));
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
 const initial=await a.channel.retention(target);assert.equal((await b.channel.retention(target)).canManage,false);
 if(process.env.PULCHRA_RETENTION_GUARD!=='1'){
 const input={requestId:newRequestId(),scopeId:target,revision:Number(initial.scopeRevision),days:30};
 await assert.rejects(b.channel.setRetention({...input,requestId:newRequestId()}),e=>e.status===403);
 const receipt=await a.channel.setRetention(input);assert.deepEqual(await a.channel.setRetention(input),receipt);
 await assert.rejects(a.channel.setRetention({...input,days:31}),e=>e.status===403);
 await assert.rejects(a.channel.setRetention({...input,requestId:newRequestId(),days:31}),e=>e.status===403);
 assert.equal((await b.channel.retention(target)).days,30);
 corrupt=true;await assert.rejects(b.channel.retention(target),e=>e.status===403);corrupt=false;
 await actors[1].session.stop();await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});assert.equal((await b.channel.retention(target)).days,30);
 const current=await a.channel.retention(target);const disabled=await a.channel.setRetention({requestId:newRequestId(),scopeId:target,revision:Number(current.scopeRevision),days:null});
 assert.equal((await b.channel.retention(target)).days,null);assert.ok(disabled.sequence);
 assert.deepEqual(await a.channel.setRetention(input),receipt);assert.equal((await b.channel.retention(target)).days,null);
 }
 if(process.env.PULCHRA_RETENTION_GUARD==='1'){
  const setDays=async days=>{const view=await a.channel.retention(target);const receipt=await a.channel.setRetention({requestId:newRequestId(),scopeId:target,revision:Number(view.scopeRevision),days});assert.equal((await a.channel.retention(target)).days,days);return receipt;};
  report.stage='create guarded content';const policy=await setDays(1);
  await a.message.send({requestId:newRequestId(),scopeId:target,text:'Guarded deletion'});
  await a.message.send({requestId:newRequestId(),scopeId:target,text:'Reaction parent stays'});
  await a.channel.retention(target);
  const visible=(await a.message.read(target)).messages;const message=visible.find(m=>m.text==='Guarded deletion'),parent=visible.find(m=>m.text==='Reaction parent stays');assert.ok(message);assert.ok(parent);
  const reaction=await a.message.react({requestId:newRequestId(),scopeId:target,operationId:parent.operationId,revision:0,active:true,reaction:'guarded'});
  const file=await a.file.create({requestId:newRequestId(),scopeId:target,filename:'retention.txt',mimeType:'text/plain',contentBase64:Buffer.from('Guarded bytes').toString('base64')});
  for(let i=0;i<4;i++){if((await a.file.upload(file.fileId)).availableRemotely)break;assert.ok(i<3);}
  await a.channel.retention(target);await b.channel.retention(target);
  const cleanupRevision=Number((await a.roles.list(scopeId)).revision),retentionSequence=Number(policy.sequence);
  const deletion={requestId:newRequestId(),scopeId:target,operationId:message.operationId,objectRevision:1,cleanupRevision,retentionSequence};
  const fileAction={requestId:newRequestId(),action:'cleanup',cleanupRevision,retentionSequence,references:[Number((await a.file.remote(file.fileId)).sourceSequence)]};
  const reactAction={requestId:newRequestId(),scopeId:target,operationId:parent.operationId,revision:1,active:false,reaction:'guarded',cleanupSequence:Number(reaction.sequence),cleanupRevision,retentionSequence};
  report.stage='stale policy denial';const newer=await setDays(2);await a.channel.retention(target);
  for(const run of [()=>a.message.remove(deletion),()=>a.file.references(file.fileId,fileAction),()=>a.message.react(reactAction)])await assert.rejects(run(),e=>e.status===403);
  assert.ok((await a.message.read(target)).messages.some(m=>m.operationId===message.operationId));assert.ok((await a.file.content(file.fileId)).contentBase64);
  const bound=old=>({...old,requestId:newRequestId(),retentionSequence:Number(newer.sequence)});
  const currentDelete=bound(deletion),currentFile=bound(fileAction),currentReaction=bound(reactAction);
  report.stage='current policy acceptance';await a.message.remove(currentDelete);await a.file.references(file.fileId,currentFile);await a.message.react(currentReaction);await b.channel.retention(target);
  assert.equal((await b.message.read(target)).messages.some(m=>m.operationId===message.operationId),false);
  report.stage='disabled policy exact retry denial';await setDays(null);await a.channel.retention(target);
  for(const run of [()=>a.message.remove(currentDelete),()=>a.file.references(file.fileId,currentFile),()=>a.message.react(currentReaction)])await assert.rejects(run(),e=>e.status===403);
  report.retentionGuard='Changed policy rejects message/file/reaction cleanup despite current authority; current policy accepts all three signed markers and recipient verifies; disabled policy rejects their exact retries';
 }
 report.checks=['Fresh shared policy disabled; private-channel access denial before legitimate grant; member cannot update; signed owner policy and immutable retry; changed/stale retries reject; other host verifies enabled policy; tampered projection rejects; server/recipient restart retains policy; disabling persists and old exact retry cannot re-enable'];if(report.retentionGuard)report.checks=[report.retentionGuard];report.status='PASS';
});
