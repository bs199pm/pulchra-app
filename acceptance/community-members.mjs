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
test('current community members through installed SDK and actual hosts',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-community-members-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/community-members/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.25.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer API acceptance only; rendered message-board and offline gate remain pending.'};
 let corrupt=null,hits=0;
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path,status,body})=>{
  if(corrupt&&direction==='response'&&path.includes('/members?')&&status===200){
   const v=JSON.parse(body);
   if(corrupt==='signature'){const bytes=Buffer.from(v.items[0].profile.mlDsa65,'base64');bytes[0]^=1;v.items[0].profile.mlDsa65=bytes.toString('base64');}
   if(corrupt==='order')v.items.reverse();
   if(corrupt==='scope')v.scopeId='bad';
   if(corrupt==='extra')v.privateNames=[];
   hits++;return Buffer.from(JSON.stringify(v));
  }
 }});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/fe-community-members.json',JSON.stringify(report,null,2)+'\n'));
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
 report.stage='authorized member roster and verified public profiles';
 const page=await b.community.members({scopeId});
 assert.equal(page.scopeId,scopeId);assert.equal(page.communityRevision,'2');assert.equal(page.hasMore,false);
 assert.deepEqual(page.items.map(v=>v.identityId).sort(),actors.slice(0,2).map(v=>v.identity.identityId).sort());
 for(const member of page.items){assert.equal(member.isBot,false);assert.equal(member.profile.keyBindingVerified,true);assert.equal(member.profile.identityId,member.identityId);}
 assert.equal((await b.community.members({scopeId,after:page.next})).items.length,0);
 await assert.rejects(c.community.members({scopeId}),e=>e.status===403);
 await assert.rejects(b.community.members({scopeId,after:'invalid'}),e=>e.status===403);
 report.stage='untrusted roster and signed-profile rejection';
 for(const mode of ['signature','order','scope','extra']){corrupt=mode;await assert.rejects(b.community.members({scopeId}),e=>e.status===403);corrupt=null;}
 assert.equal(hits,4);
 report.stage='unlisted profile is not disclosed or replaced with stale cached profile';
 await b.profile.setPublic({requestId:newRequestId(),revision:1,username:'capability_1',displayName:'Private display label',bio:'',listed:false});
 const privateMember=(await a.community.members({scopeId})).items.find(v=>v.identityId===actors[1].identity.identityId);
 assert.equal(privateMember.profile,null);

 await actors[1].session.stop();await remote.restart();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;
 await assert.rejects(b.community.members({scopeId}),e=>e.status===403);await b.account.unlock({passphrase:actors[1].password});assert.equal((await b.community.members({scopeId})).items.length,2);
 report.stage='membership removal invalidates roster access';
 await a.member.remove({requestId:newRequestId(),scopeId,identityId:actors[1].identity.identityId,revision:2});
 await assert.rejects(b.community.members({scopeId}),e=>e.status===403);
 assert.equal((await a.community.members({scopeId})).items.length,1);
 report.status='PASS';report.checks=['Actual admission appears in ordered member page','Public profiles verified on host','Outsider and invalid cursor denied','Removed member denied','Unlisted profile remains null despite an older verified contact cache','Tampered signatures/order/scope/extra fields denied','Locked host denied; host/server restart preserves behavior'];
 report.limits='Member roster API only; presence states, frontend integration, pagination saturation and bot classification pending';
});
