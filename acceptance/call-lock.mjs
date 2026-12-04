import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {chromium} from 'playwright-core';
import {startAccountHost, startHost, newOperationId} from '@pulchra/standard-library';
import {setTimeout as delay} from 'node:timers/promises';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Run while Angular is served on 4200, with its proxy port 4318 available.
test('a real call retains its focused tile across native PIN focus-lock recovery', {timeout:120000}, async t=>{
  const dataRoot=await testDirectory(t,'call-lock-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const peerRoot=await testDirectory(t,'call-lock-peer-');
  let host,bridge,browser,peer;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());
    await attempt(()=>peer?.stop());
    await attempt(()=>bridge?.stop());
    await attempt(()=>host?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
    await attempt(()=>cleanupCredentials(credentialService+'-peer'));
  });
  host=await startAccountHost({consent:true},{dataRoot,credentialService,listenerPort:58861,signal:t.signal});
  const username='CallLockAcceptance',passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await host.request('account.enroll',{username,passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:'2468'});
  await host.request('community.create',{display_name:'Lock acceptance',description:'',visibility:'private'});
  await host.request('core.handshake',SDK_BINDING);
  const owner=await host.connectCommunity();
  const invites=await owner.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'});
  const pending=Promise.withResolvers();
  const joining=startHost({authentication:{kind:'user',username:'CallPeer',passphrase:`Test!9${randomBytes(24).toString('hex')}`},
    consent:true,community_access:true,invite_uri:invites.items[0].invite_uri,profile:{displayName:'Call peer'}},
    {dataRoot:peerRoot,credentialService:credentialService+'-peer',listenerPort:58862,signal:t.signal,onPending:pending.resolve});
  joining.catch(pending.reject);
  await pending.promise;
  let admission;const deadline=Date.now()+20000;
  while(!admission){
    admission=(await owner.client.community.joins({kind:'list'})).rows.find(row=>row.username==='CallPeer');
    if(!admission){assert.ok(Date.now()<deadline,'Peer admission');await delay(100);}
  }
  await owner.client.community.joins({kind:'review',host_device:admission.host_device,request_id:admission.request_id,
    identity_id:admission.identity_id,device_id:admission.device_id,approve:true});
  peer=await joining;
  await owner.renewCredential();
  const roles=await owner.client.permission.admin({kind:'list_roles'});
  const roleId=newOperationId();
  await owner.client.permission.admin({kind:'create_role',operation_id:newOperationId(),expected_policy_revision:roles.policy_revision,
    placement:null,role:{id:roleId,kind:'custom',name:'Call test member',description:'',color:null,icon_image:null,
      position:0,permissions:'2199023255555',mentionable:false,display_separately:false,revision:'1'}});
  const current=await owner.client.permission.admin({kind:'list_roles'});
  await owner.client.permission.admin({kind:'assign_role',operation_id:newOperationId(),expected_policy_revision:current.policy_revision,
    role_id:roleId,member_id:peer.client.authorId,expected_role_revision:'1'});
  // Admission completion precedes authorization synchronization. Establish
  // call readiness before opening the UI; do not replay a call-start mutation.
  const negotiationDeadline=Date.now()+30000;
  for(;;){
    try{
      await owner.client.call.request({contract:'calls_v1',message:{kind:'handshake_request',args:{value:{extension:'pulchra.calls.v1'}}}});
      break;
    }catch(error){if(Date.now()>=negotiationDeadline)throw error;await delay(500);}
  }
  bridge=createBridge({launch:async()=>host});
  await new Promise((resolve,reject)=>{bridge.server.once('error',reject);bridge.server.listen(4318,'127.0.0.1',resolve);});
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  const page=await browser.newPage();
  const failures=[];
  page.on('pageerror',error=>failures.push(error.message));
  page.on('response',async response=>{
    if(response.request().method()==='POST'&&response.request().postDataJSON()?.command==='call.request'&&response.status()>=400)
      failures.push({status:response.status(),body:await response.text()});
  });
  await page.goto('http://127.0.0.1:4200');
  await page.locator('focus-lock-screen').waitFor({timeout:20000});
  page.setDefaultTimeout(15000);
  await page.getByLabel('Pulchra PIN',{exact:true}).fill('2468');
  await page.getByRole('button',{name:'Unlock',exact:true}).click();
  await page.waitForURL('**/message-boards');
  await page.getByRole('tab',{name:'Voice Chat',exact:true}).click();
  try{await page.locator('channel-call-tab .call-join').click({timeout:5000});}
  catch(error){t.diagnostic(JSON.stringify({failures,body:await page.locator('body').innerText()}));throw error;}
  await page.getByRole('button',{name:'Focus your preview',exact:true}).click();
  await page.locator('.call-tile--primary').waitFor();
  // Development disables automatic shielding. Enable the production setting;
  // authentication, native PIN verification and call state remain real.
  await page.evaluate(()=>{window.ng.getComponent(document.querySelector('app-root')).focusShieldEnabled=true;});
  const another=await browser.newPage();
  await another.bringToFront();
  // Chromium headless may not emit window activation events between tabs.
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  await page.locator('focus-lock-screen').waitFor();
  assert.equal(await page.locator('channel-call-tab').count(),0);
  await page.bringToFront();
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.getByLabel('Pulchra PIN',{exact:true}).fill('2468');
  await page.getByRole('button',{name:'Unlock',exact:true}).click();
  await page.locator('focus-lock-screen').waitFor({state:'hidden'});
  await page.getByRole('tab',{name:'Voice Chat',exact:true}).click();
  await page.locator('.call-tile--primary').waitFor();
  assert.equal(await page.getByRole('button',{name:'Return to participant grid',exact:true}).count(),1);
  await page.getByRole('button',{name:'Leave call',exact:true}).click();
  t.diagnostic('Real native call and PIN unlock: protected call view was destroyed, then restored with its selected focus.');
});
