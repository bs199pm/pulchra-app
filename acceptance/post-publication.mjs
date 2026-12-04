import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('post publication waits for encrypted files through installed SDK',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-post-publication-');
 const reading=process.env.PULCHRA_FE_POST_READ==='1';
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/post-publication-release/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(JSON.parse(await readFile('package.json','utf8')).dependencies['@pulchra/standard-library'].replace(/^file:/,''))).digest('hex'),checks:[]};
 const actors=[];
 const remote=await centralServer(t,artifacts.server);
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{
   if(actor.stopped){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
   if(actor.created)await actor.session.client.account.remove();
  });await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-post-publication.json',JSON.stringify(report,null,2)+'\n'));
 });
 for(let i=0;i<2;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,'vault-'+i),allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config};const session=await startCentralHost(launch);
  const actor={session,launch,password:'Cleanup!9-'+randomUUID(),created:false,stopped:false};actors.push(actor);
  await session.client.account.create({username:'cleanup_authority_'+i,passphrase:actor.password});actor.created=true;
  actor.identity=await session.client.server.enroll();await session.client.identity.publish({username:'cleanup_authority_'+i,displayName:'Cleanup '+i,listed:true});
 }
 let [a,b]=actors.map(actor=>actor.session.client);
 await a.identity.get(actors[1].identity.identityId);await b.identity.get(actors[0].identity.identityId);
 const input={requestId:newRequestId(),followersOnly:false,text:'Post with complete encrypted attachment'};
 if(process.env.PULCHRA_FE_POST_BATCH==='1')Object.assign(input,{text:'',nsfw:true,spoilered:true});
 const prepared=await a.post.prepare(input),scopeId=prepared.scopeId;
 assert.deepEqual(await a.post.prepare(input),prepared);
 await assert.rejects(a.post.prepare({...input,text:'Changed prepare retry'}),e=>e.status===403);
 const gallery={identityId:actors[0].identity.identityId,after:''};
 assert.deepEqual((await a.post.list(gallery)).items,[]);assert.deepEqual((await b.post.list(gallery)).items,[]);
 const bytes=Buffer.from('Encrypted post attachment remains on device until uploaded');
 const file=(await a.file.create({requestId:newRequestId(),scopeId,filename:'post.txt',mimeType:'text/plain',contentBase64:bytes.toString('base64')})).fileId;
 const publish={requestId:input.requestId,attachments:[file]};
 await assert.rejects(a.post.publish(publish),e=>e.status===403);
 assert.deepEqual((await b.post.list(gallery)).items,[]);
 for(let i=0;i<8;i++){if((await a.file.upload(file)).availableRemotely)break;assert.ok(i<7);}
 assert.deepEqual((await b.post.list(gallery)).items,[]);
 await actors[0].session.stop();actors[0].stopped=true;await remote.restart();
 actors[0].session=await startCentralHost(actors[0].launch);actors[0].stopped=false;a=actors[0].session.client;
 await a.account.unlock({passphrase:actors[0].password});assert.deepEqual(await a.post.prepare(input),prepared);
 const published=await a.post.publish(publish);assert.deepEqual(await a.post.publish(publish),published);
 await assert.rejects(a.post.publish({...publish,attachments:[]}),e=>e.status===403);
 assert.equal((await b.post.list(gallery)).items.length,1);
 if(reading)await assert.rejects(b.post.read({scopeId}),e=>e.status===403);
 await b.post.join({requestId:newRequestId(),scopeId});
 await assert.rejects(b.post.preview({scopeId}),e=>e.status===403);
 const pre={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};
 const offer=await b.prekey.publish(pre);
 const sync=async client=>{for(let i=0;i<16;i++){if(!(await client.message.sync(scopeId)).hasMore)return;}throw Error('Bounded post sync incomplete');};
 await sync(a);await a.keys.provision({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:offer.prekeyId});
 await b.keys.accept({scopeId,prekeyRequestId:pre.requestId});await sync(b);
 const preview=await b.post.preview({scopeId});assert.equal(preview.message.text,input.text);assert.deepEqual(preview.message.attachments,[file]);
 if(reading||process.env.PULCHRA_FE_POST_READ_GAP==='1'){
  const policy=await a.social.policy();
  await a.social.change({requestId:newRequestId(),kind:'posts.sharing',targetIdentity:actors[0].identity.identityId,revision:Number(policy.revision),value:false});
  assert.equal((await a.post.list(gallery)).items.length,1);
  await assert.rejects(a.post.preview({scopeId}),e=>e.status===403);
  await assert.rejects(b.post.preview({scopeId}),e=>e.status===403);
  assert.equal((await b.message.history({scopeId})).messages.find(row=>row.operationId===published.operationId).text,input.text);
  if(reading){
   const authorRead=await a.post.read({scopeId});assert.equal(authorRead.message.text,input.text);
   if(process.env.PULCHRA_FE_POST_BATCH==='1'){
    assert.equal(authorRead.nsfw,true);assert.equal(authorRead.spoilered,true);
    assert.deepEqual((await a.message.get(scopeId,published.operationId)).message,authorRead.message);
    assert.deepEqual(await b.file.description(file),{fileId:file,scopeId,filename:'post.txt',mimeType:'text/plain',plaintextBytes:bytes.length});
    assert.equal((await b.message.get(scopeId,'op_'+ 'a'.repeat(52))).message,null);
   }
   if(process.env.PULCHRA_FE_POST_CARD==='1'){
    assert.equal(authorRead.reactionCount,'0','Gallery needs an authoritative reaction count');
    assert.equal(authorRead.sharingEnabled,false,'Gallery must retain current sharing policy');
    assert.ok(Number.isSafeInteger(authorRead.updatedAtMs)&&authorRead.updatedAtMs>0,'Gallery needs the accepted current-object timestamp');
    const reaction={requestId:newRequestId(),scopeId,operationId:published.operationId,revision:0,active:true,reaction:'card-count'};
    const receipt=await b.message.react(reaction);assert.deepEqual(await b.message.react(reaction),receipt);
    assert.equal((await a.post.read({scopeId})).reactionCount,'1');
    await b.message.react({...reaction,requestId:newRequestId(),revision:1,active:false});
    assert.equal((await a.post.read({scopeId})).reactionCount,'0');
   }
   assert.equal((await b.post.read({scopeId})).message.text,input.text);
  }else{
  report.checks=['GAP CONFIRMED: owner gallery still lists published post with sharing disabled; embed preview denies owner and recipient while authorized encrypted history remains readable'];
  report.limits='Producer read-contract gap reproduction, not successful gallery presentation';report.status='PASS';return;
  }
 }
 await actors[0].session.stop();actors[0].stopped=true;await actors[1].session.stop();actors[1].stopped=true;await remote.restart();
 actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
 assert.equal((await (reading?b.post.read({scopeId}):b.post.preview({scopeId}))).message.operationId,published.operationId);
 await b.file.download(file);assert.equal((await b.file.content(file)).contentBase64,bytes.toString('base64'));
 actors[0].session=await startCentralHost(actors[0].launch);actors[0].stopped=false;a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});await sync(a);
 const current=(await a.post.list(gallery)).items.find(item=>item.scopeId===scopeId);
 await a.post.audience({requestId:newRequestId(),scopeId,revision:Number(current.revision),followersOnly:true});
 assert.deepEqual((await b.post.list(gallery)).items,[]);await assert.rejects(b.post.preview({scopeId}),e=>e.status===403);

 if(reading){
  await assert.rejects(b.post.read({scopeId}),e=>e.status===403);
  await sync(a);const owned=await a.post.read({scopeId});assert.equal(owned.message.text,input.text);
  let objectRevision=Number(owned.message.objectRevision);
  if(process.env.PULCHRA_FE_POST_BATCH==='1'){
   const edit={requestId:newRequestId(),scopeId,operationId:owned.message.operationId,objectRevision,text:'Edited caption',nsfw:false,spoilered:true};
   const receipt=await a.post.edit(edit);assert.deepEqual(await a.post.edit(edit),receipt);await sync(a);
   const updated=await a.post.read({scopeId});assert.equal(updated.message.text,'Edited caption');assert.equal(updated.nsfw,false);assert.equal(updated.spoilered,true);
   assert.equal((await a.message.get(scopeId,owned.message.operationId)).message.text,'Edited caption');objectRevision=Number(updated.message.objectRevision);
  }
  await a.message.remove({requestId:newRequestId(),scopeId,operationId:owned.message.operationId,objectRevision});
  await assert.rejects(a.post.read({scopeId}),e=>e.status===403);
  report.readBoundary='PASS: authorized author/recipient read with sharing disabled; embed still denied; unadmitted, changed audience and deleted content denied; recipient host/server restart and ciphertext decryption';
 }
 if(process.env.PULCHRA_FE_POST_ORDER==='1'){
  const posts=[];
  for(let i=0;i<6;i++)posts.push(await a.post.create({requestId:newRequestId(),followersOnly:false,text:'Ordered post '+i}));
  const all=async(sort,direction)=>{let after='',items=[];for(let i=0;i<4;i++){const page=await a.post.list({...gallery,after,sort,direction});items.push(...page.items);if(!page.next)return items;assert.notEqual(page.next,after);after=page.next;}throw Error('Post pages did not terminate');};
  assert.deepEqual((await all('age','asc')).map(row=>row.scopeId),posts.map(row=>row.scopeId));
  assert.deepEqual((await all('age','desc')).map(row=>row.scopeId),posts.map(row=>row.scopeId).reverse());
  const order={scopeIds:posts.map(row=>row.scopeId).reverse()};assert.deepEqual(await a.post.order(order),order);assert.deepEqual(await a.post.order(order),order);
  await assert.rejects(b.post.order(order),e=>e.status===403);
  await assert.rejects(a.post.order({scopeIds:[order.scopeIds[0],order.scopeIds[0]]}),e=>e.status===403);
  assert.deepEqual((await all('curated','asc')).map(row=>row.scopeId),order.scopeIds);
  const liked=posts[2];await a.message.react({requestId:newRequestId(),scopeId:liked.scopeId,operationId:liked.operationId,revision:0,active:true,reaction:'ordered'});
  assert.equal((await all('reactions','desc'))[0].scopeId,liked.scopeId);
  const pinned=posts[1];await a.message.pin({requestId:newRequestId(),scopeId:pinned.scopeId,operationId:pinned.operationId,revision:0,active:true});
  assert.equal((await all('curated','asc'))[0].scopeId,pinned.scopeId);
  const cursor=(await a.post.list({...gallery,sort:'age',direction:'asc'})).next;
  await assert.rejects(a.post.list({...gallery,after:cursor,sort:'age',direction:'desc'}),e=>e.status===403);
  await actors[0].session.stop();actors[0].stopped=true;await remote.restart();actors[0].session=await startCentralHost(actors[0].launch);actors[0].stopped=false;a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
  const restored=await all('curated','asc');assert.equal(restored[0].scopeId,pinned.scopeId);assert.deepEqual(restored.filter(row=>!row.pinned).map(row=>row.scopeId),order.scopeIds.filter(id=>id!==pinned.scopeId));
  report.orderBoundary='PASS: six posts across bounded pages; age both directions; reaction ordering; curated owner order/exact retry; foreign and duplicate denial; pin priority; mismatched cursor denial; server/host restart persistence';
 }
 report.checks=['Prepare/upload remain absent from both public and owner post galleries','Incomplete encrypted file blocks publication; changed prepare/publish retries rejected','Host/server restart preserves prepared post and exact publication receipt; gallery has one post','Recipient obtains keys through legitimate join/provisioning; owner offline restart and file decryption pass','Changing audience to followers-only denies the previous non-follower viewer'];report.status='PASS';
});
