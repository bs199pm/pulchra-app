import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('anonymous reply through installed SDK',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-cleanup-authorization-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/anonymous-ownership/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(JSON.parse(await readFile('package.json','utf8')).dependencies['@pulchra/standard-library'].replace(/^file:/,''))).digest('hex'),checks:[]};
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
  await attempt(()=>writeFile('test-results/fe-anonymous-reply.json',JSON.stringify(report,null,2)+'\n'));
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
 const creation={requestId:newRequestId(),parentScopeId:scopeId,parentRevision:rootRevision,name:'Retention',description:'Encrypted from first creation',nsfw:true,private:true,anonymous:true};
 report.stage='create anonymous-only channel';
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
 report.stage='initial anonymous policy';
 for(const client of [a,b])assert.equal((await client.channel.postingMode(target)).anonymousOnly,true);
 await assert.rejects(a.message.send({requestId:newRequestId(),scopeId:target,text:'Named message must never be accepted'}),e=>e.status===403);
 const request={requestId:newRequestId(),scopeId:target,text:'Anonymous from creation'};
 const receipt=await a.message.anonymous(request);assert.deepEqual(await a.message.anonymous(request),receipt);
 await read(b);const messages=(await b.message.read(target)).messages;assert.equal(messages.length,1);assert.equal(messages[0].text,request.text);
 assert.ok(!JSON.stringify(messages).includes(actors[0].identity.identityId));
 assert.equal(messages[0].anonymousOwned,false);await read(a);assert.equal((await a.message.read(target)).messages[0].anonymousOwned,true);
 report.stage='anonymous reply';
 const replyRequest={requestId:newRequestId(),scopeId:target,text:'Anonymous reply',replyTo:receipt.operationId};
 const reply=await b.message.anonymous(replyRequest);assert.deepEqual(await b.message.anonymous(replyRequest),reply);
 await assert.rejects(b.message.anonymous({...replyRequest,replyTo:reply.operationId}),e=>e.status===403);
 await read(a);let replyRow=(await a.message.read(target)).messages.find(row=>row.operationId===reply.operationId);
 assert.equal(replyRow.replyTo,receipt.operationId);assert.equal(replyRow.text,replyRequest.text);assert.equal(replyRow.anonymous,true);assert.equal(replyRow.anonymousOwned,false);
 assert.equal((await a.anonymous.read({scopeId:target,operationId:reply.operationId})).text,replyRequest.text);
 assert.ok(!JSON.stringify(replyRow).includes(actors[1].identity.identityId));
 await actors[1].session.stop();await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
 assert.equal((await b.channel.postingMode(target)).anonymousOnly,true);await read(b);assert.equal((await b.message.read(target)).messages.length,2);
 const query={scopeId:target,operationId:reply.operationId};assert.equal((await b.anonymous.read(query)).text,replyRequest.text);
 await b.message.edit({requestId:newRequestId(),...query,objectRevision:1,text:'Edited reply',attachments:[]});await read(a);assert.equal((await a.anonymous.read(query)).text,'Edited reply');
 await b.message.remove({requestId:newRequestId(),...query,objectRevision:2});await read(a);assert.equal((await a.message.read(target)).messages.length,1);
 assert.deepEqual(await a.channel.create(creation),channel);
 await assert.rejects(a.channel.create({...creation,anonymous:false}),e=>e.status===403);
 assert.equal((await a.channel.list({parentScopeId:scopeId})).channels.length,1);
 report.checks=['Anonymous reply parent/text/privacy, exact retry, restart, edit/delete verified. Anonymous-only policy exists from signed channel creation for owner and recipient; named posting denied; anonymous publication is decrypted without physical author ID; exact publication/creation retry no duplicates; policy/history preserved across restart; changed creation retry cannot downgrade'];report.status='PASS';
});
