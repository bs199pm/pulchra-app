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
test('central channel posting policy through packed SDK and actual hosts',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-community-rules-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/sync-contention-contract/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.31.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer API acceptance only; rendered message-board and offline gate remain pending.'};
 let corrupt=false;const secret='private_'+randomUUID().replaceAll('-','').slice(0,16);let plaintextSeen=false;
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{if(body?.includes(Buffer.from(secret)))plaintextSeen=true;if(corrupt&&direction==='response'&&path.endsWith('/posting-mode')&&status===200){const value=JSON.parse(body);value.anonymousOnly=false;return Buffer.from(JSON.stringify(value));}if(direction==='response'&&status>=400)report.lastDenial={path,status,body:body?.toString().slice(0,160)};}});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/fe-posting-mode-solo.json',JSON.stringify(report,null,2)+'\n'));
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
 report.stage='solo public channel posting mode';
 const created=await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:1,name:'Solo public',private:false});
 report.channel=created;
 report.capabilities=await a.channel.capabilities(created.scopeId);
 report.stage='concurrent first sync and posting mode';
 report.concurrent=await Promise.allSettled([a.message.sync(created.scopeId),a.channel.postingMode(created.scopeId)]);
 assert.equal(report.concurrent.every(row=>row.status==='fulfilled'),true,JSON.stringify(report.concurrent));
 report.sync=await a.message.sync(created.scopeId);
 report.mode=await a.channel.postingMode(created.scopeId);
 assert.equal(report.mode.anonymousOnly,false);assert.equal(report.mode.scopeRevision,'1');
 report.status='PASS';
});
