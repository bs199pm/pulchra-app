import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('joined community discovery through actual installed SDK',{timeout:120000},async t=>{
 const metadataOnly=process.env.PULCHRA_FE_COMMUNITY_METADATA==='1';
 const metadataAcceptance=process.env.PULCHRA_FE_METADATA_ACCEPTANCE==='1';
 const summaryCounts=process.env.PULCHRA_FE_PUBLIC_SUMMARY==='1';
 const publicFaults=process.env.PULCHRA_FE_PUBLIC_FAULTS==='1';
 const publicCreate=process.env.PULCHRA_FE_PUBLIC_CREATE==='1'||publicFaults||summaryCounts;
 const publicDirectory=process.env.PULCHRA_FE_PUBLIC_DIRECTORY==='1'||publicCreate;
 const dir=await testDirectory(t,'fe-community-catalog-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/'+(summaryCounts?'community-summary-public':publicCreate?'community-public-create':publicDirectory?'community-directory':metadataAcceptance?'community-metadata':'joined-catalog')+'/artifacts.json','utf8'));
 let faultMode=null,faultHits=0;
 const fault=({direction,path,method,status,body})=>{
  if(faultMode==='drop-publication'&&direction==='response'&&method==='POST'&&path==='/v1/community-directory'&&status===201){faultMode=null;faultHits++;return null;}
  const requestFault=faultMode==='request-signature'&&direction==='request'&&method==='POST'&&path==='/v1/community-directory';
  const responseFault=faultMode?.startsWith('response:')&&direction==='response'&&method==='GET'&&path.startsWith('/v1/community-directory/')&&status===200;
  if(requestFault||responseFault){const value=JSON.parse(body),field=requestFault?'ed25519':faultMode.slice('response:'.length);const bytes=Buffer.from(value[field],'base64');bytes[0]^=1;value[field]=bytes.toString('base64');faultHits++;return Buffer.from(JSON.stringify(value));}
 };
 const remote=await centralServer(t,artifacts.server,publicFaults?{fault}:{}),actors=[],identities=[];
 const report={status:'FAIL',sdkSha256:createHash('sha256').update(await readFile('vendor/pulchra-standard-library-'+(summaryCounts?'0.2.11':publicCreate?'0.2.9':publicDirectory?'0.2.8':metadataAcceptance?'0.2.7':'0.2.6')+'.tgz')).digest('hex'),artifacts,limits:'Producer discovery diagnostic only; not rendered frontend or FE-P04 acceptance.'};
 onCleanup(t,async attempt=>{
  for(const actor of actors){if(actor.created)await attempt(async()=>{await actor.session.client.account.unlock({passphrase:actor.password});await actor.session.client.account.remove();});await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/'+(summaryCounts?'fe-community-public-summary':publicFaults?'fe-community-public-faults':publicCreate?'fe-community-public-create':publicDirectory?'fe-community-public-directory':metadataAcceptance?'fe-community-metadata-private':metadataOnly?'fe-community-metadata-gap':'fe-community-catalog-gap')+'.json',JSON.stringify({...report,cleanup:'Legitimate SDK account removal; owned hosts/server/PostgreSQL volume/container and disposable storage cleanup registered'},null,2)+'\n'));
 });
 for(let i=0;i<(metadataOnly?1:3);i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'host-'+i),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config},session=await startCentralHost(launch),password='Catalog-Password!9-'+randomBytes(12).toString('hex');
  const actor={session,password,launch,created:false};actors.push(actor);
  await session.client.account.create({username:'catalog_'+i,passphrase:password});actor.created=true;
  identities.push(await session.client.server.enroll());await session.client.identity.publish({username:'catalog_'+i,displayName:'Catalog '+i,listed:true});
 }
 let [a,b,c]=actors.map(v=>v.session.client);
 if(metadataOnly){
  report.limits='Retained community form contract diagnostic, not rendered frontend acceptance.';
  let failure;
  try {await a.community.create({requestId:newRequestId(),name:'Retained form',description:'Existing description',visibility:'public'});}
  catch(error){failure={code:error.code,status:error.status??null};}
  assert.ok(failure,'The current contract must reject unsupported form fields, not silently drop them');
  report.formFailure=failure;
  const created=await a.community.create({requestId:newRequestId(),name:'Metadata control'});
  report.catalogFields=Object.keys(created).sort();
  assert.equal('description' in created,false);assert.equal('visibility' in created,false);
  report.status='GAP_REPRODUCED';return;
 }
 await a.identity.get(identities[1].identityId);await b.identity.get(identities[0].identityId);
 if(publicDirectory){
  report.stage=publicCreate?'public creation workflow':'private discovery negative';
  const creation={requestId:newRequestId(),name:'Directory acceptance',description:'Explicit public description',visibility:publicCreate?'public':'private'};
  let pendingScope;
  if(publicFaults){
   report.stage='committed public creation acknowledgment loss';faultMode='drop-publication';
   await assert.rejects(a.community.create(creation),e=>e.status===503);assert.equal(faultHits,1);
   const pending=(await a.community.list()).communities;assert.equal(pending.length,1);assert.equal(pending[0].status,'pending');pendingScope=pending[0].scopeId;
   await actors[0].session.stop();await remote.restart();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;
   await a.account.unlock({passphrase:actors[0].password});
  }
  const community=await a.community.create(creation),scopeId=community.scopeId;
  if(publicFaults)assert.equal(scopeId,pendingScope);
  const search={after:'',limit:2,q:'Directory'};
  let publication,receipt;
  if(!publicCreate){
  assert.deepEqual((await b.community.search(search)).items,[]);
  await assert.rejects(b.community.preview(scopeId),e=>e.status===403);
  report.stage='approval-required invitation';
  await a.message.sync(scopeId);
  await a.invite.change({requestId:newRequestId(),scopeId,revision:1,change:{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:null,maxUses:null,defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true}});
  const inviteRequestId=newRequestId();
  await a.invite.change({requestId:inviteRequestId,scopeId,revision:2,change:{kind:'create',duration:null,maxUses:null,automatic:false}});
  publication={requestId:newRequestId(),scopeId,revision:0,listed:true,inviteRequestId};
  report.stage='explicit publication';
  receipt=await a.community.publication(publication);assert.equal(receipt.revision,'1');
  assert.deepEqual(await a.community.publication(publication),receipt);
  }else{
   assert.equal(community.visibility,'public');assert.equal(community.status,'accepted');
   assert.deepEqual(await a.community.create(creation),community);
   const hidden=await a.community.create({requestId:newRequestId(),name:'Directory private hidden',description:'Never listed',visibility:'private'});
   assert.ok(!(await b.community.search(search)).items.some(v=>v.scopeId===hidden.scopeId));
   await assert.rejects(b.community.preview(hidden.scopeId),e=>e.status===403);
  }
  report.stage='verified public preview without content access';
  const page=await b.community.search(search);assert.equal(page.items.length,1);const preview=await b.community.preview(scopeId);
  if(summaryCounts){assert.equal(preview.memberCount,1);assert.equal(page.items[0].memberCount,1);assert.deepEqual(Object.keys(preview).sort(),['scopeId','memberCount','name','description','createdAtUnixMs','revision','publisherIdentity','publisherDevice','approvalRequired','invite','authorization'].sort());await assert.rejects(b.community.summary(scopeId),e=>e.status===403);}
  assert.equal(preview.name,community.name);assert.equal(preview.description,community.description);assert.equal(preview.approvalRequired,true);
  assert.equal(preview.authorization,'requires_server_admission');assert.equal(preview.invite.scopeId,scopeId);
  if(publicFaults){
   report.stage='production verifier tamper denial';
   for(const field of ['record','ed25519','mlDsa65','certificate','rootEd','rootMl']){
    const before=faultHits;faultMode='response:'+field;await assert.rejects(b.community.preview(scopeId),e=>e.status===403);assert.equal(faultHits,before+1);
   }
   faultMode=null;assert.equal((await b.community.preview(scopeId)).name,community.name);
   report.stage='server rejects altered signed publication';
   const unlist={requestId:newRequestId(),scopeId,revision:1,listed:false,inviteRequestId:null};faultMode='request-signature';
   await assert.rejects(a.community.publication(unlist),e=>e.status===403);
   faultMode=null;assert.equal((await b.community.preview(scopeId)).name,community.name);
   await a.community.publication(unlist);await assert.rejects(b.community.preview(scopeId),e=>e.status===403);
   report.checks=['Committed publication acknowledgment loss retains pending local creation','Host exit/server restart/exact create retry preserves one scope','Six signed preview/certificate/root corruptions rejected by real recipient host','Correct preview remains usable after corruption','Server rejects altered hybrid signature; unchanged retry unlists'];
   report.status='PASS';return;
  }
  await assert.rejects(b.message.sync(scopeId),e=>e.status===403);
  await assert.rejects(c.community.publication({requestId:newRequestId(),scopeId,revision:1,listed:false,inviteRequestId:null}),e=>e.status===403);
  if(publication)await assert.rejects(a.community.publication({...publication,requestId:newRequestId()}),e=>e.status===403);
  else await assert.rejects(a.community.publication({requestId:newRequestId(),scopeId,revision:0,listed:false,inviteRequestId:null}),e=>e.status===403);
  if(publicCreate){
   report.stage='public discovery requires legitimate review and client keys';
   const redeem={requestId:newRequestId(),scopeId,revision:0,change:{kind:'redeem',serverUrl:preview.invite.serverUrl,networkId:preview.invite.networkId,token:preview.invite.token}};
   assert.equal((await b.invite.change(redeem)).status,'pending_approval');
   await assert.rejects(b.message.sync(scopeId),e=>e.status===403);
   const reviewed=(await a.invite.pending({scopeId})).requests[0];assert.equal(reviewed.verified,true);
   await a.invite.change({requestId:newRequestId(),scopeId,revision:3,change:{kind:'decide',identityId:reviewed.identityId,deviceId:reviewed.deviceId,operationId:reviewed.operationId,approve:true}});
   assert.equal((await b.invite.change(redeem)).status,'admitted');
   await assert.rejects(b.message.sync(scopeId),e=>e.status===403);
   const catchup=async client=>{for(let i=0;i<16;i++){if(!(await client.message.sync(scopeId)).hasMore)return;}assert.fail('bounded sync');};
   await catchup(a);
   const prekey={requestId:newRequestId(),scopeId,senderIdentity:identities[0].identityId,senderDevice:identities[0].deviceId},offer=await b.prekey.publish(prekey);
   await a.keys.provision({requestId:newRequestId(),scopeId,recipientIdentity:identities[1].identityId,recipientDevice:identities[1].deviceId,prekeyId:offer.prekeyId});
   await b.keys.accept({scopeId,prekeyRequestId:prekey.requestId});await catchup(a);await catchup(b);
   const shared=await b.community.get(scopeId);assert.equal(shared.description,community.description);assert.equal(shared.visibility,'public');
   await a.message.send({requestId:newRequestId(),scopeId,text:'Approved public discovery still uses encryption'});await catchup(b);
   assert.equal((await b.message.page({scopeId,after:'0'})).messages[0].text,'Approved public discovery still uses encryption');
   if(summaryCounts){assert.equal((await c.community.preview(scopeId)).memberCount,2);assert.equal((await b.community.summary(scopeId)).memberCount,2);}
   report.admission='PASS: review, approval without keys denied, legitimate key grant and exact decryption';
  }
  report.stage='restart and unlisting';
  await remote.restart();assert.equal((await b.community.preview(scopeId)).name,community.name);
  await a.community.publication({requestId:newRequestId(),scopeId,revision:1,listed:false,inviteRequestId:null});
  assert.deepEqual((await b.community.search(search)).items,[]);
  if(publicCreate){
   report.stage='bounded pagination, policy revocation and deletion';
   const first=await a.community.create({requestId:newRequestId(),name:'Directory page one',description:'First page',visibility:'public'});
   const second=await a.community.create({requestId:newRequestId(),name:'Directory page two',description:'Second page',visibility:'public'});
   let after='',seen=[];
   for(let i=0;i<5;i++){const page=await c.community.search({after,limit:1,q:'Directory page'});assert.ok(page.items.length<=1);seen.push(...page.items.map(v=>v.scopeId));if(page.nextScanCursor===null)break;after=page.nextScanCursor;}
   assert.deepEqual(seen.sort(),[first.scopeId,second.scopeId].sort());
   await assert.rejects(c.community.search({after:'',limit:3,q:'Directory'}),e=>e.status===403);
   await a.community.delete({requestId:newRequestId(),scopeId:first.scopeId,revision:Number((await a.community.ownership(first.scopeId)).revision)});
   await assert.rejects(c.community.preview(first.scopeId),e=>e.status===403);
   await a.invite.change({requestId:newRequestId(),scopeId:second.scopeId,revision:3,change:{kind:'policy',enabled:false,approval:true,automatic:false,maxDuration:null,maxUses:null,defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true}});
   assert.deepEqual((await c.community.search({after:'',limit:2,q:'Directory page'})).items,[]);
   await assert.rejects(c.community.preview(second.scopeId),e=>e.status===403);
   report.directoryLifecycle='PASS: bounded nonduplicate pages, oversized page denial, community deletion and invitation-policy revocation';
  }
  if(publication)assert.deepEqual(await a.community.publication(publication),receipt);
  else {assert.equal((await a.community.create(creation)).scopeId,scopeId);assert.equal((await b.community.get(scopeId)).visibility,'private');}
  assert.deepEqual((await b.community.search(search)).items,[]);
  report.checks=['Private scope undiscoverable','Explicit signed public name/description and verified preview','Discovery does not grant message access','Unrelated publisher and stale revision denied','Exact retry and server restart','Unlisting and old publication retry do not resurrect listing'];
  report.status='PASS';return;
 }
 const creation={requestId:newRequestId(),name:'Catalog acceptance',...(metadataAcceptance?{description:'Private description\nwith second line',visibility:'private'}:{})};
 const community=await a.community.create(creation);
 if(metadataAcceptance){
  assert.equal(community.description,creation.description);assert.equal(community.visibility,'private');assert.ok(community.createdAtUnixMs>0);
  assert.deepEqual(await a.community.create(creation),community);
  await assert.rejects(a.community.create({...creation,description:'Changed retry'}),e=>e.status===403);
  await assert.rejects(a.community.create({...creation,requestId:newRequestId(),visibility:'public'}),e=>e.status===403);
 }
 const request={requestId:newRequestId(),scopeId:community.scopeId,senderIdentity:identities[0].identityId,senderDevice:identities[0].deviceId},offer=await b.prekey.publish(request);
 await a.community.admit({requestId:newRequestId(),scopeId:community.scopeId,recipientIdentity:identities[1].identityId,recipientDevice:identities[1].deviceId,prekeyId:offer.prekeyId});
 const joined=await b.community.join({scopeId:community.scopeId,prekeyRequestId:request.requestId});assert.equal(joined.joined,true);
 const owner=await a.community.list(),recipient=await b.community.list();
 assert.ok(owner.communities.some(v=>v.scopeId===community.scopeId));
 report.scopeId=community.scopeId;report.ownerCount=owner.communities.length;report.recipientCount=recipient.communities.length;
 report.recipientContainsJoined=recipient.communities.some(v=>v.scopeId===community.scopeId);
 assert.ok(report.recipientContainsJoined,'A legitimately joined community must be discoverable without an out-of-band scope ID');
 assert.equal(recipient.communities.find(v=>v.scopeId===community.scopeId).metadataState,'pending');
 report.stage='joined metadata refresh';
 const refreshed=await b.community.get(community.scopeId);assert.equal(refreshed.name,'Catalog acceptance');assert.equal(refreshed.kind,'community');assert.equal(refreshed.metadataState,'available');
 if(metadataAcceptance){assert.equal(refreshed.description,creation.description);assert.equal(refreshed.visibility,'private');assert.equal(refreshed.createdAtUnixMs,community.createdAtUnixMs);}
 await assert.rejects(c.community.get(community.scopeId),e=>e.status===403);
 await b.community.join({scopeId:community.scopeId,prekeyRequestId:request.requestId});
 assert.equal((await b.community.list()).communities.filter(v=>v.scopeId===community.scopeId).length,1);
 report.stage='recipient restart';
 await actors[1].session.stop();actors[1].session=await startCentralHost(actors[1].launch);const resumed=actors[1].session.client;
 await resumed.account.unlock({passphrase:actors[1].password});
 const restored=(await resumed.community.list()).communities.find(v=>v.scopeId===community.scopeId);assert.equal(restored.name,'Catalog acceptance');
 if(metadataAcceptance){assert.equal(restored.description,creation.description);assert.equal(restored.createdAtUnixMs,community.createdAtUnixMs);report.privateMetadata='PASS: encrypted shared description/time, restart, exact retry and changed retry denial; public creation deliberately pending';}
 assert.equal((await resumed.community.get(restored.scopeId)).name,restored.name);
 report.stage='non-community scope filtering';
 const direct=await a.conversation.create({requestId:newRequestId(),name:'Private direct',kind:'direct'});
 const directRequest={requestId:newRequestId(),scopeId:direct.scopeId,senderIdentity:identities[0].identityId,senderDevice:identities[0].deviceId},directOffer=await resumed.prekey.publish(directRequest);
 await a.conversation.invite({requestId:newRequestId(),scopeId:direct.scopeId,recipientIdentity:identities[1].identityId,recipientDevice:identities[1].deviceId,prekeyId:directOffer.prekeyId});
 await resumed.conversation.join({scopeId:direct.scopeId,prekeyRequestId:directRequest.requestId});
 assert.ok(!(await resumed.community.list()).communities.some(v=>v.scopeId===direct.scopeId));
 assert.ok((await a.community.list()).communities.some(v=>v.scopeId===direct.scopeId&&v.kind==='direct'),'Existing generic owner catalog remains compatible');
 report.stage='revocation';
 await a.message.sync(community.scopeId);
 await a.member.remove({requestId:newRequestId(),scopeId:community.scopeId,revision:2,identityId:identities[1].identityId});
 await assert.rejects(resumed.community.get(community.scopeId),e=>e.status===403);
 await assert.rejects(resumed.message.sync(community.scopeId),e=>e.status===403);
 report.stage='approved device without historical metadata key';
 await c.account.remove();actors[2].created=false;
 const enrollment=await a.device.start({requestId:newRequestId()}),invitation=enrollment.invitation,step={enrollmentId:invitation.enrollmentId};
 await c.account.createDevice({account:{username:'catalog_device',passphrase:actors[2].password},invitation});actors[2].created=true;
 await c.device.join({invitation});
 for(const [client,phase] of [[a,2],[c,3],[a,4],[c,5]])assert.equal((await client.device.refresh(step)).phase,phase);
 assert.equal((await a.device.refresh(step)).phase,6);
 const approved=await c.device.refresh(step);assert.equal(approved.status,'approved');
 assert.equal((await a.device.refresh(step)).status,'approved');
 const currentKey={requestId:newRequestId(),scopeId:community.scopeId,senderIdentity:identities[0].identityId,senderDevice:identities[0].deviceId},currentOffer=await c.prekey.publish(currentKey);
 await a.keys.provision({requestId:newRequestId(),scopeId:community.scopeId,recipientIdentity:approved.identityId,recipientDevice:approved.deviceId,prekeyId:currentOffer.prekeyId});
 await c.keys.accept({scopeId:community.scopeId,prekeyRequestId:currentKey.requestId});
 const missingOldKey=await c.community.get(community.scopeId);assert.equal(missingOldKey.metadataState,'pending');assert.equal(missingOldKey.name,null);assert.equal(missingOldKey.kind,'community');
 report.checks=['Approved additional device with only current epoch key retains explicit pending historical-name state','Joined scope discovered before refresh with explicit pending metadata','Signed creation metadata decrypted by recipient host; unrelated actor denied','Restart and exact-join retry preserve one catalog row','Joined direct scope excluded; generic owner catalog compatibility retained','Revoked recipient denied scoped refresh and content sync'];
 report.status='PASS';
});
