import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('conversation invitation discovery through installed SDK',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-conversation-discovery-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/post-publication-release-2/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(JSON.parse(await readFile('package.json','utf8')).dependencies['@pulchra/standard-library'].replace(/^file:/,''))).digest('hex'),checks:[]};
 const actors=[];let corruptCredentials=false,corruptedCredentials=false,corruptAdmission=false,corruptedAdmission=false;
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{if(process.env.PULCHRA_FE_OFFENCES==='1'&&direction==='response'&&(path.endsWith('/offences')||path.includes('/events?')))console.info('offence-read-response',path,status,body.toString().slice(0,200));if(direction==='response'&&status>=400&&(path==='/v1/operations'||path.startsWith('/v1/blobs/')||path.endsWith('/post-view')))console.info('publication rejection',path,status,body.toString().slice(0,256));if(direction==='response'&&status===200&&path.endsWith('/key-package')&&corruptAdmission){const value=JSON.parse(body.toString());const record=Buffer.from(value.record,'base64');record[record.length-1]^=1;value.record=record.toString('base64');corruptedAdmission=true;return Buffer.from(JSON.stringify(value));}if(direction==='response'&&status===200&&path.includes('/events?')&&corruptCredentials){const value=JSON.parse(body.toString());for(const event of value.events??[]){if(event.rootEd){const key=Buffer.from(event.rootEd,'base64');key[0]^=1;event.rootEd=key.toString('base64');corruptedCredentials=true;}}return Buffer.from(JSON.stringify(value));}if(direction==='response'&&(path.includes('conversation-requests')||path.startsWith('/v1/profiles/')||path.startsWith('/v1/prekeys')||path.includes('/key-package')))console.info('discovery response',path,status);}});
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{
   if(actor.stopped){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
   if(actor.created)await actor.session.client.account.remove();
  });await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-conversation-discovery.json',JSON.stringify(report,null,2)+'\n'));
 });
 const edges=process.env.PULCHRA_FE_MEMBERSHIP_EDGES==='1';
 for(let i=0;i<(edges?4:2);i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,'vault-'+i),...(process.env.PULCHRA_FE_PROFILE_APPEARANCE==='1'?{media_tools_dir:path.resolve('../pulchra-host-v2/media-tools')}:{}),allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config};const session=await startCentralHost(launch);
  const actor={session,launch,password:'Cleanup!9-'+randomUUID(),created:false,stopped:false};actors.push(actor);
  await session.client.account.create({username:'cleanup_authority_'+i,passphrase:actor.password});actor.created=true;
  actor.identity=await session.client.server.enroll();if(process.env.PULCHRA_FE_PROFILE_UNPUBLISHED!=='1'||i!==1)await session.client.identity.publish({username:'cleanup_authority_'+i,displayName:'Cleanup '+i,listed:true});
 }
 let [a,b]=actors.map(actor=>actor.session.client);
 const sync=async(client,scopeId)=>{for(let i=0;i<16;i++){if(!(await client.message.sync(scopeId)).hasMore)return;}throw Error('Bounded sync did not complete');};

 if(process.env.PULCHRA_FE_OFFENCES==='1'){
  report.stage='bounded encrypted offence catalog through installed SDK';
  const scopeId=(await a.community.create({requestId:newRequestId(),name:'Offence acceptance'})).scopeId;
  assert.deepEqual((await a.offences.read(scopeId)).items,[]);
  const definition={id:'offence_'+'a'.repeat(51)+'q',version:1,name:'Unwanted content',description:'Private community offence description',enabled:true,targets:['post','member']};
  const change={requestId:newRequestId(),scopeId,revision:1,definition};
  const receipt=await a.offences.change(change);assert.deepEqual(await a.offences.change(change),receipt);
  await assert.rejects(a.offences.change({...change,definition:{...definition,name:'Changed retry'}}),e=>e.status===403);
  report.stage='read offence after explicit ordinary sync';await sync(a,scopeId);console.info('offence ordinary sync passed');
  assert.deepEqual((await a.offences.read(scopeId)).items,[definition]);
  const policy={kind:'policy',enabled:true,approval:true,automatic:true,maxDuration:60,maxUses:10,defaultDuration:30,defaultUses:1,noExpiry:false,unlimited:false};
  await a.invite.change({requestId:newRequestId(),scopeId,revision:2,change:policy});
  const invitation=(await a.invite.change({requestId:newRequestId(),scopeId,revision:3,change:{kind:'create',duration:30,maxUses:1,automatic:true}})).invite;
  await b.invite.change({requestId:newRequestId(),scopeId,revision:0,change:{kind:'redeem',serverUrl:invitation.serverUrl,networkId:invitation.networkId,token:invitation.token}});
  await a.identity.get(actors[1].identity.identityId);await b.identity.get(actors[0].identity.identityId);await sync(a,scopeId);
  const key={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};
  const offer=await b.prekey.publish(key);
  await a.keys.provision({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:offer.prekeyId});
  await b.keys.accept({scopeId,prekeyRequestId:key.requestId});
  assert.deepEqual((await b.offences.read(scopeId)).items,[definition]);assert.equal((await b.offences.read(scopeId)).canManage,false);
  const before=await a.offences.read(scopeId);const edited={...definition,version:2,name:'Archived unwanted content',enabled:false};
  await assert.rejects(b.offences.change({requestId:newRequestId(),scopeId,revision:Number(before.revision),definition:edited}),e=>e.status===403);
  const update={requestId:newRequestId(),scopeId,revision:Number(before.revision),definition:edited};await a.offences.change(update);
  assert.deepEqual((await b.offences.read(scopeId)).items,[edited]);
  await assert.rejects(a.offences.change({requestId:newRequestId(),scopeId,revision:Number((await a.offences.read(scopeId)).revision),definition:{...edited,version:4}}),e=>e.status===403);
  for(const actor of actors){await actor.session.stop();actor.stopped=true;}await remote.restart();
  for(const actor of actors){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
  [a,b]=actors.map(actor=>actor.session.client);assert.deepEqual((await a.offences.read(scopeId)).items,[edited]);assert.deepEqual((await b.offences.read(scopeId)).items,[edited]);
  assert.deepEqual(await a.offences.change(change),receipt);
  await a.member.remove({requestId:newRequestId(),scopeId,revision:Number((await a.offences.read(scopeId)).revision),identityId:actors[1].identity.identityId});
  await assert.rejects(b.offences.read(scopeId),e=>e.status===403);
  report.status='PASS';report.offences='Encrypted create/edit/archive, immutable version/exact retry, legitimate member read, unauthorized write/removal denial and real host/server restart';
  report.limits='Installed SDK API acceptance only; retained editor/selector rendered acceptance remains separate.';return;
 }
 if(process.env.PULCHRA_FE_PROFILE_APPEARANCE==='1'){
  report.stage='signed appearance and encrypted profile assets through real SDK';
  const chat=await a.profileChat.create({requestId:newRequestId(),postingPolicy:0});
  await sync(a,chat.scopeId);
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZaUAAAAASUVORK5CYII=';
  const asset=await a.file.create({requestId:newRequestId(),scopeId:chat.scopeId,filename:'profile.png',mimeType:'image/png',contentBase64:png});
  for(let i=0;i<8;i++)if((await a.file.upload(asset.fileId)).availableRemotely)break;
  const old=await a.profile.getPublic(),appearance={profilePicture:{backgroundColor:'#123456',imageMediaID:asset.fileId},profileTheme:{pageBackgroundMediaID:asset.fileId,pageBackgroundColor:'#202020'},displayNameStyle:{effect:'solid',colorStop1:'#abcdef',letterSpacing:1},typingIndicator:'writing'};
  const update={requestId:newRequestId(),revision:Number(old.revision),username:old.username,displayName:old.displayName,bio:old.bio,listed:true,appearance};
  const receipt=await a.profile.setPublic(update);assert.deepEqual(await a.profile.setPublic(update),receipt);
  assert.equal((await a.account.profile()).avatarState,'present');assert.deepEqual((await b.identity.get(old.identityId)).appearance,appearance);
  let opened;
  for(let i=0;i<8;i++){
   await a.profile.getPublic();await b.identity.get(old.identityId);
   try{await b.file.download(asset.fileId);opened=await b.file.content(asset.fileId);break;}catch(error){if(![403,503].includes(error.status))throw error;}
  }
  assert.ok(opened,'normal profile reads must provision the encrypted image');assert.equal(opened.contentBase64,(await a.file.content(asset.fileId)).contentBase64);
  await actors[1].session.stop();actors[1].stopped=true;actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
  assert.deepEqual((await b.identity.get(old.identityId)).appearance,appearance);assert.equal((await b.file.content(asset.fileId)).contentBase64,opened.contentBase64);
  const current=await a.profile.getPublic();await a.profile.setPublic({...update,requestId:newRequestId(),revision:Number(current.revision),appearance:{typingIndicator:'typing'}});
  assert.equal((await a.account.profile()).avatarState,'absent');assert.deepEqual((await b.identity.get(old.identityId)).appearance,{typingIndicator:'typing'});
  report.appearance='PASS: signed metadata, exact retry, host encrypted asset delivery/decryption, recipient restart and removal';
  if(process.env.PULCHRA_FE_POST_VISITOR!=='1'){report.status='PASS';return;}
 }
 if(process.env.PULCHRA_FE_POST_VISITOR==='1'){
  const input={requestId:newRequestId(),followersOnly:false,text:'Cross-account encrypted gallery caption'};
  const post=await a.post.prepare(input);await a.post.publish({requestId:input.requestId,attachments:[]});
  const listed=await b.post.list({identityId:actors[0].identity.identityId});assert.equal(listed.items[0].scopeId,post.scopeId);
  if(process.env.PULCHRA_FE_POST_READ==='1'){
   report.stage='ordinary gallery post.read initiates authorized join and encrypted key delivery';
   await assert.rejects(b.post.read({scopeId:post.scopeId}),error=>error.status===503);
   await a.post.read({scopeId:post.scopeId});
  }else{
   await b.post.join({requestId:newRequestId(),scopeId:post.scopeId});
   report.stage='post visitor requests initial encrypted key through ordinary sync';
   await assert.rejects(sync(b,post.scopeId),error=>error.status===503);await sync(a,post.scopeId);await sync(b,post.scopeId);
  }
  const read=await b.post.read({scopeId:post.scopeId});assert.equal(read.message.text,input.text);
  const exact=await b.post.list({identityId:actors[0].identity.identityId,operationId:read.message.operationId});assert.equal(exact.items.length,1);assert.equal(exact.items[0].scopeId,post.scopeId);
  const share={requestId:newRequestId(),scopeId:post.scopeId};const shared=await b.post.share(share);assert.deepEqual(await b.post.share(share),shared);
  assert.equal((await a.post.read({scopeId:post.scopeId})).shareCount,'1');
  const reaction={requestId:newRequestId(),scopeId:post.scopeId,operationId:read.message.operationId,revision:0,active:true,reaction:'👍'};
  await b.message.react(reaction);await b.message.react(reaction);await sync(a,post.scopeId);await sync(b,post.scopeId);
  assert.equal((await a.post.read({scopeId:post.scopeId})).reactionCount,'1');
  const own=await b.message.reactions({scopeId:post.scopeId,operationId:read.message.operationId,reaction:'👍'});assert.equal(own.ownReaction.active,true);
  await b.message.react({...reaction,requestId:newRequestId(),revision:Number(own.ownReaction.revision),active:false});
  assert.equal((await a.post.read({scopeId:post.scopeId})).reactionCount,'0');
  if(process.env.PULCHRA_FE_POST_VIEWS==='1'){
   const first=await b.post.view({scopeId:post.scopeId});assert.equal(first.viewCount,null);assert.ok(first.lastIncrementedAt>0);
   assert.deepEqual(await b.post.view({scopeId:post.scopeId}),first);assert.equal((await a.post.read({scopeId:post.scopeId})).viewCount,1);
   assert.equal((await a.post.view({scopeId:post.scopeId})).viewCount,1);
   const policy=await a.social.policy();await a.social.change({requestId:newRequestId(),kind:'posts.views',targetIdentity:actors[0].identity.identityId,revision:Number(policy.revision),value:true});
   assert.equal((await b.post.view({scopeId:post.scopeId})).viewCount,1);
   const hidden=await a.social.policy();await a.social.change({requestId:newRequestId(),kind:'posts.views',targetIdentity:actors[0].identity.identityId,revision:Number(hidden.revision),value:false});
   assert.equal((await b.post.read({scopeId:post.scopeId})).viewCount,null);
  }
  const current=(await a.post.list({identityId:actors[0].identity.identityId})).items.find(row=>row.scopeId===post.scopeId);
  const restricted=await a.post.audience({requestId:newRequestId(),scopeId:post.scopeId,revision:Number(current.revision),followersOnly:true});
  await assert.rejects(b.post.read({scopeId:post.scopeId}),error=>error.status===403);
  if(process.env.PULCHRA_FE_POST_VIEWS==='1')await assert.rejects(b.post.view({scopeId:post.scopeId}),error=>error.status===403);
  await a.post.audience({requestId:newRequestId(),scopeId:post.scopeId,revision:Number(restricted.revision),followersOnly:false});
  assert.equal((await b.post.read({scopeId:post.scopeId})).message.text,input.text);
  if(process.env.PULCHRA_FE_POST_FEED==='1'){
   report.stage='central feed pagination/privacy and protected read cursor';
   const initial=await b.post.feed({scope:'global'});assert.equal(initial.items.length,1);assert.equal(initial.items[0].operationId,read.message.operationId);
   assert.equal((await b.post.feed({scope:'following'})).items.length,0);
   await b.social.change({requestId:newRequestId(),kind:'follow.set',targetIdentity:actors[0].identity.identityId,revision:Number((await b.social.pair(actors[0].identity.identityId)).revision),value:true});
   assert.equal((await b.post.feed({scope:'following'})).items.length,1);
   for(let i=0;i<4;i++)await a.post.create({requestId:newRequestId(),followersOnly:false,text:'Ordered feed '+i});
   const first=await b.post.feed({scope:'following'}),second=await b.post.feed({scope:'following',after:first.next});
   assert.equal(first.items.length,4);assert.equal(second.items.length,1);assert.equal(new Set([...first.items,...second.items].map(row=>row.operationId)).size,5);
   assert.equal((await b.post.feed({scope:'following',after:second.next})).items.length,0);
   assert.equal((await b.post.feed({scope:'global',operationId:read.message.operationId})).items.length,1);
   const through=first.items[0].sortKey;assert.equal((await b.post.markFeedRead({through})).through,through);assert.equal((await b.post.markFeedRead({through:second.items[0].sortKey})).through,through);
   await assert.rejects(b.post.markFeedRead({through:'09223372036854775807#'+read.message.operationId}),error=>error.status===403);
   await actors[1].session.stop();actors[1].stopped=true;actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
   assert.equal((await b.post.feed({scope:'following'})).readThrough,through);
   await a.social.change({requestId:newRequestId(),kind:'block.set',targetIdentity:actors[1].identity.identityId,revision:Number((await a.social.pair(actors[1].identity.identityId)).revision),value:true});
   assert.equal((await b.post.feed({scope:'global'})).items.length,0);assert.equal((await b.post.feed({scope:'following'})).items.length,0);
   report.feed='PASS: public/followed metadata, exact target, five-post pagination, block concealment, bounded monotonic protected read position and restart';
  }
  report.status='PASS';report.postActions='PASS: discovery/join/normal-sync key delivery, caption, share exact retry, reaction add/remove and audience denial/restoration';report.limits='Installed SDK post behavior; rendered gallery and action controls remain separate.';
  if(process.env.PULCHRA_FE_PROFILE_VISITOR!=='1')return;
 }
 if(process.env.PULCHRA_FE_PROFILE_VISITOR==='1'){
  report.stage='profile visitor joins through central policy';
  const chat=await a.profileChat.create({requestId:newRequestId(),postingPolicy:0});await sync(a,chat.scopeId);
  await a.message.send({requestId:newRequestId(),scopeId:chat.scopeId,text:'Public profile chat from its owner',attachments:[]});
  await b.profileChat.join({requestId:newRequestId(),identityId:actors[0].identity.identityId});
  report.stage='profile visitor requests initial encrypted key through normal history refresh';
  if(process.env.PULCHRA_FE_PROFILE_BOOTSTRAP_PROBE==='1'){
   assert.equal((await b.history.refresh({scopeId:chat.scopeId,produce:false})).status,'pending_client_grant');
   if(process.env.PULCHRA_FE_PROFILE_CREDENTIAL_PROBE==='1')await a.identity.get(actors[1].identity.identityId);
   await sync(a,chat.scopeId);await b.history.refresh({scopeId:chat.scopeId,produce:false});await sync(b,chat.scopeId);
  }else{await assert.rejects(sync(b,chat.scopeId),error=>error.status===503);await sync(a,chat.scopeId);await sync(b,chat.scopeId);}
  assert.equal((await b.message.read(chat.scopeId)).messages.filter(row=>row.text==='Public profile chat from its owner').length,1);
  await b.message.send({requestId:newRequestId(),scopeId:chat.scopeId,text:'Visitor profile reply',attachments:[]});await sync(a,chat.scopeId);
  assert.equal((await a.message.read(chat.scopeId)).messages.filter(row=>row.text==='Visitor profile reply').length,1);
  const current=await a.profileChat.get(actors[0].identity.identityId);
  await a.profileChat.policy({requestId:newRequestId(),scopeId:chat.scopeId,revision:Number(current.revision),postingPolicy:2});
  await assert.rejects(b.message.send({requestId:newRequestId(),scopeId:chat.scopeId,text:'Denied by current posting policy',attachments:[]}),error=>error.status===403);
  report.status=process.env.PULCHRA_FE_PROFILE_BOOTSTRAP_PROBE==='1'?'PROBE_PASS':'PASS';report.limits=report.status==='PROBE_PASS'?'Diagnostic uses explicit history refresh and optional verified identity discovery to isolate normal-sync dependencies; not automatic provisioning acceptance.':'Real SDK visitor join and automatic initial key provisioning through normal sync; rendered profile integration remains separate.';return;
 }
 const scopeId=(await a.conversation.create({requestId:newRequestId(),name:'Discovered group',kind:'group'})).scopeId;
 const request={scopeId,recipientIdentity:actors[1].identity.identityId};
 report.stage='restrictive policy denies request';
 await b.social.change({requestId:newRequestId(),kind:'dm.policy',targetIdentity:actors[1].identity.identityId,revision:Number((await b.social.policy()).revision),value:2});
 await assert.rejects(a.conversation.request(request),e=>e.status===403);
 await b.social.change({requestId:newRequestId(),kind:'dm.policy',targetIdentity:actors[1].identity.identityId,revision:Number((await b.social.policy()).revision),value:0});
 report.stage='request by account and exact retry';
 const receipt=await a.conversation.request(request);assert.equal(receipt.pending,true);assert.deepEqual(await a.conversation.request(request),receipt);
 if(process.env.PULCHRA_FE_INVITATION_EXPIRY==='1'){
  report.stage='expired pending invitation and fresh request';
  assert.equal(await remote.expirePendingConversationInvitations(),'UPDATE 1');
  assert.equal((await b.conversation.refresh()).processed,0);
  const renewed=await a.conversation.request(request);assert.equal(renewed.pending,true);
  assert.deepEqual(await a.conversation.request(request),renewed);
  assert.equal((await b.conversation.refresh()).processed,1);await a.conversation.refresh();await b.conversation.refresh();
  const pending=await b.conversation.state(scopeId);assert.equal(pending.members.find(row=>row.identityId===actors[1].identity.identityId)?.accepted,false);
  await b.conversation.respond({requestId:newRequestId(),scopeId,revision:Number(pending.revision),accept:true});await sync(a,scopeId);await sync(b,scopeId);
  await a.message.send({requestId:newRequestId(),scopeId,text:'Fresh invitation after expiry',attachments:[]});await sync(b,scopeId);
  assert.equal((await b.message.read(scopeId)).messages.filter(row=>row.text==='Fresh invitation after expiry').length,1);
  report.status='PASS';report.limits='Expiry simulated only by aging uncompleted invitation hints in disposable storage. Membership, authentication, signatures, key exchange and explicit acceptance use public APIs.';return;
 }
 assert.equal((await a.conversation.state(scopeId)).members.length,1);
 await assert.rejects(b.conversation.request({scopeId,recipientIdentity:actors[0].identity.identityId}),e=>e.status===403);
 report.stage='recipient discovers prekey request';
 assert.equal((await b.conversation.refresh()).processed,1);
 assert.equal((await a.conversation.state(scopeId)).members.length,1);
 report.stage='sender issues existing encrypted invitation';
 await a.conversation.refresh();
 assert.equal((await a.conversation.state(scopeId)).members.find(v=>v.identityId===actors[1].identity.identityId).accepted,false);
 report.stage='recipient restarts and verifies key package';
 await actors[1].session.stop();actors[1].stopped=true;actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
 await b.conversation.refresh();
 const catalog=await b.conversation.list({});assert.equal(catalog.items.find(v=>v.scopeId===scopeId)?.name,'Discovered group');
 assert.equal(catalog.items.find(v=>v.scopeId===scopeId)?.state.members.find(v=>v.identityId===actors[1].identity.identityId)?.accepted,false);
 await assert.rejects(b.message.send({requestId:newRequestId(),scopeId,text:'Unaccepted sender denied',attachments:[]}),e=>e.status===403);
 await b.conversation.respond({requestId:newRequestId(),scopeId,revision:Number((await b.conversation.state(scopeId)).revision),accept:true});
 await sync(a,scopeId);await sync(b,scopeId);
 if(process.env.PULCHRA_FE_REINVITE_KEY_PROBE==='1'||process.env.PULCHRA_FE_REINVITE_ONLY==='1'){
  report.stage='two-account re-invitation historical-key diagnostic';
  const original=await a.message.send({requestId:newRequestId(),scopeId,text:'History before departure',attachments:[]});await sync(a,scopeId);await sync(b,scopeId);
  await b.conversation.leave({requestId:newRequestId(),scopeId,revision:Number((await b.conversation.state(scopeId)).revision)});await sync(a,scopeId);
  await a.conversation.request(request);for(let i=0;i<4;i++){await b.conversation.refresh();await a.conversation.refresh();}
  await b.conversation.respond({requestId:newRequestId(),scopeId,revision:Number((await b.conversation.state(scopeId)).revision),accept:true});await sync(a,scopeId);
  if(process.env.PULCHRA_FE_REINVITE_ONLY!=='1'){
  await assert.rejects(sync(b,scopeId),error=>error.status===403);
  const prekeyRequestId=newRequestId(),offer=await b.prekey.publish({requestId:prekeyRequestId,scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId});
  await a.history.grant({requestId:newRequestId(),scopeId,sourceSequence:Number(original.sequence),recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:offer.prekeyId});
  await b.history.accept({scopeId,sourceSequence:Number(original.sequence),prekeyRequestId});}
  await sync(b,scopeId);
  assert.equal((await b.message.read(scopeId)).messages.filter(row=>row.text==='History before departure').length,1);
  report.status=process.env.PULCHRA_FE_REINVITE_ONLY==='1'?'PASS':'PROBE_PASS';report.limits=process.env.PULCHRA_FE_REINVITE_ONLY==='1'?'Two-account real executable re-invitation, explicit acceptance and historical replay through normal SDK sync. No frontend claim.':'Diagnostic only: one legitimate historical key grant resolves identical re-invited-host replay. No automatic history or frontend acceptance claimed.';return;
 }
 report.stage='offline recipient and sender exit';
 await actors[1].session.stop();actors[1].stopped=true;
 const sent={requestId:newRequestId(),scopeId,text:'Delivered after automatic invitation',attachments:[]};await a.message.send(sent);await a.message.send(sent);
 await actors[0].session.stop();actors[0].stopped=true;
 await remote.restart();
 actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});await sync(b,scopeId);
 assert.equal((await b.message.read(scopeId)).messages.filter(v=>v.text===sent.text).length,1);
 assert.equal((await b.conversation.refresh()).processed,0);
 if(edges){
  actors[0].session=await startCentralHost(actors[0].launch);actors[0].stopped=false;a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
  const [c,d]=actors.slice(2).map(actor=>actor.session.client);
  for(const index of [2,3]){
   const member=actors[index].session.client;await a.conversation.request({scopeId,recipientIdentity:actors[index].identity.identityId});
   for(let i=0;i<4;i++){await member.conversation.refresh();await a.conversation.refresh();}
   const state=await member.conversation.state(scopeId);assert.equal(state.members.find(row=>row.identityId===actors[index].identity.identityId)?.accepted,false);
   await member.conversation.respond({requestId:newRequestId(),scopeId,revision:Number(state.revision),accept:true});report.stage='owner sync after acceptance of member '+index;await sync(a,scopeId);report.stage='recipient sync after acceptance of member '+index;
   if(index===2&&process.env.PULCHRA_FE_SIGNER_PROBE!=='1'){corruptCredentials=true;await assert.rejects(sync(member,scopeId),e=>e.status===403);corruptCredentials=false;assert.equal(corruptedCredentials,true);report.credentialTamper='PASS: altered unknown-signer root rejected before normal catch-up';}
   if(process.env.PULCHRA_FE_SIGNER_PROBE==='1'){
    await assert.rejects(sync(member,scopeId),e=>e.status===403);
    for(let previous=1;previous<index;previous++)await member.identity.get(actors[previous].identity.identityId);
    await sync(member,scopeId);
    report.status='PROBE_PASS';report.stage='Confirmed missing existing-member signer credentials: public verified identity discovery alone makes identical history sync pass';report.limits='Diagnostic only; production must discover verification material itself. No membership-edge acceptance claimed.';if(process.env.PULCHRA_FE_EDGE_PROBE!=='1')return;
   }
   await sync(member,scopeId);
  }
  if(process.env.PULCHRA_FE_EDGE_PROBE==='1'&&process.env.PULCHRA_FE_SIGNER_PROBE==='1'){for(const recipient of [b,c,d])for(const actor of actors)await recipient.identity.get(actor.identity.identityId);}
  report.status='FAIL';report.stage='departing member catches up';await sync(b,scopeId);
  report.stage='multiple remaining recipients after leave';
  await b.conversation.leave({requestId:newRequestId(),scopeId,revision:Number((await b.conversation.state(scopeId)).revision)});
  await sync(a,scopeId);const sent={requestId:newRequestId(),scopeId,text:'Delivered to both remaining members',attachments:[]};await a.message.send(sent);
  if(process.env.PULCHRA_FE_EDGE_PROBE==='1'){
   for(const index of [2,3]){const client=actors[index].session.client;const prekeyRequestId=newRequestId();const offer=await client.prekey.publish({requestId:prekeyRequestId,scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId});await a.keys.provision({requestId:newRequestId(),scopeId,recipientIdentity:actors[index].identity.identityId,recipientDevice:actors[index].identity.deviceId,prekeyId:offer.prekeyId});await client.keys.accept({scopeId,prekeyRequestId});}
  }
  if(process.env.PULCHRA_FE_EDGE_PROBE!=='1'){
   let delivered=false;
   for(let round=0;round<16&&!delivered;round++){
    for(const client of [c,d]){try{await sync(client,scopeId);}catch(error){if(error.status!==503)throw error;}}
    await sync(a,scopeId);
    delivered=(await Promise.all([c,d].map(async client=>(await client.message.read(scopeId)).messages.some(row=>row.text===sent.text)))).every(Boolean);
   }
   assert.equal(delivered,true,'Normal host synchronization must deliver rotated keys and new content to both remaining members');
  }
  for(const client of [c,d]){await sync(client,scopeId);assert.equal((await client.message.read(scopeId)).messages.filter(row=>row.text===sent.text).length,1);}
  await assert.rejects(b.message.sync(scopeId),e=>e.status===403);report.remainingRecipients='PASS: accepted four-account group, departure, both other remaining accounts decrypt one message, departed account denied';
  report.stage='re-invite after departure';
  await a.conversation.request(request);
  await b.conversation.refresh();await a.conversation.refresh();corruptAdmission=true;await assert.rejects(b.conversation.refresh(),error=>error.status===403);corruptAdmission=false;assert.equal(corruptedAdmission,true);report.admissionTamper='PASS: changed encrypted admission rejected, original exact retry accepted';
  for(let i=0;i<4;i++){await b.conversation.refresh();await a.conversation.refresh();}
  const invited=await b.conversation.state(scopeId);assert.equal(invited.members.find(row=>row.identityId===actors[1].identity.identityId)?.accepted,false);
  await b.conversation.respond({requestId:newRequestId(),scopeId,revision:Number(invited.revision),accept:true});await sync(a,scopeId);await sync(b,scopeId);
  await a.message.send({requestId:newRequestId(),scopeId,text:'Welcome back',attachments:[]});await sync(b,scopeId);assert.equal((await b.message.read(scopeId)).messages.filter(row=>row.text==='Welcome back').length,1);
  report.reinvite='PASS: departed account is invited again, explicitly accepts and decrypts new delivery';
 }
 report.status=process.env.PULCHRA_FE_SIGNER_PROBE==='1'||process.env.PULCHRA_FE_EDGE_PROBE==='1'?'PROBE_PASS':'PASS';report.checks=['restrictive DM policy denial','owner-only request, exact retry without membership grant','recipient discovery and host-owned prekey','signed encrypted invitation, explicit acceptance','recipient restart before join','unaccepted send denied','sender exits, server restarts, one decrypted SDK message'];
});
