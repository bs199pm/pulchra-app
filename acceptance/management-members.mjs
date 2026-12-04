import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {extractAll} from '@electron/asar';
import {currentBuild} from '../scripts/release-files.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('management refresh loads every member without visiting message boards', {timeout:90000}, async t => {
  const directory=await testDirectory(t,'management-members-');
  const service='pulchra-account-acceptance-'+randomUUID();
  let owner,peer,bridge,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge?.stop());
    await attempt(async()=>{bridge?.server.closeAllConnections();if(bridge?.server.listening)await new Promise(resolve=>bridge.server.close(resolve));});
    await attempt(()=>owner?.stop());await attempt(()=>peer?.stop());
    await attempt(()=>cleanupCredentials(service));await attempt(()=>cleanupCredentials(service+'-peer'));
  });
  const enroll=async(name,suffix,listenerPort)=>{
    const host=await startAccountHost({consent:true},{dataRoot:path.join(directory,name),credentialService:service+suffix,listenerPort,signal:t.signal});
    await host.request('account.enroll',{username:name,passphrase:'Acceptance!7'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  };
  const poll=async(read,ready,label,attempts=80)=>{let value;for(let n=0;n<attempts;n++){value=await read();if(ready(value))return value;await delay(150);}assert.fail(label+': '+JSON.stringify(value));};
  owner=await enroll('PresenceOwner','',58974);peer=await enroll('PresenceObserver','-peer',58975);
  await owner.request('community.create',{display_name:'Presence acceptance'});await owner.request('network.start');
  let session=await owner.connectCommunity();
  const invite=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
  const pending=(await poll(()=>session.client.community.joins({kind:'list'}),value=>value.rows.some(row=>row.username==='PresenceObserver'),'Admission')).rows.find(row=>row.username==='PresenceObserver');
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  await poll(()=>peer.request('setup.poll'),value=>value.phase==='complete','Join completion');
  await peer.request('network.start');session=await owner.connectCommunity();

  await poll(()=>session.client.community.realtimeSnapshot(), rows=>rows.filter(row=>!row.departed).length===2,'Native member snapshot');
  const communities=await owner.request('community.list');
  const community=communities.find(row=>row.active);
  assert.ok(community);
  let frontendRoot=process.env.PULCHRA_TEST_UI;
  if (!frontendRoot) {
    const build=await currentBuild(process.cwd());
    assert.ok(build,'Package the frontend before this acceptance test.');
    const extracted=path.join(directory,'app');
    extractAll(path.join(build.directory,'win-unpacked','resources','app.asar'),extracted);
    frontendRoot=path.join(extracted,'ui');
  }
  bridge=createBridge({origin:null,frontendRoot:path.resolve(frontendRoot),launch:async()=>owner,signal:t.signal});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));await bridge.open();
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage();page.setDefaultTimeout(20000);
  const failures=[]; page.on('pageerror',error=>failures.push(error.message));
  let memberReads=0;
  page.on('request',incoming=>{
    if(incoming.method()==='POST' && incoming.postDataJSON()?.command==='community.realtimeSnapshot') memberReads++;
  });
  await page.goto('http://127.0.0.1:'+bridge.server.address().port+'/community-management/'+community.community_id+'/members');
  const verify=async()=>{
    try {await page.getByRole('navigation',{name:'Community management',exact:true}).waitFor();}
    catch(error){throw new Error(JSON.stringify({url:page.url(),body:await page.locator('body').innerText(),failures,memberReads}),{cause:error});}
    await page.waitForFunction(()=>[...document.querySelectorAll('community-card [role=listitem]')]
      .reduce((sum,item)=>sum+Number(item.getAttribute('aria-label')?.split(' ')[0]??0),0)===2);
    try {await page.getByText('PresenceObserver',{exact:true}).first().waitFor();}
    catch(error){throw new Error(JSON.stringify({url:page.url(),body:await page.locator('body').innerText(),failures,memberReads}),{cause:error});}
    assert.ok(memberReads>0,'Reads the shared member snapshot on management');
    assert.ok(new URL(page.url()).pathname.endsWith('/members'));
  };
  await verify();memberReads=0;
  await page.reload();await verify();
  await peer.stop();peer=null;
  const refreshed=page.waitForResponse(response=>response.request().method()==='POST' && response.request().postDataJSON()?.command==='profile.state');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await refreshed;
  await delay(1000);
  await verify();
  await mkdir('test-results',{recursive:true});
  await writeFile('test-results/management-members.txt','Direct management entry, browser reload, and focus/status refresh with the peer offline: 2 members and remote member name visible.\n');
});
