import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('sidebar updates presence in an unopened community without refreshing', {timeout:180000}, async t=>{
  try {
  console.log('Starting sidebar presence acceptance');
  const root=await testDirectory(t,'sidebar-presence-');
  const hosts=[],services=[];let bridge,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());
    if(bridge){bridge.server.closeAllConnections();await attempt(()=>bridge.stop());if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));}
    for(const host of hosts)await attempt(()=>host.stop());
    for(const service of services)await attempt(()=>cleanupCredentials(service));
  });
  async function account(name,port){
    console.log('Creating disposable account',name);
    const credentialService='pulchra-account-acceptance-'+randomUUID();services.push(credentialService);
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService,listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,timeout:30000,log:(text,record)=>{if(record?.level==='error')console.log(text,JSON.stringify(record))}});
    hosts.push(host);
    await host.request('account.enroll',{username:name,passphrase:'Acceptance!7'+randomUUID(),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  }
  async function until(read,accept,label){
    const end=Date.now()+30000;let last;
    while(Date.now()<end){const value=await read();last=value;if(accept(value))return value;await delay(250);}
    throw new Error('Timed out: '+label+'; last result: '+JSON.stringify(last));
  }
  const owner=await account('PresenceOwner',59540);
  await owner.request('community.create',{display_name:'Shared community'});
  await owner.request('network.start');
  console.log('Connecting owner');
  const session=await owner.connectCommunity();
  const invite=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  const peer=await account('PresencePeer',59550);
  console.log('Inspecting invite');
  await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
  const request=await until(async()=>(await session.client.community.joins({kind:'list'})).rows.find(row=>row.username==='PresencePeer'),Boolean,'join request');
  console.log('Approving member');
  await session.client.community.joins({kind:'review',host_device:request.host_device,request_id:request.request_id,identity_id:request.identity_id,device_id:request.device_id,approve:true});
  await until(()=>peer.request('setup.poll'),value=>value.phase==='complete','join completion');
  console.log('Starting peer network');
  await peer.request('network.start');
  const remote=await peer.connectCommunity();
  const channels=await remote.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'channels',args:{page:{cursor:null,limit:100}}}}}}});
  const channel=channels.message.args.value.args.value.rows.find(row=>!row.internal).channel_id;
  await remote.client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'create_post',args:{
    operation_id:'op05_'+randomBytes(32).toString('hex'),post_id:'post05_'+randomBytes(32).toString('hex'),channel_id:channel,
    reply_to_post_id:null,body:'Member refresh acceptance',content_warning:null,attachments:[],mention_profile_ids:[]}}}}}});
  console.log('Publishing busy');
  await remote.client.community.updatePresence({presence:'busy'});
  console.log('Waiting for native summary');
  await until(()=>owner.request('community.list'),rows=>rows.some(row=>row.presence_counts?.busy===1),'native presence count');
  console.log('Creating second joined community');
  await owner.request('community.add');
  await owner.request('community.create',{display_name:'Other community'});
  console.log('Opening browser hub');
  bridge=createBridge({launch:async()=>owner,signal:t.signal});
  await new Promise(resolve=>bridge.server.listen(4318,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  page.on('pageerror',error=>console.error('Browser error:',error.message));
  await page.goto('http://127.0.0.1:4200/community-hub');
  await page.getByRole('button',{name:'Open communities',exact:true}).click();
  const card=page.getByRole('button',{name:'Open Shared community',exact:true});
  await card.locator('[data-status="busy"]').waitFor();
  assert.equal(await card.locator('[data-status="busy"]').getAttribute('aria-label'),'1 busy member');
  await remote.client.community.updatePresence({presence:'offline'});
  await card.locator('[data-status="busy"]').waitFor({state:'hidden'});
  await card.locator('[data-status="offline"]').waitFor();
  console.log('Publishing busy');
  await remote.client.community.updatePresence({presence:'busy'});
  await card.locator('[data-status="busy"]').waitFor();
  assert.equal((await owner.request('community.list')).find(row=>row.active).community_name,'Other community');
  console.log('Checking active community counts on the hub');
  await card.click();
  await page.waitForURL('**/message-boards**');
  await remote.client.community.updatePresence({presence:'offline'});
  await until(()=>owner.request('community.list'),rows=>rows.some(row=>row.active && row.presence_counts?.offline===1),'active offline member');
  await page.getByText('Member refresh acceptance',{exact:true}).waitFor();
  await page.waitForFunction(()=>[...document.querySelectorAll('.display-name-fill')].some(node=>node.textContent==='PresencePeer'));
  console.log('Checking rendered member names and counts throughout a delayed refresh');
  const observed=await page.evaluate(async()=>{
    const boards=window.ng.getComponent(document.querySelector('site-header')).boards;
    const coordinator=boards.prototype;
    const client=coordinator.client;
    const original=client.communityRealtimeSnapshot.bind(client);
    let release;
    const barrier=new Promise(resolve=>{release=resolve;});
    client.communityRealtimeSnapshot=async()=>{const rows=await original();await barrier;return rows;};
    const samples=[];
    const sample=()=>samples.push({members:boards.communityUsers().length,
      total:boards.communityPresenceCounts().reduce((sum,row)=>sum+row.count,0),
      names:[...document.querySelectorAll('.display-name-fill')].map(node=>node.textContent)});
    const observer=new MutationObserver(sample);
    observer.observe(document.body,{subtree:true,childList:true,characterData:true});
    try {
      sample();await coordinator.refresh();
      await new Promise(resolve=>setTimeout(resolve,500));sample();
      release();await new Promise(resolve=>setTimeout(resolve,250));sample();
      return samples;
    } finally {release();observer.disconnect();client.communityRealtimeSnapshot=original;}
  });
  assert.ok(observed.length>1);
  for(const sample of observed){
    assert.equal(sample.members,2,JSON.stringify(sample));
    assert.equal(sample.total,2,JSON.stringify(sample));
    assert.ok(sample.names.includes('PresencePeer'),JSON.stringify(sample));
    assert.ok(!sample.names.includes('Unknown user'),JSON.stringify(sample));
  }
  await owner.request('community.add');
  await page.goto('http://127.0.0.1:4200/community-hub');
  await page.getByRole('button',{name:'Open communities',exact:true}).click();
  await card.locator('[data-status="offline"]').waitFor();
  assert.equal(await card.locator('[data-status="offline"]').getAttribute('aria-label'),'1 offline member');
  await card.locator('[data-status="online"]').waitFor();
  assert.equal(await card.locator('[data-status="online"]').getAttribute('aria-label'),'1 online member');
  assert.equal(await card.locator('[data-status="offline"]').getAttribute('aria-label'),'1 offline member');
  await until(()=>owner.request('community.list'),rows=>{
    const shared=rows.find(row=>row.community_name==='Shared community');
    const other=rows.find(row=>row.community_name==='Other community');
    return shared?.presence_counts?.online===1 && shared?.presence_counts?.offline===1 && other?.presence_counts?.online===1;
  },'owner online in every joined community while on the hub');
  await page.screenshot({path:'test-results/sidebar-presence.png'});
  } catch(error) {console.error(error);throw error;}
});
