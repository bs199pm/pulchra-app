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
test('central invitation review metadata through packed SDK and actual hosts',{timeout:180000},async t=>{
 const decisionState=process.env.PULCHRA_FE_DECISION_STATE==='1';
 const reportName=decisionState?'fe-invite-decision-state':'fe-invite-review';
 const dir=await testDirectory(t,reportName+'-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??(decisionState?'../pulchra-host-v2/test-results/invite-decision/artifacts.json':'../pulchra-host-v2/test-results/invite-review/artifacts.json'),'utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-'+(decisionState?'0.2.43':'0.2.38')+'.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer invitation-review API only; retained administration UI acceptance remains pending.'};
 let wrongScope=false,unknownTarget=false,redirectOperation=null;
 const remote=await centralServer(t,artifacts.server,{fault:frame=>{
  if(frame.path==='/v1/join-requests/decision'){
   if(frame.direction==='request'&&redirectOperation){return Buffer.from(JSON.stringify({operationId:redirectOperation}));}
   if(frame.direction==='request'&&unknownTarget){const v=JSON.parse(frame.body);v.operationId='op_'+'a'.repeat(52);return Buffer.from(JSON.stringify(v));}
   if(frame.direction==='response'&&frame.status===200&&wrongScope){const v=JSON.parse(frame.body);v.scopeId='scope_'+'a'.repeat(52);return Buffer.from(JSON.stringify(v));}
  }
 }});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/'+reportName+'.json',JSON.stringify(report,null,2)+'\n'));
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
 report.stage='review facts and recorded decisions';
 await a.message.sync(scopeId);
 let revision=Number((await a.invite.policy(scopeId)).revision);
 await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:null,maxUses:null,defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true}});
 async function requestJoin(duration){const issued=await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'create',duration,maxUses:null,automatic:false}});const token=issued.invite,requestId=newRequestId();await c.invite.change({requestId,scopeId,revision:0,change:{kind:'redeem',serverUrl:token.serverUrl,networkId:token.networkId,token:token.token}});return requestId;}
 const rejectedRequest=await requestJoin(1800);
 const first=await a.invite.pending({scopeId,after:0});assert.equal(first.requests.length,1);assert.equal(first.canReview,true);const reviewRequest=first.requests[0];assert.equal(reviewRequest.verified,true);assert.equal(reviewRequest.decision,null);assert.ok(reviewRequest.expiresAtUnixMs>Date.now());assert.ok(Number.isSafeInteger(reviewRequest.registeredAtUnixMs));
 await assert.rejects(c.invite.pending({scopeId,after:0}),e=>e.status===403);
 await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'decide',identityId:reviewRequest.identityId,deviceId:reviewRequest.deviceId,operationId:reviewRequest.operationId,approve:false}});
 assert.equal((await a.invite.pending({scopeId,after:0})).requests.length,0);
 const decided=await a.invite.pending({scopeId,after:0,includeDecided:true});assert.equal(decided.requests[0].decision,false);
 if(decisionState){
  report.stage='applicant observes reviewer rejection';
  await assert.rejects(a.invite.refresh(rejectedRequest),e=>e.status===403);
  unknownTarget=true;await assert.rejects(c.invite.refresh(rejectedRequest),e=>e.status===403);unknownTarget=false;
  assert.equal((await c.invite.status(rejectedRequest)).status,'pending_approval');
  wrongScope=true;await assert.rejects(c.invite.refresh(rejectedRequest),e=>e.status===403);wrongScope=false;
  assert.equal((await c.invite.status(rejectedRequest)).status,'pending_approval');
  assert.equal((await c.invite.refresh(rejectedRequest)).status,'rejected');
  assert.equal((await c.invite.outgoing({limit:32})).items[0].observedStatus,'rejected');
  await actors[2].session.stop();actors[2].session=await startCentralHost(actors[2].launch);c=actors[2].session.client;
  await c.account.unlock({passphrase:actors[2].password});await remote.restart();
  assert.equal((await c.invite.status(rejectedRequest)).status,'rejected');
  assert.equal((await c.invite.refresh(rejectedRequest)).status,'rejected');
 }

 const approvedRequest=await requestJoin(null);
 if(decisionState)assert.equal((await c.invite.refresh(approvedRequest)).status,'pending_approval');
 const second=await a.invite.pending({scopeId,after:0});assert.equal(second.requests.length,1);assert.equal(second.requests[0].expiresAtUnixMs,null);assert.equal(second.requests[0].decision,null);
 const current=second.requests[0];await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'decide',identityId:current.identityId,deviceId:current.deviceId,operationId:current.operationId,approve:true}});
 if(decisionState){const admission=await c.invite.refresh(approvedRequest);assert.equal(admission.status,'admitted');assert.equal(admission.keyStatus,'pending_client_grant');}
 await actors[0].session.stop();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});await remote.restart();
 const history=await a.invite.pending({scopeId,after:0,includeDecided:true});assert.equal(history.requests.length,2);assert.deepEqual(history.requests.map(r=>r.decision).sort(),[false,true]);assert.equal((await a.invite.pending({scopeId,after:0})).requests.length,0);
 if(decisionState){
  const other=(await a.community.create({requestId:newRequestId(),name:'Decision ownership',visibility:'private'})).scopeId;
  await a.invite.change({requestId:newRequestId(),scopeId:other,revision:1,change:{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:null,maxUses:null,defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true}});
  const issued=await a.invite.change({requestId:newRequestId(),scopeId:other,revision:2,change:{kind:'create',duration:null,maxUses:null,automatic:false}}),token=issued.invite;
  const requests=[];
  for(const client of [b,c]){const id=newRequestId();requests.push(id);await client.invite.change({requestId:id,scopeId:other,revision:0,change:{kind:'redeem',serverUrl:token.serverUrl,networkId:token.networkId,token:token.token}});}
  const pending=await a.invite.pending({scopeId:other,after:0});
  redirectOperation=pending.requests.find(r=>r.identityId===actors[1].identity.identityId).operationId;
  await assert.rejects(c.invite.refresh(requests[1]),e=>e.status===403);redirectOperation=null;
  assert.equal((await c.invite.refresh(requests[1])).status,'pending_approval');
  assert.equal((await b.invite.refresh(requests[0])).status,'pending_approval');
 }
 if(decisionState)report.decisionChecks=['Authenticated server denies another applicant operation','Unknown/other-local request denied','Scope mismatch does not persist rejection','Rejected decision and outgoing state survive restart','Pending read remains pending','Approval uses admission receipt and keeps keys pending'];
 report.status='PASS';report.checks=['Verified pending credentials','Finite expiry and real registration time','Explicit no-expiry null','Unauthorized applicant denied','Default pending-only preserved','Opt-in rejected/approved history','Host/server restart preserves decisions'];
});
