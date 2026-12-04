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
test('member moderation through exact installed SDK and actual hosts',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-member-moderation-');
 const {artifacts}=JSON.parse(await readFile('../pulchra-host-v2/test-results/member-readmission-sync/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.55.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[]};
 const reason='private moderation reason '+randomUUID();let disclosed=false;
 const remote=await centralServer(t,artifacts.server,{fault:({direction,path:route,status,body})=>{if(body?.includes(Buffer.from(reason)))disclosed=true;if(direction==='response'&&route.includes('/members'))report.directoryResponse={route,status,body:body?.toString().slice(0,600)};if(direction==='response'&&status>=400)report.lastDenial={route,status,body:body?.toString().slice(0,160)};}});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const actor of actors){await attempt(async()=>{if(actor.created){if((await actor.session.client.account.session()).phase!=='authenticated')await actor.session.client.account.unlock({passphrase:actor.password});await actor.session.client.account.remove();}});await attempt(()=>actor.session.stop());}
  await attempt(()=>writeFile('test-results/fe-member-moderation-api.json',JSON.stringify({...report,cleanup:'Owned hosts, account namespaces and disposable PostgreSQL/blob storage'},null,2)+'\n'));
 });
 await writeFile(path.join(dir,'package.json'),JSON.stringify({private:true,type:'module'}));
 const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 await exec(process.execPath,[npm,'install','--offline','--ignore-scripts','--omit=dev','--no-audit','--no-fund',archive],{cwd:dir,windowsHide:true,timeout:30000});
 const installed=createRequire(path.join(dir,'package.json'));
 const {startCentralHost}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library/central/node')));
 const {newRequestId}=await import(pathToFileURL(installed.resolve('@pulchra/standard-library')));
 for(let i=0;i<3;i++){
  const config=path.join(dir,'host-'+i+'.json');await writeFile(config,JSON.stringify({bind:'127.0.0.1:0',data_dir:path.join(dir,'host-'+i),local_token_stdin:true,allow_loopback_server_http:true,default_server_url:remote.origin}));
  const launch={binary:artifacts.host.path,sha256:artifacts.host.sha256,config},session=await startCentralHost(launch),password='Moderation!9-'+randomUUID();
  const actor={session,password,launch,created:false};actors.push(actor);await session.client.account.create({username:'moderation_'+i,passphrase:password});actor.created=true;
  actor.identity=await session.client.server.enroll();await session.client.identity.publish({username:'moderation_'+i,displayName:'Moderator test '+i,listed:true});
 }
 let [a,b,c]=actors.map(v=>v.session.client);
 const target=actors[1].identity.identityId;
 await a.identity.get(target);await b.identity.get(actors[0].identity.identityId);
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Moderation',visibility:'private'});
 async function sync(client){for(let i=0;i<16;i++){const page=await client.message.sync(scopeId);assert.equal(typeof page.hasMore,'boolean');if(!page.hasMore)return;}throw Error('History remains pending');}
 async function revision(){await sync(a);return Number((await a.roles.list(scopeId)).revision);}
 async function offer(){const request={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};const value=await b.prekey.publish(request);return {request,value};}
 async function admit(bundle){await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:target,recipientDevice:actors[1].identity.deviceId,prekeyId:bundle.value.prekeyId});await b.community.join({scopeId,prekeyRequestId:bundle.request.requestId});}
 try{
  report.stage='legitimate admission and directory authorization';const initialOffer=await offer();await admit(initialOffer);
  assert.equal((await a.community.members({scopeId,includeRemoved:true})).totalMatches,2);
  await assert.rejects(b.community.members({scopeId,includeRemoved:true}),e=>e.status===403);await assert.rejects(c.community.members({scopeId}),e=>e.status===403);
  await a.message.send({requestId:newRequestId(),scopeId,text:'Before moderation'});await sync(b);
  const second=await offer();const request={requestId:newRequestId(),scopeId,revision:await revision(),identityId:target,action:'ban',reason,blockIp:false};
  await assert.rejects(b.member.remove({...request,identityId:actors[0].identity.identityId}),e=>e.status===403);
  await assert.rejects(a.member.remove({...request,requestId:newRequestId(),blockIp:true}),e=>e.status===403);
  await assert.rejects(a.member.remove({...request,requestId:newRequestId(),revision:request.revision+1}),e=>e.status===403);
  report.stage='ban, exact retry and authorized removed directory';const receipt=await a.member.remove(request);
  assert.deepEqual(await a.member.remove(request),receipt);await assert.rejects(a.member.remove({...request,reason:'changed'}),e=>e.status===403);
  const directory=await a.community.members({scopeId,includeRemoved:true});assert.equal(directory.totalMatches,2);assert.deepEqual(directory.items.find(row=>row.identityId===target)?.state,'removed');assert.equal(directory.items.find(row=>row.identityId===target)?.banned,true);
  assert.equal((await a.community.members({scopeId})).totalMatches,1);await assert.rejects(b.community.members({scopeId}),e=>e.status===403);
  await assert.rejects(a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:target,recipientDevice:actors[1].identity.deviceId,prekeyId:second.value.prekeyId}),e=>e.status===403);
  assert.equal(report.lastDenial.route,'/v1/operations');assert.equal(report.lastDenial.status,403);assert.match(report.lastDenial.body,/forbidden/);
  await a.invite.change({requestId:newRequestId(),scopeId,revision:await revision(),change:{kind:'policy',enabled:true,approval:true,automatic:true,maxDuration:null,maxUses:null,defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true}});
  for(const automatic of [false,true]){
   const token=(await a.invite.change({requestId:newRequestId(),scopeId,revision:await revision(),change:{kind:'create',duration:null,maxUses:null,automatic}})).invite;
   await assert.rejects(b.invite.change({requestId:newRequestId(),scopeId,revision:0,change:{kind:'redeem',serverUrl:token.serverUrl,networkId:token.networkId,token:token.token,previewCapability:token.previewCapability}}),e=>e.status===403);
  }
  report.checks.push('Authorized ban and active/removed roster separation; outsider/member/stale/IP denial; exact retry and changed reason rejection; direct and invitation admission denied');
  report.stage='restart retains ban and protected request identity';for(const actor of actors)await actor.session.stop();await remote.restart();
  for(const actor of actors){actor.session=await startCentralHost(actor.launch);await actor.session.client.account.unlock({passphrase:actor.password});}
  [a,b,c]=actors.map(v=>v.session.client);assert.deepEqual(await a.member.remove(request),receipt);await assert.rejects(a.member.remove({...request,reason:'changed after restart'}),e=>e.status===403);
  assert.equal((await a.community.members({scopeId,includeRemoved:true})).items.find(row=>row.identityId===target).banned,true);
  report.stage='unban permits fresh admission without restoring access';await a.member.remove({requestId:newRequestId(),scopeId,revision:await revision(),identityId:target,action:'unban',reason,blockIp:false});
  await assert.rejects(b.community.members({scopeId}),e=>e.status===403);
  assert.equal((await a.community.members({scopeId,includeRemoved:true})).items.find(row=>row.identityId===target).banned,false);
  await admit(await offer());assert.equal((await a.community.members({scopeId})).totalMatches,2);await assert.rejects(b.community.join({scopeId,prekeyRequestId:initialOffer.request.requestId}),e=>e.status===403);
  await sync(a);await a.message.send({requestId:newRequestId(),scopeId,text:'After unban'});await sync(b);assert.deepEqual((await b.message.read(scopeId)).messages.map(row=>row.text),['Before moderation','After unban']);
  report.stage='kick permits a new legitimate admission';const third=await offer();await a.member.remove({requestId:newRequestId(),scopeId,revision:await revision(),identityId:target,action:'kick',reason});
  await assert.rejects(b.community.members({scopeId}),e=>e.status===403);await admit(third);assert.equal((await a.community.members({scopeId})).totalMatches,2);await sync(a);await a.message.send({requestId:newRequestId(),scopeId,text:'After kick rejoin'});await sync(b);assert.deepEqual((await b.message.read(scopeId)).messages.map(row=>row.text),['Before moderation','After unban','After kick rejoin']);
  assert.equal(disclosed,false);report.checks.push('Ban and exact request identity survive restart; unban grants no access; fresh admission after unban/kick succeeds; reason never appears on server traffic');report.status='PASS';
 }catch(error){report.failure=String(error);throw error;}
});
