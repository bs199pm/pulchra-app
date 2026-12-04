import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomBytes, randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {startHost, HostApiError, newOperationId} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('bots do not inflate anonymous thresholds; one and two humans can post', {timeout:300000}, async t => {
  const root = await testDirectory(t, 'anonymous-small-');
  const lifetime = new AbortController();
  const signal = AbortSignal.any([t.signal, lifetime.signal]);
  const sessions = new Set(), starts = new Set();
  const accounts = ['owner', 'bot1', 'bot2', 'peer', 'third'].map((name, i) => ({
    authentication: {kind:name.startsWith('bot') ? 'bot' : 'user', username:`Small${name}`, passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`},
    dataRoot:path.join(root,name), listenerPort:58920+i*10,
    credentialService:`pulchra-account-acceptance-${randomUUID()}`,
  }));
  t.diagnostic(`Disposable credentials: ${accounts.map(a=>a.credentialService).join(', ')}`);
  onCleanup(t, async attempt => {
    lifetime.abort();
    await Promise.allSettled([...starts]);
    for (const session of sessions) await attempt(() => session.stop());
    for (const account of accounts) await attempt(() => cleanupCredentials(account.credentialService));
  });
  async function open(i, launch, onPending) {
    const account=accounts[i];
    const pending=startHost({authentication:account.authentication,consent:true,community_access:true,...launch},
      {...account,signal,onPending,binary:process.env.PULCHRA_TEST_HOST});
    starts.add(pending);
    try {const session=await pending; sessions.add(session);return session;}
    finally {starts.delete(pending);}
  }
  async function until(label, read, accept, timeout=30000) {
    const deadline=Date.now()+timeout;
    for (;;) {
      const value=await read();
      if (accept(value)) return value;
      assert.ok(Date.now()<deadline, `${label}: ${JSON.stringify(value)}`);
      await delay(200,undefined,{signal});
    }
  }
  const owner=await open(0,{create_community:{display_name:'Small anonymous acceptance',visibility:'private'}});
  const {channels}=await owner.client.channel.listCommunity();
  const channel_id=`channel05_${(channels[0].id ?? channels[0].channel_id).replace(/^channel05_/, '')}`;
  async function command(session, body) {
    const response=await session.client.channel.anonymousBoard({channel_id,...body});
    assert.equal(response.error,undefined,JSON.stringify(response));
    return response.value;
  }
  const status=session=>command(session,{kind:'status'});
  await command(owner,{kind:'enable'});
  await until('one-member ready',()=>status(owner),s=>s.can_post && s.route_ready);
  const first=await command(owner,{kind:'create',operation_id:randomBytes(32).toString('hex'),text:'One member delivered',reply_to:null});
  await until('one-member admitted',()=>status(owner),s=>s.posts.some(p=>p.id===first.queued && !p.pending));
  t.diagnostic('One-member post admitted through the real host.');

  async function admit(i) {
    const username=accounts[i].authentication.username;
    const before=await owner.client.community.invites({kind:'list'});
    const invites=await owner.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'});
    const invite=invites.items.find(item=>!before.items.some(old=>old.invite_id===item.invite_id));
    assert.ok(invite);
    const pending=Promise.withResolvers();
    const joining=open(i,{invite_uri:invite.invite_uri,profile:{displayName:username},
      ...(accounts[i].authentication.kind==='bot' ? {requested_permissions:'3'} : {})},pending.resolve);
    joining.catch(pending.reject);
    await pending.promise;
    const joins=await until('join reached owner',()=>owner.client.community.joins({kind:'list'}),p=>p.rows.some(r=>r.username===username));
    const row=joins.rows.find(r=>r.username===username);
    try {await owner.client.community.joins({kind:'review',host_device:row.host_device,request_id:row.request_id,identity_id:row.identity_id,device_id:row.device_id,approve:true});}
    catch(error) {if (!(error instanceof HostApiError) || ![409,503].includes(error.status)) throw error;}
    if (i===1) {
    await until('owner credential replaced',async()=>{
      try {await owner.client.getSession();return false;}
      catch(error) {if (error instanceof HostApiError && error.status===401) return true;throw error;}
    },Boolean);
    await owner.renewCredential();
    }
    return await joining;
  }
  for (const i of [1,2]) {
    await admit(i);
    await until('one human plus bots stays direct',()=>status(owner),s=>s.small_community && s.can_post && s.route_ready);
  }
  const withBots=await command(owner,{kind:'create',operation_id:randomBytes(32).toString('hex'),text:'One human plus two bots',reply_to:null});
  await until('bots do not block delivery',()=>status(owner),s=>s.posts.some(p=>p.id===withBots.queued && !p.pending));
  t.diagnostic('One human plus two real bot accounts delivered a post with the warning flag set.');
  const peer=await admit(3);
  if (!await peer.client.permission.can('send', {channelId:channel_id.replace(/^channel05_/, '')})) {
  const roles=await owner.client.permission.admin({kind:'list_roles'});
  const roleId=newOperationId();
  await owner.client.permission.admin({kind:'create_role',operation_id:newOperationId(),expected_policy_revision:roles.policy_revision,placement:null,
    role:{id:roleId,kind:'custom',name:'Writer',description:'',color:null,icon_image:null,position:0,permissions:'3',mentionable:false,display_separately:false,revision:'1'}});
  const current=await owner.client.permission.admin({kind:'list_roles'});
  await owner.client.permission.admin({kind:'assign_role',operation_id:newOperationId(),expected_policy_revision:current.policy_revision,role_id:roleId,member_id:peer.client.authorId,expected_role_revision:'1'});
  await until('writer permission received',()=>peer.client.permission.can('send', {channelId:channel_id.replace(/^channel05_/, '')}),Boolean);
  }
  try {
    await until('second member ready with history',()=>status(peer),s=>s.small_community && s.can_post && s.route_ready
      && s.posts.some(p=>p.id===first.queued && !p.pending),90000);
  } catch (error) {
    t.diagnostic(`Coordinator state: ${JSON.stringify(await status(owner))}`);
    throw error;
  }
  const create={channel_id,kind:'create',operation_id:randomBytes(32).toString('hex'),text:'Two members delivered',reply_to:first.queued};
  const secondResponse=await until('second member queues after authorization converges', async()=>{
    const response=await peer.client.channel.anonymousBoard(create);
    if (response.error) {
      assert.equal(response.error,'anonymous channel authority unavailable or stale');
      t.diagnostic(`Send authorization: ${JSON.stringify(await status(peer))}`);
    }
    return response;
  },r=>r.value?.queued);
  const second=secondResponse.value;
  for (const session of [owner,peer]) {
    await until('two-member delivered on both peers',()=>status(session),s=>s.posts.some(p=>p.id===second.queued && p.text==='Two members delivered' && !p.pending));
  }
  await command(peer,{kind:'revise',post_id:second.queued,text:'Two members edited'});
  for (const session of [owner,peer]) {
    await until('edit delivered on both peers',()=>status(session),s=>s.posts.some(p=>p.id===second.queued && p.text==='Two members edited' && !p.pending));
  }
  t.diagnostic('Two humans plus two bots: post, reply, and edit delivered to both human hosts.');
  await admit(4);
  await until('third human ends direct delivery',()=>status(owner),s=>s.small_community===false);
  t.diagnostic('Three humans restore the relay-only threshold.');
});
