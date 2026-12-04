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
test('central role name directory through packed SDK and actual hosts',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-community-rules-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/sync-contention-contract/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.31.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer API acceptance only; rendered message-board and offline gate remain pending.'};
 let corrupt=false;const secret='private_'+randomUUID().replaceAll('-','').slice(0,16);let plaintextSeen=false;
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{if(body?.includes(Buffer.from(secret)))plaintextSeen=true;if(corrupt&&direction==='response'&&path.endsWith('/posting-mode')&&status===200){const value=JSON.parse(body);value.anonymousOnly=false;return Buffer.from(JSON.stringify(value));}if(direction==='response'&&status>=400)report.lastDenial={path,status,body:body?.toString().slice(0,160)};}});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/fe-role-directory.json',JSON.stringify(report,null,2)+'\n'));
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

 const request={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId},offer=await b.prekey.publish(request);
 await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:offer.prekeyId});
 await b.community.join({scopeId,prekeyRequestId:request.requestId});
 report.stage='verified role name projection';
 await a.message.sync(scopeId);assert.deepEqual((await a.roles.list(scopeId)).roles,{});
 const roleId='role_'+'b'.repeat(51)+'a',name='Encrypted team';
 await a.roles.change({requestId:newRequestId(),scopeId,revision:2,change:{kind:'put',roleId,roleRevision:0,position:1,permissions:3,name}});
 await b.message.sync(scopeId);const list=await b.roles.list(scopeId);
 assert.equal(list.scopeId,scopeId);assert.equal(list.roles[roleId].name,name);assert.equal(list.roles[roleId].position,1);
 await assert.rejects(c.roles.list(scopeId),e=>e.status===403);
 report.status='PASS';report.checks=['Legitimate admitted recipient decrypts role name','No roles before creation','Outsider denied'];
});
