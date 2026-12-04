import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import path from 'node:path';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {newRequestId} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';

test('approved own profile contract through installed SDK',{timeout:150000},async t=>{
 const dir=await testDirectory(t,'fe-profile-bootstrap-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/profile-bootstrap/artifacts.json','utf8'));
 const sdk=JSON.parse(await readFile('node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json','utf8'));
 assert.equal(sdk.version,'0.2.16');assert.equal(sdk.hostSha256,artifacts.host.sha256);assert.equal(sdk.serverSha256,artifacts.server.sha256);
 const legacy=process.env.PULCHRA_FE_PROFILE_LEGACY==='1';
 const old=JSON.parse(await readFile('../pulchra-host-v2/test-results/outgoing-invites/artifacts.json','utf8')).artifacts.server;
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile('vendor/pulchra-standard-library-0.2.16.tgz')).digest('hex'),limits:'Own-profile producer API only; rendered frontend and rich profile editing remain pending.'};
 const actors=[];let fault;
 const remote=await centralServer(t,legacy?old:artifacts.server,{fault:({direction,path,status,body})=>{
  if(direction==='response'&&path==='/v1/account/profile'&&status===200&&fault){const value=JSON.parse(body);if(fault==='time')value.registeredAtUnixMs=1;if(fault==='unpublish')value.published=false;if(fault==='extra')value.privateKey='forbidden';return Buffer.from(JSON.stringify(value));}
 }});
 onCleanup(t,async attempt=>{
  for(const actor of actors){if(actor.created)await attempt(async()=>{await actor.session.client.account.unlock({passphrase:actor.password});await actor.session.client.account.remove();});await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/'+(legacy?'fe-profile-bootstrap-legacy':'fe-profile-bootstrap')+'.json',JSON.stringify(report,null,2)+'\n'));
 });
 for(let i=0;i<2;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'host-'+i),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config},session=await startCentralHost(launch),password='Profile-Password!9-'+randomBytes(12).toString('hex');
  actors.push({launch,session,password,created:false});
 }
 let a=actors[0].session.client,c=actors[1].session.client;
 await a.account.create({username:'local_owner',passphrase:actors[0].password});actors[0].created=true;
 assert.deepEqual(await a.account.profile(),{phase:'not_enrolled',username:'local_owner',identityId:null,registeredAtUnixMs:null,profile:null,avatarState:'unknown'});
 const identity=await a.server.enroll();if(legacy)await remote.upgrade(artifacts.server);
 const unpublished=await a.account.profile();assert.equal(unpublished.phase,'unpublished');assert.equal(unpublished.identityId,identity.identityId);assert.equal(unpublished.profile,null);assert.equal(unpublished.avatarState,'absent');
 if(legacy)assert.equal(unpublished.registeredAtUnixMs,null);else assert.ok(Number.isSafeInteger(unpublished.registeredAtUnixMs)&&unpublished.registeredAtUnixMs>0);
 await assert.rejects(a.profile.getPublic());
 await a.server.enroll();assert.deepEqual(await a.account.profile(),unpublished);
 await a.profile.setPublic({requestId:newRequestId(),revision:0,username:'published_owner',displayName:'Published Owner',bio:'',listed:false});
 const published=await a.account.profile();assert.equal(published.phase,'published');assert.equal(published.profile.username,'published_owner');assert.equal(published.profile.keyBindingVerified,true);assert.equal(published.username,'local_owner');assert.equal(published.registeredAtUnixMs,unpublished.registeredAtUnixMs);
 const invitation=(await a.device.start({requestId:newRequestId()})).invitation,step={enrollmentId:invitation.enrollmentId};
 await c.account.createDevice({account:{username:'local_device',passphrase:actors[1].password},invitation});actors[1].created=true;await c.device.join({invitation});
 for(const [client,phase] of [[a,2],[c,3],[a,4],[c,5]])assert.equal((await client.device.refresh(step)).phase,phase);
 assert.equal((await a.device.refresh(step)).phase,6);assert.equal((await c.device.refresh(step)).status,'approved');assert.equal((await a.device.refresh(step)).status,'approved');
 const other=await c.account.profile();assert.equal(other.identityId,identity.identityId);assert.equal(other.registeredAtUnixMs,published.registeredAtUnixMs);assert.equal(other.profile.username,'published_owner');assert.equal(other.username,'local_device');
 for(const mode of ['time','unpublish','extra']){fault=mode;await assert.rejects(a.account.profile(),e=>e.status===403);}fault=undefined;
 await actors[0].session.stop();await remote.restart();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;
 await assert.rejects(a.account.profile(),e=>e.status===403);await a.account.unlock({passphrase:actors[0].password});assert.deepEqual(await a.account.profile(),published);
 const realFetch=globalThis.fetch;try{globalThis.fetch=(url,init)=>{const headers=new Headers(init.headers);headers.set('Authorization','Bearer '+'0'.repeat(64));return realFetch(url,{...init,headers});};await assert.rejects(a.account.profile(),e=>e.status===401||e.status===403);}finally{globalThis.fetch=realFetch;}
 report.status='PASS';report.checks=['Local creation stays unpublished','First enrollment and retry preserve registration metadata','Explicit publication is signature verified','Legitimate independent approved device sees same central registration','Host/server restart and locked/wrong-token denial','Timestamp inconsistency, unpublish rollback and unexpected field rejected',legacy?'Pre-correction legitimate account remains unknown after migration':'Fresh central registration timestamp is present'];
});
