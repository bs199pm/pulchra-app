import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('private history does not block public catch-up through an offline-owner relay', {timeout:300000}, async t=>{
  const root=await testDirectory(t,'private-sync-');
  const services=[],hosts=[], accounts=new Map();
  onCleanup(t,async attempt=>{
    await Promise.all(hosts.map(host=>attempt(()=>bounded(()=>host.stop(),'host shutdown'))));
    for(const service of services)await attempt(()=>cleanupCredentials(service));
  });
  const open=async(name,port)=>{
    const service=`pulchra-account-acceptance-${randomUUID()}`;services.push(service);
    const passphrase=`Acceptance!7${randomUUID()}`;
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:service,
      listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,log:line=>{if(/finalization failed|error source=|administration.*failed/.test(line))console.error(`[${name}] ${line}`);}});hosts.push(host);
    await host.request('account.enroll',{username:name,passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    accounts.set(name,{service,passphrase,port,host});return host;
  };
  const bounded=async(read,label)=>{
    let timer;try{return await Promise.race([read(),new Promise((_,reject)=>{timer=setTimeout(()=>(console.error(`[private-sync] Timed out: ${label}`),reject(new Error(`Timed out: ${label}`))),20000);})]);}finally{clearTimeout(timer);}
  };
  const until=async(read,accept,label)=>{
    console.log(`[private-sync] ${label}`);
    const end=Date.now()+40000;
    for(;;){const value=await bounded(read,label);if(accept(value))return value;
      if(Date.now()>=end)console.error(`[private-sync] Failed ${label}: ${JSON.stringify(value)}`);
      assert(Date.now()<end,`${label}: ${JSON.stringify(value)}`);await delay(100);}
  };
  const owner=await open('Owner',58962);
  await owner.request('community.create',{display_name:'Role synchronization acceptance'});
  await owner.request('network.start');
  const a=await owner.connectCommunity();
  const {channels}=await a.client.channel.list();assert(channels.length);
  const channel=channels[0].id;
  await a.client.community.updatePresence({presence:'online',channel_id:channel});
  t.diagnostic('Owner presence accepted before admission');
  const join=async(name,port)=>{
    const previous=new Set((await a.client.community.invites({kind:'list'})).items.map(row=>row.invite_id));
    const invite=(await a.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.find(row=>!previous.has(row.invite_id));
    const host=await open(name,port);
    await host.request('setup.inspect',{invite_uri:invite.invite_uri});await host.request('setup.confirm');
    const pending=await until(async()=>(await a.client.community.joins({kind:'list'})).rows.find(row=>row.username===name),Boolean,'request received');
    await a.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
      identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
    await until(()=>host.request('setup.poll'),value=>value.phase==='complete','member joined');
    await host.request('network.start');const session=await host.connectCommunity();
    await a.renewCredential();
    await until(()=>session.client.channel.list(),value=>value.channels.some(row=>row.id===channel),'channel replicated');
    return session;
  };
  const relay=await join('Relay',58963);
  const lagging=await join('Lagging',58964);
  await accounts.get('Lagging').host.stop();
  const raw=async(command)=>{const result=(await a.client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command}}}})).message.args.value;assert.equal(result.kind,'committed',JSON.stringify(result));return result;};
  const hex=()=>randomBytes(32).toString('hex');
  const create=async(name)=>{
    const id=`channel05_${hex()}`;
    await raw({kind:'create_channel',args:{operation_id:`op05_${hex()}`,channel_id:id,channel_group_id:null,
      name,description:'',nsfw:false,minimum_role:'member'}});
    return id.replace('channel05_','');
  };
  const privateId=await create('Private hidden history');
  const roles=await a.client.permission.admin({kind:'list_roles'});
  const everyone=roles.rows.find(row=>row.kind==='everyone');assert(everyone,JSON.stringify(roles));
  const scopeId=privateId;
  const page=await a.client.permission.admin({kind:'read_overwrites',scope:{kind:'channel',id:scopeId},target:null,cursor:null,limit:100});
  const denied=await a.client.permission.admin({kind:'set_overwrite',operation_id:hex(),expected_policy_revision:page.policy_revision,
    scope_id:scopeId,expected_scope_revision:page.scope_revision,expected_category_revision:null,
    target:{kind:'role',id:everyone.id,revision:everyone.revision},expected_overwrite_revision:null,value:{allow:'0',deny:'1'}});
  assert.equal(denied.kind,'saved',JSON.stringify(denied));
  const visible=await create('Public after hidden history');
  const deleted=channel;
  await raw({kind:'delete_channel',args:{operation_id:`op05_${hex()}`,channel_id:`channel05_${deleted}`,expected_revision:'1'}});
  const ownerPixels='ff8800ff'.repeat(1024);
  // Replay the old catalog mask that blocked the real community's owner icon,
  // followed by its newer display-separately update.
  for (const [permissions,display_separately] of [['16492666028031',false],['280375456694271',true]]) {
    const catalog=await a.client.permission.admin({kind:'list_roles'});
    const role=catalog.rows.find(row=>row.kind==='owner');
    const result=await a.client.permission.admin({kind:'update_role',operation_id:hex(),
      expected_policy_revision:catalog.policy_revision,expected_role_revision:role.revision,
      role:{...role,permissions,display_separately,icon_image:ownerPixels,revision:String(BigInt(role.revision)+1n)}});
    assert.equal(result.kind,'saved',JSON.stringify(result));
  }
  await until(()=>relay.client.channel.list(),v=>v.channels.some(c=>c.id===visible)&&!v.channels.some(c=>c.id===deleted),'relay applies later public changes');
  const expected=(await a.client.permission.admin({kind:'list_roles'})).policy_revision;
  await until(()=>relay.client.permission.admin({kind:'list_roles'}),v=>v.policy_revision===expected,'relay reaches source history revision');
  await owner.stop();
  console.log('[private-sync] Owner stopped; catching up exclusively through relay');
  const reopen=async name=>{
  const saved=accounts.get(name);
  const resumed=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:saved.service,
    listenerPort:saved.port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,log:line=>{if(/error source=|policy.*failed/.test(line))console.error(line);}});
  hosts.push(resumed);
  saved.host=resumed;
  await resumed.request('account.authenticate',{username:name,passphrase:saved.passphrase,mfa_code:null});
  await resumed.request('core.handshake',SDK_BINDING);
  await resumed.request('core.command',{correlation_id:'correlation_private-unlock',idempotency_key:'idempotency_private-unlock',command:{kind:'begin_unlock',args:{method:'operating_system'}}});
  await resumed.request('network.start');
  return resumed.connectCommunity();
  };
  const peer=await reopen('Lagging');
  await until(()=>peer.client.channel.list(),v=>v.channels.some(c=>c.id===visible)&&!v.channels.some(c=>c.id===deleted),'offline-owner public channel catch-up');
  const final=await peer.client.channel.list();
  assert(!final.channels.some(c=>c.id===privateId),'private channel must remain undisclosed');
  await until(()=>peer.client.permission.admin({kind:'list_roles'}),v=>v.policy_revision===expected,'offline-owner complete history revision');
  assert(await peer.client.permission.can('setTyping',{channelId:visible}),'public channel permissions must be usable');
  const ownerRole=(await peer.client.permission.admin({kind:'list_roles'})).rows.find(role=>role.kind==='owner');assert(ownerRole);
  assert.equal(ownerRole.icon_image,ownerPixels);
  assert.equal(ownerRole.display_separately,true);
  await until(()=>peer.client.permission.admin({kind:'list_members',filter:{search:'',role_id:null,state:null},cursor:null,limit:100}),v=>v.rows.some(member=>member.id===a.client.authorId&&member.assignments.some(assignment=>assignment.role_id===ownerRole.id)),'owner role synchronized in member directory');
  const restoredOwner=await reopen('Owner');
  const current=await restoredOwner.client.permission.admin({kind:'read_overwrites',scope:{kind:'channel',id:scopeId},target:null,cursor:null,limit:100});
  const restored=await restoredOwner.client.permission.admin({kind:'set_overwrite',operation_id:hex(),expected_policy_revision:current.policy_revision,
    scope_id:scopeId,expected_scope_revision:current.scope_revision,expected_category_revision:null,
    target:{kind:'role',id:everyone.id,revision:everyone.revision},expected_overwrite_revision:current.rows.find(row=>row.target.id===everyone.id).revision,value:null});
  assert.equal(restored.kind,'saved',JSON.stringify(restored));
  await until(()=>peer.client.channel.list(),v=>v.channels.some(c=>c.id===privateId),'previously private channel materialized after access restoration');
  assert(await peer.client.permission.can('setTyping',{channelId:privateId}),'restored channel permissions must be usable');
  if (process.env.PULCHRA_TEST_UI) {
    await accounts.get('Owner').host.stop();
    let bridge,browser;
    const gateway=createServer((request,response)=>bridge.server.emit('request',request,response));
    onCleanup(t,async attempt=>{
      await attempt(()=>browser?.close());
      await attempt(()=>bounded(()=>accounts.get('Lagging').host.stop(),'browser host shutdown'));
      await attempt(()=>bounded(()=>bridge?.stop(),'browser bridge shutdown'));
      gateway.closeAllConnections();
      if(gateway.listening)await attempt(()=>new Promise(resolve=>gateway.close(resolve)));
    });
    await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
    const origin=`http://127.0.0.1:${gateway.address().port}`;
    bridge=createBridge({origin,frontendRoot:path.resolve(process.env.PULCHRA_TEST_UI),
      launch:async()=>accounts.get('Lagging').host,signal:t.signal});
    browser=await chromium.launch({channel:'msedge',headless:true});
    const page=await browser.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror',error=>t.diagnostic(error.stack));
    await page.goto(origin+'/message-boards');
    // Opening the community resets the sidebar mode; wait for that transition
    // before toggling it, as the normal member-sidebar acceptance does.
    await page.locator('channel-list .channel-button').first().waitFor();
    await page.locator('channel-display').waitFor();
    await page.getByRole('button',{name:'Show community members',exact:true}).click();
    await page.getByRole('list',{name:'Community members',exact:true}).waitFor();
    const members=page.getByRole('list',{name:'owner members',exact:true});
    const icon=members.locator('img.role-icon').first();
    try { await icon.waitFor(); } catch(error) {
      console.error('[private-sync] member sidebar:',await page.locator('.community-members-sidebar').innerText());
      await page.screenshot({path:'test-results/relayed-owner-role-icon-failure.png'});
      throw error;
    }
    assert.equal(await icon.getAttribute('data-role-id'),ownerRole.id);
    assert.equal(await icon.getAttribute('alt'),'Role: owner');
    await icon.evaluate(image=>image.decode());
    assert.equal(await icon.evaluate(image=>image.naturalWidth),32);
    await page.screenshot({path:'test-results/relayed-owner-role-icon.png'});
    t.diagnostic('Owner role icon rendered beside the owner on the receiving peer while owner is offline');
  }

});
