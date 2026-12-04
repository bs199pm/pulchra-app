import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';
test('protected cleanup selection through installed SDK',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-cleanup-selection-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_CLEANUP_ARTIFACTS??'../pulchra-host-v2/test-results/cleanup-selection-candidate/artifacts.json','utf8'));
 const baseline=JSON.parse(await readFile('../pulchra-host-v2/test-results/departure-cleanup-normal/artifacts.json','utf8')).artifacts.server;
 const report={status:'FAIL',artifacts,baseline,sdkSha256:createHash('sha256').update(await readFile(process.env.PULCHRA_CLEANUP_SDK??'vendor/pulchra-standard-library-0.2.60.tgz')).digest('hex'),checks:[]};let host;
 let dropReceipt=false,dropped=0;
 const remote=await centralServer(t,baseline,{fault:process.env.PULCHRA_CLEANUP_DROP==='1'?({direction,path,status})=>{
  if(dropReceipt&&direction==='response'&&path==='/v1/operations'&&status===201){dropReceipt=false;dropped++;return null;}
 }:undefined});
 onCleanup(t,async attempt=>{await attempt(async()=>{if(host)await host.client.account.remove();});await attempt(()=>host?.stop());await attempt(()=>writeFile('test-results/fe-cleanup-selection.json',JSON.stringify(report,null,2)+'\n'));});
 const config=path.join(dir,'host.json'),password='Select!9-'+randomUUID();await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,'vault'),allow_loopback_server_http:true,default_server_url:remote.origin}));
 const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config};host=await startCentralHost(launch);let client=host.client;
 await client.account.create({username:'cleanup_selection',passphrase:password});await client.server.enroll();
 const {scopeId}=await client.community.create({requestId:newRequestId(),name:'Selection',visibility:'private'});
 async function sync(){for(let i=0;i<32;i++){if((await client.message.sync(scopeId)).hasMore===false)return;}throw Error('Sync bound exceeded');}
 await sync();await client.message.send({requestId:newRequestId(),scopeId,text:'Unknown legacy age'});await sync();
 await remote.upgrade(artifacts.server);
 const files=[];
 for(const [filename,mimeType,contentBase64] of [['tiny.png','image/png','iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7NsAAAAASUVORK5CYII='],['note.txt','text/plain',Buffer.from('Private selection content').toString('base64')]]){
  const file=await client.file.create({requestId:newRequestId(),scopeId,filename,mimeType,contentBase64});files.push(file.fileId);
  for(let i=0;i<4;i++){if((await client.file.upload(file.fileId)).availableRemotely)break;assert.ok(i<3);}
 }
 await client.message.send({requestId:newRequestId(),scopeId,text:'Selected attachment message',attachments:files});await client.message.send({requestId:newRequestId(),scopeId,text:'Selected plain message'});await sync();
 const target=(await client.message.read(scopeId)).messages.find(row=>row.text==='Selected attachment message');
 await client.message.react({requestId:newRequestId(),scopeId,operationId:target.operationId,revision:0,active:true,reaction:'selected-reaction'});await sync();
 const expectedRevision=Number((await client.roles.list(scopeId)).revision);
 const input=kinds=>({requestId:newRequestId(),communityId:scopeId,scopeId,expectedRevision,kinds,olderThanDays:null});
 async function finish(request,view){for(let i=0;i<128;i++){if(view.phase==='ready')return view;const next=await client.cleanup.select({requestId:request.requestId});assert.ok(next.scanned-view.scanned<=2);view=next;}throw Error('Selection work exceeded bound');}
 const request=input(15);let view=await client.cleanup.prepare(request);const through=view.through;
 await client.message.send({requestId:newRequestId(),scopeId,text:'Newer than confirmed snapshot'});await sync();
 view=await client.cleanup.select({requestId:request.requestId});
 await client.account.lock();await host.stop();host=await startCentralHost(launch);client=host.client;await client.account.unlock({passphrase:password});
 assert.deepEqual(await client.cleanup.read({requestId:request.requestId}),view);
 assert.deepEqual(await client.cleanup.prepare(request),view);
 await assert.rejects(client.cleanup.prepare({...request,kinds:2}),e=>e.status===403);
 view=await finish(request,view);assert.equal(view.through,through);assert.equal(view.messages,3);assert.equal(view.files,2);assert.equal(view.reactions,0);
 report.checks.push('Confirmed head and protected selection cursor survive lock/restart; exact prepare retry stable; changed retry denied; later message excluded; message cascade includes attachments and suppresses redundant reaction actions');
 let reactionRequest;
 for(const [kinds,messages,fileCount,reactions] of [[1,4,2,0],[2,0,1,0],[8,0,1,0],[4,0,0,1]]){
  const request=input(kinds),view=await finish(request,await client.cleanup.prepare(request));assert.equal(view.messages,messages);assert.equal(view.files,fileCount);assert.equal(view.reactions,reactions);
  if(kinds===4)reactionRequest=request;
 }
 const aged={...input(15),olderThanDays:1},old=await finish(aged,await client.cleanup.prepare(aged));assert.equal(old.messages+old.files+old.reactions,0);assert.equal(old.unknownAgeSkipped,1);
 const visible=JSON.stringify(old);assert.equal(visible.includes('Private selection content'),false);for(const file of files)assert.equal(visible.includes(file),false);
 assert.equal((await client.message.read(scopeId)).messages.length,4);
 report.checks.push('Image/other file classification and reaction selection occur in host; independent current ages excluded by day filter; unknown age explicitly counted/skipped; selection does not execute deletion or export private action payloads');
 if(process.env.PULCHRA_CLEANUP_EXECUTE==='1'){
  const reactionDone=await client.cleanup.execute({requestId:reactionRequest.requestId});assert.equal(reactionDone.phase,'complete');assert.equal(reactionDone.executed,1);
  const unready=input(1);await client.cleanup.prepare(unready);
  await assert.rejects(client.cleanup.execute({requestId:unready.requestId}),e=>e.status===403);
  await assert.rejects(client.cleanup.execute({requestId:request.requestId},{signal:AbortSignal.abort()}));
  assert.equal((await client.cleanup.read({requestId:request.requestId})).executed,0);
  if(process.env.PULCHRA_CLEANUP_DROP==='1'){
   dropReceipt=true;await assert.rejects(client.cleanup.execute({requestId:request.requestId}));assert.equal(dropped,1);
   view=await client.cleanup.read({requestId:request.requestId});assert.equal(view.executed,0);assert.equal(view.phase,'executing');
  }else{view=await client.cleanup.execute({requestId:request.requestId});assert.equal(view.executed,1);assert.equal(view.phase,'executing');}
  await client.account.lock();await assert.rejects(client.cleanup.execute({requestId:request.requestId}),e=>e.status===403);
  await host.stop();await remote.restart();host=await startCentralHost(launch);client=host.client;await client.account.unlock({passphrase:password});
  assert.deepEqual(await client.cleanup.read({requestId:request.requestId}),view);
  for(let i=0;i<8&&view.phase!=='complete';i++){const next=await client.cleanup.execute({requestId:request.requestId});assert.equal(next.executed,view.executed+1);view=next;}
  assert.equal(view.phase,'complete');assert.equal(view.executed,5);
  assert.deepEqual(await client.cleanup.execute({requestId:request.requestId}),view);
  await sync();assert.deepEqual((await client.message.read(scopeId)).messages.map(m=>m.text),['Newer than confirmed snapshot']);
  for(const file of files)await assert.rejects(client.file.content(file),e=>e.status===403);
  report.checks.push('Real execution consumes five saved actions through production mutation handlers; unready/locked/pre-aborted calls denied; completed action count survives host/server restart; completed retry stable; selected messages and attachments removed while post-snapshot message remains');
  if(dropped)report.checks.push('Server committed first file cleanup but its receipt was deliberately dropped; protected cursor stayed at zero; host/server restart and exact retry finished without a second mutation identity');
 }
 report.status='PASS';
});
