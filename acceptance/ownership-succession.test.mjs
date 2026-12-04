import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import path from 'node:path';
import {readdir, readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('offline owner departure retains a seven-day handoff and selects the earliest current human role holder after restart', {timeout:240000}, async t => {
  const root = await testDirectory(t, 'ownership-succession-');
  const hosts = [], services = [];
  const passphrase = 'Succession acceptance!7' + randomUUID();
  onCleanup(t, async attempt => {
    for (const host of hosts.toReversed()) await attempt(() => host.stop());
    for (const service of services) await attempt(() => cleanupCredentials(service));
  });
  const open = async (name, port, existing) => {
    const options = existing ?? {dataRoot:path.join(root,name), credentialService:'pulchra-account-acceptance-' + randomUUID(),
      listenerPort:port, binary:process.env.PULCHRA_ACCEPTANCE_HOST, signal:t.signal};
    if (!existing) services.push(options.credentialService);
    const host = await startAccountHost({consent:true}, options); hosts.push(host);
    if (!existing) await host.request('account.enroll', {username:name, passphrase, enable_mfa:false, enable_windows_hello:false, focus_pin:null});
    return {host, options};
  };
  const until = async (read, accept, label) => {
    let value;
    for (let n=0;n<240;n++) { value=await read(); if (accept(value)) return value; await delay(250,undefined,{signal:t.signal}); }
    assert.fail(`${label}: ${JSON.stringify(value)}`);
  };
  const owner = await open('SuccessionOwner',58951);
  await owner.host.request('community.create', {display_name:'Automatic succession'});
  await owner.host.request('network.start');
  const session = await owner.host.connectCommunity();
  const community_id = (await owner.host.request('community.list'))[0].community_id;
  const join = async (name,port) => {
    const previous = new Set((await session.client.community.invites({kind:'list'})).items.map(row=>row.invite_id));
    const invite = (await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.find(row=>!previous.has(row.invite_id));
    const peer = await open(name,port);
    await peer.host.request('setup.inspect',{invite_uri:invite.invite_uri}); await peer.host.request('setup.confirm');
    const pending = await until(async () => (await session.client.community.joins({kind:'list'})).rows.find(row=>row.username===name),Boolean,'Join request');
    await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
      identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
    await until(()=>peer.host.request('community.list'),value=>value.some(row=>row.admission_state==='active'),'Admission');
    await peer.host.request('network.start');
    peer.session = await peer.host.connectCommunity();
    peer.community = (await peer.host.request('community.list')).find(row=>row.admission_state==='active').community_id;
    await session.renewCredential();
    return peer;
  };
  const olderMember = await join('JoinedFirst',58952);
  const successor = await join('RoleFirst',58953);
  const role = randomBytes(32).toString('hex');
  let roles = await session.client.permission.admin({kind:'list_roles'});
  const mutate = async operation => {
    roles = await session.client.permission.admin({...operation,operation_id:randomBytes(32).toString('hex'),expected_policy_revision:roles.policy_revision});
    assert.equal(roles.kind,'saved',JSON.stringify(roles));
  };
  await mutate({kind:'create_role',role:{id:role,kind:'custom',name:'Successor',description:'',color:null,permissions:'0',mentionable:false,display_separately:false,revision:'1'}});
  await mutate({kind:'assign_role',role_id:role,member_id:successor.session.client.authorId,expected_role_revision:'1'});
  await mutate({kind:'assign_role',role_id:role,member_id:olderMember.session.client.authorId,expected_role_revision:'1'});
  console.log('Both candidates hold the same highest role; the later-joined member received it first.');
  const successorId = successor.session.client.authorId;
  await successor.host.stop();
  await olderMember.host.stop();
  try { await owner.host.request('community.leave',{community_id}); }
  catch (error) {
    // Existing Windows cleanup can defer deletion after the signed departure.
    assert.equal((await owner.host.request('profile.state')).state,'missing',String(error));
  }
  const nativeRoot=path.join(owner.options.dataRoot,'native','Pulchra');
  const outbox=path.join(nativeRoot,'departure-outbox');
  const files=(await readdir(outbox)).filter(name=>name.endsWith('.json'));
  assert.equal(files.length,1);
  const notice=JSON.parse(await readFile(path.join(outbox,files[0]),'utf8'));
  assert.equal(notice.expires_at_unix_ms-notice.created_at_unix_ms,7*24*60*60*1000);
  assert.ok(notice.ownership.length>0,'Signed ownership transfer is retained');
  assert.deepEqual(Object.keys(notice).sort(),['bytes','created_at_unix_ms','expires_at_unix_ms','id','network','ownership','routes','version']);
  await owner.host.stop();
  await open('SuccessionOwner',58951,owner.options);
  assert(!(await readdir(path.join(nativeRoot,'communities'))).includes(community_id),'Community data is removed after cleanup restart');
  assert.equal(JSON.parse(await readFile(path.join(outbox,files[0]),'utf8')).expires_at_unix_ms,notice.expires_at_unix_ms);
  // The other member stays offline for the entire handoff. Neither departure
  // nor acknowledgment requires every member's participation or agreement.
  successor.host=(await open('RoleFirst',58953,successor.options)).host;
  await successor.host.request('account.authenticate',{username:'RoleFirst',passphrase,mfa_code:null});
  await successor.host.request('session.resume',{mode:'authenticated',pin:null});
  await successor.host.request('network.start');
  console.log('Owner left offline; restarted outbox is delivering without signing in.');
  await until(()=>successor.host.request('community.ownership_status',{community_id:successor.community}),
    value=>value.owner_id===successorId && value.can_transfer,'Automatic ownership transfer');
  await until(()=>readdir(outbox),value=>value.length===0,'Acknowledged handoff is removed');
  await successor.host.stop();
  const restored = await open('RoleFirst',58953,successor.options);
  await restored.host.request('account.authenticate',{username:'RoleFirst',passphrase,mfa_code:null});
  await restored.host.request('session.resume',{mode:'authenticated',pin:null});
  const status = await restored.host.request('community.ownership_status',{community_id:successor.community});
  assert.equal(status.owner_id,successorId); assert.equal(status.can_transfer,true);
});
