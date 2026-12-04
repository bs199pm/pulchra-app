import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';

test('owner sidebar remains available after kicking a member', {timeout: 60000}, async t => {
  const root = await testDirectory(t, 'member-sidebar-');
  const hosts = [], services = [];
  const accounts = new Map();
  onCleanup(t, async attempt => {
    for (const host of hosts.toReversed()) await attempt(() => host.stop());
    for (const service of services) await attempt(() => cleanupCredentials(service));
  });
  const open = async (name, port) => {
    const existing = accounts.get(name);
    const credentials = existing ?? {credentialService: `pulchra-account-acceptance-${randomUUID()}`,
      passphrase: `Acceptance!7${randomUUID()}`};
    const {credentialService, passphrase} = credentials;
    if (!existing) services.push(credentialService);
    const host = await startAccountHost({consent: true}, {dataRoot: path.join(root, name),
      credentialService, listenerPort: port, binary: process.env.PULCHRA_TEST_HOST, signal: t.signal});
    hosts.push(host);
    if (existing) await host.request('account.authenticate', {username: name, passphrase, mfa_code: null});
    else {
      await host.request('account.enroll', {username: name, passphrase,
        enable_mfa: false, enable_windows_hello: false, focus_pin: null});
      accounts.set(name, credentials);
    }
    return host;
  };
  const until = async (read, ready, label) => {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const value = await read();
      if (ready(value)) return value;
      await delay(100, undefined, {signal: t.signal});
    }
    assert.fail(label);
  };
  const owner = await open('ModerationOwner', 59012);
  await owner.request('community.create', {display_name: 'Member moderation acceptance'});
  await owner.request('network.start');
  const session = await owner.connectCommunity();
  const member = await open('ModerationMember', 59013);
  const join = async () => {
    const existing = new Set((await session.client.community.invites({kind: 'list'})).items.map(i => i.invite_id));
    const invite = (await session.client.community.invites({kind: 'create', use_limit: 1, approval_mode: 'approval_required'}))
      .items.find(i => !existing.has(i.invite_id));
    assert(invite);
    await member.request('setup.inspect', {invite_uri: invite.invite_uri});
    await member.request('setup.confirm');
    const request = await until(async () => (await session.client.community.joins({kind: 'list'})).rows
      .find(row => row.username === 'ModerationMember' && row.decision == null), Boolean, 'Fresh join request did not arrive');
    await session.client.community.joins({kind: 'review', host_device: request.host_device, request_id: request.request_id,
      identity_id: request.identity_id, device_id: request.device_id, approve: true});
    await until(() => member.request('setup.poll'), value => value.phase === 'complete', 'Join did not complete');
    await member.request('network.start');
    await session.renewCredential();
    return member.connectCommunity();
  };
  const peer = await join();
  const memberId = peer.client.authorId;
  const channelId = (await session.client.channel.list()).channels[0]?.id;
  assert(channelId, 'A real channel is required to test posting authorization');
  await until(() => peer.client.channel.list(), value => value.channels.some(channel => channel.id === channelId), 'Channel did not replicate');
  await peer.client.message.send('posting works before moderation', {channelId});
  const directory = () => session.client.permission.admin({kind: 'list_members',
    filter: {search: memberId, role_id: null, state: null}, cursor: null, limit: 50});
  const act = async (action, block_ip = false) => {
    const page = await directory();
    const result = await session.client.permission.admin({kind: 'moderate_member',
      operation_id: randomBytes(32).toString('hex'), expected_policy_revision: page.policy_revision,
      member_id: memberId, action, block_ip, reason: 'Acceptance test'});
    assert.equal(result.kind, 'saved', `${action} must be enforced by the native host`);
  };
  await session.client.channel.sidebar({channel_ids:['channel05_' + channelId]});
  await act('kick');
  const deadline = setTimeout(() => session.stop(), 5000);
  try {
    await session.client.channel.sidebar({channel_ids:['channel05_' + channelId]});
  } finally {
    clearTimeout(deadline);
  }
  console.log('Owner sidebar works after kick');
  await until(directory, page => page.rows.some(row => row.id === memberId && row.state === 'removed'), 'Kick did not remove member');
  await until(async () => { try { return !(await peer.client.channel.list()).channels.some(c => c.id === channelId); } catch (error) { if (error.status === 403) return true; throw error; } }, Boolean, 'Removed client did not receive its signed removal');
  await assert.rejects(() => peer.client.message.send('must not send after kick', {channelId}));
  await session.client.message.send('owner can still post after kick', {channelId});
  const before = await session.client.message.list({channelId});
  assert(before.messages.length > 0, 'Owner can load history after a kick');
  await owner.stop();
  const reopened = await open('ModerationOwner', 59012);
  await reopened.request('core.handshake', SDK_BINDING);
  await reopened.request('core.command', {correlation_id: 'correlation_member-sidebar-unlock',
    idempotency_key: 'idempotency_member-sidebar-unlock',
    command: {kind: 'begin_unlock', args: {method: 'operating_system'}}});
  await reopened.request('network.start');
  const restored = await reopened.connectCommunity();
  const restoreDeadline = setTimeout(() => restored.stop(), 5000);
  try {
    await restored.client.channel.sidebar({channel_ids: ['channel05_' + channelId]});
    const after = await restored.client.message.list({channelId});
    assert.deepEqual(after.messages.map(message => message.id), before.messages.map(message => message.id));
  } finally {
    clearTimeout(restoreDeadline);
  }
  t.diagnostic('Owner sidebar, posting and history work after a kick and reopening; removed member remains denied.');
});


