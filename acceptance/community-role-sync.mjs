import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('role restrictions synchronize between joined members', {timeout:240000}, async t=>{
  const root=await testDirectory(t,'role-sync-');
  const services=[],hosts=[];
  onCleanup(t,async attempt=>{
    await Promise.all(hosts.map(host=>attempt(()=>bounded(()=>host.stop(),'host shutdown'))));
    for(const service of services)await attempt(()=>cleanupCredentials(service));
  });
  const open=async(name,port)=>{
    const service=`pulchra-account-acceptance-${randomUUID()}`;services.push(service);
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:service,
      listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,log:()=>{}});hosts.push(host);
    await host.request('account.enroll',{username:name,passphrase:`Acceptance!7${randomUUID()}`,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  };
  const bounded=async(read,label)=>{
    let timer;try{return await Promise.race([read(),new Promise((_,reject)=>{timer=setTimeout(()=>(console.error(`[role-sync] Timed out: ${label}`),reject(new Error(`Timed out: ${label}`))),10000);})]);}finally{clearTimeout(timer);}
  };
  const until=async(read,accept,label)=>{
    console.log(`[role-sync] ${label}`);
    const end=Date.now()+20000;
    for(;;){const value=await bounded(read,label);if(accept(value))return value;
      if(Date.now()>=end)console.error(`[role-sync] Failed ${label}: ${JSON.stringify(value)}`);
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
  const b=await join('Peer',58963);
  const restricted=await join('Restricted',58964);
  const role=randomBytes(32).toString('hex');
  let roles=await a.client.permission.admin({kind:'list_roles'});
  const saveRole=async operation=>{
    const result=await a.client.permission.admin({...operation,operation_id:randomBytes(32).toString('hex'),expected_policy_revision:roles.policy_revision});
    assert.equal(result.kind,'saved',JSON.stringify(result));roles=result;
  };
  await saveRole({kind:'create_role',role:{id:role,kind:'custom',name:'Restricted',description:'',color:null,permissions:'0',mentionable:false,display_separately:false,revision:'1'}});
  await saveRole({kind:'assign_role',role_id:role,member_id:restricted.client.authorId,expected_role_revision:'1'});
  const overwrites=await a.client.permission.admin({kind:'read_overwrites',scope:{kind:'channel',id:channel},target:null,cursor:null,limit:100});
  const saved=await a.client.permission.admin({kind:'set_overwrite',operation_id:randomBytes(32).toString('hex'),
    expected_policy_revision:overwrites.policy_revision,scope_id:channel,expected_scope_revision:overwrites.scope_revision,
    expected_category_revision:overwrites.synced?overwrites.category?.revision??null:null,
    target:{kind:'role',id:role,revision:'1'},expected_overwrite_revision:null,value:{allow:'0',deny:'1'}});
  assert.equal(saved.kind,'saved',JSON.stringify(saved));
  await bounded(()=>a.client.community.updatePresence({presence:'online',channel_id:channel}),'owner presence after restriction');

  await until(()=>restricted.client.permission.can('setTyping',{channelId:channel}),value=>!value,'member restriction replicated');
  t.diagnostic('A third active member cannot read the channel; the two permitted members must still exchange presence.');
  for(const [sender,receiver] of [[a,b],[b,a]]){
    console.log('[role-sync] Publish viewer');
    await bounded(()=>sender.client.community.updatePresence({presence:'online',channel_id:channel}),'publish viewer');
    await until(()=>receiver.client.community.realtimeSnapshot(),rows=>rows.some(row=>row.identity_id===sender.client.authorId&&row.viewing_channel_id===channel),'remote channel presence');
    console.log('[role-sync] Publish typing');
    await bounded(()=>sender.client.message.setTyping(true,{channelId:channel}),'publish typing');
    await until(()=>receiver.client.community.realtimeSnapshot(),rows=>rows.some(row=>row.identity_id===sender.client.authorId&&row.typing_channel_ids.includes(channel)),'remote typing');
    console.log('[role-sync] Check restricted recipient');
    assert(!(await bounded(()=>restricted.client.community.realtimeSnapshot(),'restricted snapshot')).some(row=>row.viewing_channel_id===channel||row.typing_channel_ids.includes(channel)), 'Restricted member must not receive channel activity');
    await sender.client.message.setTyping(false,{channelId:channel});
    await until(()=>receiver.client.community.realtimeSnapshot(),rows=>rows.some(row=>row.identity_id===sender.client.authorId&&!row.typing_channel_ids.includes(channel)),'typing cleared');
  }
  await assert.rejects(()=>restricted.client.message.setTyping(true,{channelId:channel}), 'restricted host must enforce the synchronized denial');
  const page=await a.client.permission.admin({kind:'read_overwrites',scope:{kind:'channel',id:channel},target:null,cursor:null,limit:100});
  const restored=await a.client.permission.admin({kind:'set_overwrite',operation_id:randomBytes(32).toString('hex'),
    expected_policy_revision:page.policy_revision,scope_id:channel,expected_scope_revision:page.scope_revision,
    expected_category_revision:page.synced?page.category?.revision??null:null,
    target:{kind:'role',id:role,revision:'1'},expected_overwrite_revision:page.rows.find(row=>row.target.id===role).revision,value:null});
  assert.equal(restored.kind,'saved',JSON.stringify(restored));
  await until(()=>restricted.client.permission.can('setTyping',{channelId:channel}),Boolean,'role access restored');
  await restricted.client.community.updatePresence({presence:'online',channel_id:channel});
  await restricted.client.message.setTyping(true,{channelId:channel});
  await until(()=>a.client.community.realtimeSnapshot(),rows=>rows.some(row=>row.identity_id===restricted.client.authorId&&row.viewing_channel_id===channel&&row.typing_channel_ids.includes(channel)),'restored member activity delivered');
  await restricted.client.message.setTyping(false,{channelId:channel});

});
