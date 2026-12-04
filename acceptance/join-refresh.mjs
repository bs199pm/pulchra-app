import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('saved central invitation refresh through installed SDK',{timeout:120000},async t=>{
 const dir=await testDirectory(t,'fe-join-refresh-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/join-refresh/artifacts.json','utf8'));
 const sdk=JSON.parse(await readFile('node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json','utf8'));
 assert.equal(sdk.version,'0.2.17');assert.equal(sdk.hostSha256,artifacts.host.sha256);
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile('vendor/pulchra-standard-library-0.2.17.tgz')).digest('hex'),limits:'Producer API proof only; no rendered join or historical-key delivery claim.'};
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const actor of actors){if(actor.created)await attempt(async()=>{await actor.session.client.account.unlock({passphrase:actor.password});await actor.session.client.account.remove();});await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-join-refresh.json',JSON.stringify(report,null,2)+'\n'));
 });
 const remote=await centralServer(t,artifacts.server);
 for(let i=0;i<2;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'host-'+i),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config},session=await startCentralHost(launch),password='Join-Password!9-'+randomBytes(12).toString('hex');
  const actor={launch,session,password,created:false};actors.push(actor);
  await session.client.account.create({username:'join_'+i,passphrase:password});actor.created=true;
  await session.client.server.enroll();await session.client.identity.publish({username:'join_'+i,displayName:'Join '+i,listed:true});
 }
 let a=actors[0].session.client,b=actors[1].session.client;
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Refresh acceptance',visibility:'public'});
 const preview=await b.community.preview(scopeId);
 const requestId=newRequestId();const redeem={requestId,scopeId,revision:0,change:{kind:'redeem',serverUrl:preview.invite.serverUrl,networkId:preview.invite.networkId,token:preview.invite.token}};
 const pending=await b.invite.change(redeem);assert.equal(pending.status,'pending_approval');
 assert.deepEqual(await b.invite.refresh(requestId),pending);
 await assert.rejects(a.invite.refresh(requestId),e=>e.status===403);
 const reviewed=(await a.invite.pending({scopeId})).requests[0];assert.equal(reviewed.verified,true);
 const decision=newRequestId();await a.invite.change({requestId:decision,scopeId,revision:3,change:{kind:'decide',identityId:reviewed.identityId,deviceId:reviewed.deviceId,operationId:reviewed.operationId,approve:true}});
 assert.equal((await b.invite.status(requestId)).status,'pending_approval','Old status is a saved receipt, not current central approval');
 await assert.rejects(a.invite.refresh(decision),e=>e.status===403);
 await actors[1].session.stop();await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;
 await assert.rejects(b.invite.refresh(requestId),e=>e.status===403);await b.account.unlock({passphrase:actors[1].password});
 const admitted=await b.invite.refresh(requestId);assert.equal(admitted.status,'admitted');assert.equal(admitted.operationId,pending.operationId);
 assert.deepEqual(await b.invite.refresh(requestId),admitted);
 await assert.rejects(b.message.sync(scopeId),e=>e.status===403,'Approval does not fabricate historical keys');
 const realFetch=globalThis.fetch;try{globalThis.fetch=(url,init)=>{const headers=new Headers(init.headers);headers.set('Authorization','Bearer '+'0'.repeat(64));return realFetch(url,{...init,headers});};await assert.rejects(b.invite.refresh(requestId),e=>e.status===401||e.status===403);}finally{globalThis.fetch=realFetch;}
 report.status='PASS';report.checks=['Legitimate pending refresh','Moderator approval and stale saved-status control','Recipient exit/server restart/protected replay','Stable operation and exact admitted retry','Wrong account, non-redemption, locked and wrong-token denial','Approval without historical keys remains denied'];
});
