import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,copyFile,mkdir} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import path from 'node:path';
import {newRequestId} from '@pulchra/standard-library';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('bounded ordinary host startup concurrency through installed SDK',{timeout:150000},async t=>{
 const authReadRace=process.env.PULCHRA_AUTH_READ_RACE==='1';
 const dir=await testDirectory(t,'fe-host-concurrency-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_CONCURRENCY_DEPENDENCIES??'../pulchra-host-v2/test-results/profile-bootstrap/artifacts.json','utf8'));
 const candidate=process.env.PULCHRA_CONCURRENCY_HOST;
 assert.ok(candidate,'An independently guarded candidate executable is required');
 const frozen=path.resolve(process.env.PULCHRA_CONCURRENCY_ARTIFACT_DIR??'../pulchra-host-v2/test-results/concurrency');await mkdir(frozen,{recursive:true});
 const binary=path.join(frozen,'pulchra-host-v2.exe');
 const digest=data=>createHash('sha256').update(data).digest('hex');
 const candidateHash=digest(await readFile(candidate));
 let existing;try{existing=digest(await readFile(binary));}catch(e){if(e.code!=='ENOENT')throw e;}
 if(existing!==candidateHash)await copyFile(candidate,binary);
 artifacts.host={path:binary,sha256:createHash('sha256').update(await readFile(binary)).digest('hex')};
 await writeFile(path.join(frozen,'artifacts.json'),JSON.stringify({artifacts},null,2));
 const report={status:'FAIL',artifacts,scope:'Installed SDK API concurrency, overload, queued cancellation and lock checks; no OS resource peak, deterministic wait-timeout or full product qualification.'};
 let session,created=false;const password='Concurrency!9-'+randomBytes(12).toString('hex');
 onCleanup(t,async attempt=>{
  if(session){if(created)await attempt(async()=>{await session.client.account.unlock({passphrase:password});await session.client.account.remove();});await attempt(()=>session.stop());}
  await attempt(()=>writeFile('test-results/'+(authReadRace?'fe-auth-read-race':'fe-host-concurrency')+'.json',JSON.stringify(report,null,2)+'\n'));
 });
 const remote=await centralServer(t,artifacts.server);
 const config=path.join(dir,'host.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'host'),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
 session=await startCentralHost({binary,sha256:artifacts.host.sha256,config});const a=session.client;
 if(authReadRace){
  report.rounds=[];
  for(let round=0;round<16;round++){
   const outcomes=await Promise.allSettled([...Array.from({length:8},()=>a.account.session()),a.account.create({username:'auth_race',passphrase:password})]);
   const result=outcomes.at(-1);created=result.status==='fulfilled';
   report.rounds.push({auth:result.status,status:result.reason?.status,reads:outcomes.slice(0,-1).map(row=>row.status)});
   assert.equal(result.status,'fulfilled','One password operation must tolerate ordinary concurrent status reads');
   await a.account.remove();created=false;
  }
  report.status='PASS';report.checks=['16 rounds: one create amid eight ordinary account status reads'];return;
 }
 for(let round=0;round<16;round++){
  const results=await Promise.allSettled([a.account.session(),a.account.prepare()]);
  assert.equal(results[1].status,'fulfilled','Renderer preparation must wait for a simultaneous ordinary read');
 }
 report.preparationRounds=16;
 await a.account.create({username:'concurrent_owner',passphrase:password});created=true;await a.server.enroll();
 const timings=[];
 for(let round=0;round<8;round++){
  const start=performance.now();
  const results=await Promise.all([a.account.session(),a.community.list(),a.invite.outgoing({limit:4}),a.account.profile()]);
  assert.equal(results[3].phase,'unpublished');assert.equal(results[3].username,'concurrent_owner');timings.push(performance.now()-start);
 }
 report.startupRounds=8;report.startupMilliseconds=timings;
 await a.account.lock();await assert.rejects(a.account.profile());
 const attempts=await Promise.allSettled(Array.from({length:8},()=>a.account.unlock({passphrase:password})));
 report.concurrentUnlocks=attempts.map(v=>v.status);
 assert.equal(attempts.filter(v=>v.status==='fulfilled').length,1,'Only one simultaneous password attempt is admitted');
 assert.equal((await a.account.profile()).username,'concurrent_owner');
 const realFetch=globalThis.fetch;
 try{globalThis.fetch=(url,init)=>{const headers=new Headers(init.headers);headers.set('Authorization','Bearer '+'0'.repeat(64));return realFetch(url,{...init,headers});};await assert.rejects(a.account.profile(),e=>e.status===401||e.status===403);}finally{globalThis.fetch=realFetch;}
 for(let i=0;i<8;i++)await a.community.create({requestId:newRequestId(),name:'Concurrency '+i,visibility:'private'});
 const burstStart=performance.now();
 const burst=await Promise.allSettled(Array.from({length:128},()=>a.community.list()));
 report.burst={total:burst.length,success:burst.filter(v=>v.status==='fulfilled').length,rejected:burst.filter(v=>v.status==='rejected').length,milliseconds:performance.now()-burstStart};
 assert.ok(report.burst.success>0);assert.ok(report.burst.rejected>0,'Above-limit workload must demonstrate overload');
 for(const result of burst)if(result.status==='rejected')assert.equal(result.reason.status,503);
 assert.ok(report.burst.milliseconds<10000,'Bounded workload completes within ten seconds');
 assert.equal((await a.account.profile()).username,'concurrent_owner');
 const policy=await a.notification.policy();
 await a.account.lock();
 const unlocking=a.account.unlock({passphrase:password});
 await new Promise(resolve=>setTimeout(resolve,50));
 const abort=new AbortController();
 const cancelled=a.notification.setPolicy({...policy,enabled:!policy.enabled},{signal:abort.signal});
 const cancelledResult=assert.rejects(cancelled,e=>abort.signal.aborted&&e.code==='transport'&&e.uncertain===true&&e.status===undefined);
 await new Promise(resolve=>setTimeout(resolve,30));abort.abort();
 await cancelledResult;await unlocking;
 assert.deepEqual(await a.notification.policy(),policy,'Aborted queued mutation must not commit');
 report.cancelledQueuedMutation=true;
 await a.account.lock();
 const unlockingAgain=a.account.unlock({passphrase:password});
 const authOutcome=Promise.allSettled([unlockingAgain]);
 await new Promise(resolve=>setTimeout(resolve,50));
 const queued=Promise.allSettled(Array.from({length:8},()=>a.notification.setPolicy({...policy,enabled:!policy.enabled})));
 await a.account.lock();await authOutcome;
 assert.ok((await queued).every(v=>v.status==='rejected'),'Lock fences queued writes');
 await a.account.unlock({passphrase:password});assert.deepEqual(await a.notification.policy(),policy);
 report.lockFencedQueuedMutations=true;
 await a.account.remove();created=false;
 await a.account.create({username:'replacement_owner',passphrase:password});created=true;
 assert.equal((await a.account.profile()).username,'replacement_owner');
 assert.deepEqual(await a.notification.policy(),policy,'Replacement account has default policy, no old queued mutation');
 report.accountReplacement=true;
 report.status='PASS';report.checks=['Eight rounds of overlapping startup reads','Locked-account and wrong-token denial','One admitted concurrent password unlock','128-read explicit overload and recovery','Aborted queued mutation does not commit','Lock invalidates eight queued mutations','Fresh replacement account retains default policy'];
});
