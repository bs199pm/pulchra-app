import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('authorized community identity count through installed SDK',{timeout:process.env.PULCHRA_FE_UNREAD_CAP==='1'?300000:120000},async t=>{
 const dir=await testDirectory(t,'fe-community-summary-');
 const outgoing=process.env.PULCHRA_FE_OUTGOING==='1',socialGap=process.env.PULCHRA_FE_SOCIAL_GAP==='1';
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/profile-bootstrap/artifacts.json','utf8'));
 const actors=[],identities=[],report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile('vendor/pulchra-standard-library-0.2.16.tgz')).digest('hex'),limits:'Member count and branding API checkpoint only; unread and rendered frontend remain pending; public counts have separate acceptance.'};
 onCleanup(t,async attempt=>{
  for(const actor of actors){if(actor.created)await attempt(async()=>{await actor.session.client.account.unlock({passphrase:actor.password});await actor.session.client.account.remove();});await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/'+(socialGap?'fe-social-bootstrap-gap':outgoing?'fe-outgoing-invites':process.env.PULCHRA_FE_SELECTION==='1'?'fe-community-selection':process.env.PULCHRA_FE_UNREAD==='1'?'fe-community-summary-unread':'fe-community-summary-branding')+'.json',JSON.stringify(report,null,2)+'\n'));
 });
 let corrupt=null,hits=0;
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{
  if(corrupt&&direction==='response'&&path.endsWith('/member-count')&&status===200){
   const value=JSON.parse(body);if(corrupt==='negative')value.memberCount=-1;
   if(corrupt==='extra')value.identities=['must not be exposed'];
   if(corrupt==='unsafe')value.memberCount=9007199254740992;
   hits++;return Buffer.from(JSON.stringify(value));
  }
 }});
 for(let i=0;i<3;i++){
  const config=path.join(dir,'host-'+i+'.json');
  await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'host-'+i),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config},session=await startCentralHost(launch),password='Summary-Password!9-'+randomBytes(12).toString('hex');
  const actor={session,password,launch,created:false};actors.push(actor);
  await session.client.account.create({username:'summary_'+i,passphrase:password});actor.created=true;
  identities.push(await session.client.server.enroll());
  await session.client.identity.publish({username:'summary_'+i,displayName:'Summary '+i,listed:true});
 }
 let [a,b,c]=actors.map(v=>v.session.client);
 await a.identity.get(identities[1].identityId);await b.identity.get(identities[0].identityId);
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Summary acceptance',description:'Private metadata',visibility:'private'});


 if(socialGap){
  report.stage='real published identity and block response';
  const own=await a.profile.getPublic();
  assert.equal(own.identityId,identities[0].identityId);assert.equal(own.username,'summary_0');
  for(const field of ['creationTimestamp','createdAtUnixMs','profilePicture','avatar','hasAvatar'])assert.equal(Object.hasOwn(own,field),false);
  const pair=await a.social.pair(identities[2].identityId);
  await a.social.change({requestId:newRequestId(),kind:'block.set',targetIdentity:identities[2].identityId,revision:Number(pair.revision),value:true});
  const blocks=await a.social.edges({identityId:identities[0].identityId,kind:'blocks',after:'',limit:4});
  assert.deepEqual(blocks.items,[identities[2].identityId]);
  await a.message.sync(scopeId);
  const notifications=await a.notification.list({scopeId,after:0});
  assert.equal(notifications.coverage,'local_verified_records');assert.deepEqual(notifications.items,[]);
  report.status='PASS';report.limits='Gap reproduction only; does not establish equivalent retained profile/block/inbox behavior.';
  report.checks=['Published own identity lacks creation/avatar fields required by existing user model','Actual blocked edge contains only identity ID, no blockedAt timestamp','Notification read is scope-specific verified message coverage, not retained account-wide social/report inbox'];return;
 }
 if(outgoing){
  report.stage='legitimate pending redemptions';
  const expected=[];
  for(let i=0;i<3;i++){
   const scope=i===0?scopeId:(await a.community.create({requestId:newRequestId(),name:'Request '+i,visibility:'private'})).scopeId;
   await a.invite.change({requestId:newRequestId(),scopeId:scope,revision:1,change:{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:600,maxUses:10,defaultDuration:300,defaultUses:1,noExpiry:false,unlimited:false}});
   const invitation=(await a.invite.change({requestId:newRequestId(),scopeId:scope,revision:2,change:{kind:'create',duration:300,maxUses:1,automatic:false}})).invite;
   const requestId=newRequestId();
   const receipt=await b.invite.change({requestId,scopeId:scope,revision:0,change:{kind:'redeem',serverUrl:invitation.serverUrl,networkId:invitation.networkId,token:invitation.token}});
   assert.equal(receipt.status,'pending_approval');expected.push({requestId,scopeId:scope,observedStatus:'pending_approval'});
  }
  expected.sort((x,y)=>x.requestId.localeCompare(y.requestId,'en'));
  // Compare raw ASCII ordering used by protected record keys.
  expected.sort((x,y)=>x.requestId<y.requestId?-1:x.requestId>y.requestId?1:0);
  assert.deepEqual(await a.invite.outgoing({limit:32}),{items:[],next:null});
  assert.deepEqual(await c.invite.outgoing({limit:32}),{items:[],next:null});
  const first=await b.invite.outgoing({limit:1});assert.deepEqual(first,{items:expected.slice(0,1),next:expected[0].requestId});
  const rest=await b.invite.outgoing({after:first.next,limit:2});assert.deepEqual(rest,{items:expected.slice(1),next:null});
  assert.deepEqual(await b.invite.outgoing({after:expected[2].requestId,limit:1}),{items:[],next:null});
  for(const input of [{limit:0},{limit:33},{limit:1,after:'bad'}])await assert.rejects(b.invite.outgoing(input),e=>e.status===403);
  const realFetch=globalThis.fetch;
  try{
   globalThis.fetch=(url,init)=>{const headers=new Headers(init.headers);headers.set('Authorization','Bearer '+'0'.repeat(64));return realFetch(url,{...init,headers});};
   await assert.rejects(b.invite.outgoing({limit:32}),e=>e.status===401||e.status===403);
  }finally{globalThis.fetch=realFetch;}
  await actors[1].session.stop();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;
  await assert.rejects(b.invite.outgoing({limit:32}),e=>e.status===403);
  await b.account.unlock({passphrase:actors[1].password});assert.deepEqual(await b.invite.outgoing({limit:32}),{items:expected,next:null});
  await assert.rejects(b.community.summary(scopeId),e=>e.status===403);
  await b.account.remove();actors[1].created=false;await b.account.create({username:'fresh_outgoing',passphrase:actors[1].password});actors[1].created=true;
  assert.deepEqual(await b.invite.outgoing({limit:32}),{items:[],next:null});
  report.status='PASS';report.limits='Saved outgoing request observations only; no current approval refresh/cancellation or rendered pending-list claim.';
  report.checks=['Three legitimate pending redemptions','Bounded ordered pagination and invalid inputs','Non-redemption records excluded; account isolation','Wrong-token and locked denial; actual restart persistence','No membership granted by read','Exact response keys exclude tokens/envelopes','Fresh replacement account empty'];return;
 }
 const count=async(client,n)=>{const value=await client.community.summary(scopeId);assert.equal(value.scopeId,scopeId);assert.equal(value.memberCount,n);};
 const branding=async(client,known)=>{const value=await client.community.summary(scopeId);assert.equal(value.brandingState,known?'available':'pending');assert.equal(value.hasAvatar,known?false:null);assert.equal(value.hasBanner,known?false:null);assert.equal(value.brandingRevision,known?'0':null);};
 report.stage='owner and outsider';await count(a,1);await assert.rejects(c.community.summary(scopeId),e=>e.status===403);
 if(process.env.PULCHRA_FE_SELECTION==='1'){
  report.stage='protected selection and explicit scope';
  assert.deepEqual(await a.community.selection(),{scopeId:null});await a.community.select({scopeId});
  const other=await a.community.create({requestId:newRequestId(),name:'Second selection',visibility:'private'});
  await a.community.select({scopeId:other.scopeId});assert.equal((await a.community.get(scopeId)).name,'Summary acceptance');
  await actors[0].session.stop();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
  assert.deepEqual(await a.community.selection(),{scopeId:other.scopeId});
  await a.community.select({scopeId:null});await actors[0].session.stop();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});assert.deepEqual(await a.community.selection(),{scopeId:null});
  await a.community.select({scopeId});
  const direct=await a.conversation.create({requestId:newRequestId(),name:'Not selectable',kind:'direct'});
  await assert.rejects(a.community.select({scopeId:direct.scopeId}),e=>e.status===403);assert.deepEqual(await a.community.selection(),{scopeId});
  await a.account.lock();await assert.rejects(a.community.selection(),e=>e.status===403);await assert.rejects(a.community.select({scopeId:null}),e=>e.status===403);await a.account.unlock({passphrase:actors[0].password});assert.deepEqual(await a.community.selection(),{scopeId});
  const outsider=await c.community.create({requestId:newRequestId(),name:'Own selection',visibility:'private'});await c.community.select({scopeId:outsider.scopeId});
  await assert.rejects(c.community.select({scopeId}),e=>e.status===403);assert.deepEqual(await c.community.selection(),{scopeId:outsider.scopeId});assert.deepEqual(await b.community.selection(),{scopeId:null});
 }
 {
  report.stage='verified owner branding absence';
  const summary=await a.community.summary(scopeId);
  assert.equal(summary.brandingState,'available');assert.equal(summary.hasAvatar,false);assert.equal(summary.hasBanner,false);assert.equal(summary.brandingRevision,'0');
 }
 report.stage='invalid server response denial';
 for(const mode of ['negative','extra','unsafe']){corrupt=mode;const before=hits;await assert.rejects(a.community.summary(scopeId),e=>e.status===403);assert.equal(hits,before+1);}corrupt=null;await count(a,1);
 report.stage='legitimate second identity';
 const request={requestId:newRequestId(),scopeId,senderIdentity:identities[0].identityId,senderDevice:identities[0].deviceId},offer=await b.prekey.publish(request);
 await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:identities[1].identityId,recipientDevice:identities[1].deviceId,prekeyId:offer.prekeyId});
 await b.community.join({scopeId,prekeyRequestId:request.requestId});await count(a,2);await count(b,2);await branding(b,false);await b.community.get(scopeId);await branding(b,true);
 if(process.env.PULCHRA_FE_SELECTION==='1'){
  report.stage='joined selection and revocation';await b.community.select({scopeId});assert.deepEqual(await b.community.selection(),{scopeId});
  await a.message.sync(scopeId);await a.member.remove({requestId:newRequestId(),scopeId,revision:2,identityId:identities[1].identityId});
  await assert.rejects(b.community.selection(),e=>e.status===403);await assert.rejects(b.community.select({scopeId}),e=>e.status===403);
  await b.community.select({scopeId:null});assert.deepEqual(await b.community.selection(),{scopeId:null});assert.deepEqual(await a.community.selection(),{scopeId});
  await b.account.remove();actors[1].created=false;await b.account.create({username:'fresh_selection',passphrase:actors[1].password});actors[1].created=true;assert.deepEqual(await b.community.selection(),{scopeId:null});
  report.status='PASS';report.limits='Protected selection producer API only; rendered switch/reload and full FE gate remain pending.';report.checks=['Two communities, selected preference and explicit scope independence','Selection and clear survive host restart','Locked/direct/outsider writes denied without overwriting prior selection','Legitimate joined selection; revoked read/write denied; clear remains possible','Separate accounts and fresh replacement account isolated'];return;
 }
 if(process.env.PULCHRA_FE_UNREAD==='1'){
  const catchup=async client=>{for(let i=0;i<40;i++){const page=await client.message.sync(scopeId);if(!page.hasMore)return page;}assert.fail('bounded sync exceeded');};
  const unread=async(client,n)=>{const value=await client.community.summary(scopeId);assert.equal(value.unreadState,'available');assert.equal(value.unreadCount,n);};
  report.stage='control records are not unread messages';await catchup(a);await catchup(b);await unread(a,0);await unread(b,0);
  report.stage='own messages and unsynced coverage';
  await a.message.send({requestId:newRequestId(),scopeId,text:'From owner'});
  const pending=await b.community.summary(scopeId);assert.equal(pending.unreadState,'pending');assert.equal(pending.unreadCount,null);
  await catchup(a);await catchup(b);await unread(a,0);await unread(b,1);
  const reply=await b.message.send({requestId:newRequestId(),scopeId,text:'From recipient'});await catchup(a);await catchup(b);await unread(a,1);await unread(b,1);
  report.stage='verified read position';const page=await catchup(b);const prior=await b.readState.get({scopeId});
  await b.readState.set({requestId:newRequestId(),scopeId,revision:Number(prior.revision),delivered:Number(page.cursor),read:Number(page.cursor)});await unread(b,0);
  report.stage='deletion';await b.message.remove({requestId:newRequestId(),scopeId,operationId:(await b.message.read(scopeId)).messages.find(v=>v.text==='From recipient').operationId,objectRevision:1});await catchup(a);await unread(a,0);
  report.stage='restart persistence';await actors[0].session.stop();await remote.restart();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});await unread(a,0);
  report.checks=['Control records excluded','Own messages excluded','Incomplete verified history stays null/pending','Recipient unread count','Signed read position clears count','Deletion clears count','Host/server restart'];
  if(process.env.PULCHRA_FE_UNREAD_CAP==='1'){
   report.stage='101 legitimate unread messages cap at100';const started=performance.now();
   for(let i=0;i<101;i++){await b.message.send({requestId:newRequestId(),scopeId,text:'Unread cap '+i});if(i%20===0)console.log('cap messages',i+1);}
   await catchup(a);const before=performance.now();await unread(a,100);report.capSummaryMs=performance.now()-before;report.capWorkloadMs=performance.now()-started;
   report.checks.push('101 legitimate received messages count as100 without sequence subtraction');
  }
  if(process.env.PULCHRA_FE_UNREAD_EXTENDED==='1'){
   report.stage='anonymous own-message exclusion';await catchup(b);
   await a.message.anonymous({requestId:newRequestId(),scopeId,text:'Anonymous summary'});await catchup(a);await catchup(b);await unread(a,0);await unread(b,1);
   const rootPage=await catchup(b),rootRead=await b.readState.get({scopeId});await b.readState.set({requestId:newRequestId(),scopeId,revision:Number(rootRead.revision),delivered:Number(rootPage.cursor),read:Number(rootPage.cursor)});
   report.stage='private channel exclusion';
   const child=await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:Number((await a.community.ownership(scopeId)).revision),name:'Unread private',private:true});
   const syncChild=async client=>{for(let i=0;i<16;i++)if(!(await client.message.sync(child.scopeId)).hasMore)return;assert.fail('bounded child sync');};
   await syncChild(a);await catchup(a);await catchup(b);await unread(b,0);
   const pre={requestId:newRequestId(),scopeId:child.scopeId,senderIdentity:identities[0].identityId,senderDevice:identities[0].deviceId},offered=await b.prekey.publish(pre);
   await a.channel.grant({requestId:newRequestId(),scopeId:child.scopeId,recipientIdentity:identities[1].identityId,recipientDevice:identities[1].deviceId,prekeyId:offered.prekeyId});
   await b.channel.join({scopeId:child.scopeId,prekeyRequestId:pre.requestId});
   report.stage='authorized child message and edit';await syncChild(a);await syncChild(b);
   await a.message.send({requestId:newRequestId(),scopeId:child.scopeId,text:'Child unread'});await syncChild(a);await syncChild(b);await unread(b,1);await unread(a,0);
   const original=(await b.message.read(child.scopeId)).messages[0];
   await a.message.edit({requestId:newRequestId(),scopeId:child.scopeId,operationId:original.operationId,objectRevision:1,text:'Edited unread'});await syncChild(a);await syncChild(b);await unread(b,1);
   report.stage='current child access denial removes unread contribution';
   await a.channel.access({requestId:newRequestId(),scopeId:child.scopeId,revision:2,subject:{kind:'member',identityId:identities[1].identityId},allow:0,deny:1});
   await assert.rejects(b.message.sync(child.scopeId),e=>e.status===403);await unread(b,0);
   report.checks.push('Own anonymous messages excluded','Hidden private channel omitted','Authorized child unread included once after edit','Current channel denial removes unread contribution');
  }
  report.status='PASS';return;
 }
 report.stage='approved additional device';
 await c.account.remove();actors[2].created=false;
 const enrollAdditionalDevice=async()=>{
 const enrollment=await a.device.start({requestId:newRequestId()}),invitation=enrollment.invitation,step={enrollmentId:invitation.enrollmentId};
 await c.account.createDevice({account:{username:'summary_device',passphrase:actors[2].password},invitation});actors[2].created=true;
 await c.device.join({invitation});
 for(const [client,phase] of [[a,2],[c,3],[a,4],[c,5]])assert.equal((await client.device.refresh(step)).phase,phase);
 assert.equal((await a.device.refresh(step)).phase,6);
 const approved=await c.device.refresh(step);assert.equal(approved.status,'approved');assert.equal((await a.device.refresh(step)).status,'approved');
 const keyRequest={requestId:newRequestId(),scopeId,senderIdentity:identities[0].identityId,senderDevice:identities[0].deviceId},keyOffer=await c.prekey.publish(keyRequest);
 await a.keys.provision({requestId:newRequestId(),scopeId,recipientIdentity:approved.identityId,recipientDevice:approved.deviceId,prekeyId:keyOffer.prekeyId});
 await c.keys.accept({scopeId,prekeyRequestId:keyRequest.requestId});
 };
 await enrollAdditionalDevice();await count(c,2);await count(a,2);await branding(c,false);await c.community.get(scopeId);await branding(c,true);
 report.stage='restart';await actors[1].session.stop();await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;
 await b.account.unlock({passphrase:actors[1].password});await count(b,2);await branding(b,true);
 report.stage='non-community and lock denial';
 const direct=await a.conversation.create({requestId:newRequestId(),name:'Direct count denial',kind:'direct'});
 await assert.rejects(a.community.summary(direct.scopeId),e=>e.status===403);
 await a.account.lock();await assert.rejects(a.community.summary(scopeId),e=>e.status===403);await a.account.unlock({passphrase:actors[0].password});await count(a,2);
 report.stage='removal';await a.message.sync(scopeId);
 await a.member.remove({requestId:newRequestId(),scopeId,revision:2,identityId:identities[1].identityId});await count(a,1);await branding(a,true);await assert.rejects(b.community.summary(scopeId),e=>e.status===403);
 report.stage='approved current-key device with missing historical metadata';
 await c.account.remove();actors[2].created=false;await enrollAdditionalDevice();
 assert.equal((await c.community.get(scopeId)).metadataState,'pending');await branding(c,false);await count(c,1);
 report.checks=['Owner count 1','Legitimate admission count 2','Additional approved device still counts 2 identities','Outsider, locked account, direct scope and removed member denied','Recipient host and server restart preserves count','Removal updates count to 1'];report.status='PASS';
});
