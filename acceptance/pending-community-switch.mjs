import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import assert from 'node:assert/strict';

import {randomBytes,randomUUID} from 'node:crypto';

import path from 'node:path';
import {readdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';

for(const scenario of ['approve','restart','cancel','interactive','draft-cancel','draft-cancel-restart'])test(`pending admission survives opening another community: ${scenario}`,{timeout:180000},async t=>{
  try {
  const restart=scenario==='restart';
  const root=await testDirectory(t, 'pending-switch-');const service=`pulchra-account-acceptance-${randomUUID()}`;
  const hosts=[];let browser,bridge;const secrets=new Map();
  const open=async(name,port)=>{
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:service+(name==='HistoryPeer'?'-peer':''),
      listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,log:()=>{}});
    hosts.push(host);const passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;secrets.set(name,passphrase);await host.request('account.enroll',{username:name,passphrase,
      enable_mfa:false,enable_windows_hello:false,focus_pin:null});return host;
  };
  onCleanup(t, async attempt => {
    await attempt(()=>browser?.close());
    if(bridge){bridge.server.closeAllConnections();await attempt(()=>bridge.stop());if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));}
    for(const host of hosts.reverse())await attempt(() => host.stop());
    for(const suffix of ['','-peer'])await attempt(() => cleanupCredentials(service+suffix));
  });
  const owner=await open('HistoryOwner',58892);await owner.request('community.create',{display_name:'History acceptance'});
  const session=await owner.connectCommunity();
  await owner.request('network.start');
  const invite=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  let peer=await open('HistoryPeer',58893);
  await peer.request('community.create',{display_name:'Existing community'});
  const existing=(await peer.request('community.list')).find(row=>row.active);
  if(scenario!=='interactive') {
    await peer.request('community.add');
    await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
  }
  if(scenario.startsWith('draft-cancel')) {
    if(scenario.endsWith('-restart')) {
      await peer.stop();hosts.pop();
      peer=await startAccountHost({consent:true},{dataRoot:path.join(root,'HistoryPeer'),credentialService:service+'-peer',
        listenerPort:58893,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,log:()=>{}});
      hosts.push(peer);
      await peer.request('account.authenticate',{username:'HistoryPeer',passphrase:secrets.get('HistoryPeer'),mfa_code:null});
    }
    const pendingBefore=(await peer.request('setup.requests'))[0].state;
    assert.equal(pendingBefore.phase,'waiting_for_approval');
    for(const [method,args] of [
      ['setup.cancel',{}],
      ['setup.cancel',{join_network_id:'0'.repeat(64)}],
      ['setup.inspect',{invite_uri:invite.invite_uri}],
    ]) {
      await assert.rejects(peer.request(method,args), `${method} must not replace or erase a submitted request`);
      const pendingAfter=(await peer.request('setup.requests'))[0].state;
      assert.equal(pendingAfter.phase,'waiting_for_approval');
      assert.equal(pendingAfter.preview.community_id,pendingBefore.preview.community_id);
    }
    await peer.request('community.select',{community_id:existing.community_id}).catch(async error => {
      console.error('Selection after rejected draft operations', await peer.request('profile.state'), await peer.request('community.list'));
      throw error;
    });
  } else if(!restart){
    let cancellations=0;
    const checkpoints=async()=> (await readdir(path.join(root,'HistoryPeer'),{recursive:true}))
      .filter(name=>name.includes('pending-admission-v3') && /^community_[a-f0-9]{32}$/.test(path.basename(name)));
    const host={...peer,request:(method,args)=>{
      if(method==='setup.cancel')cancellations++;
      return peer.request(method,args);
    }};
    bridge=createBridge({launch:async()=>host,signal:t.signal});
    await new Promise(resolve=>bridge.server.listen(4318,'127.0.0.1',resolve));
    browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
    const page=await browser.newPage();
    await page.goto('http://127.0.0.1:4200/community-hub');
    if(scenario==='interactive') {
      const input=page.locator('#community-discovery-query');
      await input.fill(invite.invite_uri);await input.press('Enter');
      await page.getByRole('button',{name:'Request to join',exact:true}).click();
      await page.waitForURL('**/community-hub');
    }
    await page.getByText('Awaiting approval',{exact:true}).waitFor();
    assert.equal((await checkpoints()).length,1,'Submitted checkpoint exists before navigation');
    await page.getByRole('button',{name:'Open Existing community',exact:true}).click();
    await page.waitForURL('**/message-boards');
    console.log('Submitted request after navigation:',{cancellations,checkpoints:(await checkpoints()).length});
    assert.equal((await checkpoints()).length,1,'Navigation must not delete a submitted approval checkpoint');
    assert.equal(cancellations,0,'Navigation must not cancel setup');
    await page.goto('http://127.0.0.1:4200/community-hub');
    await page.getByText('Awaiting approval',{exact:true}).waitFor().catch(async error=>{console.error(await page.locator('body').innerText());throw error;});
    await page.getByRole('button',{name:'Cancel request',exact:true}).waitFor();
    if(scenario==='cancel'){
      await page.getByRole('button',{name:'Cancel request',exact:true}).click();
      await page.getByText('Awaiting approval',{exact:true}).waitFor({state:'hidden'});
      assert.equal((await peer.request('profile.state')).community_name,'Existing community');
      assert.notEqual((await peer.request('setup.requests'))[0]?.state?.phase,'waiting_for_approval');
      return;
    }
    await browser.close();browser=null;
  } else await peer.request('community.select',{community_id:existing.community_id});
  assert.equal((await peer.request('profile.state')).community_name,'Existing community');
  assert.equal((await peer.request('setup.requests'))[0]?.state?.phase,'waiting_for_approval');
  if(restart){
    await peer.stop();hosts.pop();
    peer=await startAccountHost({consent:true},{dataRoot:path.join(root,'HistoryPeer'),credentialService:service+'-peer',
      listenerPort:58893,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});
    hosts.push(peer);
    await peer.request('account.authenticate',{username:'HistoryPeer',passphrase:secrets.get('HistoryPeer'),mfa_code:null});
  }
  if(restart) {
    const checkpoints=async()=> (await readdir(path.join(root,'HistoryPeer'),{recursive:true}))
      .filter(name=>name.includes('pending-admission-v3') && /^community_[a-f0-9]{32}$/.test(path.basename(name)));
    assert.equal((await checkpoints()).length,1,'Submitted approval checkpoint exists after restart');
    let setupUnavailable=true,cancellations=0;
    const restoredHost={...peer,request:(method,args)=>{
      if(method==='setup.cancel')cancellations++;
      return method==='setup.poll' && setupUnavailable
        ? Promise.reject(new Error('Setup status temporarily unavailable during restoration')) : peer.request(method,args);
    }};
    bridge=createBridge({launch:async()=>restoredHost,signal:t.signal});
    await new Promise(resolve=>bridge.server.listen(4318,'127.0.0.1',resolve));
    browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
    const page=await browser.newPage();
    await page.goto('http://127.0.0.1:4200/community-hub');
    await page.getByRole('button',{name:'Open Existing community',exact:true}).click();
    await page.waitForURL('**/message-boards');
    setupUnavailable=false;
    const remaining=await checkpoints();
    console.log('Restored pending request after opening another community:',{cancellations,checkpoints:remaining.length});
    assert.equal(remaining.length,1,'Opening another community must retain the saved pending approval');
    assert.equal(cancellations,0,'Navigation must not issue setup.cancel');
    await page.goto('http://127.0.0.1:4200/community-hub');
    await page.getByText('Awaiting approval',{exact:true}).waitFor();
    await browser.close();browser=null;
    assert.equal((await peer.request('setup.requests'))[0]?.state?.phase,'waiting_for_approval');
  }
  const community=(await owner.request('community.list')).find(row=>row.active);
  let pending;
  for(let i=0;i<40&&!pending;i++){
    pending=(await session.client.community.joins({kind:'list'})).rows.find(row=>row.username==='HistoryPeer');if(!pending)await delay(250);
  }
  assert(pending,'Owner receives admission request');
  const watcher=new AbortController();
  const changes=peer.changes({signal:watcher.signal});
  await changes.next(); // Initial resync is not an approval notification.
  onCleanup(t, async attempt => { await attempt(() => watcher.abort()); });
  const approved=(async()=>{for await(const event of changes){if(event.topics&16)return;}})();
  approved.catch(()=>{});
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
    identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  const approvalTimeout=new AbortController();
  try {
    await Promise.race([approved,delay(15000,undefined,{signal:approvalTimeout.signal}).then(async()=>{console.error('Approval timeout state',await peer.request('profile.state'),await peer.request('setup.poll'));throw new Error('No native approval event');})]);
  } finally { approvalTimeout.abort(); }
  const communities=await peer.request('community.list');
  assert(communities.some(value=>value.community_name===community.community_name && ['active','syncing'].includes(value.admission_state)),'Native waiter must install membership before announcing completion');
  assert.deepEqual(await peer.request('setup.requests'), [], 'Approved requests leave the pending collection only after membership is installed');
  assert.equal((await peer.request('profile.state')).community_name,'Existing community');
  watcher.abort();
  t.diagnostic('Approval installed membership and emitted completion without a setup status polling loop.');
  } catch(error) { console.error(error); throw error; }
});
