import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

for(const withExisting of [true,false])test(`independent pending requests survive restart, draft cancellation and another approval: ${withExisting ? 'with joined community' : 'without joined community'}`,{timeout:180000},async t=>{
 const root=await testDirectory(t,'multiple-pending-');
 const services=new Map(['OwnerA','OwnerB','Applicant'].map(name=>[name,`pulchra-account-acceptance-${randomUUID()}`]));
 const hosts=[];let browser,bridge,page;
 const start=async(name,port,enroll=true)=>{
   const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:services.get(name),
     listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,log:(message,details)=>{if(process.env.PULCHRA_PENDING_DIAGNOSTICS)console.error(name,message,JSON.stringify(details));}});
   hosts.push(host);
   await host.request(enroll?'account.enroll':'account.authenticate',enroll?
     {username:name,passphrase:'Acceptance!safe-request-93742',enable_mfa:false,enable_windows_hello:false,focus_pin:null}:
     {username:name,passphrase:'Acceptance!safe-request-93742',mfa_code:null});
   return host;
 };
 onCleanup(t,async attempt=>{
   await attempt(()=>browser?.close());
   if(bridge){bridge.server.closeAllConnections();await attempt(()=>bridge.stop());if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));}
   for(const host of hosts.reverse())await attempt(()=>host.stop());
   for(const name of ['OwnerA','OwnerB','Applicant'])await attempt(()=>cleanupCredentials(services.get(name)));
 });
 const owners=[];
 for(const [i,name] of ['OwnerA','OwnerB'].entries()){
   const host=await start(name,58971+i);
   t.diagnostic(`Creating ${name}`);
   await host.request('community.create',{display_name:name});
   const session=await host.connectCommunity();await host.request('network.start');
   const invite=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
   owners.push({host,session,invite});
 }
 let peer=await start('Applicant',58973);
 if(withExisting)await peer.request('community.create',{display_name:'Existing'});
 const existing=(await peer.request('community.list'))[0]?.community_id;
 for(const owner of owners){
   await peer.request('community.add');
   await peer.request('setup.inspect',{invite_uri:owner.invite.invite_uri});
   await peer.request('setup.confirm');
 }
 let requests=await peer.request('setup.requests');
 assert.equal(requests.length,2);
 t.diagnostic("Two submitted requests are independently listed.");
 const originalIds=requests.map(row=>row.request_id).sort();
 if(existing)await peer.request('community.select',{community_id:existing});
 await peer.request('community.add');await peer.request('setup.cancel');
 assert.deepEqual((await peer.request('setup.requests')).map(row=>row.request_id).sort(),originalIds);
 await peer.stop();hosts.pop();peer=await start('Applicant',58973,false);
 requests=await peer.request('setup.requests');assert.deepEqual(requests.map(row=>row.request_id).sort(),originalIds);
 assert(requests.every(row=>row.state.phase==='waiting_for_approval'));
 t.diagnostic('Both requests restored after restarting the native host.');
 if(process.env.PULCHRA_PENDING_UI){
   bridge=createBridge({launch:async()=>peer,signal:t.signal});
   await new Promise(resolve=>bridge.server.listen(4318,'127.0.0.1',resolve));
   browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
   page=await browser.newPage();
   await page.goto('http://127.0.0.1:4200/community-hub');
   await page.locator('.pending-community-card').filter({hasText:'OwnerA'}).waitFor().catch(async error=>{console.error(await page.locator('body').innerText());throw error;});
   await page.locator('.pending-community-card').filter({hasText:'OwnerB'}).waitFor();
   assert.equal(await page.locator('.pending-community-card').count(),2);
   await page.screenshot({path:'test-results/multiple-pending-hub.png'});
   await page.getByRole('button',{name:'Open communities',exact:true}).click();
   await page.locator('.community-sheet-pending').filter({hasText:'OwnerA'}).waitFor();
   await page.locator('.community-sheet-pending').filter({hasText:'OwnerB'}).waitFor();
   assert.equal(await page.locator('.community-sheet-pending').count(),2);
   await page.keyboard.press('Escape');
 }
 const cancelled=requests.find(row=>row.state.preview.community_name==='OwnerA');
 if(page){
   await page.locator('.pending-community-card').filter({hasText:'OwnerA'}).getByRole('button',{name:'Cancel request',exact:true}).click();
   await page.locator('.pending-community-card').filter({hasText:'OwnerA'}).waitFor({state:'hidden'});
   await page.locator('.pending-community-card').filter({hasText:'OwnerB'}).waitFor();
 } else await peer.request('setup.cancel_request',{request_id:cancelled.request_id});
 await assert.rejects(peer.request('setup.cancel_request',{request_id:cancelled.request_id}));
 assert.equal((await peer.request('setup.requests')).length,1);
 t.diagnostic('Cancelling one request preserved the other.');
 const owner=owners[1];
 let request;
 for(let i=0;i<40&&!request;i++){
   request=(await owner.session.client.community.joins({kind:'list'})).rows.find(row=>row.username==='Applicant');
   if(!request)await delay(250);
 }
 assert(request);
 await owner.session.client.community.joins({kind:'review',host_device:request.host_device,request_id:request.request_id,
   identity_id:request.identity_id,device_id:request.device_id,approve:true});
 // No setup poll: native observers must finish the correct request on their own.
 let communities=[];
 for(let i=0;i<100;i++){
   communities=await peer.request('community.list');
   if(communities.length===(withExisting?2:1))break;
   await delay(200);
 }
 assert.equal(communities.length,withExisting?2:1);
 if(existing)assert.equal(communities.find(row=>row.active).community_id,existing);
 assert.equal((await peer.request('setup.requests')).length,0);
 if(page){
   const accepted=communities.find(row=>row.community_name==='OwnerB');
   console.log('Approved community state:',accepted.admission_state);
   const indicator=accepted.admission_state==='syncing' ? page.getByRole('progressbar',{name:'Syncing OwnerB',exact:true}) : page.getByRole('button',{name:'Open OwnerB',exact:true});
   await indicator.waitFor().catch(async error=>{console.error(await page.locator('body').innerText());await page.screenshot({path:'test-results/multiple-pending-failure.png'});throw error;});
   assert.equal(await page.getByRole('button',{name:'Cancel request',exact:true}).count(),0);
 }
});
