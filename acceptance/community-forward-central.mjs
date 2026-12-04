import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('community forward retains source authorization',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-community-forward-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/post-publication-release-2/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(JSON.parse(await readFile('package.json','utf8')).dependencies['@pulchra/standard-library'].replace(/^file:/,''))).digest('hex'),checks:[]};
 const actors=[];
 const remote=await centralServer(t,artifacts.server);
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{
   if(actor.stopped){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
   if(actor.created)await actor.session.client.account.remove();
  });await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-community-forward.json',JSON.stringify(report,null,2)+'\n'));
 });
 for(let i=0;i<2;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,'vault-'+i),allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config};const session=await startCentralHost(launch);
  const actor={session,launch,password:'Cleanup!9-'+randomUUID(),created:false,stopped:false};actors.push(actor);
  await session.client.account.create({username:'cleanup_authority_'+i,passphrase:actor.password});actor.created=true;
  actor.identity=await session.client.server.enroll();await session.client.identity.publish({username:'cleanup_authority_'+i,displayName:'Cleanup '+i,listed:true});
 }
 let [a,b]=actors.map(actor=>actor.session.client);
 assert.equal(await a.profileChat.get(actors[0].identity.identityId),null);
 const chat=(await a.profileChat.create({requestId:newRequestId(),postingPolicy:1})).scopeId;
 assert.equal((await a.profileChat.get(actors[0].identity.identityId)).postingPolicy,1);
 const policyInput={requestId:newRequestId(),kind:'posts.views',targetIdentity:actors[0].identity.identityId,revision:Number((await a.social.policy()).revision),value:true};
 const policyReceipt=await a.social.change(policyInput);assert.deepEqual(await a.social.change(policyInput),policyReceipt);assert.equal((await a.social.policy()).postViewCountsPublic,true);
 await assert.rejects(a.social.change({...policyInput,value:false}),e=>e.status===403);

 await a.identity.get(actors[1].identity.identityId);await b.identity.get(actors[0].identity.identityId);
 const dmScope=(await a.conversation.create({requestId:newRequestId(),name:'Policy denial',kind:'direct'})).scopeId;
 const dmPre={requestId:newRequestId(),scopeId:dmScope,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};
 const dmKey=await b.prekey.publish(dmPre);
 await b.social.change({requestId:newRequestId(),kind:'dm.policy',targetIdentity:actors[1].identity.identityId,revision:Number((await b.social.policy()).revision),value:2});
 await assert.rejects(a.conversation.invite({requestId:newRequestId(),scopeId:dmScope,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:dmKey.prekeyId}),e=>e.status===403);
 await b.social.change({requestId:newRequestId(),kind:'dm.policy',targetIdentity:actors[1].identity.identityId,revision:Number((await b.social.policy()).revision),value:0});

 const sync=async(client,scopeId)=>{for(let i=0;i<16;i++){if(!(await client.message.sync(scopeId)).hasMore)return;}throw Error('Bounded sync did not complete');};
 const root=(await a.community.create({requestId:newRequestId(),name:'Forward source',visibility:'private'})).scopeId;
 const channel=await a.channel.create({requestId:newRequestId(),parentScopeId:root,parentRevision:Number((await a.roles.list(root)).revision),name:'Private source',private:true});
 const source=channel.scopeId;
 const target=(await a.conversation.create({requestId:newRequestId(),name:'Forward target',kind:'group'})).scopeId;
 const pre={requestId:newRequestId(),scopeId:target,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};
 const key=await b.prekey.publish(pre);
 await a.conversation.invite({requestId:newRequestId(),scopeId:target,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:key.prekeyId});
 await b.conversation.join({scopeId:target,prekeyRequestId:pre.requestId});
 const state=await b.conversation.state(target);await b.conversation.respond({requestId:newRequestId(),scopeId:target,revision:Number(state.revision),accept:true});
 await sync(a,target);await sync(b,target);
 const text='Source-authorized community content';
 const file=(await a.file.create({requestId:newRequestId(),scopeId:source,filename:'private.txt',mimeType:'text/plain',contentBase64:Buffer.from('Source-private attachment').toString('base64')})).fileId;
 for(let i=0;i<8;i++){if((await a.file.upload(file)).availableRemotely)break;assert.ok(i<7);}
 await a.message.send({requestId:newRequestId(),scopeId:source,text,attachments:[file]});await sync(a,source);
 const original=(await a.message.read(source)).messages[0];
 const input={requestId:newRequestId(),sourceScopeId:source,sourceOperationId:original.operationId,targetScopeId:target};
 report.stage='community forward registration';
 const receipt=await a.forward.send(input);assert.deepEqual(await a.forward.send(input),receipt);
 await assert.rejects(a.forward.send({...input,targetScopeId:source}),e=>e.status===403);
 await sync(a,target);await sync(b,target);
 const messages=(await b.conversation.messages(target)).messages;assert.equal(messages.length,1);assert.equal(messages[0].text,'Forwarded message');assert.deepEqual(messages[0].attachments,[]);assert.ok(!JSON.stringify(messages).includes(text));
 const reference=messages[0].forwardReference;assert.ok(reference);
 const resolved=await a.forward.resolve(reference);assert.equal(resolved.operationId,original.operationId);assert.equal(resolved.historyPending,false);assert.equal(resolved.message.text,text);assert.deepEqual(resolved.message.attachments,[file]);assert.ok(resolved.acceptedAtMs>0);await assert.rejects(b.forward.resolve(reference),e=>e.status===403);await assert.rejects(b.file.download(file),e=>e.status===403);
 await actors[0].session.stop();actors[0].stopped=true;await actors[1].session.stop();actors[1].stopped=true;await remote.restart();
 actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
 await sync(b,target);assert.equal((await b.conversation.messages(target)).messages.length,1);await assert.rejects(b.forward.resolve(reference),e=>e.status===403);await assert.rejects(b.file.download(file),e=>e.status===403);
 actors[0].session=await startCentralHost(actors[0].launch);actors[0].stopped=false;a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
 assert.equal((await a.social.policy()).postViewCountsPublic,true);assert.equal((await a.profileChat.get(actors[0].identity.identityId)).scopeId,chat);
 await a.message.remove({requestId:newRequestId(),scopeId:source,operationId:original.operationId,objectRevision:1});
 await sync(a,source);await assert.rejects(a.forward.resolve(reference),e=>e.status===403);
 report.checks=['Profile-chat missing is null; explicit creation and policy persist; view privacy exact retry/restart; DM nobody denies invitation','Community source opaque forward exact retry; no copied text or widened source membership','Target-only member cannot resolve source before/after owner-offline restart','Source removal prevents subsequent owner resolution'];report.status='PASS';
});
