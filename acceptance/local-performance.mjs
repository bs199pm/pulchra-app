import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';

import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startAccountHost} from '@pulchra/standard-library';

// A real isolated release host, without remote peers. Report each operation
// separately; a large number of cheap reads must not hide expensive operations.
test('sampled local host read operations have p99 below 100 ms',{timeout:240000},async t=>{
  const root=await testDirectory(t, 'performance-');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  let host;
  const timings=new Map();
  const measure=async(name,work)=>{const start=performance.now();try{return await work();}finally{
    const values=timings.get(name)??[];values.push(performance.now()-start);timings.set(name,values);
  }};
  onCleanup(t, async attempt => {
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(service));
  });
  host=await startAccountHost({consent:true},{dataRoot:path.join(root,'account'),credentialService:service,
    listenerPort:58891,signal:t.signal,binary:process.env.PULCHRA_TEST_HOST,log:()=>{}});
  await measure('account.enroll',()=>host.request('account.enroll',{username:'PerformanceAcceptance',
    passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,enable_mfa:false,enable_windows_hello:false,focus_pin:null}));
  await measure('community.create',()=>host.request('community.create',{display_name:'Performance acceptance'}));
  const session=await host.connectCommunity();
  const query=async query=>{
    const response=await session.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query}}}});
    assert.equal(response.message.kind,'query_result');return response.message.args.value.args.value;
  };
  const page={cursor:null,limit:100};
  const channels=await query({kind:'channels',args:{page}});
  const channel_id=channels.rows.find(row=>!row.internal).channel_id;
  const samples=Number(process.env.PULCHRA_PERF_SAMPLES??200);
  assert(Number.isSafeInteger(samples)&&samples>=10&&samples<=1000);
  for(let i=0;i<samples;i++){
    for(const kind of ['unread_state','posts','channel_members','pins','reactions']){
      await measure(kind,()=>query({kind,args:kind==='unread_state'?{channel_id}:{channel_id,page}}));
    }
    await measure('account.events',()=>host.request('account.events'));
    await measure('network.status',()=>host.request('network.status'));
  }
  const report=[...timings].map(([operation,values])=>{
    values.sort((a,b)=>a-b);return {operation,samples:values.length,p50_ms:values[Math.ceil(values.length*.5)-1],
      p99_ms:values[Math.ceil(values.length*.99)-1],max_ms:values.at(-1)};
  });
  await mkdir('test-results',{recursive:true});
  await writeFile('test-results/local-performance.json',JSON.stringify({scope:'isolated local release host; no remote peers; request wall time',report},null,2));
  for(const row of report)t.diagnostic(JSON.stringify(row));
  const failures=report.filter(row=>row.samples>=100&&row.p99_ms>=100);
  assert.equal(failures.length,0,`p99 >=100 ms: ${failures.map(row=>row.operation).join(', ')}`);
  if(samples<100)t.diagnostic('Diagnostic sample only; fewer than 100 observations do not establish p99 acceptance.');
});
