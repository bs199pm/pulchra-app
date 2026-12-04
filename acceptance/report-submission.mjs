import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {readFile,writeFile} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import path from 'node:path';
import {connectCentralHost,newRequestId} from '@pulchra/standard-library';
import {centralServer} from './central-server-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
const exec=promisify(execFile);
async function port(){const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');const result=socket.address().port;await new Promise(resolve=>socket.close(resolve));return result;}

const p09=process.env.PULCHRA_FE_P09==='1';
const direct=process.env.PULCHRA_FE_DIRECT==='1';
test(p09?(process.env.PULCHRA_FE_SIGNAL_CHECK==='1'?'Authorized clients read encrypted presence':'Central notification and session presentation'):process.env.PULCHRA_FE_HIDE==='1'&&process.env.PULCHRA_FE_ATTACHMENT_TARGET!=='1'?'hide and restore a reported post across offline catch-up':process.env.PULCHRA_FE_ATTACHMENT_TARGET==='1'?'report a selected encrypted attachment and verify configured visibility checks':direct?'direct moderation through the central server':process.env.PULCHRA_FE_DISCUSSION==='1'?'retained reviewer Discussion sends encrypted attachments and replies':'retained report form submits selected encrypted evidence',{timeout:process.env.PULCHRA_FE_HIDE_SCREEN==='1'&&process.env.PULCHRA_FE_APPEAL_SCREEN==='1'?720000:process.env.PULCHRA_FE_REVOKE_SCREEN==='1'?540000:420000},async t=>{
 const dir=await testDirectory(t,'fe-report-form-');
 const {artifacts:{host,server}}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/fe-p08-discussion-delivery-release/artifacts.json','utf8'));
 assert.equal(createHash('sha256').update(await readFile(host.path)).digest('hex'),host.sha256);
 const templates=process.env.PULCHRA_FE_TEMPLATES==='1';
 const warning=process.env.PULCHRA_FE_WARNING==='1';
 const wholePost=process.env.PULCHRA_FE_HIDE==='1'&&process.env.PULCHRA_FE_ATTACHMENT_TARGET!=='1';
 const discussionMode=process.env.PULCHRA_FE_DISCUSSION==='1';
 const report={status:'FAIL',hostSha256:host.sha256,serverSha256:server.sha256,limits:'Retained reporter form, reviewer detail/image, dismissal confirmation and related-case decision display. Selected image uses a fixture File through the production picker. Appeals, shared reviewer notes and punishment actions remain separate gates.'};
 let privatePreviewOnWire=false;
 const inspectPreview=stream=>{
  let tail=Buffer.alloc(0);
  stream.on('data',chunk=>{
   const body=Buffer.concat([tail,chunk]);
   if(body.includes('FE09 local preview')||body.includes('FE09 muted preview'))privatePreviewOnWire=true;
   tail=Buffer.from(body.subarray(-18));
  });
 };
 const remote=await centralServer(t,server,p09?{observeRequest:(_method,_url,request)=>{
  inspectPreview(request);
  return (_status,response)=>inspectPreview(response);
 }}:undefined),browserPort=await port(),actors=[];
 onCleanup(t,async attempt=>{for(const actor of actors){
  actor.cleaning=true;
  if(actor.created)await attempt(async()=>{await actor.client.account.unlock({passphrase:actor.password});await actor.client.account.remove();});
  await attempt(async()=>{actor.client?.disconnect();if(actor.child&&actor.child.exitCode===null){const exited=once(actor.child,'exit');await exec('taskkill.exe',['/PID',String(actor.child.pid),'/T','/F'],{windowsHide:true,timeout:10000});await exited;}});
 }});
 try{
  for(let i=0;i<(p09||direct?2:wholePost?5:4);i++){
   const actor={token:randomBytes(32).toString('hex'),password:'Browser-Account!9-'+randomBytes(16).toString('hex'),username:'report_actor_'+i};actors.push(actor);
   actor.endpoint='http://127.0.0.1:'+await port();const config=path.join(dir,'host-'+i+'.json');
   await writeFile(config,JSON.stringify({bind:actor.endpoint.slice(7),data_dir:path.join(dir,'data-'+i),local_token_stdin:true,media_tools_dir:path.resolve('../pulchra-host-v2/media-tools'),browser_origins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort],allow_loopback_server_http:true,default_server_url:remote.origin}));
   actor.child=spawn(host.path,['--config',config],{windowsHide:true,stdio:['pipe','pipe','pipe']});actor.child.stdin.end(actor.token);
   actor.child.stderr.on('data',data=>{if(/stack overflow|panicked|fatal runtime error/i.test(data.toString()))console.error('Fixture host runtime failure',i,data.toString().match(/stack overflow|panicked|fatal runtime error/i)[0]);});
   actor.child.once('exit',(code,signal)=>{if(!actor.cleaning&&code!==0)console.error('Fixture host exit',i,code,signal);});
   const lines=createInterface({input:actor.child.stdout});
   await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Host readiness deadline')),15000);actor.child.once('error',error=>{clearTimeout(timer);reject(error);});actor.child.once('exit',()=>{clearTimeout(timer);reject(Error('Host exited'));});lines.on('line',line=>{if(line.startsWith('listening ')){clearTimeout(timer);resolve();}});});
   actor.client=connectCentralHost({endpoint:actor.endpoint,token:actor.token});
   await actor.client.account.create({username:actor.username,passphrase:actor.password});actor.created=true;
   actor.identity=await actor.client.server.enroll();await actor.client.identity.publish({username:actor.username,displayName:'Report actor '+i,listed:true});
  }
  const [owner,subject,reviewer,reviewer2]=actors,a=owner.client;
  const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Report acceptance'});
  const sync=async client=>{for(let i=0;i<16;i++)if(!(await client.message.sync(scopeId)).hasMore)return;assert.fail('Sync bound');};
  for(const actor of actors.slice(1)){
   await a.identity.get(actor.identity.identityId);await actor.client.identity.get(owner.identity.identityId);
   const request={requestId:newRequestId(),scopeId,senderIdentity:owner.identity.identityId,senderDevice:owner.identity.deviceId};
   const offered=await actor.client.prekey.publish(request);
   await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:actor.identity.identityId,recipientDevice:actor.identity.deviceId,prekeyId:offered.prekeyId});
   await actor.client.community.join({scopeId,prekeyRequestId:request.requestId});await sync(a);
  }
  if(p09){
   const channel=await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:Number((await a.roles.list(scopeId)).revision),name:'Notification work',private:true});
   const offer={requestId:newRequestId(),scopeId:channel.scopeId,senderIdentity:owner.identity.identityId,senderDevice:owner.identity.deviceId};
   const bundle=await subject.client.prekey.publish(offer);
   await a.channel.grant({requestId:newRequestId(),scopeId:channel.scopeId,recipientIdentity:subject.identity.identityId,recipientDevice:subject.identity.deviceId,prekeyId:bundle.prekeyId});
   await subject.client.channel.join({scopeId:channel.scopeId,prekeyRequestId:offer.requestId});
   if(process.env.PULCHRA_FE_SIGNAL_CHECK==='1'){
    report.limits='Two authorized SDK clients reading a presence page and its cursor.';
    await a.signals.publish({scopeId,kind:'presence',active:true,presence:'busy'});
    await subject.client.signals.publish({scopeId,kind:'presence',active:true,presence:'online'});
    const first=await subject.client.signals.list({scopeId,kind:'presence',after:''});
    assert.ok(first.items.some(item=>item.identityId===owner.identity.identityId&&item.presence==='busy'));
    assert.equal(first.next,null,'Two present members fit on one page');report.status='PASS';return;
   }
   await subject.client.notification.setPolicy({enabled:true,previews:true,mutedScopes:[]});
   await subject.client.account.lock();
   const fixture=path.join(dir,'notifications.json');
   await writeFile(fixture,JSON.stringify({hostOrigin:subject.endpoint,token:subject.token,password:subject.password,username:subject.username,scopeId,channelId:channel.scopeId,browserPort,sender:{endpoint:owner.endpoint,token:owner.token}}));
   const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
   const result=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/central-notifications.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{timeout:260000,windowsHide:true,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture,PULCHRA_FE_REPORT_APPEAL:'1'}});
   await writeFile('test-results/fe-p09-browser.log',result.stdout+result.stderr);
   assert.equal(privatePreviewOnWire,false,'private notification previews never appear in captured public API traffic');
   subject.cleaning=true;
   const stopped=once(subject.child,'exit');
   await exec('taskkill.exe',['/PID',String(subject.child.pid),'/T','/F'],{windowsHide:true});await stopped;
   await remote.restart();
   subject.child=spawn(host.path,['--config',path.join(dir,'host-1.json')],{windowsHide:true,stdio:['pipe','pipe','pipe']});
   subject.child.stdin.end(subject.token);
   const lines=createInterface({input:subject.child.stdout});
   for await(const line of lines){if(line.startsWith('listening '))break;}
   await subject.client.account.unlock({passphrase:subject.password});
   assert.equal((await subject.client.notification.list({scopeId,after:0})).items.length,0);
   assert.equal((await subject.client.inbox.list({limit:4})).items.length,0);
   report.limits='Real browser, independent hosts and restarted server, local UI and wire checks; OS lifecycle is tested separately.';
   report.status='PASS';return;
  }
  if(direct){
   const catalog=await a.punishmentTemplates.read(scopeId);
   const definition={id:'template_'+'a'.repeat(52),version:1,name:'Original',description:'',enabled:true,action:{kind:'warning'},publicReason:'Warning',privateGuidance:'Original guidance'};
   for(const v of [1,2]){
    const current=await a.punishmentTemplates.read(scopeId);
    const change=await a.punishmentTemplates.change({requestId:newRequestId(),scopeId,revision:Number(current.revision),definition:{...definition,version:v,name:v===1?'Original':'Updated'}});
    assert.equal(change.status,'saved');
   }
   assert.equal(catalog.items.length,0);
   assert.deepEqual((await a.punishmentTemplates.version(scopeId,definition.id,1)).items,[definition]);
   assert.equal((await a.punishmentTemplates.read(scopeId)).items[0].name,'Updated');
   await assert.rejects(subject.client.punishmentTemplates.version(scopeId,definition.id,1),e=>e.status===403);
   report.historicalTemplate='PASS';
   const captureRequestId=newRequestId();
   const draft=await a.report.capture({requestId:captureRequestId,rootScopeId:scopeId,directAction:true,sources:[{kind:'member',scopeId,targetId:subject.identity.identityId,includeText:false}],reason:'Direct moderation action'});
   const submitted=await a.report.send({requestId:newRequestId(),captureRequestId,imageCount:0});
   assert.equal(submitted.status,'submitted');
   const reportId=draft.reportId;
   assert.equal((await subject.client.report.status({reportId})).directAction,true);
   const issue={requestId:newRequestId(),reportId,revision:1,kind:'warning',text:'Direct warning'};
   const receipt=await a.report.action(issue);
   assert.equal(receipt.status,'submitted');
   assert.deepEqual(await a.report.action(issue),receipt);
   if(process.env.PULCHRA_FE_PROFILE_CHECK==='1'){
    await a.account.lock();await a.account.unlock({passphrase:owner.password});
    for(const [step,read] of Object.entries({status:()=>a.account.status(),session:()=>a.account.session(),catalog:()=>a.community.list(),selection:()=>a.community.selection(),summary:()=>a.community.summary(scopeId),appearance:()=>a.community.appearance(scopeId),channels:()=>a.channel.list({parentScopeId:scopeId})})){
     try{await read();report[step]='PASS';}catch(e){throw Error(step+' failed: '+e.code+' '+e.status,{cause:e});}
    }
   }
   if(process.env.PULCHRA_FE_DIRECT_SCREEN==='1'){
    await a.account.lock();
    const fixture=path.join(dir,'direct-moderation.json');
    await writeFile(fixture,JSON.stringify({hostOrigin:owner.endpoint,token:owner.token,username:owner.username,password:owner.password,browserPort,scopeId,subjectId:subject.identity.identityId,subject:{endpoint:subject.endpoint,token:subject.token}}));
    const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
    const batch=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/direct-punishment.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{timeout:240000,windowsHide:true,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture,PULCHRA_FE_REPORT_APPEAL:'1'}});
    await writeFile('test-results/fe-p08-direct-screen.log',batch.stdout+batch.stderr);report.rendered='PASS';
   }
   await remote.restart();
   assert.equal((await subject.client.report.open({reportId,sequence:Number(receipt.revision)})).text,issue.text);
   if(process.env.PULCHRA_FE_REMOVAL==='1'){
    await subject.client.report.status({reportId});
    const removal={kind:'restrict',rule:{kind:'request_removal'},requestId:newRequestId(),reportId,revision:Number(receipt.revision),text:'Removal after moderation'};
    const result=await a.report.action(removal);
    assert.equal(result.status,'submitted');assert.deepEqual(await a.report.action(removal),result);
    const members=await a.community.members({scopeId,includeRemoved:true});
    const removed=members.items.find(m=>m.identityId===subject.identity.identityId);
    assert.equal(removed?.state,'removed');assert.equal(removed.banned,true);
    await assert.rejects(subject.client.community.members({scopeId}),e=>e.status===403);
    const sequence=Number(result.revision);
    assert.equal((await subject.client.report.open({reportId,sequence})).rule.kind,'request_removal');
    await subject.client.report.status({reportId});
    if(process.env.PULCHRA_FE_REMOVED_NOTICE==='1'){
     await subject.client.account.lock();
     const fixture=path.join(dir,'removed-notice.json');
     await writeFile(fixture,JSON.stringify({removed:true,hostOrigin:subject.endpoint,token:subject.token,username:subject.username,password:subject.password,scopeId,browserPort}));
     const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
     const result=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/punishment-notice.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{timeout:260000,windowsHide:true,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture,PULCHRA_FE_REPORT_APPEAL:'1'}});
     await writeFile('test-results/fe-p08-ejected-notice-browser.log',result.stdout+result.stderr);
     await subject.client.account.unlock({passphrase:subject.password});
    }
    const undo={requestId:newRequestId(),reportId,revision:sequence,kind:'revoke',decision:sequence,text:'Removal reversed'};
    const reversal=await a.report.action(undo);assert.equal(reversal.status,'submitted');
    await remote.restart();
    const former=(await a.community.members({scopeId,includeRemoved:true})).items.find(m=>m.identityId===subject.identity.identityId);
    assert.equal(former?.state,'removed');assert.equal(former.banned,false);
    await assert.rejects(subject.client.community.members({scopeId}),e=>e.status===403);
    const offer={requestId:newRequestId(),scopeId,senderIdentity:owner.identity.identityId,senderDevice:owner.identity.deviceId};
    const prekey=await subject.client.prekey.publish(offer);
    await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:subject.identity.identityId,recipientDevice:subject.identity.deviceId,prekeyId:prekey.prekeyId});
    await subject.client.community.join({scopeId,prekeyRequestId:offer.requestId});
    assert.equal((await subject.client.community.members({scopeId})).totalMatches,2);
    report.immediateRemoval='PASS';report.freshReadmission='PASS';
   }
   report.status='PASS';report.limits='Direct moderator warning, exact retry and recipient decryption after server restart';return;
  }
  const roleId='role_'+'b'.repeat(51)+'a';
  await a.roles.change({requestId:newRequestId(),scopeId,revision:Number((await a.roles.list(scopeId)).revision),change:{kind:'put',roleId,roleRevision:0,position:2,permissions:(1|(1<<25)|(1<<26))+(templates?2**33:0)+(warning?2**29+2**30+2**31+2**32+2**34:0),name:'Report reviewer'}});
  await a.roles.change({requestId:newRequestId(),scopeId,revision:Number((await a.roles.list(scopeId)).revision),change:{kind:'assign',roleId,roleRevision:1,identityId:reviewer.identity.identityId}});
  await a.roles.change({requestId:newRequestId(),scopeId,revision:Number((await a.roles.list(scopeId)).revision),change:{kind:'assign',roleId,roleRevision:1,identityId:reviewer2.identity.identityId}});
  if(templates){
   const api=a.punishmentTemplates;
   const state=await api.read(scopeId);
   assert.deepEqual(state.items,[]);
   await assert.rejects(subject.client.punishmentTemplates.read(scopeId),e=>e.status===403);
   const save={scopeId,requestId:newRequestId(),revision:Number(state.revision),definition:{id:'template_'+'a'.repeat(52),version:1,name:'Warning',description:'For review',enabled:true,action:{kind:'warning'},publicReason:'Public notice',privateGuidance:'Moderator-only guidance'}};
   await reviewer.client.punishmentTemplates.read(scopeId);await reviewer2.client.punishmentTemplates.read(scopeId);
   const receipt=await api.change(save);assert.equal(receipt.status,'saved');assert.deepEqual(await api.change(save),receipt);
   for(const actor of [owner,reviewer,reviewer2])assert.deepEqual((await actor.client.punishmentTemplates.read(scopeId)).items,[save.definition]);
   const defaultTemplate={id:save.definition.id,version:1};
   const definition={id:'offence_'+'a'.repeat(52),version:1,name:'Linked offence',description:'Public description',enabled:true,targets:['post'],defaultTemplate};
   await a.offences.change({requestId:newRequestId(),scopeId,revision:Number((await a.offences.read(scopeId)).revision),definition});
   assert.deepEqual((await reviewer.client.offences.read(scopeId)).items[0].defaultTemplate,defaultTemplate);
   const publicDefinition=(await subject.client.offences.read(scopeId)).items[0];assert.equal(publicDefinition.name,definition.name);assert.equal(publicDefinition.defaultTemplate,undefined);
   report.privateTemplates='PASS';report.offenceLink='PASS';
   await a.account.lock();
   const fixture=path.join(dir,'templates-browser.json');
   await writeFile(fixture,JSON.stringify({hostOrigin:owner.endpoint,token:owner.token,username:owner.username,password:owner.password,browserPort,scopeId,reviewer:{endpoint:reviewer.endpoint,token:reviewer.token},reviewer2:{endpoint:reviewer2.endpoint,token:reviewer2.token}}));
   const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
   const batch=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/punishment-template.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{timeout:300000,windowsHide:true,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture,PULCHRA_FE_REPORT_APPEAL:'1'}});
   await writeFile('test-results/fe-p08-template-rendered.log',batch.stdout+batch.stderr);
   report.status='PASS';report.limits='Installed SDK template save, retry, two independent moderator decryptions, ordinary-member denial and retained default editor';return;
  }
  const attachmentTarget=process.env.PULCHRA_FE_ATTACHMENT_TARGET==='1';
  const offence={id:'offence_'+'a'.repeat(52),version:1,name:'Selected offence',description:'Selected evidence only',enabled:true,targets:attachmentTarget?['attachment']:['post']};
  await a.offences.change({requestId:newRequestId(),scopeId,revision:Number((await a.roles.list(scopeId)).revision),definition:offence});
  for(const actor of actors)await sync(actor.client);
  const attachments=[];
  if(attachmentTarget||wholePost){
   const uploadRole='role_'+'c'.repeat(51)+'a';
   await a.roles.change({requestId:newRequestId(),scopeId,revision:Number((await a.roles.list(scopeId)).revision),change:{kind:'put',roleId:uploadRole,roleRevision:0,position:1,permissions:131,name:'Attachment author'}});
   await a.roles.change({requestId:newRequestId(),scopeId,revision:Number((await a.roles.list(scopeId)).revision),change:{kind:'assign',roleId:uploadRole,roleRevision:1,identityId:subject.identity.identityId}});
   await sync(subject.client);
   const file=await subject.client.file.create({requestId:newRequestId(),scopeId,filename:'selected.txt',mimeType:'text/plain',contentBase64:Buffer.from('Selected attachment').toString('base64')});
   for(let step=0;step<4;step++){if((await subject.client.file.upload(file.fileId)).availableRemotely)break;assert.ok(step<3);}
   attachments.push(file.fileId);
  }
  const offline=actors[4];
  if(wholePost){await sync(offline.client);await offline.client.account.lock();}
  await subject.client.message.send({requestId:newRequestId(),scopeId,text:'Explicitly selected report source',attachments});
  if(wholePost){
   await sync(subject.client);const post=(await subject.client.message.read(scopeId)).messages.at(-1);
   await subject.client.message.edit({requestId:newRequestId(),scopeId,operationId:post.operationId,objectRevision:1,text:'Edited report source'});
  }
  for(const actor of actors.filter(actor=>actor!==offline))await sync(actor.client);
  const source=(await a.message.read(scopeId)).messages[0];assert.ok(source.operationId);
  let discussion;
  if(discussionMode||warning){
   const capture={requestId:newRequestId(),rootScopeId:scopeId,sources:attachmentTarget?[{kind:'attachment',scopeId,targetId:source.operationId,fileId:attachments[0],includeText:false}]:[{kind:'message',scopeId,targetId:source.operationId,includeText:true}],reason:'Private discussion acceptance',offence:{id:offence.id,version:1}};
   if(attachmentTarget)await assert.rejects(a.report.capture({...capture,requestId:newRequestId(),sources:[{...capture.sources[0],fileId:'blob_'+'a'.repeat(52)}]}));
   const draft=await a.report.capture(capture),readers=[];
   for(const actor of [reviewer,reviewer2]){const offer=await actor.client.prekey.publish({requestId:newRequestId(),scopeId:draft.scopeId,senderIdentity:owner.identity.identityId,senderDevice:owner.identity.deviceId});readers.push({identityId:actor.identity.identityId,deviceId:actor.identity.deviceId,prekeyId:offer.prekeyId});}
   const receipt=await a.report.submit({requestId:newRequestId(),captureRequestId:capture.requestId,reviewers:readers});
   if(warning){
    const reportId=draft.reportId,staff=reviewer.client.report,other=reviewer2.client.report,recipient=subject.client.report;
    await other.open({reportId});await other.status({reportId});await staff.status({reportId});
    if(attachmentTarget){
     const opened=await staff.open({reportId});
     assert.equal(opened.sources[0].fileId,attachments[0]);assert.equal(opened.sources[0].targetId,source.operationId);assert.equal(opened.sources[0].kind,'attachment');assert.equal(opened.sources[0].text,undefined);
     if(process.env.PULCHRA_FE_HIDE!=='1'){report.status='PASS';report.limits='Selected attachment disclosure';return;}
     await a.file.download(attachments[0]);
     assert.equal(Buffer.from((await a.file.content(attachments[0])).contentBase64,'base64').toString(),'Selected attachment');
    }
    let rendered;
    if(wholePost&&process.env.PULCHRA_FE_HIDE_SCREEN==='1'){
     await reviewer.client.account.lock();
     const fixture=path.join(dir,'post-visibility.json');
     await writeFile(fixture,JSON.stringify({hostOrigin:reviewer.endpoint,token:reviewer.token,username:reviewer.username,password:reviewer.password,scopeId,reportId,browserPort,subject:{endpoint:subject.endpoint,token:subject.token},other:{endpoint:reviewer2.endpoint,token:reviewer2.token}}));
     const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
     const out=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/post-visibility.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{timeout:270000,windowsHide:true,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture,PULCHRA_FE_REPORT_APPEAL:'1'}});
     await writeFile('test-results/fe-p08-post-visibility-browser.log',out.stdout+out.stderr);
     await reviewer.client.account.unlock({passphrase:reviewer.password});
     const row=await staff.status({reportId});
     rendered={status:'submitted',revision:row.packets.find(p=>p.section===4).sequence};
    }
    const resolve={requestId:newRequestId(),reportId,revision:1,kind:'resolve',decision:1,text:'Sustained'};
    let resolution;
    try{resolution=rendered??await staff.action(resolve);}catch(error){
     if(error.code!=='transport'||!error.uncertain)throw error;
     resolution=await staff.action(resolve);
    }
    if(resolution.status!=='submitted'){await recipient.status({reportId});await other.status({reportId});resolution=await staff.action(resolve);}
    assert.equal(resolution.status,'submitted','sustained before warning');
    await other.status({reportId});await recipient.status({reportId});
    if(process.env.PULCHRA_FE_HIDE==='1'){
     const hide={requestId:newRequestId(),reportId,revision:Number(resolution.revision),kind:'restrict',rule:{kind:'hide_content'},text:'Hide this reported message'};
     assert.ok((await a.message.read(scopeId)).messages.some(row=>row.operationId===source.operationId));
     const result=rendered??await staff.action(hide);assert.equal(result.status,'submitted');
     if(attachmentTarget){
      assert.deepEqual(await staff.action(hide),result);
      await remote.restart();
      // This reader has the signed file reference but has not received the visibility update.
      await assert.rejects(reviewer2.client.file.download(attachments[0]),e=>e.status===403);
      await sync(a);
      const current=() => a.message.read(scopeId).then(page=>page.messages.find(row=>row.operationId===source.operationId));
      assert.deepEqual((await current()).attachments,[]);
      await assert.rejects(a.file.content(attachments[0]),e=>e.status===403);
      assert.equal((await staff.open({reportId})).sources[0].fileId,attachments[0]);
      await other.status({reportId});await recipient.status({reportId});
      const restore={requestId:newRequestId(),reportId,revision:Number(result.revision),kind:'revoke',decision:Number(result.revision),text:'Restore selected attachment'};
      let restored=await staff.action(restore);
      if(restored.status!=='submitted'){await other.status({reportId});await recipient.status({reportId});restored=await staff.action(restore);}
      assert.equal(restored.status,'submitted');
      await sync(a);assert.deepEqual((await current()).attachments,attachments);
      await sync(reviewer2.client);await reviewer2.client.file.download(attachments[0]);
      assert.equal(Buffer.from((await reviewer2.client.file.content(attachments[0])).contentBase64,'base64').toString(),'Selected attachment');
      report.status='PASS';report.limits='Attachment hiding, central denial before reader sync, local cached denial, reversal and restored download';return;
     }
     await sync(a);
     assert.ok(!(await a.message.read(scopeId)).messages.some(row=>row.operationId===source.operationId));
     assert.ok((await staff.open({reportId})).sources.some(row=>row.targetId===source.operationId));
     const searched=await a.message.search({scopeId,query:'Edited report source',after:0});
     assert.equal(searched.items.length,0,'cached search withholds the hidden post');
     await assert.rejects(a.report.capture({...capture,requestId:newRequestId()}),e=>e.status===403);
     for(const n of [source.sequence,source.editedSequence]){
      assert.ok(n);await assert.rejects(a.history.accept({scopeId,sourceSequence:Number(n),prekeyRequestId:newRequestId()}),e=>e.status===403);
     }
     await subject.client.message.send({requestId:newRequestId(),scopeId,text:'Visible after hidden post'});
     await remote.restart();
     await offline.client.account.unlock({passphrase:offline.password});
     await sync(offline.client);
     const delivered=()=>offline.client.message.read(scopeId).then(page=>page.messages);
     assert.deepEqual((await delivered()).map(m=>m.text),['Visible after hidden post']);
     await assert.rejects(offline.client.file.download(attachments[0]),e=>e.status===403);
     await other.status({reportId});await recipient.status({reportId});
     const restore={requestId:newRequestId(),reportId,revision:Number(result.revision),kind:'revoke',decision:Number(result.revision),text:'Restore reported post'};
     let restored;
     if(process.env.PULCHRA_FE_APPEAL_SCREEN==='1'){
      await reviewer2.client.account.lock();
      const fixture=path.join(dir,'post-appeal.json');
      await writeFile(fixture,JSON.stringify({appealOnly:true,hostOrigin:reviewer2.endpoint,token:reviewer2.token,username:reviewer2.username,password:reviewer2.password,scopeId,reportId,browserPort,subject:{endpoint:subject.endpoint,token:subject.token},other:{endpoint:reviewer.endpoint,token:reviewer.token}}));
      const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
      const out=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/post-visibility.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{timeout:260000,windowsHide:true,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture,PULCHRA_FE_REPORT_APPEAL:'1'}});
      await writeFile('test-results/fe-p08-post-appeal-browser.log',out.stdout+out.stderr);
      assert.equal((await recipient.status({reportId})).appeal,3);
      restored={status:'submitted'};
     }else if(process.env.PULCHRA_FE_REVOKE_SCREEN==='1'){
      await reviewer.client.account.lock();
      const fixture=path.join(dir,'post-revoke.json');
      await writeFile(fixture,JSON.stringify({revokeOnly:true,hostOrigin:reviewer.endpoint,token:reviewer.token,username:reviewer.username,password:reviewer.password,scopeId,reportId,browserPort,subject:{endpoint:subject.endpoint,token:subject.token},other:{endpoint:reviewer2.endpoint,token:reviewer2.token}}));
      const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
      const out=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/post-visibility.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{timeout:260000,windowsHide:true,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture,PULCHRA_FE_REPORT_APPEAL:'1'}});
      await writeFile('test-results/fe-p08-revocation-browser.log',out.stdout+out.stderr);
      restored={status:'submitted'};
     }else restored=await staff.action(restore);
     if(restored.status!=='submitted'){await other.status({reportId});await recipient.status({reportId});restored=await staff.action(restore);}
     assert.equal(restored.status,'submitted');await sync(offline.client);
     const visible=await delivered();assert.deepEqual(visible.map(m=>m.text),['Edited report source','Visible after hidden post']);
     assert.deepEqual(visible[0].attachments,attachments);await offline.client.file.download(attachments[0]);
     assert.equal(Buffer.from((await offline.client.file.content(attachments[0])).contentBase64,'base64').toString(),'Selected attachment');
     report.status='PASS';report.limits='Offline catch-up through hidden original and edit, restart, restored signed content and file';return;
    }
    const issue={requestId:newRequestId(),reportId,revision:Number(resolution.revision),kind:'warning',text:'Community warning'};
    const issued=await staff.action(issue);assert.equal(issued.status,'submitted','issued warning');
    assert.deepEqual(await staff.action(issue),issued);
    const sequence=Number(issued.revision);
    for(const client of [staff,other,recipient]){const row=await client.open({reportId,sequence});assert.equal(row.kind,'warning');assert.equal(row.text,issue.text);}
    await assert.rejects(a.report.open({reportId,sequence}),e=>e.status===403);
    await assert.rejects(staff.acknowledgeWarning({reportId,sequence}),e=>e.status===403);
    assert.equal((await recipient.status({reportId})).packets.find(p=>p.sequence===String(sequence)).acknowledged,false);
    if(process.env.PULCHRA_FE_RENDER_NOTICE==='1'){
     await subject.client.account.lock();
     const handoff=path.join(dir,'notice-browser.json');
     await writeFile(handoff,JSON.stringify({hostOrigin:subject.endpoint,token:subject.token,username:subject.username,password:subject.password,browserPort,scopeId}));
     const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
     const batch=await exec(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/punishment-notice.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{timeout:240000,windowsHide:true,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:handoff}});
     await writeFile('test-results/fe-p08-notice-rendered.log',batch.stdout+batch.stderr);
     await subject.client.account.unlock({passphrase:subject.password});
     await remote.restart();
     assert.equal((await recipient.status({reportId})).packets.find(p=>p.sequence===String(sequence)).acknowledged,true);
     report.renderedReadAfterRestart='PASS';
    }
    const read=await recipient.acknowledgeWarning({reportId,sequence});assert.equal(read.acknowledged,true);
    assert.deepEqual(await recipient.acknowledgeWarning({reportId,sequence}),read);
    assert.equal((await recipient.status({reportId})).packets.find(p=>p.sequence===String(sequence)).acknowledged,true);
    if(process.env.PULCHRA_FE_RULES==='1'){
     const change=async(input)=>{
      await other.status({reportId});await recipient.status({reportId});
      const current=await staff.status({reportId});
      const request={requestId:newRequestId(),reportId,revision:Number(current.revision),...input};
      const result=await staff.action(request);assert.equal(result.status,'submitted',request.kind);
      assert.deepEqual(await staff.action(request),result);return Number(result.revision);
     };
     const rule={kind:'restriction',denied:'2',duration_seconds:null,channel:null};
     if(process.env.PULCHRA_FE_LINKED_APPEAL!=='1'){
     report.stage='restrict member posting';
     const imposed=await change({kind:'restrict',rule,text:'Posting restriction'});
     assert.deepEqual((await recipient.open({reportId,sequence:imposed})).rule,rule);
     assert.equal(BigInt((await subject.client.channel.capabilities(scopeId)).permissions)&2n,0n);
     await assert.rejects(subject.client.message.send({requestId:newRequestId(),scopeId,text:'Denied by central restriction'}),e=>e.status===403);
     report.stage='reverse restriction';
     const reverted=await change({kind:'revoke',decision:imposed,text:'Restriction lifted'});
     assert.equal((await recipient.status({reportId})).packets.find(p=>Number(p.sequence)===imposed).reversedBy,String(reverted));
     assert.equal(BigInt((await subject.client.channel.capabilities(scopeId)).permissions)&2n,2n);
     await subject.client.message.send({requestId:newRequestId(),scopeId,text:'Allowed after reversal'});
     report.stage='timed channel ban';
     const channel=await a.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:Number((await a.roles.list(scopeId)).revision),name:'Restricted channel',description:'',nsfw:false,private:false,anonymous:false});
     const target=channel.scopeId;
     const offerInput={requestId:newRequestId(),scopeId:target,senderIdentity:owner.identity.identityId,senderDevice:owner.identity.deviceId};
     const offer=await subject.client.prekey.publish(offerInput);
     await a.channel.grant({requestId:newRequestId(),scopeId:target,recipientIdentity:subject.identity.identityId,recipientDevice:subject.identity.deviceId,prekeyId:offer.prekeyId});
     await subject.client.channel.join({scopeId:target,prekeyRequestId:offerInput.requestId});
     await subject.client.channel.retention(target);
     const ban=await change({kind:'restrict',rule:{kind:'channel_ban',channel:target,duration_seconds:'60'},text:'Channel-only restriction'});
     await assert.rejects(subject.client.channel.retention(target),e=>e.status===403);
     await subject.client.message.send({requestId:newRequestId(),scopeId,text:'Other channels still available'});
     await remote.restart();
     const packet=(await recipient.status({reportId})).packets.find(p=>Number(p.sequence)===ban);
     const delay=Number(packet.expiresAtMs)-Date.now();assert.ok(delay<=61000);
     if(delay>0)await new Promise(resolve=>setTimeout(resolve,delay+100));
     await subject.client.channel.retention(target);
     assert.equal((await recipient.status({reportId})).packets.find(p=>Number(p.sequence)===ban).expired,true);
     report.restrictionReversalAndExpiry='PASS';
     }
     if(process.env.PULCHRA_FE_LINKED_APPEAL==='1'){
      report.stage='punishment-linked appeal';
      const removal=process.env.PULCHRA_FE_REMOVAL_APPEAL==='1';
      const action=await change({kind:'restrict',rule:{kind:removal?'request_removal':'request_suspension'},text:removal?'Immediate removal':'Immediate moderator suspension'});
      await assert.rejects(subject.client.message.send({requestId:newRequestId(),scopeId,text:'Suspended member send'}),e=>e.status===403);
      report[removal?'immediateRemoval':'immediateSuspension']='PASS';
      const appeal={requestId:newRequestId(),reportId,kind:'appeal',revision:action,actionSequence:action,text:'Please reverse my restriction'};
      await staff.status({reportId});await other.status({reportId});await recipient.status({reportId});
      await assert.rejects(recipient.action(appeal),e=>e.status===403);
      await recipient.acknowledgeWarning({reportId,sequence:action});
      let response=await recipient.action(appeal);
      if(response.status==='pending_reviewers'){await staff.status({reportId});await other.status({reportId});response=await recipient.action(appeal);}
      assert.equal(response.status,'submitted');
      const status=await other.status({reportId});assert.equal(status.appealTarget,String(action));assert.equal(status.canDecideAppeal,true);
      assert.equal((await staff.status({reportId})).canDecideAppeal,false);
      const decision={requestId:newRequestId(),reportId,kind:'appeal-resolve',revision:Number(status.revision),decision:3,text:'Restriction overturned'};
      await assert.rejects(staff.action(decision),e=>e.status===403);
      let verdict=await other.action(decision);
      if(verdict.status==='pending_reviewers'){await recipient.status({reportId});await staff.status({reportId});verdict=await other.action(decision);}
      assert.equal(verdict.status,'submitted');
      assert.equal((await recipient.status({reportId})).state,1,'original report remains sustained');
      if(removal){
       const row=(await a.community.members({scopeId,includeRemoved:true})).items.find(m=>m.identityId===subject.identity.identityId);
       assert.equal(row?.state,'removed');assert.equal(row.banned,false);
       await assert.rejects(subject.client.community.members({scopeId}),e=>e.status===403);
       await sync(a);
       const keyRequestId=newRequestId();
       const ownerOffer=await a.prekey.publish({requestId:keyRequestId,scopeId,senderIdentity:reviewer.identity.identityId,senderDevice:reviewer.identity.deviceId});
       await reviewer.client.keys.provision({requestId:newRequestId(),scopeId,recipientIdentity:owner.identity.identityId,recipientDevice:owner.identity.deviceId,prekeyId:ownerOffer.prekeyId});
       await a.keys.accept({scopeId,prekeyRequestId:keyRequestId});await sync(a);
       const request={requestId:newRequestId(),scopeId,senderIdentity:owner.identity.identityId,senderDevice:owner.identity.deviceId};
       const offer=await subject.client.prekey.publish(request);
       await a.community.admit({requestId:newRequestId(),scopeId,recipientIdentity:subject.identity.identityId,recipientDevice:subject.identity.deviceId,prekeyId:offer.prekeyId});
       await subject.client.community.join({scopeId,prekeyRequestId:request.requestId});
       assert.equal((await subject.client.community.members({scopeId})).totalMatches,4);
      }else assert.equal(BigInt((await subject.client.channel.capabilities(scopeId)).permissions)&2n,2n);
      report.linkedAppeal='PASS';
     }

    }
    report.acknowledgement='PASS';report.status='PASS';report.limits='Report-linked warning issuance, exact retry, moderator and subject decryption, reporter denial';return;
   }
   discussion={scopeId,reportId:draft.reportId,peer:{endpoint:reviewer2.endpoint,token:reviewer2.token},outsider:{endpoint:owner.endpoint,token:owner.token}};
   await reviewer.client.account.lock();
  }else await a.account.lock();
  const browserActor=discussionMode?reviewer:owner;

  const fixture=path.join(dir,'browser.json');await writeFile(fixture,JSON.stringify({hostOrigin:browserActor.endpoint,token:browserActor.token,password:browserActor.password,username:browserActor.username,browserPort,discussion,reportForm:{scopeId,operationId:source.operationId,revision:source.objectRevision,reviewer:{endpoint:reviewer.endpoint,token:reviewer.token},subject:{endpoint:subject.endpoint,token:subject.token,identityId:subject.identity.identityId},reviewer2:{endpoint:reviewer2.endpoint,token:reviewer2.token}}}));
  const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  const output=await exec(process.execPath,[npm,'run','test:angular','--',discussionMode?'--include=src/acceptance/report-discussion.spec.ts':'--include=src/acceptance/report-submission.spec.ts','--include=src/core/services/central-report-catalog.spec.ts','--include=src/core/services/central-report-submission.spec.ts','--include=src/core/services/community-appeals-client.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{windowsHide:true,timeout:300000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture,PULCHRA_FE_REPORT_APPEAL:'1'}});
  await writeFile(discussionMode?'test-results/fe-p08-report-discussion.log':'test-results/fe-p08-report-form.log',output.stdout+output.stderr);
  report.status='PASS';report.sdkVersion=JSON.parse(await readFile('node_modules/@pulchra/standard-library/package.json','utf8')).version;
 }catch(error){await writeFile(p09?'test-results/fe-p09-browser.log':direct?(process.env.PULCHRA_FE_REMOVAL==='1'?'test-results/fe-p08-removal.log':'test-results/fe-p08-direct-screen.log'):warning?'test-results/fe-p08-warning-sdk.log':templates?'test-results/fe-p08-templates-sdk.log':discussionMode?'test-results/fe-p08-report-discussion.log':'test-results/fe-p08-report-form.log',(error.stdout??'')+(error.stderr??'')+String(error));throw error;}
 finally{await writeFile(p09?(process.env.PULCHRA_FE_SIGNAL_CHECK==='1'?'test-results/fe-p09-signal-actors.json':'test-results/fe-p09-actors.json'):wholePost?'test-results/fe-p08-post-'+(process.env.PULCHRA_FE_HIDE_SCREEN==='1'?'screen':process.env.PULCHRA_FE_APPEAL_SCREEN==='1'?'appeal':'offline')+'.json':direct?(process.env.PULCHRA_FE_REMOVAL==='1'?'test-results/fe-p08-removal.json':process.env.PULCHRA_FE_PROFILE_CHECK==='1'?'test-results/fe-p08-direct-profile.json':'test-results/fe-p08-direct-sdk.json'):warning?'test-results/fe-p08-warning-sdk.json':templates?'test-results/fe-p08-templates-sdk.json':discussionMode?'test-results/fe-p08-report-discussion.json':'test-results/fe-p08-report-form.json',JSON.stringify(report,null,2));}
});
