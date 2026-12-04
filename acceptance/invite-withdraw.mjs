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
test('authenticated invitation withdrawal through packed SDK and actual hosts',{timeout:180000},async t=>{
 const dir=await testDirectory(t,'fe-invite-withdraw-');
 const {artifacts}=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/invite-withdraw/artifacts.json','utf8'));
 const archive=path.resolve('../pulchra-standard-library/dist/pulchra-standard-library-0.2.42.tgz');
 const report={status:'FAIL',artifacts,sdkSha256:createHash('sha256').update(await readFile(archive)).digest('hex'),checks:[],limits:'Producer invitation inspection and review API only; rendered preview/confirmation/provisioning acceptance remains pending.'};
 let redirectOperation=null,loseAck=false,replay=false;const redemptions=[];
 const remote=await centralServer(t,artifacts.server,{fault:frame=>{
  if(frame.direction==='request'&&frame.path==='/v1/join-requests/withdraw'&&redirectOperation)return Buffer.from(JSON.stringify({operationId:redirectOperation}));
  if(frame.direction==='response'&&frame.path==='/v1/join-requests/withdraw'&&frame.status===200&&loseAck){loseAck=false;return null;}
  if(frame.direction==='request'&&frame.path==='/v1/operations'){
   const body=JSON.parse(frame.body);if(Buffer.from(body.record,'base64').includes(Buffer.from('invite.redeem'))){if(replay){replay=false;return redemptions[0];}redemptions.push(Buffer.from(frame.body));}
  }
 }});
 const actors=[];
 onCleanup(t,async attempt=>{
  for(const a of actors){await attempt(async()=>{if(a.created){if((await a.session.client.account.session()).phase!=='authenticated')await a.session.client.account.unlock({passphrase:a.password});await a.session.client.account.remove();}});await attempt(()=>a.session.stop());}
  await attempt(()=>writeFile('test-results/fe-invite-withdraw.json',JSON.stringify(report,null,2)+'\n'));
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
 const {scopeId}=await a.community.create({requestId:newRequestId(),name:'Withdrawal proof',description:'Private request',visibility:'private'});
 await a.invite.change({requestId:newRequestId(),scopeId,revision:1,change:{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:null,maxUses:null,defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true}});
 const issued=await a.invite.change({requestId:newRequestId(),scopeId,revision:2,change:{kind:'create',duration:null,maxUses:null,automatic:false}}),token=issued.invite;
 const redeem=()=>({requestId:newRequestId(),scopeId,revision:0,change:{kind:'redeem',serverUrl:token.serverUrl,networkId:token.networkId,token:token.token,previewCapability:token.previewCapability}});
 const bs=redeem(),cs=redeem();await b.invite.change(bs);await c.invite.change(cs);
 const requests=(await a.invite.pending({scopeId,after:0})).requests;assert.equal(requests.length,2);
 const br=requests.find(v=>v.identityId===actors[1].identity.identityId),cr=requests.find(v=>v.identityId===actors[2].identity.identityId);
 redirectOperation=cr.operationId;await assert.rejects(b.invite.withdraw(bs.requestId),e=>e.status===403);redirectOperation=null;
 assert.equal((await a.invite.pending({scopeId,after:0})).requests.length,2);
 await assert.rejects(a.invite.withdraw(bs.requestId),e=>e.status===403);
 await b.account.lock();await assert.rejects(b.invite.withdraw(bs.requestId),e=>e.status===403);await b.account.unlock({passphrase:actors[1].password});
 loseAck=true;await assert.rejects(b.invite.withdraw(bs.requestId),e=>e.uncertain===true);
 assert.equal((await b.invite.outgoing({limit:32})).items.length,1,'No local removal before acknowledgement');
 assert.equal((await a.invite.pending({scopeId,after:0})).requests.length,1,'Server committed despite lost acknowledgement');
 const withdrawn=await b.invite.withdraw(bs.requestId);assert.deepEqual(withdrawn,{requestId:bs.requestId,scopeId,status:'withdrawn'});
 assert.equal((await b.invite.outgoing({limit:32})).items.length,0);assert.deepEqual(await b.invite.status(bs.requestId),withdrawn);
 const decide=(row,revision)=>({requestId:newRequestId(),scopeId,revision,change:{kind:'decide',identityId:row.identityId,deviceId:row.deviceId,operationId:row.operationId,approve:true}});
 await assert.rejects(a.invite.change(decide(br,3)),e=>e.status===403);
 await assert.rejects(b.invite.change(bs),e=>e.status===403);
 await actors[1].session.stop();actors[1].session=await startCentralHost(actors[1].launch);b=actors[1].session.client;await b.account.unlock({passphrase:actors[1].password});await remote.restart();
 assert.deepEqual(await b.invite.withdraw(bs.requestId),withdrawn);assert.deepEqual(await b.invite.status(bs.requestId),withdrawn);assert.equal((await b.invite.outgoing({limit:32})).items.length,0);
 await a.invite.change(decide(cr,3));await assert.rejects(c.invite.withdraw(cs.requestId),e=>e.status===403);assert.equal((await c.invite.refresh(cs.requestId)).status,'admitted');
 const race=redeem();await b.invite.change(race);const rr=(await a.invite.pending({scopeId,after:0})).requests[0];
 const results=await Promise.allSettled([b.invite.withdraw(race.requestId),a.invite.change(decide(rr,4))]);assert.equal(results.filter(v=>v.status==='fulfilled').length,1);
 if(results[0].status==='fulfilled'){assert.equal((await b.invite.status(race.requestId)).status,'withdrawn');}else{assert.equal((await b.invite.refresh(race.requestId)).status,'admitted');}
 replay=true;await assert.rejects(b.invite.change(redeem()),e=>e.status===403);assert.equal(replay,false);assert.equal((await a.invite.pending({scopeId,after:0})).requests.length,0);
 assert.equal((await b.invite.status(bs.requestId)).status,'withdrawn');
 report.status='PASS';report.checks=['Authenticated server rejects another device request target','Locked/local ownership denial','Lost acknowledgement does not remove local card early','Exact retry acknowledges one terminal withdrawal','No approval or original signed redemption replay after withdrawal','Host/server restart preserves withdrawal','Approved membership is not cancelled','Concurrent approval/withdrawal has one winner'];
});
