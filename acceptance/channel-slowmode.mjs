import test from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('central channel slowmode through installed SDK',{timeout:process.env.PULCHRA_FE_LARGE_MIB==='100'?900000:180000},async t=>{
 const dir=await testDirectory(t,'fe-cleanup-authorization-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/channel-icons/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(JSON.parse(await readFile('package.json','utf8')).dependencies['@pulchra/standard-library'].replace(/^file:/,''))).digest('hex'),checks:[]};
 let holdRead=false,replayRead=false,oldRead,releaseRead,readHeld;let heldReadStarted=new Promise(resolve=>{readHeld=resolve;});
 if(process.env.PULCHRA_FE_LARGE_MIB==='100'){
  const originalFetch=globalThis.fetch;report.localTransferBudget={requestBytes:2*1024*1024,responseBytes:2*1024*1024,maxRequestBytes:0,maxResponseBytes:0};
  globalThis.fetch=async(...args)=>{
   const route=new URL(args[0] instanceof Request?args[0].url:String(args[0])).pathname;
   const localFile=route.startsWith('/v1/files');
   if(localFile&&typeof args[1]?.body==='string'){const size=Buffer.byteLength(args[1].body);report.localTransferBudget.maxRequestBytes=Math.max(report.localTransferBudget.maxRequestBytes,size);assert.ok(size<=report.localTransferBudget.requestBytes);}
   const response=await originalFetch(...args);
   if(localFile){const size=Number(response.headers.get('content-length')??0);report.localTransferBudget.maxResponseBytes=Math.max(report.localTransferBudget.maxResponseBytes,size);assert.ok(size<=report.localTransferBudget.responseBytes);}
   return response;
  };
  t.after(()=>{globalThis.fetch=originalFetch;});
 }
 let blobFault=null;let blobFaultHits=0;
 let corruptCapabilities=false,corrupt=false,corruptGenesis=false,genesisTampered=false;const actors=[];
 const initialServer=process.env.PULCHRA_FE_SERVER_UPGRADE==='1'?JSON.parse(await readFile('../pulchra-host-v2/test-results/file-staging-release/artifacts.json','utf8')).artifacts.server:artifacts.server;
 const remote=await centralServer(t,initialServer,{...(process.env.PULCHRA_FE_LARGE_MIB==='100'?{blobQuotaBytes:256*1024*1024}:{}),fault:async({direction,path,status,body})=>{
  if(blobFault&&direction==='response'&&status===200&&/^\/v1\/blobs\/blob_[^/]+\/chunks\/\d+$/.test(path)){const changed=Buffer.from(body);assert.ok(changed.length>1);blobFaultHits++;if(blobFault==='partial')return changed.subarray(0,changed.length-1);changed[0]^=1;return changed;}
  if(direction==='response'&&status>=400)report.lastServerDenial={path,status};
  if(replayRead&&direction==='response'&&path.endsWith('/read-state')&&status===200){replayRead=false;return oldRead;}
  if(holdRead&&direction==='response'&&path.endsWith('/read-state')&&status===200){oldRead=Buffer.from(body);holdRead=false;readHeld();await new Promise(resolve=>{releaseRead=resolve;setTimeout(resolve,5000).unref();});}
  if(corruptCapabilities&&direction==='response'&&path==='/v1/capabilities'&&status===200){const value=JSON.parse(body);value.networkId='02'.repeat(32);return Buffer.from(JSON.stringify(value));}
  if(corruptGenesis&&direction==='response'&&path.includes('/events?')&&status===200){const value=JSON.parse(body);const genesis=value.events?.find(event=>event.sequence==='1');if(genesis){const signature=Buffer.from(genesis.ed25519,'base64');signature[0]^=1;genesis.ed25519=signature.toString('base64');genesisTampered=true;return Buffer.from(JSON.stringify(value));}}

  if(corrupt&&direction==='response'&&path.includes('/channels?')&&status===200){const v=JSON.parse(body);for(const row of v.channels)row.metadata=Buffer.from('tampered metadata').toString('base64');return Buffer.from(JSON.stringify(v));}
 }});
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{
   if(actor.stopped){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
   if(actor.created)await actor.session.client.account.remove();
  });await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-channel-slowmode.json',JSON.stringify(report,null,2)+'\n'));
 });
 for(let i=0;i<2;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,'vault-'+i),allow_loopback_server_http:true,default_server_url:remote.origin,media_tools_dir:path.resolve('../pulchra-host-v2/media-tools')}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config};const session=await startCentralHost(launch);
  const actor={session,launch,password:'Cleanup!9-'+randomUUID(),created:false,stopped:false};actors.push(actor);
  await session.client.account.create({username:'cleanup_authority_'+i,passphrase:actor.password});actor.created=true;
  if(process.env.PULCHRA_FE_DEVICE_CATALOG==='1'){assert.deepEqual((await session.client.community.list()).communities,[]);assert.equal((await session.client.account.session()).phase,'authenticated');}
  actor.identity=await session.client.server.enroll();await session.client.identity.publish({username:'cleanup_authority_'+i,displayName:'Cleanup '+i,listed:true});
 }
 let [a,b]=actors.map(actor=>actor.session.client);
 if(process.env.PULCHRA_FE_EMOJI_USAGE==='1'){
  report.stage='protected emoji preferences';
  assert.deepEqual(await a.preferences.emojiUsage(),{entries:{}});
  const value={entries:{grinning:{count:2,score:1.5,lastUsedAt:1700000000000}}};
  assert.deepEqual(await a.preferences.setEmojiUsage(value),value);assert.deepEqual(await a.preferences.setEmojiUsage(value),value);
  assert.deepEqual(await b.preferences.emojiUsage(),{entries:{}});
  for(const entries of [{bad:{count:0,score:1,lastUsedAt:0}},{bad:{count:1,score:-1,lastUsedAt:0}},Object.fromEntries(Array.from({length:257},(_,i)=>['emoji'+i,{count:1,score:1,lastUsedAt:0}]))])await assert.rejects(a.preferences.setEmojiUsage({entries}),e=>e.status===403);
  await actors[0].session.stop();actors[0].stopped=true;actors[0].session=await startCentralHost(actors[0].launch);actors[0].stopped=false;a=actors[0].session.client;
  await assert.rejects(a.preferences.emojiUsage(),e=>e.status===403);await a.account.unlock({passphrase:actors[0].password});assert.deepEqual(await a.preferences.emojiUsage(),value);
  report.status='PASS';report.checks=['Protected emoji usage survives real host restart','Other account sees empty preferences','Exact repeated write stable','Bounded values rejected','Locked read denied'];return;
 }

 await a.identity.get(actors[1].identity.identityId);await b.identity.get(actors[0].identity.identityId);
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Cleanup authority',visibility:'private'});
 if(process.env.PULCHRA_FE_DEVICE_CATALOG==='1')assert.equal((await b.community.list()).communities.some(row=>row.scopeId===scopeId),false,'Nonmember cannot discover another account community');
 const offer={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};
 const prekey=await b.prekey.publish(offer);
 await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:prekey.prekeyId});
 await b.community.join({scopeId,prekeyRequestId:offer.requestId});
 async function sync(client){for(let i=0;i<16;i++){const page=await client.message.sync(scopeId);if(page.hasMore===false)return;assert.equal(page.hasMore,true);}throw Error('Bounded sync did not complete');}
 await sync(a);await sync(b);
 const rootRevision=Number((await a.roles.list(scopeId)).revision);
 const channel=await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:rootRevision,name:'Retention',private:true});const target=channel.scopeId;
 assert.deepEqual(await a.channel.retention(target),{scopeId:target,scopeRevision:'1',days:null,sequence:null,canManage:true});
 await assert.rejects(b.channel.retention(target),e=>e.status===403);
 const offerChild={requestId:newRequestId(),scopeId:target,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};const bundle=await b.prekey.publish(offerChild);
 await a.channel.grant({requestId:newRequestId(),scopeId:target,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:bundle.prekeyId});await b.channel.join({scopeId:target,prekeyRequestId:offerChild.requestId});
 const read=async client=>{
  for(let i=0;i<16;i++){const page=await client.message.sync(target);if(page.hasMore===false)break;assert.ok(i<15);}
  const page=await client.channel.list({parentScopeId:scopeId});const row=page.channels.find(row=>row.scopeId===target);assert.equal(row?.keyStatus,'available');return row;
 };
 if(process.env.PULCHRA_FE_FINISH_CLEANUP==='1'){
  report.stage='cancel a prepared stage after repeated lost finish acknowledgments';
  const requestId=newRequestId();await a.file.stage({requestId,scopeId:target,filename:'cancel.txt',mimeType:'text/plain',plaintextBytes:1});await a.file.stagePiece(requestId,{index:0,contentBase64:'YQ=='});
  const originalFetch=globalThis.fetch;let finished;
  globalThis.fetch=async(...args)=>{const response=await originalFetch(...args);if(String(args[0]).endsWith('/'+requestId+'/finish')&&response.ok){finished=await response.json();throw new TypeError('Lost real accepted finish acknowledgement');}return response;};
  try{for(let i=0;i<2;i++)await assert.rejects(a.file.finishStage(requestId),e=>e.uncertain===true);}finally{globalThis.fetch=originalFetch;}
  assert.ok(finished?.fileId);await a.file.cancelStage(requestId);await a.file.cancelStage(requestId);
  await assert.rejects(a.file.contentPiece(finished.fileId,0),e=>e.status===403);await assert.rejects(a.file.finishStage(requestId),e=>e.status===403);
  const publishedRequest=newRequestId();await a.file.stage({requestId:publishedRequest,scopeId:target,filename:'published.txt',mimeType:'text/plain',plaintextBytes:1});await a.file.stagePiece(publishedRequest,{index:0,contentBase64:'YQ=='});const published=await a.file.finishStage(publishedRequest);
  for(let i=0;i<8;i++){if((await a.file.upload(published.fileId)).availableRemotely)break;assert.ok(i<7);}
  await assert.rejects(a.file.cancelStage(publishedRequest),e=>e.status===403);assert.equal((await a.file.contentPiece(published.fileId,0)).contentBase64,'YQ==');
  report.status='PASS';report.checks=['Two lost real finish replies followed by idempotent cancellation','Prepared local ciphertext inaccessible after cancellation','Cancelled stage cannot finish again','Committed file rejects stage cancellation and remains readable'];return;
 }
 if(process.env.PULCHRA_FE_COUNTER_BOUNDS==='1'){
  report.stage='installed SDK numeric counter boundary denial';
  const before=await a.readState.get({scopeId:target});
  for(const value of [-1,0.5,Number.MAX_SAFE_INTEGER+1]){
   await assert.rejects(a.readState.set({requestId:newRequestId(),scopeId:target,revision:1,delivered:value,read:value}));
  }
  assert.deepEqual(await a.readState.get({scopeId:target}),before);
  const originalFetch=globalThis.fetch;let replacement=null;let hits=0;
  globalThis.fetch=async(...args)=>{
   const response=await originalFetch(...args),route=new URL(args[0] instanceof Request?args[0].url:String(args[0])).pathname;
   if(replacement!==null&&route==='/v1/read-state/get'&&response.ok){const body=await response.json();body.unreadCount=replacement;body.unreadState='available';hits++;return new Response(JSON.stringify(body),{status:response.status,headers:{'content-type':'application/json'}});}return response;
  };
  try{for(const value of [-1,0.5,Number.MAX_SAFE_INTEGER+1]){replacement=value;await assert.rejects(a.readState.get({scopeId:target}),e=>e.code==='invalid_response');}}finally{globalThis.fetch=originalFetch;}
  assert.equal(hits,3);assert.deepEqual(await a.readState.get({scopeId:target}),before);
  report.status='PASS';report.checks=['Negative, fractional and unsafe counter writes denied without state mutation','Real authenticated read responses with invalid counts rejected by installed SDK','Valid unchanged read recovers after fault removal'];return;
 }
 if(process.env.PULCHRA_FE_STAGED_VIDEO==='1'){
  report.stage='MOV attachment through existing native staging';
  let source=await readFile('acceptance/fixtures/central-attachment.mov');
  if(process.env.PULCHRA_FE_STAGED_VIDEO_LARGE==='1'){
   const padding=Buffer.alloc(5*1024*1024);padding.writeUInt32BE(padding.length,0);padding.write('free',4);source=Buffer.concat([source,padding]);
  }
  report.sourceBytes=source.length;const requestId=newRequestId();
  await a.file.stage({requestId,scopeId:target,filename:'sample.mov',mimeType:'video/quicktime',plaintextBytes:source.length});
  for(let index=0;index<Math.ceil(source.length/1048576);index++)await a.file.stagePiece(requestId,{index,contentBase64:source.subarray(index*1048576,(index+1)*1048576).toString('base64')});
  const file=await a.file.finishStage(requestId);assert.deepEqual(await a.file.finishStage(requestId),file);
  const content=await a.file.contentPiece(file.fileId,0);assert.equal(content.mimeType,'video/mp4');assert.equal(content.filename,'sample.mp4');assert.equal(Buffer.from(content.contentBase64,'base64').subarray(4,8).toString(),'ftyp');
  for(let i=0;i<420;i++){if((await a.file.upload(file.fileId)).availableRemotely)break;assert.ok(i<419);}
  await read(b);await b.file.download(file.fileId);assert.deepEqual(await b.file.contentPiece(file.fileId,0),content);
  report.status='PASS';report.checks=['MOV normalized to MP4 before host encryption','Exact stage finish retry','Authorized recipient decrypts normalized video'];return;
 }
 if(process.env.PULCHRA_FE_STAGED_IMAGE==='1'){
  report.stage='large image through existing staging and native normalization';
  const source=await readFile('acceptance/fixtures/large-attachment.png');assert.ok(source.length>4*1024*1024);
  const requestId=newRequestId();await a.file.stage({requestId,scopeId:target,filename:'large.png',mimeType:'image/png',plaintextBytes:source.length});
  for(let index=0;index<Math.ceil(source.length/1048576);index++)await a.file.stagePiece(requestId,{index,contentBase64:source.subarray(index*1048576,(index+1)*1048576).toString('base64')});
  const file=await a.file.finishStage(requestId);assert.deepEqual(await a.file.finishStage(requestId),file);
  const content=await a.file.contentPiece(file.fileId,0);assert.equal(content.mimeType,'image/webp');assert.equal(content.filename,'large.webp');assert.equal(Buffer.from(content.contentBase64,'base64').subarray(0,4).toString(),'RIFF');
  for(let i=0;i<420;i++){if((await a.file.upload(file.fileId)).availableRemotely)break;assert.ok(i<419);}
  await read(b);await b.file.download(file.fileId);assert.deepEqual(await b.file.contentPiece(file.fileId,0),content);
  report.status='PASS';report.checks=['Greater4MiB image uses existing native normalization and encrypted transfer','Same stage finish identity on exact retry','Recipient verifies normalized first chunk and metadata'];return;
 }
 if(process.env.PULCHRA_FE_LARGE_ATTACHMENT==='1'){
  report.stage='retained attachment capacity above direct4MiB limit';
  if(process.env.PULCHRA_FE_SERVER_UPGRADE==='1'){
   const preserved=await a.file.create({requestId:newRequestId(),scopeId:target,filename:'before-migration.txt',mimeType:'text/plain',contentBase64:'YQ=='});
   for(let i=0;i<8;i++){if((await a.file.upload(preserved.fileId)).availableRemotely)break;assert.ok(i<7);}
   await remote.upgrade(artifacts.server);await read(b);await b.file.download(preserved.fileId);assert.equal((await b.file.content(preserved.fileId)).contentBase64,'YQ==');report.migration='Real schema59 committed blob remains readable after schema60 migration';
  }
  if(process.env.PULCHRA_FE_STAGE_LIFETIME==='1'){
   report.stage='cancelled staging receipts must not exhaust active staging capacity';
   for(let index=0;index<129;index++){
    const requestId=newRequestId();report.stageCycle=index;
    await a.file.stage({requestId,scopeId:target,filename:'cancelled.txt',mimeType:'text/plain',plaintextBytes:1});
    await a.file.cancelStage(requestId);await a.file.cancelStage(requestId);
    if(index===0)await assert.rejects(a.file.stage({requestId,scopeId:target,filename:'cancelled.txt',mimeType:'text/plain',plaintextBytes:1}),e=>e.status===403);
   }
   const reservation={requestId:newRequestId(),scopeId:target,filename:'reserved.txt',mimeType:'text/plain',plaintextBytes:100*1024*1024};
   await a.file.stage(reservation);
   await assert.rejects(a.file.stage({...reservation,requestId:newRequestId(),plaintextBytes:29*1024*1024}),e=>e.status===403);
   await a.file.cancelStage(reservation.requestId);
   report.stageCapacity='129 cancelled stages retain exact cancellation/reuse denial; live128MiB reservation limit enforced and released';
  }
  const workloadStarted=Date.now();
  const mib=Number(process.env.PULCHRA_FE_LARGE_MIB??5);assert.ok([5,9,100].includes(mib));
  const measureHosts=async phase=>{
   if(mib!==100)return;
   const pids=actors.filter(actor=>!actor.stopped).map(actor=>actor.session.pid);assert.ok(pids.every(Number.isSafeInteger));
   const measured=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',`Get-Process -Id ${pids.join(',')} | Select-Object Id,PeakWorkingSet64 | ConvertTo-Json -Compress`],{windowsHide:true,timeout:10000});
   const peaks=[JSON.parse(measured.stdout)].flat();report.resources??={checkpoints:[],hostBudgetBytes:512*1024*1024,durationBudgetMs:840000};report.resources.checkpoints.push({phase,hostPeakWorkingSet:peaks,elapsedMs:Date.now()-workloadStarted});
   console.info('100MiB resource checkpoint',JSON.stringify(report.resources.checkpoints.at(-1)));
   assert.ok(peaks.every(row=>row.PeakWorkingSet64<=report.resources.hostBudgetBytes),'Each real host must stay within512MiB peak working set');assert.ok(Date.now()-workloadStarted<=840000);
  };
  const bytes=Buffer.alloc(mib*1024*1024,0x61);report.sourceBytes=bytes.length;
  const input={requestId:newRequestId(),scopeId:target,filename:'five-mib.txt',mimeType:'text/plain',contentBase64:bytes.toString('base64')};
  if(process.env.PULCHRA_FE_LARGE_STAGING!=='1')await a.file.create(input); // Retained first-failure reproduction.
  const staging={requestId:input.requestId,scopeId:target,filename:input.filename,mimeType:input.mimeType,plaintextBytes:bytes.length};
  if(process.env.PULCHRA_FE_LARGE_RESUME==='1'){
   await assert.rejects(a.file.stage({...staging,requestId:newRequestId(),plaintextBytes:100*1024*1024+1}),e=>e.status===403);
   const cancelled={...staging,requestId:newRequestId(),plaintextBytes:1};await a.file.stage(cancelled);await a.file.stagePiece(cancelled.requestId,{index:0,contentBase64:'YQ=='});await a.file.cancelStage(cancelled.requestId);
   await assert.rejects(a.file.finishStage(cancelled.requestId),e=>e.status===403);
  }
  await a.file.stage(staging);
  await assert.rejects(a.file.finishStage(input.requestId),e=>e.status===403);
  for(let index=0;index<bytes.length/(1024*1024);index++){
   const piece={index,contentBase64:bytes.subarray(index*1024*1024,(index+1)*1024*1024).toString('base64')};
   if(mib===100&&index%20===0)console.info('100MiB source pieces',index);
   const receipt=await a.file.stagePiece(input.requestId,piece);assert.equal(receipt.receivedPieces,index+1);assert.deepEqual(await a.file.stagePiece(input.requestId,piece),receipt);
   if(index===0&&process.env.PULCHRA_FE_LARGE_RESUME==='1'){
    await assert.rejects(a.file.stagePiece(input.requestId,{index,contentBase64:Buffer.alloc(1024*1024,0x62).toString('base64')}),e=>e.status===403);
    await actors[0].session.stop();actors[0].stopped=true;actors[0].session=await startCentralHost(actors[0].launch);actors[0].stopped=false;a=actors[0].session.client;
    await assert.rejects(a.file.stage(staging),e=>e.status===403);await a.account.unlock({passphrase:actors[0].password});
    assert.equal((await a.file.stage(staging)).receivedPieces,1);assert.deepEqual(await a.file.stagePiece(input.requestId,piece),receipt);
    await assert.rejects(b.file.stagePiece(input.requestId,piece),e=>e.status===403);
   }
  }
  const file=await a.file.finishStage(input.requestId);assert.deepEqual(await a.file.finishStage(input.requestId),file);
  await measureHosts('sender sealed');
  for(let i=0;i<420;i++){try{const state=await a.file.upload(file.fileId);report.lastUpload=state;if(mib===100&&i%50===0)console.info('100MiB uploaded chunks',state.uploadedChunks);if(state.availableRemotely)break;}catch(error){report.failedUploadStep=i;report.failedUploadState=await a.file.status(file.fileId);throw error;}assert.ok(i<419);}
  if(process.env.PULCHRA_FE_LARGE_RESUME==='1'){
   await actors[0].session.stop();actors[0].stopped=true;await remote.restart();
  }
  if(!actors[0].stopped)await read(a);await read(b);
  if(process.env.PULCHRA_FE_DOWNLOAD_NEGATIVES==='1'){
   report.downloadNegatives=[];
   for(const fault of ['corrupt','partial']){
    blobFault=fault;const before=blobFaultHits;
    await assert.rejects(b.file.download(file.fileId));assert.ok(blobFaultHits>before,'Real encrypted response must be altered');
    await assert.rejects(b.file.contentPiece(file.fileId,0),e=>e.status===403);
    report.downloadNegatives.push(fault+': download rejected and plaintext unavailable');
   }
   blobFault=null;
  }
  await b.file.download(file.fileId);
  const parts=[];for(let index=0;index<mib;index++){const piece=await b.file.contentPiece(file.fileId,index);assert.equal(piece.index,index);assert.equal(piece.totalPieces,mib);assert.equal(piece.plaintextBytes,bytes.length);parts.push(Buffer.from(piece.contentBase64,'base64'));}
  assert.deepEqual(Buffer.concat(parts),bytes);
  await measureHosts('recipient decrypted');
  report.status='PASS';report.checks=[`Actual${mib}MiB authored/encrypted/uploaded/downloaded/decrypted through installed SDK`];if(process.env.PULCHRA_FE_LARGE_RESUME==='1')report.checks.push('Source staging survives host restart; locked and other-account reads denied','Conflicting piece, over100MiB begin, cancelled/incomplete finish rejected','Sender exits and server restarts before exact recipient decryption');return;
 }
 if(process.env.PULCHRA_FE_ATTACHMENT_IMAGE_API==='1'){
  report.stage='attachment native image normalization';
  for(const [source,name,animated] of [['emoji.png','portrait.png',false],['transparent-opening.png','motion.png',true]]){
   const input={requestId:newRequestId(),scopeId:target,kind:'attachment-image',filename:name,contentBase64:(await readFile('acceptance/fixtures/'+source)).toString('base64')};
   const asset=await a.asset.create(input);assert.equal(asset.mediaType,animated?'image/apng':'image/webp');assert.equal(asset.filename,animated?'motion.apng':'portrait.webp');assert.ok(asset.width>0&&asset.height>0);assert.equal(asset.frames>1,animated);
   assert.deepEqual(await a.asset.create(input),asset,'Exact normalization retry must retain file identity');
   await assert.rejects(a.asset.create({...input,filename:'different.png'}),e=>e.status===403);
   for(let i=0;i<35;i++){if((await a.file.upload(asset.fileId)).availableRemotely)break;assert.ok(i<34);}
   const content=await a.file.content(asset.fileId);assert.equal(content.filename,asset.filename);assert.equal(content.mimeType,asset.mediaType);
   if(animated)assert.equal(Buffer.from(content.contentBase64,'base64').subarray(1,4).toString(),'PNG');
   else assert.equal(Buffer.from(content.contentBase64,'base64').subarray(8,12).toString(),'WEBP');
  }
  const image=(await readFile('acceptance/fixtures/emoji.png')).toString('base64');
  for(const filename of ['../escape.png','a\\b.png','',undefined])await assert.rejects(a.asset.create({requestId:newRequestId(),scopeId:target,kind:'attachment-image',...(filename===undefined?{}:{filename}),contentBase64:image}),e=>e.status===403);
  await assert.rejects(a.asset.create({requestId:newRequestId(),scopeId:target,kind:'attachment-image',filename:'bad.png',contentBase64:Buffer.from('not an image').toString('base64')}),e=>e.status===403);
  const avatar=await a.asset.create({requestId:newRequestId(),scopeId:target,kind:'avatar',contentBase64:image});assert.equal(avatar.mediaType,'image/webp');assert.equal(avatar.filename,undefined);
  report.status='PASS';report.checks=['Native still WebP and animated APNG with normalized names','Exact request retry retains original file identity; changed filename rejected','Encrypted upload/content matches normalized metadata','Unsafe/missing filename and malformed image denied','Existing avatar API unchanged without filename'];return;
 }
 if(process.env.PULCHRA_FE_ATTACHMENT_STAGING==='1'){
  const contentBase64=Buffer.from('staged attachment').toString('base64');
  const file=await a.file.create({requestId:newRequestId(),scopeId:target,filename:'message.txt',mimeType:'text/plain',contentBase64});
  for(let i=0;i<35;i++){if((await a.file.upload(file.fileId)).availableRemotely)break;assert.ok(i<34);}
  assert.equal((await a.file.content(file.fileId)).contentBase64,contentBase64);
  await assert.rejects(a.file.download(file.fileId),e=>e.status===403);
  await read(a);await a.file.download(file.fileId);assert.equal((await a.file.content(file.fileId)).contentBase64,contentBase64);
  report.status='PASS';report.checks=['Own created file content already available','Remote download requires verified replay of file records','After replay download/content succeed'];return;
 }
 if(process.env.PULCHRA_FE_READ_RACE==='1'){
  report.stage='read-state response overlaps a newer acknowledged update';
  const sent=await a.message.send({requestId:newRequestId(),scopeId:target,text:'Concurrent read state'});await read(b);
  const initial=await b.readState.get({scopeId:target});assert.equal(initial.read,'0');
  holdRead=true;const pending=b.readState.get({scopeId:target}).then(value=>({value}),error=>({error}));
  await Promise.race([heldReadStarted,new Promise((_,reject)=>setTimeout(()=>reject(Error('Read hold not reached')),5000).unref())]);
  try{
   const updated=await b.readState.set({requestId:newRequestId(),scopeId:target,revision:Number(initial.revision),delivered:Number(sent.sequence),read:Number(sent.sequence)});report.updated=updated;
  }finally{releaseRead?.();}
  const result=await pending;if(result.error)throw result.error;
  assert.equal(result.value.read,sent.sequence);assert.equal(result.value.unreadCount,0);
  replayRead=true;await assert.rejects(b.readState.get({scopeId:target}),e=>e.status===403);assert.equal((await b.readState.get({scopeId:target})).read,sent.sequence);
  report.status='PASS';report.checks=['A GET started before a real acknowledged read update returns the current verified floor without treating legitimate in-flight data as rollback','A later request replaying data older than its starting floor is rejected; current state remains valid'];return;
 }
 if(process.env.PULCHRA_FE_UNREAD_STATE==='1'){
  report.stage='channel unread presentation';
  const sent=await a.message.send({requestId:newRequestId(),scopeId:target,text:'Unread incoming'});await read(b);
  const state=await b.readState.get({scopeId:target});report.initialReadState=state;
  assert.equal(state.unreadCount,1,'Verified incoming message must contribute one unread');
  assert.equal(state.unreadState,'available');
  const saved=await b.readState.set({requestId:newRequestId(),scopeId:target,revision:Number(state.revision),delivered:Number(sent.sequence),read:Number(sent.sequence)});
  assert.equal((await b.readState.get({scopeId:target})).unreadCount,0);
  await a.message.send({requestId:newRequestId(),scopeId:target,text:'Pending incoming'});
  const pending=await b.readState.get({scopeId:target});assert.equal(pending.unreadState,'pending');assert.equal(pending.unreadCount,null);
  await read(b);assert.equal((await b.readState.get({scopeId:target})).unreadCount,1);
  await actors[1].session.stop();actors[1].stopped=true;await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;
  await assert.rejects(b.readState.get({scopeId:target}),e=>e.status===403);await b.account.unlock({passphrase:actors[1].password});
  const restored=await b.readState.get({scopeId:target});assert.equal(restored.unreadCount,1);assert.equal(restored.read,saved.read);
  report.status='PASS';report.checks=['Verified incoming count1','Viewed read count0','Unsynchronized head pending, never false zero','Catchup count1','Read position and unread index survive host/server restart','Locked read denied'];return;
 }
 if(process.env.PULCHRA_FE_REACTION_STATE==='1'){
  report.stage='verified own reaction revision and restart';
  await a.message.send({requestId:newRequestId(),scopeId:target,text:'Reaction lifecycle',attachments:[]});await read(a);await read(b);
  const original=(await a.message.history({scopeId:target})).messages.find(row=>row.text==='Reaction lifecycle');assert.ok(original);
  const query={scopeId:target,operationId:original.operationId,reaction:'grinning'};
  const own=async client=>{await read(client);return (await client.message.reactions(query)).ownReaction;};
  assert.deepEqual(await own(a),{reaction:'grinning',revision:'0',active:false});
  const input={requestId:newRequestId(),...query,revision:0,active:true};const receipt=await a.message.react(input);assert.deepEqual(await a.message.react(input),receipt);
  assert.deepEqual(await own(a),{reaction:'grinning',revision:'1',active:true});assert.deepEqual(await own(b),{reaction:'grinning',revision:'0',active:false});
  assert.equal((await b.message.reactions(query)).counts.grinning,1);
  await a.message.react({...input,requestId:newRequestId(),revision:1,active:false});assert.deepEqual(await own(a),{reaction:'grinning',revision:'2',active:false});
  await actors[0].session.stop();actors[0].stopped=true;await remote.restart();actors[0].session=await startCentralHost(actors[0].launch);actors[0].stopped=false;a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
  assert.deepEqual(await own(a),{reaction:'grinning',revision:'2',active:false});await a.message.react({...input,requestId:newRequestId(),revision:2});
  assert.deepEqual(await own(a),{reaction:'grinning',revision:'3',active:true});await read(b);assert.equal((await b.message.reactions(query)).counts.grinning,1);
  await assert.rejects(a.message.reactions({...query,reaction:'x'.repeat(65)}),e=>e.status===403);
  await a.account.lock();await assert.rejects(a.message.reactions(query),e=>e.status===403);await a.account.unlock({passphrase:actors[0].password});
  report.status='PASS';report.checks=['Own revision0/add1/remove2/restart/re-add3','Exact mutation retry','Second actor has independent own revision and verified count','Invalid label and locked read denied'];return;
 }
 if(process.env.PULCHRA_FE_PIN_STATE==='1'){
  report.stage='verified pin state and restart';
  const sent=await a.message.send({requestId:newRequestId(),scopeId:target,text:'Retained pin',attachments:[]});
  await read(a);const original=(await a.message.history({scopeId:target})).messages.find(row=>row.text==='Retained pin');assert.ok(original);assert.equal(original.sequence,sent.sequence);
  const state=async client=>{await read(client);const message=(await client.message.history({scopeId:target})).messages.find(row=>row.operationId===original.operationId);assert.ok(message);return message.pinState;};
  assert.deepEqual(await state(a),{revision:'0',active:false});
  const input={requestId:newRequestId(),scopeId:target,operationId:original.operationId,revision:0,active:true};
  const receipt=await a.message.pin(input);assert.deepEqual(await a.message.pin(input),receipt);
  assert.deepEqual(await state(b),{revision:'1',active:true});
  const pins=await b.message.pins({scopeId:target});assert.equal(pins.items[0]?.operationId,original.operationId);assert.equal(pins.items[0]?.message?.text,'Retained pin');
  await assert.rejects(b.message.pin({...input,requestId:newRequestId(),revision:1,active:false}),e=>e.status===403);
  await a.message.pin({...input,requestId:newRequestId(),revision:1,active:false});
  assert.deepEqual(await state(a),{revision:'2',active:false});
  await actors[0].session.stop();actors[0].stopped=true;await remote.restart();actors[0].session=await startCentralHost(actors[0].launch);actors[0].stopped=false;a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
  assert.deepEqual(await state(a),{revision:'2',active:false});
  await a.message.pin({...input,requestId:newRequestId(),revision:2});
  assert.deepEqual(await state(b),{revision:'3',active:true});
  await a.account.lock();await assert.rejects(a.message.history({scopeId:target}),e=>e.status===403);await a.account.unlock({passphrase:actors[0].password});
  report.status='PASS';report.checks=['Pin/unpin/re-pin verified by second account','Exact retry receipt','Denied member mutation','Host/server restart retains inactive revision','Locked projection denied'];return;
 }
 if(process.env.PULCHRA_FE_HISTORY_API==='1'){
  report.stage='real bounded reverse history';const sent=[];
  for(let i=0;i<51;i++)sent.push(await a.message.send({requestId:newRequestId(),scopeId:target,text:'History '+i,attachments:[]}));
  await read(a);
  const latest=await a.message.history({scopeId:target});assert.equal(latest.messages.length,50);assert.equal(latest.messages[0].text,'History 1');assert.equal(latest.messages[49].text,'History 50');assert.ok(latest.nextBefore);
  const older=await a.message.history({scopeId:target,before:latest.nextBefore});assert.equal(older.messages.length,1);assert.equal(older.messages[0].text,'History 0');assert.equal(older.nextBefore,null);
  assert.ok(BigInt(older.messages[0].sequence)<BigInt(latest.messages[0].sequence));
  await assert.rejects(a.message.history({scopeId:target,before:'0'}));
  await actors[0].session.stop();actors[0].stopped=true;await remote.restart();actors[0].session=await startCentralHost(actors[0].launch);actors[0].stopped=false;a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
  assert.deepEqual(await a.message.history({scopeId:target,before:latest.nextBefore}),older);
  await a.account.lock();await assert.rejects(a.message.history({scopeId:target}),e=>e.status===403);await a.account.unlock({passphrase:actors[0].password});
  report.status='PASS';report.history='51 actual encrypted messages: ordered latest50/older1, saved continuation across host/server restart, lock denial, invalid boundary';return;
 }
 report.stage='channel slowmode contract';
 const initial=await read(a);assert.equal(initial.slowmodeSeconds,0);
 const change={requestId:newRequestId(),scopeId:target,revision:Number(initial.revision),details:{name:initial.name,description:initial.description,nsfw:false,slowmodeSeconds:60}};
 await assert.rejects(b.channel.setMetadata({...change,requestId:newRequestId()}),e=>e.status===403);
 await a.channel.setMetadata(change);assert.equal((await read(b)).slowmodeSeconds,60);
 if(process.env.PULCHRA_FE_SLOWMODE_DEVICES==='1'){
  report.stage='legitimate second member device and account-wide cooldown';
  const config=path.join(dir,'host-2.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,'vault-2'),allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config};const session=await startCentralHost(launch);
  const actor={session,launch,password:'Slowmode!9-'+randomUUID(),created:false,stopped:false};actors.push(actor);const c=session.client;
  const startInput={requestId:newRequestId(),label:'Verified second device'};
  const invitation=(await b.device.start(startInput)).invitation,step={enrollmentId:invitation.enrollmentId};
  assert.deepEqual((await b.device.start(startInput)).invitation,invitation);
  await assert.rejects(b.device.start({...startInput,label:'Changed retry label'}),e=>e.status===403);
  await c.account.createDevice({account:{username:'slowmode_second_device',passphrase:actor.password},invitation});actor.created=true;await c.device.join({invitation});
  await assert.rejects(c.server.session(),e=>e.status===403);
  assert.equal((await c.account.session()).phase,'locked');await c.account.unlock({passphrase:actor.password});
  for(const [client,phase] of [[b,2],[c,3],[b,4],[c,5]]){report.stage='member device enrollment phase '+phase;assert.equal((await client.device.refresh(step)).phase,phase);}
  const awaiting=await b.device.refresh(step);assert.equal(awaiting.status,'pending_approval');assert.equal(awaiting.phase,5);assert.ok(awaiting.deviceId);
  assert.deepEqual(await b.device.refresh(step),awaiting);
  await assert.rejects(c.server.session(),e=>e.status===403);
  await assert.rejects(b.device.refresh({...step,approveDeviceId:actors[1].identity.deviceId}),e=>e.status===403);
  assert.equal((await b.device.list()).devices.some(row=>row.deviceId===awaiting.deviceId),false);
  assert.equal((await b.device.refresh({...step,approveDeviceId:awaiting.deviceId})).phase,6);const approved=await c.device.refresh(step);assert.equal(approved.status,'approved');assert.equal((await b.device.refresh(step)).status,'approved');
  assert.equal(approved.identityId,actors[1].identity.identityId);assert.notEqual(approved.deviceId,actors[1].identity.deviceId);
  if(process.env.PULCHRA_FE_DEVICE_CATALOG==='1'){
   const row=(await c.community.list()).communities.find(row=>row.scopeId===scopeId);
   assert.ok(row,'Approved device discovers current community');assert.equal(row.metadataState,'pending');assert.equal(row.name,null);assert.equal(row.createdAtUnixMs,null);
   if(process.env.PULCHRA_FE_DEVICE_BOOTSTRAP!=='1')await assert.rejects(c.history.refresh({scopeId}),e=>e.status===403);
   report.catalog='PASS: nonmember sees no foreign scope; approved device discovers authorized scope with pending metadata';
   report.historyBootstrap='OPEN: automatic history.refresh rejects before a local membership/key package exists; manual legitimate provision below is separate evidence';
  }
  report.stage='existing trusted device provisions its approved second device';
  assert.equal((await b.device.list()).devices.find(row=>row.deviceId===approved.deviceId)?.label,startInput.label);
  await actors[1].session.stop();actors[1].stopped=true;actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;
  await b.account.unlock({passphrase:actors[1].password});assert.equal((await b.device.list()).devices.find(row=>row.deviceId===approved.deviceId)?.label,startInput.label);
  await c.device.list();await sync(b);await read(b);
  if(process.env.PULCHRA_FE_DEVICE_BOOTSTRAP==='1'){
   report.stage='new device requests initial community keys through normal history job';
   assert.equal((await c.history.refresh({scopeId})).status,'pending_client_grant');
   const steps=[];report.steps=steps;
   for(let i=0;i<16;i++){
    report.stage='trusted device produces bounded historical work '+i;
    const produced=await b.history.refresh({scopeId,produce:true});steps.push(produced.status);
    report.stage='new device accepts initial keys and verified community history '+i;
    let received;
    try{received=await c.history.refresh({scopeId});}catch(error){
     if(process.env.PULCHRA_FE_DEVICE_BOOTSTRAP_DIAG==='1'){
      report.bootstrapDiagnostic={catalog:(await c.community.list()).communities.map(row=>({kind:row.kind,status:row.status,metadataState:row.metadataState}))};
      await c.identity.get(actors[0].identity.identityId);
      try{report.bootstrapDiagnostic.afterVerifiedCreatorLookup=await c.history.refresh({scopeId});}catch(cause){report.bootstrapDiagnostic.afterVerifiedCreatorLookup={error:cause.code,status:cause.status};}
      try{const value=await c.community.get(scopeId);report.bootstrapDiagnostic.metadataAfterLookup={kind:value.kind,status:value.status,nameAvailable:value.name!==null};}catch(cause){report.bootstrapDiagnostic.metadataAfterLookup={error:cause.code,status:cause.status};}
     }
     throw error;
    }
    if(received.status!=='pending_client_grant')break;
    assert.ok(i<15,'Bounded initial provisioning did not finish');
   }
   report.stage='new device reads verified decrypted community metadata';
   corruptGenesis=true;await assert.rejects(c.community.get(scopeId),e=>e.status===403);assert.equal(genesisTampered,true);corruptGenesis=false;
   const community=await c.community.get(scopeId);assert.equal(community.name,'Cleanup authority');
   report.stage='cached catalog remains available while real server is stopped';
   await remote.stop();assert.equal((await c.community.list()).communities.find(row=>row.scopeId===scopeId)?.name,'Cleanup authority');
   await remote.restart();assert.equal((await c.community.list()).communities.find(row=>row.scopeId===scopeId)?.name,'Cleanup authority');
   corruptCapabilities=true;await assert.rejects(c.community.list(),e=>e.status===403);corruptCapabilities=false;
   report.status='PASS';report.historyBootstrap='PASS: initial prekey/key acceptance and community metadata through host history jobs, no external prekey orchestration';report.steps=steps;
   report.checks=['Nonmember catalog exclusion','Approved device pending metadata','Actual host-owned initial provisioning and decrypted community metadata'];return;
  }
  for(const scope of [scopeId,target]){
   report.stage='own-device key provision '+(scope===scopeId?'community':'channel');
   const request={requestId:newRequestId(),scopeId:scope,senderIdentity:actors[1].identity.identityId,senderDevice:actors[1].identity.deviceId};const key=await c.prekey.publish(request);
   await b.keys.provision({requestId:newRequestId(),scopeId:scope,recipientIdentity:approved.identityId,recipientDevice:approved.deviceId,prekeyId:key.prekeyId});
   await c.keys.accept({scopeId:scope,prekeyRequestId:request.requestId});
  }
  report.stage='new device verifies channel author and synchronizes';await c.identity.get(actors[0].identity.identityId);
  corruptGenesis=true;await assert.rejects(c.message.sync(target),e=>e.status===403);assert.equal(genesisTampered,true);corruptGenesis=false;
  for(let i=0;i<16;i++){const page=await c.message.sync(target);if(!page.hasMore)break;assert.ok(i<15);}
  const first={requestId:newRequestId(),scopeId:target,text:'First device uses account cooldown'};
  const receipt=await b.message.send(first);assert.equal(receipt.status,'accepted');
  await assert.rejects(c.message.send({requestId:newRequestId(),scopeId:target,text:'Second approved device must not evade cooldown'}),e=>e.status===429);
  assert.deepEqual(await b.message.send(first),receipt);
  await read(a);assert.equal((await a.message.read(target)).messages.filter(row=>row.text===first.text).length,1);
  report.stage='second-device restart preserves verified channel creator and account cooldown';
  await actor.session.stop();actor.stopped=true;await remote.restart();actor.session=await startCentralHost(actor.launch);actor.stopped=false;
  const resumed=actor.session.client;await resumed.account.unlock({passphrase:actor.password});
  for(let i=0;i<16;i++){const page=await resumed.message.sync(target);if(!page.hasMore)break;assert.ok(i<15);}
  assert.equal((await resumed.message.read(target)).messages.filter(row=>row.text===first.text).length,1);
  await assert.rejects(resumed.message.send({requestId:newRequestId(),scopeId:target,text:'Restart cannot evade account cooldown'}),e=>e.status===429);
  report.status='PASS';report.checks=['Independent approved member device shares identity with distinct device ID','Explicit central enrollment and legitimate key provisioning; no membership seeding','First device accepted; second device denied429 by same account cooldown; exact retry stable; owner decrypts once','Tampered genesis signature denied; legitimate replay succeeds; new device/server restart retains creator, decrypts once and preserves429'];return;
 }
 if(process.env.PULCHRA_FE_SLOWMODE_EXPIRY==='1'){
  report.stage='concurrent sends and real cooldown expiry';
  const inputs=[0,1].map(index=>({requestId:newRequestId(),scopeId:target,text:'Concurrent send '+index}));
  const outcomes=await Promise.allSettled(inputs.map(input=>b.message.send(input)));
  const accepted=outcomes.findIndex(result=>result.status==='fulfilled');assert.notEqual(accepted,-1);
  const denied=1-accepted;assert.equal(outcomes[denied].status,'rejected');assert.equal(outcomes[denied].reason.status,429);
  assert.deepEqual(await b.message.send(inputs[accepted]),outcomes[accepted].value);
  t.diagnostic('One concurrent send accepted, one cooldown-denied; waiting61s on the real server clock.');
  await new Promise(resolve=>setTimeout(resolve,61000));
  const resumed=await b.message.send(inputs[denied]);assert.equal(resumed.status,'accepted');assert.deepEqual(await b.message.send(inputs[denied]),resumed);
  await read(a);const messages=(await a.message.read(target)).messages;
  for(const input of inputs)assert.equal(messages.filter(row=>row.text===input.text).length,1);
  report.status='PASS';report.checks=['Two concurrent SDK sends yield one accepted/one429; exact accepted retry stable; originally denied signed request succeeds after61 real seconds; recipient decrypts each exactly once'];return;
 }
 const first={requestId:newRequestId(),scopeId:target,text:'First permitted message'};
 const receipt=await b.message.send(first);assert.deepEqual(await b.message.send(first),receipt);
 await assert.rejects(b.message.send({requestId:newRequestId(),scopeId:target,text:'Cooldown must apply'}),e=>e.status===429);
 report.stage='delete and restart retain cooldown';
 await read(b);const firstRow=(await b.message.read(target)).messages.find(row=>row.text===first.text);assert.ok(firstRow);
 await assert.rejects(b.message.send({requestId:newRequestId(),scopeId:target,text:'Reply cannot bypass cooldown',replyTo:firstRow.operationId}),e=>e.status===429);
 await b.message.remove({requestId:newRequestId(),scopeId:target,operationId:firstRow.operationId,objectRevision:Number(firstRow.objectRevision)});
 await assert.rejects(b.message.send({requestId:newRequestId(),scopeId:target,text:'Deletion cannot reset cooldown'}),e=>e.status===429);
 await actors[1].session.stop();actors[1].stopped=true;await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});await read(b);
 await assert.rejects(b.message.send({requestId:newRequestId(),scopeId:target,text:'Restart cannot reset cooldown'}),e=>e.status===429);
 report.stage='owner bypass and policy disable';
 await read(a);await a.message.send({requestId:newRequestId(),scopeId:target,text:'Owner bypass one'});await a.message.send({requestId:newRequestId(),scopeId:target,text:'Owner bypass two'});
 await read(a);const current=await read(a);await a.channel.setMetadata({...change,requestId:newRequestId(),revision:Number(current.revision),details:{...change.details,slowmodeSeconds:0}});assert.equal((await read(b)).slowmodeSeconds,0);
 await b.message.send({requestId:newRequestId(),scopeId:target,text:'Disabled cooldown allows send'});
 report.stage='policy validation and anonymous account cooldown';
 let row=await read(a);
 for(const seconds of [1,59,61,86401])await assert.rejects(a.channel.setMetadata({...change,requestId:newRequestId(),revision:Number(row.revision),details:{...change.details,slowmodeSeconds:seconds}}),e=>e.status===403);
 await assert.rejects(a.channel.setMetadata({...change,requestId:newRequestId()}),e=>e.status===403);
 for(const seconds of [300,600,1800,3600,10800,28800,86400,60]){
  row=await read(a);await a.channel.setMetadata({...change,requestId:newRequestId(),revision:Number(row.revision),details:{...change.details,slowmodeSeconds:seconds}});assert.equal((await read(b)).slowmodeSeconds,seconds);
 }
 row=await read(a);await a.channel.enableAnonymous({requestId:newRequestId(),scopeId:target,revision:Number(row.revision)});await read(a);await read(b);
 const anonymousParent=await a.message.anonymous({requestId:newRequestId(),scopeId:target,text:'Owner anonymous parent'});
 await read(b);
 await assert.rejects(b.message.anonymous({requestId:newRequestId(),scopeId:target,text:'Fresh alias cannot evade account cooldown'}),e=>e.status===429);
 await assert.rejects(b.message.anonymous({requestId:newRequestId(),scopeId:target,text:'Anonymous reply cannot evade cooldown',replyTo:anonymousParent.operationId}),e=>e.status===429);
 row=await read(a);await a.channel.setMetadata({...change,requestId:newRequestId(),revision:Number(row.revision),details:{...change.details,slowmodeSeconds:0}});await read(b);
 const anonymous={requestId:newRequestId(),scopeId:target,text:'Allowed anonymous reply',replyTo:anonymousParent.operationId};const anonymousReceipt=await b.message.anonymous(anonymous);assert.deepEqual(await b.message.anonymous(anonymous),anonymousReceipt);
 await read(a);const projected=(await a.message.read(target)).messages.find(message=>message.operationId===anonymousReceipt.operationId);assert.equal(projected?.text,anonymous.text);assert.equal(projected?.anonymous,true);assert.notEqual(projected?.authorIdentity,actors[1].identity.identityId);
 report.status='PASS';report.checks=['Verified policy, denied member edits, per-identity cooldown, exact retry, deletion/server+host restart persistence, owner bypass, disabling, valid interval set/invalid bounds/stale revision, replies and anonymous physical-account enforcement without author disclosure'];
});
