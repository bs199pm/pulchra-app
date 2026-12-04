import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitFor(predicate,label){for(let i=0;i<200;i++){if(predicate())return;await delay(50);}throw Error(label);}
test('host owns submitted cleanup across disconnect and restart',{timeout:120000},async t=>{
 const dir=await testDirectory(t,'fe-cleanup-background-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/cleanup-background/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile('vendor/pulchra-standard-library-0.2.62.tgz')).digest('hex'),checks:[]};let host;
 let armed=false,dropped=false,hold=false,held=false,release;const receipts=new Set();
 const remote=await centralServer(t,artifacts.server,{fault:async({direction,path,status,body})=>{
  if(direction!=='response'||path!=='/v1/operations'||status!==201||!armed)return;
  receipts.add(createHash('sha256').update(body).digest('hex'));
  if(hold){hold=false;held=true;await new Promise(resolve=>{release=resolve;});}
  if(!dropped){dropped=true;return null;}
 }});
 onCleanup(t,async attempt=>{release?.();await attempt(async()=>{if(host)await host.client.account.remove();});await attempt(()=>host?.stop());await attempt(()=>writeFile('test-results/fe-cleanup-background.json',JSON.stringify(report,null,2)+'\n'));});
 const config=path.join(dir,'host.json'),password='Background!9-'+randomUUID();await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,'vault'),allow_loopback_server_http:true,default_server_url:remote.origin}));
 const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config};host=await startCentralHost(launch);let client=host.client;
 await client.account.create({username:'cleanup_background',passphrase:password});await client.server.enroll();
 const {scopeId}=await client.community.create({requestId:newRequestId(),name:'Background',visibility:'private'});
 async function sync(){for(let i=0;i<32;i++){if((await client.message.sync(scopeId)).hasMore===false)return;}throw Error('Sync bound exceeded');}
 await sync();for(const text of ['First selected','Second selected'])await client.message.send({requestId:newRequestId(),scopeId,text});await sync();
 const input=()=>({requestId:newRequestId(),communityId:scopeId,scopeId,expectedRevision:1,kinds:1,olderThanDays:null});
 const cancelled=input();await client.cleanup.prepare(cancelled);assert.equal((await client.cleanup.cancel({requestId:cancelled.requestId})).phase,'cancelled');
 for(const method of ['submit','execute','select'])await assert.rejects(client.cleanup[method]({requestId:cancelled.requestId}),e=>e.status===403);
 const request=input();await client.cleanup.prepare(request);armed=true;await client.cleanup.submit({requestId:request.requestId});client.disconnect();
 await waitFor(()=>dropped,'Disconnected host did not execute cleanup');assert.equal(receipts.size,1);
 await host.stop();await remote.restart();host=await startCentralHost(launch);client=host.client;
 await assert.rejects(client.cleanup.read({requestId:request.requestId}),e=>e.status===403);
 await client.account.unlock({passphrase:password});
 let complete;for(let i=0;i<100;i++){complete=await client.cleanup.read({requestId:request.requestId});if(complete.phase==='complete')break;assert.notEqual(complete.phase,'failed');await delay(100);}
 assert.equal(complete.phase,'complete');assert.equal(complete.executed,2);assert.equal(receipts.size,2);
 await sync();assert.equal((await client.message.read(scopeId)).messages.length,0);
 report.checks.push('Prepared cancellation rejects selection/submission/execution; submitted job selects and deletes with SDK disconnected; lost committed receipt plus host/server restart resumes after unlock with exactly two distinct server receipts');
 armed=false;for(const text of ['Cancellation target one','Cancellation target two'])await client.message.send({requestId:newRequestId(),scopeId,text});await sync();
 const active=input();await client.cleanup.prepare(active);hold=true;armed=true;await client.cleanup.submit({requestId:active.requestId});await waitFor(()=>held,'No active cleanup mutation');
 const cancellation=client.cleanup.cancel({requestId:active.requestId});await delay(100);release();
 const stopped=await cancellation;assert.equal(stopped.phase,'cancelled');assert.equal(stopped.executed,1);
 await sync();assert.equal((await client.message.read(scopeId)).messages.length,1);
 await assert.rejects(client.cleanup.execute({requestId:active.requestId}),e=>e.status===403);
 report.checks.push('Cancellation waits for the in-flight committed action, records one completed mutation and prevents the remaining action; retained message still decrypts');report.status='PASS';
});
