import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {centralServer} from './central-server-fixture.mjs';
const exec=promisify(execFile);
test('pending child unread projection survives root-only sync',{timeout:180000},async t=>{
 const channelMetadata=process.env.PULCHRA_FE_CHANNEL_METADATA==='1';
 const dir=await testDirectory(t,'fe-community-rules-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/sync-contention-contract/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.31.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer API acceptance only; rendered message-board and offline gate remain pending.'};
 let corrupt=false;const secret='private_'+randomUUID().replaceAll('-','').slice(0,16);let plaintextSeen=false;
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{if(body?.includes(Buffer.from(secret)))plaintextSeen=true;if(corrupt&&direction==='response'&&path.endsWith('/posting-mode')&&status===200){const value=JSON.parse(body);value.anonymousOnly=false;return Buffer.from(JSON.stringify(value));}if(direction==='response'&&status>=400)report.lastDenial={path,status,body:body?.toString().slice(0,160)};}});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/'+(channelMetadata?'fe-child-metadata-gap':'fe-child-summary-gap')+'.json',JSON.stringify(report,null,2)+'\n'));
 });
 await writeFile(path.join(dir,'package.json'),JSON.stringify({private:true,type:'module'}));
 const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 await exec(process.execPath,[npm,'install','--offline','--ignore-scripts','--omit=dev','--no-audit','--no-fund',archive],{cwd:dir,windowsHide:true,timeout:30000});
 const installed=createRequire(path.join(dir,'package.json'));
 const {startCentralHost}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library/central/node')));
 const {newRequestId}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library')));
 for(let i=0;i<3;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'host-'+i),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config},session=await startCentralHost(launch),password='Capabilities!9-'+randomUUID();
  const a={session,password,launch,created:false};actors.push(a);await session.client.account.create({username:'capability_'+i,passphrase:password});a.created=true;
  a.identity=await session.client.server.enroll();await session.client.identity.publish({username:'capability_'+i,displayName:'Capability '+i,listed:true});
 }
 let [a,b,c]=actors.map(v=>v.session.client);
 await a.identity.get(actors[1].identity.identityId);await b.identity.get(actors[0].identity.identityId);
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Capabilities',visibility:'private'});

 report.stage='summary hydration after child grant';
 const child=await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:1,name:'general',private:false});
 await a.message.sync(scopeId);await a.message.sync(child.scopeId);
 assert.equal((await a.community.summary(scopeId)).unreadState,'available');
 const request={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId},offer=await b.prekey.publish(request);
 await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:offer.prekeyId});
 await b.community.join({scopeId,prekeyRequestId:request.requestId});
 const pre={requestId:newRequestId(),scopeId:child.scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId},bundle=await b.prekey.publish(pre);
 await a.channel.grant({requestId:newRequestId(),scopeId:child.scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:bundle.prekeyId});
 await b.channel.join({scopeId:child.scopeId,prekeyRequestId:pre.requestId});
 if(channelMetadata){
  const read=async()=> (await b.channel.list({parentScopeId:scopeId,after:0})).channels.find(row=>row.scopeId===child.scopeId);
  report.before=await read();assert.equal(report.before.keyStatus,'metadata_pending_sync');
  await b.message.sync(scopeId);report.rootOnly=await read();assert.equal(report.rootOnly.keyStatus,'metadata_pending_sync');
  await b.message.sync(child.scopeId);report.after=await read();assert.equal(report.after.keyStatus,'available');assert.equal(report.after.name,'general');
  await actors[1].session.stop();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});
  report.restarted=await read();assert.equal(report.restarted.keyStatus,'available');assert.equal(report.restarted.name,'general');
  report.status='PASS';report.limits='Verified legitimate grant needs child sync for encrypted channel metadata; no rendered acceptance claim.';return;
 }
 await actors[0].session.stop();actors[0].session=await startCentralHost(actors[0].launch);a=actors[0].session.client;await a.account.unlock({passphrase:actors[0].password});
 report.before=await a.community.summary(scopeId);assert.equal(report.before.unreadState,'pending');
 await a.message.sync(scopeId);report.rootOnly=await a.community.summary(scopeId);assert.equal(report.rootOnly.unreadState,'pending');
 await a.message.sync(child.scopeId);report.after=await a.community.summary(scopeId);assert.equal(report.after.unreadState,'available');
 report.status='PASS';report.limits='Reproduced summary hydration dependency only; does not fix restored frontend startup.';
});
