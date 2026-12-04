import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('central channel calling policy through installed SDK',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-cleanup-authorization-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/channel-icons/artifacts.json','utf8'));
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(JSON.parse(await readFile('package.json','utf8')).dependencies['@pulchra/standard-library'].replace(/^file:/,''))).digest('hex'),checks:[]};
 let corrupt=false;let lastRoster;const actors=[];
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{
  if(direction==='response'&&path.startsWith('/v1/calls/')&&status===200)lastRoster=JSON.parse(body);
  if(direction==='response'&&status>=400)report.lastServerDenial={path,status};
  if(corrupt&&direction==='response'&&path.includes('/channels?')&&status===200){const v=JSON.parse(body);for(const row of v.channels)row.metadata=Buffer.from('tampered metadata').toString('base64');return Buffer.from(JSON.stringify(v));}
 }});
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{
   if(actor.stopped){actor.session=await startCentralHost(actor.launch);actor.stopped=false;await actor.session.client.account.unlock({passphrase:actor.password});}
   if(actor.created)await actor.session.client.account.remove();
  });await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-channel-calling.json',JSON.stringify(report,null,2)+'\n'));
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
 report.stage='channel calling policy contract';
 let row=await read(a);assert.equal(row.callingEnabled,true);
 const callId=target.replace('scope_','call_');const create={requestId:newRequestId(),scopeId:target,callId,generation:0,action:'create',kind:'call'};
 const created=await a.media.control(create);assert.deepEqual(await a.media.control(create),created);assert.equal((await a.media.roster(callId)).participants.length,1);
 const keys={requestId:newRequestId(),callId,recipients:[]};await a.media.publish(keys);
 const opened=await a.media.open({callId,keyRequestId:keys.requestId});assert.equal((await a.media.check({callId,handle:opened.handle})).valid,true);
 const change={requestId:newRequestId(),scopeId:target,revision:Number(row.revision),details:{name:row.name,description:row.description,nsfw:false,callingEnabled:false}};
 await assert.rejects(b.channel.setMetadata({...change,requestId:newRequestId()}),e=>e.status===403);
 const changed=await a.channel.setMetadata(change);assert.deepEqual(await a.channel.setMetadata(change),changed);assert.equal((await read(b)).callingEnabled,false);
 await assert.rejects(a.media.check({callId,handle:opened.handle}),e=>e.status===403);
 await assert.rejects(a.media.open({callId,keyRequestId:keys.requestId}),e=>e.status===403);
 await assert.rejects(a.media.publish({...keys,requestId:newRequestId()}),e=>e.status===403);
 await assert.rejects(a.media.control({requestId:newRequestId(),scopeId:target,callId,generation:1,action:'renew'}),e=>e.status===403);
 await assert.rejects(b.media.control({requestId:newRequestId(),scopeId:target,callId,generation:1,action:'join'}),e=>e.status===403);
 await assert.rejects(a.channel.setMetadata({...change,requestId:newRequestId()}),e=>e.status===403);
 await assert.rejects(a.media.roster(callId),e=>e.status===403);assert.equal(lastRoster.participants.length,0);assert.equal(lastRoster.state,'closed');
 await assert.rejects(a.media.control({...create,requestId:newRequestId(),callId:scopeId.replace('scope_','call_')}),e=>e.status===403);
 await actors[0].session.stop();actors[0].stopped=true;await remote.restart();actors[0].session=await startCentralHost(actors[0].launch);actors[0].stopped=false;a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
 assert.equal((await read(a)).callingEnabled,false);assert.deepEqual(await a.channel.setMetadata(change),changed);
 await assert.rejects(a.media.control({...create,requestId:newRequestId(),callId:scopeId.replace('scope_','call_')}),e=>e.status===403);
 row=await read(a);await a.channel.setMetadata({...change,requestId:newRequestId(),revision:Number(row.revision),details:{...change.details,callingEnabled:true}});assert.equal((await read(b)).callingEnabled,true);
 await a.media.control({...create,requestId:newRequestId(),callId:scopeId.replace('scope_','call_')});
 const disabled=await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:rootRevision,name:'No calls',private:false,callingEnabled:false});
 await a.message.sync(disabled.scopeId);
 assert.equal((await a.channel.list({parentScopeId:scopeId})).channels.find(v=>v.scopeId===disabled.scopeId)?.callingEnabled,false);
 await assert.rejects(a.media.control({...create,requestId:newRequestId(),scopeId:disabled.scopeId,callId:disabled.scopeId.replace('scope_','call_')}),e=>e.status===403);
 report.status='PASS';report.checks=['Verified calling metadata, denied member edit, disabled policy closes roster and blocks new call, re-enable permits new call, atomic disabled creation, key-handle invalidation/open/publish denial, join/renew denial, exact retries/stale rejection and real host/server restart'];
});
