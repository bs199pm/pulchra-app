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
test('central invitation policy through packed SDK and actual hosts',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-invite-policy-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/invite-policy-withdraw/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.35.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer invitation-policy API only; retained administration UI acceptance remains pending.'};
 let interruptPolicy=false,interrupted=false;
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path})=>{
  if(interruptPolicy&&direction==='request'&&path==='/v1/operations'){interruptPolicy=false;interrupted=true;return null;}
 }});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/fe-invite-policy.json',JSON.stringify(report,null,2)+'\n'));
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
 report.stage='policy authorization and revisions';
 await a.message.sync(scopeId);
 const initial=await a.invite.policy(scopeId);
 assert.equal(initial.policy,null);assert.equal(initial.canManage,true);assert.equal(initial.listed,false);
 await assert.rejects(b.invite.policy(scopeId),e=>e.status===403);
 await assert.rejects(c.invite.policy(scopeId),e=>e.status===403);
 const change={kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:3600,maxUses:5,defaultDuration:1800,defaultUses:1,noExpiry:false,unlimited:false};
 const input={requestId:newRequestId(),scopeId,revision:Number(initial.revision),change};
 const receipt=await a.invite.change(input);
 const saved=await a.invite.policy(scopeId);
 assert.deepEqual(saved.policy,Object.fromEntries(Object.entries(change).filter(([key])=>key!=='kind')));
 assert.equal(BigInt(saved.revision),BigInt(initial.revision)+1n);
 assert.deepEqual(await a.invite.change(input),receipt);
 await assert.rejects(a.invite.change({...input,requestId:newRequestId(),change:{...change,enabled:false}}),e=>e.status===403);
 assert.deepEqual(await a.invite.policy(scopeId),saved);
 await a.account.lock();await assert.rejects(a.invite.policy(scopeId),e=>e.status===403);
 await a.account.unlock({passphrase:actors[0].password});
 await actors[0].session.stop();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;
 await a.account.unlock({passphrase:actors[0].password});assert.deepEqual(await a.invite.policy(scopeId),saved);
 await remote.restart();assert.deepEqual(await a.invite.policy(scopeId),saved);
 report.stage='public withdrawal interruption and durable retry';
 const published=await a.community.create({requestId:newRequestId(),name:'Public policy',description:'Policy interruption proof',visibility:'public'});
 const publicState=await a.invite.policy(published.scopeId);assert.equal(publicState.listed,true);assert.equal(publicState.listingRevision,'1');
 const disable={requestId:newRequestId(),scopeId:published.scopeId,revision:Number(publicState.revision),withdrawListingRevision:Number(publicState.listingRevision),change:{...change,enabled:false}};
 interruptPolicy=true;await assert.rejects(a.invite.change(disable));assert.equal(interrupted,true);
 const partial=await a.invite.policy(published.scopeId);assert.equal(partial.listed,false);assert.equal(partial.policy.enabled,true);assert.equal(partial.revision,publicState.revision);
 await actors[0].session.stop();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
 await remote.restart();
 const completed=await a.invite.change(disable);const final=await a.invite.policy(published.scopeId);assert.equal(final.listed,false);assert.equal(final.policy.enabled,false);assert.equal(final.listingRevision,'2');assert.equal(BigInt(final.revision),BigInt(publicState.revision)+1n);
 assert.deepEqual(await a.invite.change(disable),completed);assert.deepEqual(await a.invite.policy(published.scopeId),final);
 assert.equal((await a.community.get(published.scopeId)).visibility,'private');
 report.status='PASS';report.checks=['Explicit unconfigured policy','Saved policy and current central revision','Exact signed mutation retry','Stale mutation denied without state change','Ordinary member and outsider denied','Locked account denied','Host and server restart persistence','Public listing withdrawn before interrupted policy send','Host/server restart resumes exact protected requests','No duplicate listing or policy revision on retry'];
});
