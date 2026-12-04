import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('only the current owner can transfer ownership with password authorization and explicit confirmation', {timeout:180000}, async t => {
  const root=await testDirectory(t,'ownership-transfer-');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  const passphrase=`Ownership acceptance!7${randomUUID()}`;
  let owner, member;
  const failures=[];
  onCleanup(t,async attempt=>{
    if (!t.passed) for (const line of failures.slice(-24)) t.diagnostic(line);
    await attempt(()=>member?.stop()); await attempt(()=>owner?.stop());
    await attempt(()=>cleanupCredentials(service)); await attempt(()=>cleanupCredentials(service+'-peer'));
  });
  const open=(name,port)=>startAccountHost({consent:true},{dataRoot:path.join(root,name),
    credentialService:service+(name==='owner'?'-peer':''),listenerPort:port,
    binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal,log:(text,options)=>{if(options?.level==='error')failures.push(`${name}: ${text} ${JSON.stringify({fields:options.fields,location:options.location})}`);}});
  const until=async(fn,message)=>{
    for(let i=0;i<240;i++){if(await fn())return;await delay(250,undefined,{signal:t.signal});}
    assert.fail(message);
  };
  owner=await open('owner',58943); member=await open('member',58942);
  for(const [host,username] of [[owner,'TransferOwner'],[member,'TransferMember']])
    await host.request('account.enroll',{username,passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await owner.request('community.create',{display_name:'Ownership transfer'});
  const community_id=(await owner.request('community.list'))[0].community_id;
  const initial=await owner.request('community.ownership_status',{community_id});
  assert.equal(initial.can_transfer,true);
  await owner.request('network.start');
  let session=await owner.connectCommunity();
  const invite=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  await member.request('setup.inspect',{invite_uri:invite.invite_uri});await member.request('setup.confirm');
  let pending;
  await until(async()=>{pending=(await session.client.community.joins({kind:'list'})).rows[0];return !!pending;},'Owner receives join request');
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
    identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  await until(async()=>(await member.request('community.list')).some(row=>row.admission_state==='active'),'Member joins');
  await member.request('network.start');
  const member_community=(await member.request('community.list')).find(row=>row.admission_state==='active').community_id;
  const status=await owner.request('community.ownership_status',{community_id});
  const transfer={community_id,target_member_id:pending.identity_id,expected_owner_id:status.owner_id,
    expected_governance_revision:status.governance_revision,confirmation:'TRANSFER',confirmed_member_id:pending.identity_id};
  await assert.rejects(owner.request('community.transfer_ownership',{...transfer,authorization:'0'.repeat(64)}));
  const wrong=await owner.request('account.security_authorize',{passphrase,mfa_code:null,action:'password'});
  await assert.rejects(owner.request('community.transfer_ownership',{...transfer,authorization:wrong.authorization}));
  const memberGrant=await member.request('account.security_authorize',{passphrase,mfa_code:null,action:'transfer_ownership'});
  await assert.rejects(member.request('community.transfer_ownership',{...transfer,community_id:member_community,
    target_member_id:status.owner_id,confirmed_member_id:status.owner_id,authorization:memberGrant.authorization}));
  const authorize=()=>owner.request('account.security_authorize',{passphrase,mfa_code:null,action:'transfer_ownership'});
  let grant=await authorize();
  await assert.rejects(owner.request('community.transfer_ownership',{...transfer,confirmation:status.owner_id,authorization:grant.authorization}));
  assert.equal((await owner.request('community.ownership_status',{community_id})).owner_id,status.owner_id);
  grant=await authorize();
  await owner.request('community.transfer_ownership',{...transfer,authorization:grant.authorization});
  const changed=await owner.request('community.ownership_status',{community_id});
  assert.equal(changed.owner_id,pending.identity_id);assert.equal(changed.can_transfer,false);
  await assert.rejects(owner.request('community.transfer_ownership',{...transfer,authorization:grant.authorization}));
  await until(async()=>{const remote=await member.request('community.ownership_status',{community_id:member_community});
    return remote.owner_id===pending.identity_id && remote.can_transfer;},'New owner receives authority over the real network');
  const formerGrant=await authorize();
  await assert.rejects(owner.request('community.transfer_ownership',{...transfer,authorization:formerGrant.authorization}));
  const nextSession=await member.connectCommunity();
  const roles=await nextSession.client.permission.admin({kind:'list_roles'});
  assert.equal(roles.kind,'roles');
  const ownerRole=roles.rows.filter(role=>role.kind==='owner');assert.equal(ownerRole.length,1);
  const directory=await nextSession.client.permission.admin({kind:'list_members',filter:{search:'',role_id:null,state:'active'},cursor:null,limit:100});
  assert.equal(directory.kind,'members');
  const owners=directory.rows.filter(row=>row.assignments.some(assignment=>assignment.role_id===ownerRole[0].id));
  assert.deepEqual(owners.map(row=>row.id),[pending.identity_id],'The rendered member directory has exactly one owner');
  await owner.stop();await member.stop();
  owner=await open('owner',58943);member=await open('member',58942);
  for(const [host,username] of [[owner,'TransferOwner'],[member,'TransferMember']]) {
    await host.request('account.authenticate',{username,passphrase,mfa_code:null});
    const restoredCommunities=await host.request('community.list');
    t.diagnostic(`${username} restarted: ${JSON.stringify(restoredCommunities.map(row=>({state:row.admission_state,active:row.active})))}`);
    assert(restoredCommunities.some(row=>row.admission_state==='active'),`${username} community must reopen`);
    await host.request('core.handshake',await host.request('core.binding'));
    const receipt=await host.request('core.command',{correlation_id:'correlation_ownership-unlock',idempotency_key:'idempotency_ownership-unlock',command:{kind:'begin_unlock',args:{method:'operating_system'}}});
    await until(async()=>(await host.request('core.query',{correlation_id:'correlation_ownership-status',query:{kind:'operation_status',args:{operation_id:receipt.args.receipt.operation_id}}})).args.value.phase==='succeeded','Account unlocks after restart');
  }
  const restored=await member.request('community.ownership_status',{community_id:member_community});
  assert.equal(restored.owner_id,pending.identity_id);assert.equal(restored.can_transfer,true);
  assert.equal((await owner.request('community.ownership_status',{community_id})).can_transfer,false);
  const backGrant=await member.request('account.security_authorize',{passphrase,mfa_code:null,action:'transfer_ownership'});
  await member.request('community.transfer_ownership',{community_id:member_community,target_member_id:status.owner_id,
    expected_owner_id:restored.owner_id,expected_governance_revision:restored.governance_revision,
    authorization:backGrant.authorization,confirmation:'TRANSFER',confirmed_member_id:status.owner_id});
  assert.equal((await member.request('community.ownership_status',{community_id:member_community})).owner_id,status.owner_id);
  t.diagnostic('One owner in the real member directory; ownership survives both host restarts and the new owner can transfer it again.');
});
