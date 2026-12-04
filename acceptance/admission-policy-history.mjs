import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

import {randomBytes,randomUUID} from 'node:crypto';

import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';

test('approved admission survives a populated policy history',{timeout:180000},async t=>{
  const root=await testDirectory(t, 'admission-history-');const service=`pulchra-account-acceptance-${randomUUID()}`;
  const hosts=[];const warnings=[];const secrets=new Map();
  const previous=process.env.PULCHRA_PREVIOUS_HOST;
  let rejected;
  const rejection=new Promise(resolve=>{rejected=resolve;});
  const open=async(name,port)=>{
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:service+(name==='HistoryPeer'?'-peer':''),
      listenerPort:port,binary:previous??process.env.PULCHRA_TEST_HOST,signal:t.signal,log:line=>{if(line.includes('finalization failed')){warnings.push(line);rejected(line);}}});
    hosts.push(host);const passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;secrets.set(name,passphrase);await host.request('account.enroll',{username:name,passphrase,
      enable_mfa:false,enable_windows_hello:false,focus_pin:null});return host;
  };
  onCleanup(t, async attempt => {
    for(const host of hosts.reverse())await attempt(() => host.stop());
    for(const suffix of ['','-peer'])await attempt(() => cleanupCredentials(service+suffix));
  });
  let owner=await open('HistoryOwner',58892);await owner.request('community.create',{display_name:'History acceptance'});
  const session=await owner.connectCommunity();
  let roles=await session.client.permission.admin({kind:'list_roles'});
  for(let i=0;i<Number(process.env.PULCHRA_POLICY_EDITS??70);i++){
    const reply=await session.client.permission.administration({contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:session.communityId,
      operation:{kind:'create_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:roles.policy_revision,
        role:{id:randomBytes(32).toString('hex'),kind:'custom',name:`History ${i}`,description:'',color:null,permissions:'1',mentionable:false,display_separately:false,revision:'1'}}}}});
    const result=reply.message.value;assert.equal(result.kind,'saved',JSON.stringify(result));
    roles={policy_revision:result.policy_revision};
  }
  await owner.request('network.start');
  const invite=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  let peer=await open('HistoryPeer',58893);await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
  const community=(await owner.request('community.list')).find(row=>row.active);
  let pending;
  for(let i=0;i<40&&!pending;i++){
    pending=(await session.client.community.joins({kind:'list'})).rows.find(row=>row.username==='HistoryPeer');if(!pending)await delay(250);
  }
  assert(pending,'Owner receives admission request');
  const subscribe=async host=>{
    const controller=new AbortController();onCleanup(t, async attempt => { await attempt(() => controller.abort()); });
    const changes=host.changes({signal:controller.signal});await changes.next();
    const approved=(async()=>{for await(const event of changes){if(event.topics&16)return;}})();
    approved.catch(()=>{});return {approved,controller};
  };
  let observed=await subscribe(peer);
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
    identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  if(previous){
    const failure=await Promise.race([rejection,delay(15000,undefined,{signal:t.signal}).then(()=>{throw new Error('Old host did not reproduce stalled approval');})]);
    assert.match(failure,/witness_bytes=/);
    assert.equal((await peer.request('setup.poll')).phase,'waiting_for_approval');
    t.diagnostic(`Reproduced before upgrade: ${failure}`);
    observed.controller.abort();
    for(const host of hosts.splice(0).reverse())await host.stop();
    const reopen=async(name,port)=>{
      const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:service+(name==='HistoryPeer'?'-peer':''),
        listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});
      hosts.push(host);return host;
    };
    peer=await reopen('HistoryPeer',58893);
    await peer.request('account.authenticate',{username:'HistoryPeer',passphrase:secrets.get('HistoryPeer'),mfa_code:null});
    observed=await subscribe(peer);
    owner=await reopen('HistoryOwner',58892);
    await owner.request('account.authenticate',{username:'HistoryOwner',passphrase:secrets.get('HistoryOwner'),mfa_code:null});
    await owner.request('core.handshake',SDK_BINDING);
    await owner.request('core.command',{correlation_id:'correlation_history-unlock',idempotency_key:'idempotency_history-unlock',
      command:{kind:'begin_unlock',args:{method:'operating_system'}}});
    await owner.request('network.start');
  }
  await Promise.race([observed.approved,delay(30000,undefined,{signal:t.signal}).then(()=>{throw new Error(`No completion event: ${warnings.at(-1)}`);})]);
  const state=await peer.request('setup.poll');
  assert.equal(state.phase,'complete',warnings.at(-1));
  const communities=await peer.request('community.list');
  assert(communities.some(row=>row.community_name===community.community_name&&row.admission_state==='syncing'));
  observed.controller.abort();
  await peer.stop();
  peer=await startAccountHost({consent:true},{dataRoot:path.join(root,'HistoryPeer'),credentialService:service+'-peer',
    listenerPort:58893,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});
  hosts.push(peer);
  await peer.request('account.authenticate',{username:'HistoryPeer',passphrase:secrets.get('HistoryPeer'),mfa_code:null});
  await peer.request('core.handshake',SDK_BINDING);
  await peer.request('core.command',{correlation_id:'correlation_initial-history-unlock',idempotency_key:'idempotency_initial-history-unlock',
    command:{kind:'begin_unlock',args:{method:'operating_system'}}});
  assert.equal((await peer.request('community.list')).find(row=>row.active)?.admission_state,'syncing',
    'Restarting before initial sync must not release community entry');
  await peer.request('network.start');
  const deadline=Date.now()+90000;
  while((await peer.request('community.list')).find(row=>row.active)?.admission_state!=='active'){
    assert(Date.now()<deadline,'Initial history sync did not finish');await delay(250);
  }
  const synced=await peer.connectCommunity();
  assert.equal((await synced.client.permission.admin({kind:'list_roles'})).policy_revision,roles.policy_revision);
  t.diagnostic(`Admission completed by event${previous?' after upgrading the existing stalled request':''}.`);
  t.diagnostic('Initial entry remained blocked across host restart and opened only after policy history caught up.');
});
