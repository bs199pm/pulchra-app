import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library/central';
import {centralServer} from './central-server-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';

test('shared host change stream sleeps when idle and resumes ordered delivery after restart',{timeout:180000},async t=>{
  const dir=await testDirectory(t,'fe-change-stream-');
  const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE11_ARTIFACTS??'../pulchra-host-v2/test-results/fe-p11-inbox/artifacts.json'));
  const remote=await centralServer(t,artifacts.server);
  assert.equal((await fetch(remote.origin+'/v1/changes')).status,401);
  const password=randomBytes(24).toString('hex')+'A!';
  const sessions=[];
  onCleanup(t,async attempt=>{
    for(const {client,stop} of sessions){
      await attempt(async()=>{if((await client.account.session()).phase!=='authenticated')await client.account.unlock({passphrase:password});await client.account.remove();});
      await attempt(stop);
    }
  });
  for(const username of ['stream_owner','stream_member']){
    const config=path.join(dir,username+'.json');
    await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,username),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
    const host=await startCentralHost({binary:artifacts.host.path,sha256:artifacts.host.sha256,config});
    sessions.push(host);await host.client.account.create({username,passphrase:password});
    host.identity=await host.client.server.enroll();await host.client.identity.publish({username,displayName:username,listed:true});
  }
  const [owner,member]=sessions;
  const a=owner.client,b=member.client;
  await a.identity.get(member.identity.identityId);await b.identity.get(owner.identity.identityId);
  const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Stream check',visibility:'private'});
  const requestId=newRequestId();
  const bundle=await b.prekey.publish({requestId,scopeId,senderIdentity:owner.identity.identityId,senderDevice:owner.identity.deviceId});
  await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:member.identity.identityId,recipientDevice:member.identity.deviceId,prekeyId:bundle.prekeyId});
  await b.community.join({scopeId,prekeyRequestId:requestId});await a.message.sync(scopeId);
  const privateRoom=await a.community.create({requestId:newRequestId(),name:'Unshared scope',visibility:'private'});
  while((await a.message.sync(privateRoom.scopeId)).hasMore){}
  await assert.rejects(b.message.sync(privateRoom.scopeId));
  const counts={};const originalFetch=globalThis.fetch;
  let localOrigin,privateHint=false,tail='',blockedHint=false,checkingBlock=false;

  globalThis.fetch=async(url,init)=>{
    const route=new URL(url).pathname;counts[route]=(counts[route]??0)+1;
    const response=await originalFetch(url,init);
    if(route!=='/v1/changes')return response;
    localOrigin=new URL(url).origin;
    const body=response.body.pipeThrough(new TransformStream({transform(bytes,writer){
      const text=tail+new TextDecoder().decode(bytes);
      privateHint ||= text.includes(privateRoom.scopeId);
      if(checkingBlock && text.includes('signal/typing/'+scopeId))blockedHint=true;
      tail=text.slice(-80);
      writer.enqueue(bytes);
    }}));
    return new Response(body,{status:response.status,headers:response.headers});
  };
  const controller=new AbortController();const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(65000)]);
  try{
    const account=b.account.watch({signal}),transfers=b.file.watchTransfers({signal});
    assert.equal((await account.next()).value.phase,'authenticated');assert.deepEqual((await transfers.next()).value,[]);
    const typing=b.signals.watch({scopeId,kind:'typing',after:''},{signal});
    assert.deepEqual((await typing.next()).value.items,[]);
    const activity=b.notification.scopeChanges({signal});
    assert.equal((await activity.next()).value,null);
    const inbox=b.inbox.changes({signal});
    assert.equal((await inbox.next()).done,false);
    assert.deepEqual((await b.inbox.list({limit:4})).items,[]);
    const events=b.message.events(scopeId,{signal});
    // Leave the iterator open between messages (breaking a for-await loop closes it).
    async function readText(){for(;;){const {value,done}=await events.next();assert.ok(!done);if(value.type==='message')return value.message.text;}}
    const beforeRestart=readText();beforeRestart.catch(()=>{});
    await new Promise(r=>setTimeout(r,3500));
    const baseline={...counts};
    await new Promise(r=>setTimeout(r,4000));
    assert.deepEqual(counts,baseline,'an idle account, transfer and message watch must perform no repeated reads');
    assert.equal(counts['/v1/changes'],1);
    assert.equal((await originalFetch(localOrigin+'/v1/changes')).status,403);
    const follower=owner.identity.identityId,recipient=member.identity.identityId;
    await b.social.change({requestId:newRequestId(),kind:'follow.policy',targetIdentity:recipient,revision:0,value:true});
    await a.social.change({requestId:newRequestId(),kind:'follow.set',targetIdentity:recipient,revision:0,value:true});
    await inbox.next();
    const pending=(await b.inbox.list({limit:4})).items;
    assert.ok(pending.some(row=>row.actorId===follower && row.pending));
    const edge=await b.social.pair(follower);
    await b.social.change({requestId:newRequestId(),kind:'follow.decide',targetIdentity:follower,revision:Number(edge.revision),value:true});
    await inbox.next();assert.equal((await b.inbox.list({limit:4})).items[0].pending,false);
    await b.inbox.update({action:'read_all',ids:[]});
    await inbox.next();assert.equal((await b.inbox.list({limit:4})).items[0].read,true);
    await a.signals.publish({scopeId,kind:'typing',active:true});
    assert.ok((await typing.next()).value.items.some(item=>item.identityId===owner.identity.identityId));
    assert.deepEqual((await typing.next()).value.items,[],'typing expires without a new publish');
    await a.message.send({scopeId:privateRoom.scopeId,requestId:newRequestId(),text:'separate scope'});
    await a.message.send({scopeId,requestId:newRequestId(),text:'one'});
    assert.equal(await beforeRestart,'one');assert.equal(privateHint,false);
    assert.deepEqual((await activity.next()).value,[scopeId]);
    const message=(await b.message.read(scopeId)).messages.find(row=>row.text==='one');
    assert.equal(message.lastReactionSequence,'0');
    while((await a.message.sync(scopeId)).hasMore){}
    await a.message.react({requestId:newRequestId(),scopeId,operationId:message.operationId,reaction:'\u{1F44D}',revision:0,active:true});
    while((await b.message.sync(scopeId)).hasMore){}
    const reacted=(await b.message.read(scopeId)).messages.find(row=>row.text==='one');
    assert.ok(BigInt(reacted.lastReactionSequence)>BigInt(message.sequence));
    const reactions=await b.message.reactions({scopeId,operationId:message.operationId,after:''});
    assert.equal(reactions.items[0].reaction,'\u{1F44D}');
    const offered=await b.notification.list({scopeId,after:0});
    if(offered.requiresAcknowledgment)await b.notification.ack({scopeId,through:Number(offered.nextAfter)});
    assert.equal((await b.notification.list({scopeId,after:0})).requiresAcknowledgment,false);
    const afterRestart=readText();afterRestart.catch(()=>{});await remote.restart();
    await a.message.send({scopeId,requestId:newRequestId(),text:'two'});
    assert.equal(await afterRestart,'two');
    await inbox.next();assert.equal((await b.inbox.list({limit:4})).items[0].read,true);
    while((await a.message.sync(scopeId)).hasMore){}
    await b.social.change({requestId:newRequestId(),kind:'block.set',targetIdentity:owner.identity.identityId,revision:Number((await b.social.pair(follower)).revision),value:true});
    await inbox.next();assert.deepEqual((await b.inbox.list({limit:4})).items,[]);
    tail='';checkingBlock=true;
    await a.signals.publish({scopeId,kind:'typing',active:true});
    await a.message.send({scopeId,requestId:newRequestId(),text:'after blocked signal'});
    assert.equal(await readText(),'after blocked signal');
    assert.equal(blockedHint,false,'scope viewers must not see a blocked actor signal hint');
    const denied=readText();denied.catch(()=>{});
    await a.member.remove({requestId:newRequestId(),scopeId,revision:Number((await a.roles.list(scopeId)).revision),identityId:member.identity.identityId});
    await assert.rejects(Promise.race([denied,new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error('membership change did not wake the reader')),5000);t.unref();})]),e=>e.status===403);
    const locked=account.next();locked.catch(()=>{});await b.account.lock();assert.equal((await locked).value.phase,'locked');
    assert.equal(privateHint,false);
    console.log('Anonymous stream requests denied, private scope hints isolated. One shared SDK stream, zero idle reads, remote commit wake, ordered catch-up through a server restart, membership revocation and local lock verified');
  }finally{controller.abort();globalThis.fetch=originalFetch;}
});
