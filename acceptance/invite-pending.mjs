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
test('durable verified invitation request through packed SDK and actual hosts',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-invite-pending-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/invite-pending/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.41.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer invitation inspection and review API only; rendered preview/confirmation/provisioning acceptance remains pending.'};
 const privateName='Private preview '+randomUUID(),privateDescription='Private invitation metadata '+randomUUID();
 let faultMode=null;const outbound=[];
 const remote=await centralServer(t,artifacts.server,{fault:frame=>{
  if(frame.direction==='request'&&frame.body.length){const body=JSON.parse(frame.body);assert.equal(body.previewCapability,undefined);const record=body.record?Buffer.from(body.record,'base64'):frame.body;assert.equal(record.includes(Buffer.from(privateName)),false);assert.equal(record.includes(Buffer.from(privateDescription)),false);outbound.push(frame.body.toString());}
  if(frame.direction==='response'&&frame.path==='/v1/invites/inspect'&&frame.status===200&&faultMode){const value=JSON.parse(frame.body);if(faultMode==='cipher'){const bytes=Buffer.from(value.encryptedPreview,'base64');bytes[20]^=1;value.encryptedPreview=bytes.toString('base64');}else value.issuerIdentity='pid_'+'a'.repeat(52);return Buffer.from(JSON.stringify(value));}
 }});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/fe-invite-pending.json',JSON.stringify(report,null,2)+'\n'));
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
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:privateName,description:privateDescription,visibility:'private'});

 const request={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId},offer=await b.prekey.publish(request);
 await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:offer.prekeyId});
 await b.community.join({scopeId,prekeyRequestId:request.requestId});
 report.stage='review facts and recorded decisions';
 await a.message.sync(scopeId);
 let revision=Number((await a.invite.policy(scopeId)).revision);
 await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:null,maxUses:null,defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true}});
 async function requestJoin(duration){const issued=await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'create',duration,maxUses:null,automatic:false}});const token=issued.invite;assert.equal(typeof token.previewCapability,'string');assert.notEqual(token.previewCapability,token.token);
 const before=await c.invite.outgoing({limit:32});
 const details=await c.invite.inspect(token);assert.equal(details.scopeId,scopeId);assert.equal(details.inviteId,token.inviteId);assert.equal(details.approvalRequired,true);assert.equal(details.issuerIdentity,actors[0].identity.identityId);assert.equal(details.issuerDevice,actors[0].identity.deviceId);assert.equal(details.preview.name,privateName);assert.equal(details.preview.description,privateDescription);assert.ok(details.preview.createdAtUnixMs>0);assert.equal(outbound.some(body=>body.includes(token.previewCapability)),false);
 for(const mode of ['cipher','issuer']){faultMode=mode;await assert.rejects(c.invite.inspect(token),e=>e.status===403);faultMode=null;}
 await assert.rejects(c.invite.inspect({...token,previewCapability:Buffer.alloc(32).toString('base64')}),e=>e.status===403);
 assert.equal((await c.invite.inspect({...token,previewCapability:null})).preview,null);
 if(duration===null)assert.equal(details.expiresAtUnixMs,null);else assert.ok(details.expiresAtUnixMs>Date.now());
 assert.deepEqual(await c.invite.inspect(token),details);
 assert.deepEqual(await c.invite.outgoing({limit:32}),before);
 assert.equal((await a.invite.pending({scopeId,after:0})).requests.length,0);
 assert.equal((await a.invite.catalog({scopeId,after:''})).items.find(v=>v.inviteId===token.inviteId).uses,0);
 await assert.rejects(c.message.sync(scopeId),e=>e.status===403);
 for(const bad of [{...token,serverUrl:'https://different.invalid'},{...token,networkId:'00'.repeat(32)},{...token,token:Buffer.alloc(32).toString('base64')},{...token,inviteId:'invite_'+'a'.repeat(52)}])await assert.rejects(c.invite.inspect(bad),e=>e.status===403);
 await c.account.lock();await assert.rejects(c.invite.inspect(token),e=>e.status===403);await c.account.unlock({passphrase:actors[2].password});
 await remote.restart();assert.deepEqual(await c.invite.inspect(token),details);
 const redemption={requestId:newRequestId(),scopeId,revision:0,change:{kind:'redeem',serverUrl:token.serverUrl,networkId:token.networkId,token:token.token,previewCapability:token.previewCapability}};
 await c.invite.change(redemption);
 const saved=(await c.invite.outgoing({limit:32})).items.find(row=>row.requestId===redemption.requestId);assert.deepEqual(saved.preview,details);assert.equal(saved.observedStatus,'pending_approval');assert.equal(outbound.some(body=>body.includes(token.previewCapability)),false);
 await actors[2].session.stop();actors[2].session=await startCentralHost(actors[2].launch);c=actors[2].session.client;await c.account.unlock({passphrase:actors[2].password});
 assert.deepEqual((await c.invite.outgoing({limit:32})).items.find(row=>row.requestId===redemption.requestId),saved);
 await c.invite.change(redemption);assert.deepEqual((await c.invite.outgoing({limit:32})).items.find(row=>row.requestId===redemption.requestId),saved);
}
 await requestJoin(1800);
 const first=await a.invite.pending({scopeId,after:0});assert.equal(first.requests.length,1);assert.equal(first.canReview,true);const reviewRequest=first.requests[0];assert.equal(reviewRequest.verified,true);assert.equal(reviewRequest.decision,null);assert.ok(reviewRequest.expiresAtUnixMs>Date.now());assert.ok(Number.isSafeInteger(reviewRequest.registeredAtUnixMs));
 await assert.rejects(c.invite.pending({scopeId,after:0}),e=>e.status===403);
 await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'decide',identityId:reviewRequest.identityId,deviceId:reviewRequest.deviceId,operationId:reviewRequest.operationId,approve:false}});
 assert.equal((await a.invite.pending({scopeId,after:0})).requests.length,0);
 const decided=await a.invite.pending({scopeId,after:0,includeDecided:true});assert.equal(decided.requests[0].decision,false);
 await requestJoin(null);
 const second=await a.invite.pending({scopeId,after:0});assert.equal(second.requests.length,1);assert.equal(second.requests[0].expiresAtUnixMs,null);assert.equal(second.requests[0].decision,null);
 const current=second.requests[0];await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'decide',identityId:current.identityId,deviceId:current.deviceId,operationId:current.operationId,approve:true}});
 await actors[0].session.stop();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});await remote.restart();
 const catalog=await a.invite.catalog({scopeId,after:''});assert.ok(catalog.items.every(row=>typeof row.invite.previewCapability==='string'));
 const history=await a.invite.pending({scopeId,after:0,includeDecided:true});assert.equal(history.requests.length,2);assert.deepEqual(history.requests.map(r=>r.decision).sort(),[false,true]);assert.equal((await a.invite.pending({scopeId,after:0})).requests.length,0);
 await a.message.sync(scopeId);revision=Number((await a.invite.policy(scopeId)).revision);
 const revoked=await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'create',duration:null,maxUses:null,automatic:false}});
 await a.invite.change({requestId:newRequestId(),scopeId,revision:revision++,change:{kind:'revoke',inviteId:revoked.invite.inviteId}});
 await assert.rejects(c.invite.inspect(revoked.invite),e=>e.status===403);
 report.pendingChecks=['Host-verified metadata retained with signed request','Recipient restart preserves pending card facts','Exact redemption retry retains preview and one request','Preview capability stays off server transport'];
 report.previewChecks=['Actual host encryption/decryption and hybrid verification','Private metadata absent from outbound plaintext/decoded records','Independent preview capability never sent to server','Ciphertext tampering and wrong issuer/key rejected','Missing capability yields unavailable preview','Issuer restart retains capability in protected catalog'];
 report.inspectionChecks=['Live possession check before membership','No consumed uses or join requests','Finite and unlimited expiry','No content authorization from inspection','Deployment/token/id mismatch denied','Locked host denied','Server restart retains inspection','Revocation denied'];
 report.status='PASS';report.checks=['Verified pending credentials','Finite expiry and real registration time','Explicit no-expiry null','Unauthorized applicant denied','Default pending-only preserved','Opt-in rejected/approved history','Host/server restart preserves decisions'];
});
