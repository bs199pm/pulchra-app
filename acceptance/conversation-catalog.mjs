import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('known conversation catalog through installed SDK',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-conversation-catalog-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/conversation-catalog-release/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(JSON.parse(await readFile('package.json','utf8')).dependencies['@pulchra/standard-library'].replace(/^file:/,''))).digest('hex'),checks:[]};
 const actors=[];
 const remote=await centralServer(t,artifacts.server);
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{
   if(actor.stopped){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
   if(actor.created)await actor.session.client.account.remove();
  });await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-conversation-catalog.json',JSON.stringify(report,null,2)+'\n'));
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
 const request={requestId:newRequestId(),name:'Private catalog name',kind:'direct'};
 const {scopeId}=await a.conversation.create(request);
 assert.deepEqual(await a.conversation.create(request),await a.conversation.create(request));
 const offer={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};
 const prekey=await b.prekey.publish(offer);
 await a.conversation.invite({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:prekey.prekeyId});
 await b.conversation.join({scopeId,prekeyRequestId:offer.requestId});
 const first=await b.conversation.list({after:''});
 assert.equal(first.items.length,1);assert.equal(first.items[0].scopeId,scopeId);assert.equal(first.items[0].name,request.name);
 assert.equal(first.items[0].state.members.find(x=>x.identityId===actors[1].identity.identityId).accepted,false);
 await b.conversation.respond({requestId:newRequestId(),scopeId,revision:Number(first.items[0].state.revision),accept:true});
 const accepted=await b.conversation.list({after:''});assert.equal(accepted.items[0].state.members.find(x=>x.identityId===actors[1].identity.identityId).accepted,true);
 for(let i=0;i<4;i++)await a.conversation.create({requestId:newRequestId(),name:'Catalog '+i,kind:'group'});
 const page=await a.conversation.list({after:''});assert.equal(page.items.length,4);assert.ok(page.next);
 const tail=await a.conversation.list({after:page.next});assert.equal(tail.items.length,1);assert.equal(tail.next,null);assert.equal(new Set([...page.items,...tail.items].map(x=>x.scopeId)).size,5);
 await actors[0].session.stop();actors[0].stopped=true;
 await actors[1].session.stop();actors[1].stopped=true;
 await remote.restart();
 actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;
 await b.account.unlock({passphrase:actors[1].password});
 assert.equal((await b.conversation.list({after:''})).items[0].name,request.name);
 const pair=await b.social.pair(actors[0].identity.identityId);
 await b.social.change({requestId:newRequestId(),kind:'block.set',targetIdentity:actors[0].identity.identityId,revision:Number(pair.revision),value:true});
 assert.deepEqual((await b.conversation.list({after:''})).items,[]);
 await b.social.change({requestId:newRequestId(),kind:'block.set',targetIdentity:actors[0].identity.identityId,revision:Number((await b.social.pair(actors[0].identity.identityId)).revision),value:false});
 assert.equal((await b.conversation.list({after:''})).items.length,1);
 await b.account.lock();await assert.rejects(b.conversation.list({after:''}),e=>e.status===401||e.status===403);
 await b.account.unlock({passphrase:actors[1].password});
 report.checks=['Legitimate pending/accepted direct membership and encrypted name projection','Four-item catalog pagination without duplicate scopes','Owner offline; recipient/server restart preserves catalog','Current block hides cached conversation; unblock restores it; locked host denies reads'];report.status='PASS';
});
