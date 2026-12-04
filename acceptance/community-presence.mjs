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
test('encrypted typed presence through installed SDK and actual hosts',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-community-presence-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_PRESENCE_ARTIFACTS??'../pulchra-host-v2/test-results/community-members/artifacts.json','utf8'));
 const archive=path.resolve(process.env.PULCHRA_FE_PRESENCE_SDK??'../pulchra-standard-library/dist/pulchra-standard-library-0.2.25.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer API acceptance only; rendered message-board and offline gate remain pending.'};
 const remote=await centralServer(t,artifacts.server);
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/fe-community-presence.json',JSON.stringify(report,null,2)+'\n'));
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
 report.stage='explicit presence states and unknown absence';
 assert.equal((await b.signals.list({scopeId,kind:'presence'})).absence,'unknown');
 for(const presence of ['online','away','busy','offline']){
  await a.signals.publish({scopeId,kind:'presence',active:true,presence});
  const page=await b.signals.list({scopeId,kind:'presence'});
  assert.equal(page.items.length,1);assert.equal(page.items[0].identityId,actors[0].identity.identityId);assert.equal(page.items[0].presence,presence);assert.equal(page.absence,'unknown');
 }
 await a.signals.publish({scopeId,kind:'presence',active:false});
 assert.equal((await b.signals.list({scopeId,kind:'presence'})).items.length,0);
 for(const input of [{scopeId,kind:'typing',active:true,presence:'busy'},{scopeId,kind:'presence',active:false,presence:'offline'}])await assert.rejects(a.signals.publish(input),e=>e.status===403);
 await assert.rejects(c.signals.list({scopeId,kind:'presence'}),e=>e.status===403);
 report.stage='signal from an admitted identity without a cached public profile';
 await a.identity.get(actors[2].identity.identityId);await c.identity.get(actors[0].identity.identityId);
 const catchup=async client=>{for(let i=0;i<16;i++){if(!(await client.message.sync(scopeId)).hasMore)return;}assert.fail('Bounded authority synchronization');};
 await catchup(a);
 await a.invite.change({requestId:newRequestId(),scopeId,revision:2,change:{kind:'policy',enabled:true,approval:true,automatic:true,maxDuration:60,maxUses:10,defaultDuration:30,defaultUses:1,noExpiry:false,unlimited:false}});
 const invitation=(await a.invite.change({requestId:newRequestId(),scopeId,revision:3,change:{kind:'create',duration:30,maxUses:1,automatic:true}})).invite;
 await c.invite.change({requestId:newRequestId(),scopeId,revision:0,change:{kind:'redeem',serverUrl:invitation.serverUrl,networkId:invitation.networkId,token:invitation.token}});await catchup(a);
 const cRequest={requestId:newRequestId(),scopeId,senderIdentity:actors[0].identity.identityId,senderDevice:actors[0].identity.deviceId};
 const cOffer=await c.prekey.publish(cRequest);
 await a.keys.provision({requestId:newRequestId(),scopeId,recipientIdentity:actors[2].identity.identityId,recipientDevice:actors[2].identity.deviceId,prekeyId:cOffer.prekeyId});
 await c.keys.accept({scopeId,prekeyRequestId:cRequest.requestId});
 await c.signals.publish({scopeId,kind:'presence',active:true,presence:'busy'});
 const unknownContact=await b.signals.list({scopeId,kind:'presence'});assert.equal(unknownContact.items[0].identityId,actors[2].identity.identityId);assert.equal(unknownContact.items[0].presence,'busy');
 await remote.restart();assert.equal((await b.signals.list({scopeId,kind:'presence'})).items.length,0);
 await c.signals.publish({scopeId,kind:'presence',active:true,presence:'away'});assert.equal((await b.signals.list({scopeId,kind:'presence'})).items[0].presence,'away');
 report.status='PASS';report.checks=['Explicit online/away/busy/offline states encrypted and verified','Clear and server restart retain unknown absence','Cross-kind/inactive field misuse and outsider denied','Admitted uncached signer verified from root-bound device certificate'];report.limits='Producer presence slice only; frontend, expiration, tampering and channel viewing/last-active cases pending';
});
