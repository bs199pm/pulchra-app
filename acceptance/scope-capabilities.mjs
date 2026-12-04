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
test('current central capabilities through packed SDK and actual hosts',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-scope-capabilities-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/scope-capabilities-revision/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.22.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer API acceptance only; rendered message-board and offline gate remain pending.'};
 let corrupt=null,hits=0;
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{
  if(corrupt&&direction==='response'&&path.endsWith('/capabilities')&&status===200){
   const v=JSON.parse(body);if(corrupt==='extra')v.identities=[];if(corrupt==='reserved')v.permissions=2**23+1;if(corrupt==='wrongScope')v.scopeId='bad';if(corrupt==='negative')v.highestRolePosition=-1;
   hits++;return Buffer.from(JSON.stringify(v));
  }
 }});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/fe-scope-capabilities.json',JSON.stringify(report,null,2)+'\n'));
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
 const all=Number(((1n<<50n)-1n)&~(1n<<23n)&~(1n<<40n));
 assert.deepEqual(await a.channel.capabilities(scopeId),{scopeId,permissions:all,highestRolePosition:4294967295,communityRevision:'1'});
 await assert.rejects(c.channel.capabilities(scopeId),e=>e.status===403);
 const request={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId},offer=await b.prekey.publish(request);
 await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:offer.prekeyId});
 await b.community.join({scopeId,prekeyRequestId:request.requestId});
 const member=await b.channel.capabilities(scopeId);assert.equal(member.communityRevision,'2');assert.equal(member.highestRolePosition,0);assert.equal(member.permissions%4,3);assert.notEqual(member.permissions,all);
 const channel=await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:2,name:'Private',private:true});
 assert.equal((await a.channel.capabilities(channel.scopeId)).permissions,all);
 await assert.rejects(b.channel.capabilities(channel.scopeId),e=>e.status===403);
 const key={requestId:newRequestId(),scopeId:channel.scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId},prekey=await b.prekey.publish(key);
 await a.channel.grant({requestId:newRequestId(),scopeId:channel.scopeId,recipientIdentity:actors[1].identity.identityId,recipientDevice:actors[1].identity.deviceId,prekeyId:prekey.prekeyId});
 await b.channel.join({scopeId:channel.scopeId,prekeyRequestId:key.requestId});
 assert.equal((await b.channel.capabilities(channel.scopeId)).permissions,member.permissions);
 await a.channel.access({requestId:newRequestId(),scopeId:channel.scopeId,revision:2,subject:{kind:'everyone'},allow:0,deny:2});
 assert.equal((await b.channel.capabilities(channel.scopeId)).permissions%4,1);
 assert.equal((await a.channel.capabilities(channel.scopeId)).permissions,all);
 await assert.rejects(b.message.send({requestId:newRequestId(),scopeId:channel.scopeId,text:'Denied'}),e=>e.status===403);
 for(const mode of ['extra','reserved','wrongScope','negative']){corrupt=mode;const before=hits;await assert.rejects(a.channel.capabilities(scopeId),e=>e.status===403);assert.equal(hits,before+1);}corrupt=null;
 await actors[1].session.stop();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;
 await assert.rejects(b.channel.capabilities(scopeId),e=>e.status===403);await b.account.unlock({passphrase:actors[1].password});
 assert.equal((await b.channel.capabilities(channel.scopeId)).permissions%4,1);
 await a.member.remove({requestId:newRequestId(),scopeId,revision:2,identityId:actors[1].identity.identityId});
 await assert.rejects(b.channel.capabilities(scopeId),e=>e.status===403);await assert.rejects(b.channel.capabilities(channel.scopeId),e=>e.status===403);
 report.checks=['Owner/current member distinction','Outsider and ungranted private-channel denial','Legitimate prekey admission and channel grant','Current overwrite reflected; unauthorized send still denied','Malformed server responses rejected','Locked/restarted host and revoked membership checks'];report.status='PASS';
});
