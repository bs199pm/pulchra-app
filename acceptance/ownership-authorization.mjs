import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,readdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';
const exec=promisify(execFile);
test('ownership authorization through exact installed SDK and actual hosts',{timeout:300000},async t=>{
 const dir=await testDirectory(t,'fe-ownership-authorization-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/ownership-authorization/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.56.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[]};
 const secrets=[];let disclosed=false,holdScope=null,releaseLateSync,lateSyncArrived,corruptScope=null;
 const remote=await centralServer(t,artifacts.server,{fault:async({direction,path:route,body,status})=>{
  if(direction==='response'&&status>=400)report.lastServerDenial={route,status};
  if(direction==='request'&&body&&secrets.some(secret=>body.includes(Buffer.from(secret))))disclosed=true;
  if(direction==='response'&&status===200&&corruptScope&&route.startsWith('/v1/scopes/'+corruptScope+'/events?')){
   const page=JSON.parse(body);assert.ok(page.events.length);const signature=Buffer.from(page.events[0].ed25519,'base64');assert.ok(signature.length);signature[0]^=1;page.events[0].ed25519=signature.toString('base64');corruptScope=null;return Buffer.from(JSON.stringify(page));
  }
  if(direction==='response'&&holdScope&&route.startsWith('/v1/scopes/'+holdScope+'/events?')){
   holdScope=null;lateSyncArrived();await new Promise(resolve=>{releaseLateSync=resolve;});
  }
 }});
 const actors=[];
 onCleanup(t,async attempt=>{
  releaseLateSync?.();
  for(const actor of actors){await attempt(async()=>{if(actor.created){if((await actor.session.client.account.session()).phase!=='authenticated')await actor.session.client.account.unlock({passphrase:actor.password,code:actor.code()});await actor.session.client.account.remove();}});await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile(process.env.PULCHRA_LEAVE_GAP==='1'?'test-results/fe-departure-cleanup-api.json':process.env.PULCHRA_AUTH_EXPIRY==='1'?'test-results/fe-ownership-authorization-expiry.json':'test-results/fe-ownership-authorization-api.json',JSON.stringify({...report,cleanup:'Owned hosts, account namespaces and disposable PostgreSQL/blob storage'},null,2)+'\n'));
 });
 await writeFile(path.join(dir,'package.json'),JSON.stringify({private:true,type:'module'}));
 const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 await exec(process.execPath,[npm,'install','--offline','--ignore-scripts','--omit=dev','--no-audit','--no-fund',archive],{cwd:dir,windowsHide:true,timeout:30000});
 const installed=createRequire(path.join(dir,'package.json'));
 const {startCentralHost}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library/central/node')));
 const {newRequestId}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library')));
 for(let i=0;i<3;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'host-'+i),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config},session=await startCentralHost(launch),password='Moderation!9-'+randomUUID();
  const actor={session,password,launch,created:false,code:()=>null};actors.push(actor);secrets.push(password);
  const setup=await session.client.account.create({username:'moderation_'+i,passphrase:password,mfa:i===0});
  if(i===0){actor.code=()=>{let bits='';for(const c of setup.secret)bits+='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0');const key=Buffer.from(bits.match(/.{8}/g).map(b=>parseInt(b,2)));const at=Buffer.alloc(8);at.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const digest=createHmac('sha256',key).update(at).digest(),offset=digest.at(-1)&15;return String((digest.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');};await session.client.account.confirmMfa({code:actor.code()});}
  actor.created=true;
  actor.identity=await session.client.server.enroll();await session.client.identity.publish({username:'moderation_'+i,displayName:'Moderator test '+i,listed:true});
 }
 let [a,b,c]=actors.map(v=>v.session.client);
 const target=actors[1].identity.identityId;
 await a.identity.get(target);await b.identity.get(actors[0].identity.identityId);
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Moderation',visibility:'private'});
 async function sync(client){for(let i=0;i<16;i++){const page=await client.message.sync(scopeId);assert.equal(typeof page.hasMore,'boolean');if(!page.hasMore)return;}throw Error('History remains pending');}
 async function revision(){await sync(a);return Number((await a.roles.list(scopeId)).revision);}
 async function offer(){const request={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};const value=await b.prekey.publish(request);return {request,value};}
 async function admit(bundle){await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:target,recipientDevice:actors[1].identity.deviceId,prekeyId:bundle.value.prekeyId});await b.community.join({scopeId,prekeyRequestId:bundle.request.requestId});}
 let departure,departureReceipt,otherScope,childScope,departedFile,retainedFile,departedMessage;
 try{
  report.stage='legitimate admission and transfer authorization';await admit(await offer());
  if(process.env.PULCHRA_LEAVE_FILES==='1'){
   report.stage='child channel and encrypted attachment before departure';
   childScope=(await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:await revision(),name:'Child cleanup',private:true})).scopeId;
   for(let i=0;i<16;i++){if(!(await a.message.sync(childScope)).hasMore)break;}
   departedFile=await a.file.create({requestId:newRequestId(),scopeId:childScope,filename:'departed.txt',mimeType:'text/plain',contentBase64:Buffer.from('Erase this child attachment').toString('base64')});
   for(let i=0;i<16;i++){if((await a.file.upload(departedFile.fileId)).availableRemotely)break;assert.ok(i<15);}
   await a.message.send({requestId:newRequestId(),scopeId:childScope,text:'Child attachment',attachments:[departedFile.fileId]});
   for(let i=0;i<16;i++){if(!(await a.message.sync(childScope)).hasMore)break;}
   assert.equal(Buffer.from((await a.file.content(departedFile.fileId)).contentBase64,'base64').toString(),'Erase this child attachment');
  }
  const rev=await revision();
  const authorizationInput={scopeId,revision:rev,identityId:target,passphrase:actors[0].password,code:actors[0].code()};
  const transfer={requestId:newRequestId(),scopeId,revision:rev,identityId:target,authorization:'0'.repeat(64)};
  await assert.rejects(a.community.transfer(transfer),e=>e.status===403);
  await assert.rejects(a.community.authorizeTransfer({...authorizationInput,passphrase:'Wrong password!9'}),e=>e.status===403);
  await assert.rejects(a.community.authorizeTransfer({...authorizationInput,code:null}),e=>e.status===403);
  await assert.rejects(a.community.authorizeTransfer({...authorizationInput,code:'invalid'}),e=>e.status===403);
  let watchProbed=false;
  const authorize=async()=>{
   let value;
   if(process.env.PULCHRA_AUTH_WATCH==='1'&&!watchProbed){
    watchProbed=true;const controller=new AbortController(),watch=a.account.watch({signal:controller.signal,pollInterval:250});
    try{
     assert.equal((await watch.next()).value.phase,'authenticated');
     const started=Date.now();
     const [authorization,observation]=await Promise.allSettled([a.community.authorizeTransfer({...authorizationInput,code:actors[0].code()}),watch.next()]);
     report.watchProbe={elapsedMs:Date.now()-started,authorization:authorization.status,observation:observation.status,...(observation.status==='rejected'?{errorCode:observation.reason.code,httpStatus:observation.reason.status}:{phase:observation.value.value.phase})};
     if(authorization.status==='rejected')throw authorization.reason;
     value=authorization.value;
     assert.equal(observation.status,'fulfilled','Account watcher failed during password reauthorization: '+JSON.stringify(report.watchProbe));
    }finally{controller.abort();await watch.return().catch(()=>{});}
   }else value=await a.community.authorizeTransfer({...authorizationInput,code:actors[0].code()});
   secrets.push(value.authorization);return value.authorization;
  };
  transfer.authorization=await authorize();
  await assert.rejects(b.community.transfer(transfer),e=>e.status===403);
  await assert.rejects(a.community.transfer({...transfer,identityId:actors[2].identity.identityId}),e=>e.status===403);
  transfer.authorization=await authorize();await assert.rejects(a.community.transfer({...transfer,revision:rev+1}),e=>e.status===403);
  transfer.authorization=await authorize();await a.account.lock();await a.account.unlock({passphrase:actors[0].password,code:actors[0].code()});
  await assert.rejects(a.community.transfer(transfer),e=>e.status===403);
  if(process.env.PULCHRA_AUTH_EXPIRY==='1'){
   report.stage='real-time grant expiry';transfer.authorization=await authorize();
   await new Promise(resolve=>setTimeout(resolve,121000));
   await assert.rejects(a.community.transfer(transfer),e=>e.status===403);
   report.checks.push('Actual issued grant rejected after121 seconds without clock override');
  }
  report.stage='actual transfer and exact retry';transfer.authorization=await authorize();const receipt=await a.community.transfer(transfer);
  assert.deepEqual(await a.community.transfer(transfer),receipt);
  await assert.rejects(a.community.transfer({...transfer,identityId:actors[2].identity.identityId}),e=>e.status===403);
  await sync(a);await sync(b);assert.equal((await b.community.ownership(scopeId)).owner,target);
  await assert.rejects(a.community.transfer({...transfer,requestId:newRequestId()}),e=>e.status===403);
  if(process.env.PULCHRA_LEAVE_GAP==='1'){
   report.stage='departed community removed from local catalog';
   otherScope=(await a.community.create({requestId:newRequestId(),name:'Keep this community',visibility:'private'})).scopeId;
   for(let i=0;i<16;i++){if(!(await a.message.sync(otherScope)).hasMore)break;}
   await a.message.send({requestId:newRequestId(),scopeId:otherScope,text:'Unrelated content survives'});
   for(let i=0;i<16;i++){if(!(await a.message.sync(otherScope)).hasMore)break;}
   if(departedFile)retainedFile=await a.file.create({requestId:newRequestId(),scopeId:otherScope,filename:'keep.txt',mimeType:'text/plain',contentBase64:Buffer.from('Keep this attachment').toString('base64')});
   departedMessage=await a.message.send({requestId:newRequestId(),scopeId,text:'Remove this local content'});await sync(a);
   assert.ok((await a.message.read(scopeId)).messages.some(row=>row.text==='Remove this local content'));
   await a.community.select({scopeId});
   departure={requestId:newRequestId(),scopeId,revision:Number((await a.community.ownership(scopeId)).revision),successorIdentity:null};
   let delayedSync;
   if(process.env.PULCHRA_LEAVE_LATE_SYNC==='1'){
    const arrived=new Promise(resolve=>{lateSyncArrived=resolve;});holdScope=scopeId;
    delayedSync=a.message.sync(scopeId).then(value=>({value}),error=>({error}));
    let timer;try{await Promise.race([arrived,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Sync never reached response gate')),10000);})]);}finally{clearTimeout(timer);}
   }
   const crashPoint=process.env.PULCHRA_LEAVE_CRASH;
   if(crashPoint){
    assert.ok(['before_sql_commit','after_sql_commit','after_anchor'].includes(crashPoint));
    const root=path.join(dir,'host-0'),stores=(await readdir(root,{recursive:true})).filter(name=>path.basename(name)==='account-v2.sqlite3');
    assert.equal(stores.length,1,'One disposable account store');const store=path.dirname(path.join(root,stores[0]));
    await writeFile(path.join(store,'.acceptance-fault'),crashPoint+'\ncrash');
    await assert.rejects(a.community.leave(departure));
    assert.equal(await readFile(path.join(store,'.acceptance-fault-hit'),'utf8'),crashPoint+'\ncrash');
    await actors[0].session.stop();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;
    assert.equal((await a.account.session()).phase,'locked');
    await a.account.unlock({passphrase:actors[0].password,code:actors[0].code()});
    if(crashPoint==='after_anchor')assert.ok(!(await a.community.list()).communities.some(row=>row.scopeId===scopeId));
    else assert.ok((await a.message.read(scopeId)).messages.some(row=>row.text==='Remove this local content'));
    report.checks.push('Actual host crash at '+crashPoint+'; locked restart preserves atomic pre/post-anchor state');
   }
   try{departureReceipt=await a.community.leave(departure);}finally{releaseLateSync?.();}
   if(delayedSync){const result=await delayedSync;assert.equal(result.error?.status,403,'Late sync must fail after local scope erasure');report.checks.push('Already-fetched sync response rejected after departure; cannot restore local content');}
   assert.deepEqual(await a.community.leave(departure),departureReceipt);
   await assert.rejects(a.community.members({scopeId}),e=>e.status===403);
   assert.ok(!(await a.community.list()).communities.some(row=>row.scopeId===scopeId),'Confirmed departure must remove the local community catalog entry');
   await assert.rejects(a.message.read(scopeId),e=>e.status===403);
   assert.equal((await a.community.selection()).scopeId,null);
   assert.deepEqual((await a.message.read(otherScope)).messages.map(row=>row.text),['Unrelated content survives']);
   if(departedFile){
    await assert.rejects(a.message.read(childScope),e=>e.status===403);
    await assert.rejects(a.file.content(departedFile.fileId),e=>e.status===403);
    assert.equal((await a.file.cache()).cachedCiphertextBytes,retainedFile.ciphertextBytes);
    assert.equal(Buffer.from((await a.file.content(retainedFile.fileId)).contentBase64,'base64').toString(),'Keep this attachment');
    report.checks.push('Child-channel history and attachment access erased; cached ciphertext reclaimed; unrelated attachment preserved');
   }
   report.checks.push('Departure removes catalog/history/selection; exact retry; unrelated community and plaintext remain usable');
  }
  report.stage='restart retains exact request receipt';for(const actor of actors)await actor.session.stop();await remote.restart();
  for(const actor of actors){actor.session=await startCentralHost(actor.launch);await actor.session.client.account.unlock({passphrase:actor.password,code:actor.code()});}
  [a,b,c]=actors.map(v=>v.session.client);
  if(departure){
   assert.deepEqual(await a.community.leave(departure),departureReceipt);
   assert.ok(!(await a.community.list()).communities.some(row=>row.scopeId===scopeId));
   await assert.rejects(a.message.read(scopeId),e=>e.status===403);
   assert.deepEqual((await a.message.read(otherScope)).messages.map(row=>row.text),['Unrelated content survives']);
   if(departedFile){
    await assert.rejects(a.file.content(departedFile.fileId),e=>e.status===403);
    assert.equal((await a.file.cache()).cachedCiphertextBytes,retainedFile.ciphertextBytes);
    assert.equal(Buffer.from((await a.file.content(retainedFile.fileId)).contentBase64,'base64').toString(),'Keep this attachment');
   }
   report.checks.push('Departure receipt and erased visibility survive host/server restart; unrelated content survives');
   if(process.env.PULCHRA_LEAVE_READMISSION==='1'){
    report.stage='fresh admission survives old departure retry';
    await sync(b);
    report.stage='remaining owner rotates after departure';
    await b.community.rotateAfterLeave({requestId:newRequestId(),scopeId,departureSequence:Number(departureReceipt.sequence)});
    await sync(b);
    const request={requestId:newRequestId(),scopeId,senderIdentity:actors[1].identity.identityId,senderDevice:actors[1].identity.deviceId};
    const bundle=await a.prekey.publish(request);
    report.stage='new owner admits former owner';delete report.lastServerDenial;
    await b.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:actors[0].identity.identityId,recipientDevice:actors[0].identity.deviceId,prekeyId:bundle.prekeyId});
    await a.community.join({scopeId,prekeyRequestId:request.requestId});
    report.stage='new owner syncs its admission';
    if(process.env.PULCHRA_ADMISSION_SIGNATURE==='1'){
     corruptScope=scopeId;await assert.rejects(b.message.sync(scopeId),error=>error.status===403);assert.equal(corruptScope,null);
     report.checks.push('Tampered successor admission signature rejected before cursor advancement; unmodified retry must still succeed');
    }
    await sync(b);
    await b.message.send({requestId:newRequestId(),scopeId,text:'Newly authorized content'});
    report.stage='erased history requires a fresh encrypted grant';
    let pending=false;
    for(let i=0;i<8;i++){const page=await a.history.refresh({scopeId});if(page.status==='pending_client_grant'){pending=true;break;}}
    assert.ok(pending,'Erased historical key must remain explicitly pending');
    assert.deepEqual((await a.message.read(scopeId)).messages,[]);
    const historyOffer={requestId:newRequestId(),scopeId,senderIdentity:actors[1].identity.identityId,senderDevice:actors[1].identity.deviceId};
    const historyBundle=await a.prekey.publish(historyOffer);
    await b.history.grant({requestId:newRequestId(),scopeId,sourceSequence:Number(departedMessage.sequence),recipientIdentity:actors[0].identity.identityId,recipientDevice:actors[0].identity.deviceId,prekeyId:historyBundle.prekeyId});
    await a.history.accept({scopeId,sourceSequence:Number(departedMessage.sequence),prekeyRequestId:historyOffer.requestId});
    report.stage='re-admitted former owner syncs newly granted history';
    await sync(a);
    const restored=['Remove this local content','Newly authorized content'];
    assert.deepEqual((await a.message.read(scopeId)).messages.map(row=>row.text),restored);
    assert.deepEqual(await a.community.leave(departure),departureReceipt);
    assert.ok((await a.community.list()).communities.some(row=>row.scopeId===scopeId));
    assert.deepEqual((await a.message.read(scopeId)).messages.map(row=>row.text),restored);
    report.checks.push('Re-admission leaves erased history pending until a fresh legitimate encrypted grant; new content and newly granted history survive old departure retry');
   }
  }else assert.deepEqual(await a.community.transfer(transfer),receipt);
  assert.equal((await b.community.ownership(scopeId)).owner,target);
  assert.equal(disclosed,false);report.checks.push('Password and MFA required; target/revision/account binding; lock invalidation; one-use grant; signed transfer; exact retry and changed replay denial; restart persistence; no authorization/password on public server');report.status='PASS';
 }catch(error){report.failure=String(error);throw error;}
});
