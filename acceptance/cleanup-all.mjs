import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
test('all-channel cleanup retains fixed boundaries',{timeout:150000},async t=>{
 const dir=await testDirectory(t,'fe-cleanup-all-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/cleanup-all/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile('vendor/pulchra-standard-library-0.2.63.tgz')).digest('hex'),checks:[]};let host;
 const remote=await centralServer(t,artifacts.server);
 onCleanup(t,async attempt=>{await attempt(async()=>{if(host)await host.client.account.remove();});await attempt(()=>host?.stop());await attempt(()=>writeFile('test-results/fe-cleanup-all.json',JSON.stringify(report,null,2)+'\n'));});
 const config=path.join(dir,'host.json'),password='AllChannels!9-'+randomUUID();await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,'vault'),allow_loopback_server_http:true,default_server_url:remote.origin}));
 const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config};host=await startCentralHost(launch);let client=host.client;
 await client.account.create({username:'cleanup_all',passphrase:password});await client.server.enroll();
 const {scopeId:root}=await client.community.create({requestId:newRequestId(),name:'All channels',visibility:'private'});
 const {scopeId:other}=await client.community.create({requestId:newRequestId(),name:'Unrelated',visibility:'private'});
 const makeChannel=async(name,privateChannel=false)=>(await client.channel.create({requestId:newRequestId(),parentScopeId:root,parentRevision:1,name,private:privateChannel})).scopeId;
 const a=await makeChannel('A'),b=await makeChannel('B',true);
 async function sync(scopeId){for(let i=0;i<32;i++){if((await client.message.sync(scopeId)).hasMore===false)return;}throw Error('Sync bound exceeded');}
 async function send(scopeId,text){await sync(scopeId);await client.message.send({requestId:newRequestId(),scopeId,text});await sync(scopeId);}
 for(const scope of [root,a,b,other])await send(scope,'Before snapshot');
 const input={requestId:newRequestId(),communityId:root,scopeId:root,expectedRevision:1,kinds:1,olderThanDays:null,allChannels:true};
 const selected=await client.cleanup.prepare(input);assert.deepEqual(new Set(selected.scopes.map(s=>s.scopeId)),new Set([root,a,b]));
 for(const scope of [root,a,b])await send(scope,'After snapshot');
 const later=await makeChannel('Created later');await send(later,'New channel stays');
 await client.account.lock();await host.stop();await remote.restart();host=await startCentralHost(launch);client=host.client;await client.account.unlock({passphrase:password});
 assert.deepEqual((await client.cleanup.prepare(input)).scopes,selected.scopes);
 await assert.rejects(client.cleanup.prepare({...input,allChannels:false}),e=>e.status===403);
 await client.cleanup.submit({requestId:input.requestId});
 async function done(requestId){for(let i=0;i<150;i++){const view=await client.cleanup.read({requestId});assert.notEqual(view.phase,'failed',JSON.stringify(view));if(view.phase==='complete')return view;await delay(100);}throw Error('Background completion deadline');}
 const complete=await done(input.requestId);assert.equal(complete.executed,3);assert.equal(complete.messages,3);
 for(const scope of [root,a,b]){await sync(scope);assert.deepEqual((await client.message.read(scope)).messages.map(m=>m.text),['After snapshot']);}
 assert.equal((await client.message.read(other)).messages[0].text,'Before snapshot');assert.equal((await client.message.read(later)).messages[0].text,'New channel stays');
 const single={...input,requestId:newRequestId(),scopeId:a,allChannels:false};await client.cleanup.prepare(single);await client.cleanup.submit({requestId:single.requestId});assert.equal((await done(single.requestId)).executed,1);await sync(a);assert.equal((await client.message.read(a)).messages.length,0);assert.equal((await client.message.read(b)).messages.length,1);
 report.checks.push('One all-channel job captures root/public/private authorized channel heads and preserves them across restart/exact prepare retry; changed selection denied; later messages, new channel and unrelated community survive; single-channel job removes only its own remaining message');report.status='PASS';
});
