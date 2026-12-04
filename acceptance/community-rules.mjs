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
test('encrypted rules publication and acceptance through packed SDK and actual hosts',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-community-rules-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_RULES_ARTIFACTS??'../pulchra-host-v2/test-results/community-rules/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.24.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer API acceptance only; rendered message-board and offline gate remain pending.'};
 const secret='Private rules '+randomUUID();let plaintextSeen=false;
 const remote=await centralServer(t,artifacts.server,{fault:({body})=>{if(body?.includes(Buffer.from(secret)))plaintextSeen=true;}});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile(process.env.PULCHRA_FE_RULES_CACHE==='1'?'test-results/fe-community-rules-cache.json':process.env.PULCHRA_FE_RULES_SIZE==='1'?'test-results/fe-community-rules-size.json':process.env.PULCHRA_FE_RULES_GATE==='1'?'test-results/fe-community-rules-gate.json':'test-results/fe-community-rules.json',JSON.stringify(report,null,2)+'\n'));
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
 report.stage='verified unpublished state';
 assert.deepEqual(await a.rules.read(scopeId),{scopeId,revision:null,enabled:false,markdown:'',accepted:true,canManage:true,communityRevision:'1',publishedAtUnixMs:null});
 await assert.rejects(c.rules.read(scopeId),e=>e.status===403);
 const request={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId},offer=await b.prekey.publish(request);
 await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:offer.prekeyId});
 await b.community.join({scopeId,prekeyRequestId:request.requestId});
 if(process.env.PULCHRA_FE_RULES_SIZE==='1'){
  report.stage='maximum 16384-byte multiline publication must decrypt';
  const markdown=secret+'\n'.repeat(16384-Buffer.byteLength(secret));
  assert.equal(Buffer.byteLength(markdown),16384);
  const input={requestId:newRequestId(),scopeId,revision:2,change:{kind:'publish',enabled:true,markdown}};
  const receipt=await a.rules.change(input);assert.equal(receipt.revision,'3');
  assert.equal((await b.rules.read(scopeId)).markdown,markdown);
  report.status='PASS';report.checks=['Exact maximum multiline input publishes and decrypts through real host'];return;
 }
 if(process.env.PULCHRA_FE_RULES_CACHE==='1'){await a.message.send({requestId:newRequestId(),scopeId,text:'Cached before rules'});await b.message.sync(scopeId);assert.equal((await b.message.read(scopeId)).messages[0].text,'Cached before rules');}
 report.stage='publication authorization and encrypted verification';
 const publish={requestId:newRequestId(),scopeId,revision:2,change:{kind:'publish',enabled:true,markdown:secret}};
 await assert.rejects(b.rules.change({...publish,requestId:newRequestId()}),e=>e.status===403);
 const receipt=await a.rules.change(publish);assert.equal(receipt.revision,'3');assert.deepEqual(await a.rules.change(publish),receipt);
 await assert.rejects(a.rules.change({...publish,change:{...publish.change,markdown:'Changed retry'}}),e=>e.status===403);
 const own=await a.rules.read(scopeId),member=await b.rules.read(scopeId);
 assert.equal(own.markdown,secret);assert.equal(member.markdown,secret);assert.equal(member.enabled,true);assert.equal(member.accepted,false);assert.equal(member.canManage,false);assert.equal(own.communityRevision,'3');assert.equal(member.revision,own.revision);assert.ok(member.publishedAtUnixMs>0);
 if(process.env.PULCHRA_FE_RULES_CACHE==='1'){
  report.stage='unaccepted member cached plaintext read must be denied';
  await assert.rejects(b.message.read(scopeId),e=>e.status===403);
  await assert.rejects(b.message.page({scopeId,after:'0'}),e=>e.status===403);
  await assert.rejects(b.message.search({scopeId,query:'Cached',after:0}),e=>e.status===403);
  const accept={requestId:newRequestId(),scopeId,revision:3,change:{kind:'accept',publicationRevision:member.revision}};
  await b.rules.change(accept);assert.equal((await b.rules.read(scopeId)).accepted,true);
  assert.equal((await b.message.read(scopeId)).messages[0].text,'Cached before rules');
  assert.equal((await b.message.page({scopeId,after:'0'})).messages[0].text,'Cached before rules');
  assert.equal((await b.message.search({scopeId,query:'Cached',after:0})).items[0].text,'Cached before rules');
  await actors[1].session.stop();await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;
  await b.account.unlock({passphrase:actors[1].password});assert.equal((await b.message.read(scopeId)).messages[0].text,'Cached before rules');
  await a.rules.change({requestId:newRequestId(),scopeId,revision:3,change:{kind:'publish',enabled:true,markdown:secret+' revised'}});
  assert.equal((await b.rules.read(scopeId)).accepted,false);
  await assert.rejects(b.message.read(scopeId),e=>e.status===403);
  await a.rules.change({requestId:newRequestId(),scopeId,revision:4,change:{kind:'publish',enabled:false,markdown:''}});
  assert.equal((await b.rules.read(scopeId)).enabled,false);
  assert.equal((await b.message.read(scopeId)).messages[0].text,'Cached before rules');
  report.status='PASS';report.checks=['Known unaccepted rules deny cached read/page/search','Verified signed acceptance enables all three','Acceptance survives host/server restart','Republish denies cached content again','Disabled rules restore cached reads'];report.limits='Cached message read/page/search only; other boundaries pending';return;
 }
 if(process.env.PULCHRA_FE_RULES_GATE==='1'){
  report.stage='unaccepted member send must be denied';
  await assert.rejects(b.message.send({requestId:newRequestId(),scopeId,text:'Must not publish before accepting rules'}),e=>e.status===403);
  const acceptance={requestId:newRequestId(),scopeId,revision:3,change:{kind:'accept',publicationRevision:member.revision}};
  await b.rules.change(acceptance);await b.rules.read(scopeId);
  assert.equal((await b.message.send({requestId:newRequestId(),scopeId,text:'Accepted rules allow the normal send'})).status,'accepted');
  await a.rules.change({requestId:newRequestId(),scopeId,revision:3,change:{kind:'publish',enabled:true,markdown:secret+' fresh'}});
  await b.rules.read(scopeId);
  await assert.rejects(b.message.send({requestId:newRequestId(),scopeId,text:'New rules require acceptance again'}),e=>e.status===403);
  report.status='PASS';report.limits='Current human text-send gate only; local cached content, blobs, calls, anonymous/bot cases and rendered gate pending';return;
 }
 report.stage='exact acceptance, republish and stale acceptance denial';
 const accept={requestId:newRequestId(),scopeId,revision:3,change:{kind:'accept',publicationRevision:member.revision}};
 const accepted=await b.rules.change(accept);assert.equal(accepted.revision,'3');assert.deepEqual(await b.rules.change(accept),accepted);
 assert.equal((await b.rules.read(scopeId)).accepted,true);assert.equal((await a.rules.read(scopeId)).accepted,false);
 await a.rules.change({requestId:newRequestId(),scopeId,revision:3,change:{kind:'publish',enabled:true,markdown:secret+' updated'}});
 const updated=await b.rules.read(scopeId);assert.equal(updated.accepted,false);assert.notEqual(updated.revision,member.revision);
 await assert.rejects(b.rules.change({...accept,requestId:newRequestId(),revision:4}),e=>e.status===403);
 report.stage='restart, disabled publication, bounds and account lock';
 await actors[1].session.stop();await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;
 await assert.rejects(b.rules.read(scopeId),e=>e.status===403);await b.account.unlock({passphrase:actors[1].password});assert.equal((await b.rules.read(scopeId)).markdown,secret+' updated');
 await a.rules.change({requestId:newRequestId(),scopeId,revision:4,change:{kind:'publish',enabled:false,markdown:''}});
 assert.equal((await b.rules.read(scopeId)).enabled,false);assert.equal((await b.rules.read(scopeId)).accepted,true);
 for(const markdown of ['', 'x'.repeat(16385)])await assert.rejects(a.rules.change({requestId:newRequestId(),scopeId,revision:5,change:{kind:'publish',enabled:true,markdown}}),e=>e.status===403);
 assert.equal(plaintextSeen,false);
 report.checks=['Authenticated unpublished state after verified sync','Owner publication, member/outsider denial','Host-signed encrypted rules decrypted by legitimate admitted member','Immutable publication retry','Acceptance identity isolation, exact retry and new-revision invalidation','Host/server restart persistence, disabled rules and text bounds','Plaintext marker absent from central transport'];
 report.limits='Rules publication/read/acceptance API only. Content/call acceptance enforcement and rendered gate remain pending.';report.status='PASS';
});
