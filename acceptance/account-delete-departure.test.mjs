import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir, readFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('deleted account retries its signed departure after restart while the community was offline', {timeout:150000}, async t => {
  const root=await testDirectory(t,'account-delete-departure-');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  const passphrase=`Departure acceptance!7${randomUUID()}`;
  let owner, member;
  onCleanup(t,async attempt=>{
    await attempt(()=>member?.stop()); await attempt(()=>owner?.stop());
    await attempt(()=>cleanupCredentials(service)); await attempt(()=>cleanupCredentials(service+'-peer'));
  });
  const open=(name,port)=>startAccountHost({consent:true},{dataRoot:path.join(root,name),
    credentialService:service+(name==='owner'?'-peer':''),listenerPort:port,
    binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal,log:()=>{}});
  const until=async(fn,message)=>{
    for(let i=0;i<240;i++){if(await fn())return;await delay(250,undefined,{signal:t.signal});}
    assert.fail(message);
  };
  owner=await open('owner',58933); member=await open('member',58932);
  for(const [host,username] of [[owner,'DepartureOwner'],[member,'DepartureMember']])
    await host.request('account.enroll',{username,passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await owner.request('community.create',{display_name:'Departure community'});
  await owner.request('network.start');
  let session=await owner.connectCommunity();
  const invite=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  await member.request('setup.inspect',{invite_uri:invite.invite_uri}); await member.request('setup.confirm');
  let pending;
  await until(async()=>{pending=(await session.client.community.joins({kind:'list'})).rows[0];return !!pending;},'Owner receives admission request');
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
    identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  await until(async()=>(await member.request('community.list')).some(row=>row.admission_state==='active'),'Membership installs');
  await member.request('network.start');
  session=await owner.connectCommunity();
  await until(async()=>await session.client.community.getMemberCount()===2,'Both members are active');
  // Allow the established peers to exchange their public delivery routes.
  await delay(1500,undefined,{signal:t.signal});
  await owner.stop(); owner=null;
  const permit=await member.request('account.security_authorize',{passphrase,mfa_code:null,action:'delete_account'});
  assert.deepEqual(await member.request('account.delete',{authorization:permit.authorization}),{kind:'deleted'});
  const nativeRoot=path.join(root,'member','native','Pulchra');
  const outbox=path.join(nativeRoot,'departure-outbox');
  const notices=(await readdir(outbox)).filter(name=>name.endsWith('.json'));
  assert.equal(notices.length,1,'Only the minimal signed departure is retained for the offline peer');
  t.diagnostic('Deleted account while its community was offline; one minimal notice was retained.');
  const notice=JSON.parse(await readFile(path.join(outbox,notices[0]),'utf8'));
  assert.equal(notice.expires_at_unix_ms-notice.created_at_unix_ms,7*24*60*60*1000);
  assert.deepEqual(Object.keys(notice).sort(),['bytes','created_at_unix_ms','expires_at_unix_ms','id','network','routes','version']);
  assert(!(await readdir(path.join(nativeRoot,'communities'))).some(name=>name===notices[0].slice(0,-5)), 'Deleted community database is gone');
  await member.stop(); member=await open('member',58932);
  assert.equal((await member.request('account.status')).kind,'enrollment_required');
  await assert.rejects(member.request('account.authenticate',{username:'DepartureMember',passphrase,mfa_code:null}));
  owner=await open('owner',58933);
  await owner.request('account.authenticate',{username:'DepartureOwner',passphrase,mfa_code:null});
  await owner.request('core.handshake',await owner.request('core.binding'));
  const unlock=await owner.request('core.command',{correlation_id:'correlation_departure-unlock',idempotency_key:'idempotency_departure-unlock',
    command:{kind:'begin_unlock',args:{method:'operating_system'}}});
  await until(async()=>(await owner.request('core.query',{correlation_id:'correlation_departure-status',
    query:{kind:'operation_status',args:{operation_id:unlock.args.receipt.operation_id}}})).args.value.phase==='succeeded','Receiving account unlocks');
  t.diagnostic('Receiving account unlocked after restart; starting its community network.');
  await owner.request('network.start'); session=await owner.connectCommunity();
  await until(async()=>await session.client.community.getMemberCount()===1,'Restarted outbox tells the community that the deleted account left');
  await until(async()=>(await readdir(outbox)).length===0,'Acknowledged departure is removed');
  t.diagnostic('Account keys and community database were deleted while offline; the restarted host delivered the departure without signing in.');
});
