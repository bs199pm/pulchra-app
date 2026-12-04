import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('encrypted channel icon through installed SDK',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-cleanup-authorization-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/channel-icons/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(JSON.parse(await readFile('package.json','utf8')).dependencies['@pulchra/standard-library'].replace(/^file:/,''))).digest('hex'),checks:[]};
 let corrupt=false;const actors=[];
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{
  if(direction==='response'&&status>=400)report.lastServerDenial={path,status};
  if(corrupt&&direction==='response'&&path.includes('/channels?')&&status===200){const v=JSON.parse(body);for(const row of v.channels)row.metadata=Buffer.from('tampered metadata').toString('base64');return Buffer.from(JSON.stringify(v));}
 }});
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{
   if(actor.stopped){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
   if(actor.created)await actor.session.client.account.remove();
  });await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-channel-icon-central.json',JSON.stringify(report,null,2)+'\n'));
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
 report.stage='existing channel-icon asset';
 const original=await readFile('acceptance/fixtures/emoji.png');
 const assetInput={requestId:newRequestId(),scopeId:target,kind:'channel-icon',contentBase64:original.toString('base64')};
 const asset=await a.asset.create(assetInput);assert.ok(asset.width>=1&&asset.width<=64);assert.equal(asset.height,asset.width);assert.equal(asset.assetKind,'channel-icon');assert.deepEqual(await a.asset.create(assetInput),asset);
 async function upload(id){for(let step=0;step<8;step++){const result=await a.file.upload(id);if(result.availableRemotely)return;assert.ok(step<7,'Bounded icon upload must commit');}}
 await upload(asset.fileId);assert.equal((await a.file.remote(asset.fileId)).state,'committed');await read(a);
 report.stage='channel metadata icon reference';
 const initial=await read(a);const input={requestId:newRequestId(),scopeId:target,revision:Number(initial.revision),details:{name:initial.name,description:initial.description,nsfw:false,iconFileId:asset.fileId,iconStillFileId:null}};
 await assert.rejects(b.channel.setMetadata({...input,requestId:newRequestId()}),e=>e.status===403);
 await a.channel.setMetadata(input);assert.equal((await read(b)).iconFileId,asset.fileId);
 const remoteFile=await a.file.remote(asset.fileId);const release={requestId:newRequestId(),action:'release',sequence:Number(remoteFile.sourceSequence)};
 await assert.rejects(a.file.references(asset.fileId,release),e=>e.status===403);

 await b.file.download(asset.fileId);const opened=await b.file.content(asset.fileId);assert.equal(opened.mimeType,'image/webp');assert.ok(Buffer.from(opened.contentBase64,'base64').length>0);
 const foreign=await a.asset.create({...assetInput,requestId:newRequestId(),scopeId});await upload(foreign.fileId);await sync(a);
 const current=await read(a);await assert.rejects(a.channel.setMetadata({...input,requestId:newRequestId(),revision:Number(current.revision),details:{...input.details,iconFileId:foreign.fileId}}),e=>e.status===403);
 await a.channel.setMetadata({...input,requestId:newRequestId(),revision:Number(current.revision),details:{...input.details,iconFileId:null}});assert.equal((await read(b)).iconFileId,null);
 await read(a);await a.file.references(asset.fileId,{...release,requestId:newRequestId()});await read(b);await assert.rejects(b.file.download(asset.fileId),e=>e.status===403);
 report.status='PASS';report.checks=['Host normalized/encrypted/uploaded channel icon; legitimate recipient discovered its verified metadata reference and decrypted content'];
});
