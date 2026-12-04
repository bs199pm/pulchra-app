import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import test from 'node:test';
import {createDebugLog} from '../desktop/debug-log.mjs';
import assert from 'node:assert/strict';

import {randomBytes,randomUUID} from 'node:crypto';

import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';

test('native call transitions wake desktop subscriptions',{timeout:180000},async t=>{
  const root=await testDirectory(t, 'admission-history-');const service=`pulchra-account-acceptance-${randomUUID()}`;
  const hosts=[];const warnings=[];const log=createDebugLog(path.resolve('test-results/call-debug.log'));onCleanup(t, async attempt => { await attempt(() => log.close()); });
  const open=async(name,port)=>{
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:service+(name==='HistoryPeer'?'-peer':''),
      listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,log:(line,options)=>{log(`[${name}] ${line}`,options);if(line.includes('error source')||line.includes('native-responder')||line.includes('finalization failed')||line.includes('calls negotiation')||line.includes('call-start')){warnings.push(line);t.diagnostic(line);}}});
    hosts.push(host);await host.request('account.enroll',{username:name,passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
      enable_mfa:false,enable_windows_hello:false,focus_pin:null});return host;
  };
  onCleanup(t, async attempt => {
    for(const host of hosts.reverse())await attempt(() => host.stop());
    for(const suffix of ['','-peer'])await attempt(() => cleanupCredentials(service+suffix));
  });
  const owner=await open('HistoryOwner',58892);await owner.request('community.create',{display_name:'History acceptance'});
  let session=await owner.connectCommunity();
  const query=async query=>(await session.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query}}}})).message.args.value.args.value;
  await owner.request('network.start');
  const invite=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  const peer=await open('HistoryPeer',58893);await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
  const community=(await owner.request('community.list')).find(row=>row.active);
  let pending;
  for(let i=0;i<40&&!pending;i++){
    pending=(await session.client.community.joins({kind:'list'})).rows.find(row=>row.username==='HistoryPeer');if(!pending)await delay(250);
  }
  assert(pending,'Owner receives admission request');
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
    identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  let state;
  for(let i=0;i<60;i++){state=await peer.request('setup.poll');if(state.phase==='complete')break;await delay(250);}
  t.diagnostic(`Final phase: ${state.phase}; finalization warnings: ${warnings.length}`);
  assert.equal(state.phase,'complete',warnings.at(-1));
  await peer.request('network.start');
  await owner.request('network.start');
  for(const host of [owner,peer]){
    const lifetime=new AbortController();
    const timeout=setTimeout(()=>lifetime.abort(),45000);
    try {for await(const event of host.changes({signal:lifetime.signal})){
      if(!(event.topics&4))continue;
      const state=await host.request('network.status');
      t.diagnostic(`Connection phase: ${state.phase}`);
      if(['authenticated','syncing','converged'].includes(state.phase))break;
    }}finally{clearTimeout(timeout);lifetime.abort();}
  }
  session=await owner.connectCommunity();
  const channel=(await query({kind:'channels',args:{page:{cursor:null,limit:100}}})).rows.find(row=>!row.internal);
  const changes=[];const subscription=new AbortController();
  const collect=(async()=>{try {for await(const change of owner.changes({signal:subscription.signal}))changes.push(change.topics);}catch(error){if(!subscription.signal.aborted&&!t.signal.aborted)t.diagnostic(error.message);}})();
  onCleanup(t, async attempt => {subscription.abort();await attempt(() => collect);});
  await delay(100);changes.length=0;
  const call=async(kind,value)=>(await session.client.call.request({contract:'calls_v1',message:{kind,args:{value}}})).message.args.value;
  t.diagnostic(JSON.stringify(await owner.request('network.status')));
  t.diagnostic(JSON.stringify(await peer.request('network.status')));
  await call('handshake_request',{extension:'pulchra.calls.v1'});
  const roles=await session.client.permission.admin({kind:'list_roles'});
  const everyone=roles.rows.find(role=>role.kind==='everyone');assert(everyone);
  assert.equal(BigInt(everyone.permissions)&64n,0n,'Default membership does not grant calls');
  const solo = await call('start_request',{channel_id:channel.channel_id});
  assert.equal(solo.participants.length,1,'Another member without call permission must not block the owner from joining alone');
  await call('leave_request',{call_id:solo.call_id,generation:solo.generation});
  t.diagnostic('The owner joined alone while the other member had no call permission.');
  const peerSession=await peer.connectCommunity();
  const roleId=randomBytes(32).toString('hex');
  const admin=async operation=>{
    const reply=await session.client.permission.administration({contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:session.communityId,operation}}});
    const result=reply.message.value;assert.notEqual(result.kind,'error',JSON.stringify(result));return result;
  };
  const created=await admin({kind:'create_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:roles.policy_revision,
    role:{id:roleId,kind:'custom',name:'Call participants',description:'',color:null,permissions:'64',mentionable:false,display_separately:false,revision:'1'}});
  assert.equal(created.kind,'saved');
  const refreshed=new AbortController();const timeout=setTimeout(()=>refreshed.abort(),15000);
  const changed=peer.changes({signal:refreshed.signal});await changed.next();
  const applied=(async()=>{for await(const event of changed){if(!(event.topics&2))continue;
    const current=await peerSession.client.permission.admin({kind:'list_members',filter:{search:'',role_id:roleId,state:'active'},cursor:null,limit:100});
    if(current.rows.some(member=>member.id===pending.identity_id&&member.assignments.some(assignment=>assignment.role_id===roleId)))return;
  }})();applied.catch(()=>{});
  try{
    const saved=await admin({kind:'assign_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:created.policy_revision,
      expected_role_revision:'1',role_id:roleId,member_id:pending.identity_id});
    assert.equal(saved.kind,'saved');await applied;
  }finally{clearTimeout(timeout);refreshed.abort();}
  changes.length=0;
  const active=await call('start_request',{channel_id:channel.channel_id});
  assert(active.call_id,'Native call started');
  await delay(300);
  assert(changes.some(topics=>topics&8),'Native call lifecycle must wake the private event stream');
  changes.length=0;
  await call('end_request',{call_id:active.call_id,generation:active.generation});
  await delay(300);assert(changes.some(topics=>topics&8),'Native call end must wake the event stream');
  t.diagnostic('Native call start and end both reached the private subscription.');
});
