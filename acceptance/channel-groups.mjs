import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('central channel group catalog through installed SDK',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-cleanup-authorization-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/channel-icons/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(JSON.parse(await readFile('package.json','utf8')).dependencies['@pulchra/standard-library'].replace(/^file:/,''))).digest('hex'),checks:[]};
 const actors=[];let signalRequests=0;report.signalResponses=[];
 const remote=await centralServer(t,artifacts.server,{fault:async({direction,path,status,body})=>{
  if(direction==='response'&&path.includes('/groups'))report.groupResponse={path,status,body:JSON.parse(body)};
  if(process.env.PULCHRA_FE_SIGNAL_ORDER==='1'&&path==='/v1/signals'){
   if(direction==='request'&&++signalRequests===1)await new Promise(resolve=>setTimeout(resolve,500));
   if(direction==='response')report.signalResponses.push({status,...(status!==201?{error:JSON.parse(body)}:{})});
  }
 }});
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{
   if(actor.stopped){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
   if(actor.created)await actor.session.client.account.remove();
  });await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-channel-groups.json',JSON.stringify(report,null,2)+'\n'));
 });
 for(let i=0;i<2;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',local_token_stdin:true,data_dir:path.join(dir,'vault-'+i),allow_loopback_server_http:true,default_server_url:remote.origin,media_tools_dir:path.resolve('../pulchra-host-v2/media-tools')}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config};const session=await startCentralHost(launch);
  const actor={session,launch,password:'Cleanup!9-'+randomUUID(),created:false,stopped:false};actors.push(actor);
  await session.client.account.create({username:'cleanup_authority_'+i,passphrase:actor.password});actor.created=true;
  actor.identity=await session.client.server.enroll();await session.client.identity.publish({username:'cleanup_authority_'+i,displayName:'Cleanup '+i,listed:true});
 }
 let [a,b]=actors.map(actor=>actor.session.client);
 await a.identity.get(actors[1].identity.identityId);await b.identity.get(actors[0].identity.identityId);
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Cleanup authority',visibility:'private'});
 const offer={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};
 const prekey=await b.prekey.publish(offer);
 await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:prekey.prekeyId});
 await b.community.join({scopeId,prekeyRequestId:offer.requestId});
 async function sync(client){for(let i=0;i<16;i++){const page=await client.message.sync(scopeId);if(page.hasMore===false)return;assert.equal(page.hasMore,true);}throw Error('Bounded sync did not complete');}
 await sync(a);await sync(b);
 if(process.env.PULCHRA_FE_SIGNAL_ORDER==='1'){
  report.stage='two overlapping typing publications';
  const results=await Promise.allSettled([a.signals.publish({scopeId,kind:'typing',active:true}),a.signals.publish({scopeId,kind:'typing',active:false})]);
  report.signalResults=results.map(v=>v.status==='fulfilled'?{status:v.status}:{status:v.status,code:v.reason.code,httpStatus:v.reason.status});
  assert.ok(results.every(v=>v.status==='fulfilled'),JSON.stringify(report.signalResults));
  assert.deepEqual((await b.signals.list({scopeId,kind:'typing'})).items,[]);
  await a.signals.publish({scopeId,kind:'typing',active:true});
  assert.equal((await b.signals.list({scopeId,kind:'typing'})).items.some(item=>item.identityId===actors[0].identity.identityId),true);
  await a.signals.publish({scopeId,kind:'typing',active:false});
  assert.deepEqual((await b.signals.list({scopeId,kind:'typing'})).items,[]);
  report.checks=['Overlapping signed publications retain order, recipient observes final inactive state, subsequent active/inactive publications remain usable'];
  report.status='PASS';return;
 }
 if(process.env.PULCHRA_FE_APPEARANCE_API==='1'){
  report.stage='initial appearance and current permission';
  const initial=await a.community.appearance(scopeId);assert.equal(initial.canManage,true);report.stage='recipient appearance without prior metadata read';assert.equal((await b.community.appearance(scopeId)).canManage,false);
  const input={requestId:newRequestId(),scopeId,revision:Number(initial.revision),details:{name:'Encrypted renamed community',description:'Private appearance text',themeColor:'#123abc',avatarFileId:null,avatarStillFileId:null,bannerFileId:null,bannerStillFileId:null}};
  report.stage='signed encrypted appearance and retry';
  await assert.rejects(b.community.setAppearance({...input,requestId:newRequestId()}),e=>e.status===403);
  const receipt=await a.community.setAppearance(input);assert.deepEqual(await a.community.setAppearance(input),receipt);
  await assert.rejects(a.community.setAppearance({...input,requestId:newRequestId()}),e=>e.status===403);
  const received=await b.community.appearance(scopeId);assert.deepEqual(received.details,input.details);
  assert.equal((await b.community.get(scopeId)).name,input.details.name);
  await assert.rejects(a.community.setAppearance({...input,requestId:newRequestId(),revision:Number(received.revision),details:{...input.details,themeColor:'invalid'}}));
  report.stage='recipient and server restart';
  await actors[1].session.stop();actors[1].stopped=true;await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
  assert.deepEqual((await b.community.appearance(scopeId)).details,input.details);assert.equal((await b.community.get(scopeId)).description,input.details.description);
  if(process.env.PULCHRA_FE_COMMUNITY_IMAGES_API==='1'){
   report.stage='normalize and encrypt avatar/banner';
   report.imageAuthorRevision=(await a.community.appearance(scopeId)).revision;
   const avatarInput={requestId:newRequestId(),scopeId,kind:'avatar',contentBase64:(await readFile('acceptance/fixtures/emoji.png')).toString('base64')};
   const avatar=await a.asset.create(avatarInput);assert.deepEqual(await a.asset.create(avatarInput),avatar);
   const bannerInput={requestId:newRequestId(),scopeId,kind:'community-banner',contentBase64:(await readFile('acceptance/fixtures/community-banner.png')).toString('base64')};
   const banner=await a.asset.create(bannerInput);assert.equal(banner.width,600);assert.equal(banner.height,200);
   await assert.rejects(a.asset.create({...avatarInput,requestId:newRequestId(),kind:'community-banner'}));
   const upload=async(file)=>{for(let step=0;step<16;step++){if((await a.file.upload(file)).availableRemotely)return;}throw Error('Bounded asset upload');};
   await upload(avatar.fileId);await upload(banner.fileId);
   let current=await a.community.appearance(scopeId);
   const imageInput={requestId:newRequestId(),scopeId,revision:Number(current.revision),details:{...current.details,avatarFileId:avatar.fileId,bannerFileId:banner.fileId}};
   report.stage='bind committed same-scope images';
   await assert.rejects(b.community.setAppearance({...imageInput,requestId:newRequestId()}),e=>e.status===403);
   const receipt=await a.community.setAppearance(imageInput);assert.deepEqual(await a.community.setAppearance(imageInput),receipt);
   let view=await b.community.appearance(scopeId);assert.equal(view.details.avatarFileId,avatar.fileId);assert.equal(view.details.bannerFileId,banner.fileId);
   const summary=await b.community.summary(scopeId);assert.equal(summary.hasAvatar,true);assert.equal(summary.hasBanner,true);
   assert.equal((await a.community.appearance(scopeId)).revision,view.revision);
   const releases=[];
   for(const asset of [avatar,banner]){
    const remoteFile=await a.file.remote(asset.fileId);const release={requestId:newRequestId(),action:'release',sequence:Number(remoteFile.sourceSequence)};releases.push(release);
    await assert.rejects(a.file.references(asset.fileId,release),e=>e.status===403);
    await b.file.download(asset.fileId);const content=await b.file.content(asset.fileId);assert.equal(content.mimeType,'image/webp');assert.ok(Buffer.from(content.contentBase64,'base64').length>0);
   }
   report.stage='foreign-scope image authorization';
   const foreign=await a.community.create({requestId:newRequestId(),name:'Foreign image scope',visibility:'private'});await a.community.appearance(foreign.scopeId);
   const foreignAsset=await a.asset.create({...avatarInput,requestId:newRequestId(),scopeId:foreign.scopeId});await upload(foreignAsset.fileId);
   current=await a.community.appearance(scopeId);await assert.rejects(a.community.setAppearance({...imageInput,requestId:newRequestId(),revision:Number(current.revision),details:{...imageInput.details,avatarFileId:foreignAsset.fileId}}),e=>e.status===403);
   await actors[1].session.stop();actors[1].stopped=true;await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
   view=await b.community.appearance(scopeId);assert.equal(view.details.avatarFileId,avatar.fileId);assert.equal(view.details.bannerFileId,banner.fileId);
   await a.community.setAppearance({requestId:newRequestId(),scopeId,revision:Number(view.revision),details:{...view.details,avatarFileId:null,bannerFileId:null}});
   await b.community.appearance(scopeId);const cleared=await b.community.summary(scopeId);assert.equal(cleared.hasAvatar,false);assert.equal(cleared.hasBanner,false);
   await a.community.appearance(scopeId);
   for(const [i,asset] of [avatar,banner].entries()){await a.file.references(asset.fileId,{...releases[i],requestId:newRequestId()});await assert.rejects(b.file.download(asset.fileId),e=>e.status===403);}
   report.images='PASS: normalized/encrypted avatar/banner, real recipient content, member/foreign-scope denial, active-reference cleanup protection, exact retry, restart, removal and authorized cleanup';
  }
  if(process.env.PULCHRA_FE_DISCOVERY_API==='1'){
   report.stage='publication of verified current appearance';
   await sync(a);let state=await a.invite.policy(scopeId);
   await a.invite.change({requestId:newRequestId(),scopeId,revision:Number(state.revision),change:{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:null,maxUses:null,defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true}});
   state=await a.invite.policy(scopeId);const inviteRequestId=newRequestId();
   await a.invite.change({requestId:inviteRequestId,scopeId,revision:Number(state.revision),change:{kind:'create',automatic:false,duration:null,maxUses:null}});
   const publish={requestId:newRequestId(),scopeId,revision:Number(state.listingRevision),listed:true,inviteRequestId};
   const published=await a.community.publication(publish);assert.deepEqual(await a.community.publication(publish),published);
   const listing=await b.community.preview(scopeId);assert.equal(listing.name,input.details.name);assert.equal(listing.description,input.details.description);assert.equal(listing.approvalRequired,true);
   const unlist={requestId:newRequestId(),scopeId,revision:Number(published.revision),listed:false,inviteRequestId:null};
   await assert.rejects(b.community.publication(unlist),e=>e.status===403);
   const removed=await a.community.publication(unlist);assert.deepEqual(await a.community.publication(unlist),removed);
   const privateState=await a.invite.policy(scopeId);assert.equal(privateState.listed,false);assert.equal(privateState.listingRevision,removed.revision);
   await assert.rejects(b.community.preview(scopeId));
   await remote.restart();assert.equal((await a.invite.policy(scopeId)).listingRevision,removed.revision);
   report.discovery='PASS: latest verified metadata, public preview/approval requirement, exact publication/unlisting retries, member denial and unlisted revision after server restart';
  }
  report.status='PASS';report.checks=['Real device encryption/decryption of name/description/theme, member denial, stale revision, exact retry, bounds and recipient/server restart'];return;
 }
 let page=await a.groups.read(scopeId);assert.deepEqual(page.items,[]);assert.equal(page.canManage,true);
 const group={id:'cg_'+newRequestId(),name:'Community topics',description:'Encrypted group description',position:0};
 const create={requestId:newRequestId(),scopeId,revision:Number(page.communityRevision),change:{kind:'put',group}};
 await assert.rejects(b.groups.change({...create,requestId:newRequestId()}),e=>e.status===403);
 const receipt=await a.groups.change(create);assert.deepEqual(await a.groups.change(create),receipt);
 assert.deepEqual((await a.groups.read(scopeId)).items,[group]);assert.deepEqual((await b.groups.read(scopeId)).items,[group]);
 await assert.rejects(a.groups.change({...create,requestId:newRequestId(),change:{kind:'put',group:{...group,name:'Stale'}}}),e=>e.status===403);
 page=await a.groups.read(scopeId);const edited={...group,name:'Renamed',position:4};
 await a.groups.change({...create,requestId:newRequestId(),revision:Number(page.communityRevision),change:{kind:'put',group:edited}});
 assert.deepEqual((await b.groups.read(scopeId)).items,[edited]);
 if(process.env.PULCHRA_FE_GROUP_PLACEMENT_API==='1'){
  page=await a.groups.read(scopeId);
  const input={requestId:newRequestId(),parentScopeId:scopeId,parentRevision:Number(page.communityRevision),name:'Private grouped board',description:'Encrypted description',private:true,groupId:group.id,position:3};
  report.stage='grouped channel creation';const created=await a.channel.create(input);assert.deepEqual(await a.channel.create(input),created);
  assert.equal((await b.channel.list({parentScopeId:scopeId})).channels.some(v=>v.scopeId===created.scopeId),false);
  await assert.rejects(b.channel.create({...input,requestId:newRequestId()}),e=>e.status===403);
  await assert.rejects(a.channel.create({...input,requestId:newRequestId(),groupId:'cg_'+newRequestId()}),e=>e.status===403);
  await assert.rejects(a.channel.create({...input,requestId:newRequestId(),parentRevision:1}),e=>e.status===403);
  const owned=(await a.channel.list({parentScopeId:scopeId})).channels.find(v=>v.scopeId===created.scopeId);assert.equal(owned.groupId,group.id);assert.equal(owned.position,3);
  const grant={requestId:newRequestId(),scopeId:created.scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};const bundle=await b.prekey.publish(grant);
  await a.channel.grant({requestId:newRequestId(),scopeId:created.scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:bundle.prekeyId});
  await b.channel.join({scopeId:created.scopeId,prekeyRequestId:grant.requestId});await b.message.sync(created.scopeId);
  const joined=(await b.channel.list({parentScopeId:scopeId})).channels.find(v=>v.scopeId===created.scopeId);assert.equal(joined.name,input.name);assert.equal(joined.groupId,group.id);assert.equal(joined.position,3);
  let expectedJoined=joined;
  if(process.env.PULCHRA_FE_CHANNEL_MOVE==='1'){
   await a.message.sync(created.scopeId);const current=(await a.channel.list({parentScopeId:scopeId})).channels.find(v=>v.scopeId===created.scopeId);
   const move={requestId:newRequestId(),scopeId:created.scopeId,revision:Number(current.revision),groupId:null,position:4};
   report.stage='existing channel placement';const moved=await a.channel.setPlacement(move);assert.deepEqual(await a.channel.setPlacement(move),moved);
   await assert.rejects(b.channel.setPlacement({...move,requestId:newRequestId()}),e=>e.status===403);
   await assert.rejects(a.channel.setPlacement({...move,requestId:newRequestId()}),e=>e.status===403);
   await b.message.sync(created.scopeId);let view=(await b.channel.list({parentScopeId:scopeId})).channels.find(v=>v.scopeId===created.scopeId);assert.equal(view.groupId,null);assert.equal(view.position,4);
   await a.message.sync(created.scopeId);const revision=Number(view.revision);
   await assert.rejects(a.channel.setPlacement({...move,requestId:newRequestId(),revision,groupId:'cg_'+newRequestId()}),e=>e.status===403);
   await assert.rejects(a.channel.setPlacement({...move,requestId:newRequestId(),revision,position:10001}));
   const foreign=await b.community.create({requestId:newRequestId(),name:'Other community',visibility:'private'});const foreignPage=await b.groups.read(foreign.scopeId);const foreignGroup={id:'cg_'+newRequestId(),name:'Foreign group',description:'',position:0};
   await b.groups.change({requestId:newRequestId(),scopeId:foreign.scopeId,revision:Number(foreignPage.communityRevision),change:{kind:'put',group:foreignGroup}});
   await assert.rejects(a.channel.setPlacement({...move,requestId:newRequestId(),revision,groupId:foreignGroup.id}),e=>e.status===403);
   await a.channel.setPlacement({...move,requestId:newRequestId(),revision,groupId:group.id,position:2});
   await b.message.sync(created.scopeId);expectedJoined=(await b.channel.list({parentScopeId:scopeId})).channels.find(v=>v.scopeId===created.scopeId);assert.equal(expectedJoined.groupId,group.id);assert.equal(expectedJoined.position,2);
  }
  if(process.env.PULCHRA_FE_GROUP_DELETE==='1'){
   await a.message.sync(created.scopeId);const retainedText='Retain child contents '+newRequestId();await a.message.send({requestId:newRequestId(),scopeId:created.scopeId,text:retainedText});
   page=await a.groups.read(scopeId);const remove={requestId:newRequestId(),scopeId,revision:Number(page.communityRevision),change:{kind:'remove',groupId:group.id}};
   report.stage='nonempty group removal preserving channels';const removed=await a.groups.change(remove);assert.deepEqual(await a.groups.change(remove),removed);
   await b.groups.read(scopeId);let view=(await b.channel.list({parentScopeId:scopeId})).channels.find(v=>v.scopeId===created.scopeId);assert.equal(view.groupId,null);assert.equal(view.name,input.name);await b.message.sync(created.scopeId);assert.equal((await b.message.read(created.scopeId)).messages.filter(v=>v.text===retainedText).length,1);
   page=await a.groups.read(scopeId);await assert.rejects(a.groups.change({requestId:newRequestId(),scopeId,revision:Number(page.communityRevision),change:{kind:'put',group}}),e=>e.status===403);
   const replacement={...group,id:'cg_'+newRequestId(),name:'Delete with children'};
   await a.groups.change({requestId:newRequestId(),scopeId,revision:Number(page.communityRevision),change:{kind:'put',group:replacement}});
   await a.message.sync(created.scopeId);view=(await a.channel.list({parentScopeId:scopeId})).channels.find(v=>v.scopeId===created.scopeId);
   await a.channel.setPlacement({requestId:newRequestId(),scopeId:created.scopeId,revision:Number(view.revision),groupId:replacement.id,position:0});
   report.roleSetupBefore={cached:(await a.roles.list(scopeId)).revision,current:(await a.channel.capabilities(scopeId)).communityRevision};
   await sync(a);
   const roleId='role_'+'d'.repeat(51)+'a';let revision=Number((await a.roles.list(scopeId)).revision);assert.equal(String(revision),report.roleSetupBefore.current);
   await a.roles.change({requestId:newRequestId(),scopeId,revision,change:{kind:'put',roleId,roleRevision:0,position:1,permissions:48,name:'Manage channels and grants'}});
   await a.roles.change({requestId:newRequestId(),scopeId,revision:revision+1,change:{kind:'assign',roleId,roleRevision:1,identityId:actors[1].identity.identityId}});await sync(a);await sync(b);
   const hidden=await b.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:Number((await b.groups.read(scopeId)).communityRevision),name:'Private child hidden from owner',private:true,groupId:replacement.id,position:1});
   page=await a.groups.read(scopeId);const deleting={requestId:newRequestId(),scopeId,revision:Number(page.communityRevision),change:{kind:'remove',groupId:replacement.id,deleteChildren:true}};
   report.stage='authorize every child before group deletion';await assert.rejects(a.groups.change(deleting),e=>e.status===403);await assert.rejects(a.groups.change({...deleting,requestId:newRequestId(),change:{...deleting.change,deleteChildren:false}}),e=>e.status===403);
   assert.ok((await a.groups.read(scopeId)).items.some(v=>v.id===replacement.id));assert.ok((await a.channel.list({parentScopeId:scopeId})).channels.some(v=>v.scopeId===created.scopeId));
   const approval={requestId:newRequestId(),scopeId:hidden.scopeId,senderIdentity:actors[1].identity.identityId,senderDevice:actors[1].identity.deviceId};const key=await a.prekey.publish(approval);
   await b.channel.grant({requestId:newRequestId(),scopeId:hidden.scopeId,recipientIdentity:actors[0].identity.identityId,recipientDevice:actors[0].identity.deviceId,prekeyId:key.prekeyId});await a.channel.join({scopeId:hidden.scopeId,prekeyRequestId:approval.requestId});await a.message.sync(hidden.scopeId);
   report.stage='atomic group and child deletion';const deleted=await a.groups.change(deleting);assert.deepEqual(await a.groups.change(deleting),deleted);
   await b.groups.read(scopeId);assert.deepEqual((await b.channel.list({parentScopeId:scopeId})).channels,[]);
   await assert.rejects(a.message.send({requestId:newRequestId(),scopeId:created.scopeId,text:'Must reject after deletion'}));
   await actors[1].session.stop();actors[1].stopped=true;await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
   assert.deepEqual((await b.groups.read(scopeId)).items,[]);assert.deepEqual((await b.channel.list({parentScopeId:scopeId})).channels,[]);
   report.status='PASS';report.checks=['Nonempty group removal keeps authorized children and unassigns group, exact retry, retired ID denial, hidden-private-child denies entire operation without partial deletion, legitimate approval then atomic delete-children, post-delete send denial and recipient/server restart'];return;
  }
  page=await a.groups.read(scopeId);await assert.rejects(a.groups.change({requestId:newRequestId(),scopeId,revision:Number(page.communityRevision),change:{kind:'remove',groupId:group.id}}),e=>e.status===403);
  await actors[1].session.stop();actors[1].stopped=true;await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
  const restored=(await b.channel.list({parentScopeId:scopeId})).channels.find(v=>v.scopeId===created.scopeId);assert.deepEqual(restored,expectedJoined);
  report.status='PASS';report.checks=['Grouped private channel creation/exact retry, member/unknown-group/stale denial, hidden private ID before legitimate grant, recipient decrypted name and signed placement, nonempty removal denial, recipient/server restart',...(process.env.PULCHRA_FE_CHANNEL_MOVE==='1'?['Existing-channel move to Uncategorized and back, exact retry, member/stale/unknown/foreign-group/bounds denial and moved-position restart']:[])];return;
 }
 if(process.env.PULCHRA_FE_GROUP_ORDER==='1'){
  page=await a.groups.read(scopeId);const other={id:'cg_'+newRequestId(),name:'Second group',description:'',position:5};
  await a.groups.change({requestId:newRequestId(),scopeId,revision:Number(page.communityRevision),change:{kind:'put',group:other}});
  page=await a.groups.read(scopeId);const order={requestId:newRequestId(),scopeId,revision:Number(page.communityRevision),change:{kind:'order',groupIds:[other.id,group.id]}};
  report.stage='atomic group order';const receipt=await a.groups.change(order);assert.deepEqual(await a.groups.change(order),receipt);
  const ordered=await b.groups.read(scopeId);assert.deepEqual(ordered.items.toSorted((a,b)=>a.position-b.position).map(v=>v.id),[other.id,group.id]);
  await assert.rejects(b.groups.change({...order,requestId:newRequestId(),revision:Number(ordered.communityRevision)}),e=>e.status===403);
  await assert.rejects(a.groups.change({...order,requestId:newRequestId()}),e=>e.status===403);
  page=await a.groups.read(scopeId);
  for(const groupIds of [[group.id],[group.id,group.id],[group.id,'cg_'+newRequestId()]])await assert.rejects(a.groups.change({...order,requestId:newRequestId(),revision:Number(page.communityRevision),change:{kind:'order',groupIds}}));
  await actors[1].session.stop();actors[1].stopped=true;await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
  assert.deepEqual((await b.groups.read(scopeId)).items.toSorted((a,b)=>a.position-b.position).map(v=>v.id),[other.id,group.id]);
  report.status='PASS';report.checks=['Atomic complete group order, exact retry, member/stale/duplicate/incomplete/foreign rejection and recipient/server restart'];return;
 }

 await actors[1].session.stop();actors[1].stopped=true;await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);actors[1].stopped=false;b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
 assert.deepEqual((await b.groups.read(scopeId)).items,[edited]);
 page=await a.groups.read(scopeId);const remove={requestId:newRequestId(),scopeId,revision:Number(page.communityRevision),change:{kind:'remove',groupId:group.id}};
 const removed=await a.groups.change(remove);assert.deepEqual(await a.groups.change(remove),removed);assert.deepEqual((await b.groups.read(scopeId)).items,[]);
 report.status='PASS';report.checks=['Legitimate two-host encrypted group create/read/edit/remove, member denial, stale revision, exact retries and recipient/server restart'];
});
