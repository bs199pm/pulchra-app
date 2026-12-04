import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('kick removes access and permits a fresh join; unban permits fresh admission', {timeout: 300000}, async t => {
  const root = await testDirectory(t, 'member-moderation-');
  const hosts = [], services = [];
  onCleanup(t, async attempt => {
    for (const host of hosts.toReversed()) await attempt(() => host.stop());
    for (const service of services) await attempt(() => cleanupCredentials(service));
  });
  const open = async (name, port) => {
    const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
    services.push(credentialService);
    const host = await startAccountHost({consent: true}, {dataRoot: path.join(root, name),
      credentialService, listenerPort: port, binary: process.env.PULCHRA_TEST_HOST, signal: t.signal});
    hosts.push(host);
    await host.request('account.enroll', {username: name, passphrase: `Acceptance!7${randomUUID()}`,
      enable_mfa: false, enable_windows_hello: false, focus_pin: null});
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
  const owner = await open('ModerationOwner', 58962);
  await owner.request('community.create', {display_name: 'Member moderation acceptance'});
  await owner.request('network.start');
  const session = await owner.connectCommunity();
  const member = await open('ModerationMember', 58963);
  let joined = false;
  const join = async (banned = false) => {
    if (joined) await member.request('community.add');
    joined = true;
    const existing = new Set((await session.client.community.invites({kind: 'list'})).items.map(i => i.invite_id));
    const invite = (await session.client.community.invites({kind: 'create', use_limit: 1, approval_mode: 'approval_required'}))
      .items.find(i => !existing.has(i.invite_id));
    assert(invite);
    await member.request('setup.inspect', {invite_uri: invite.invite_uri});
    await member.request('setup.confirm');
    if (banned) {
      await until(async () => {
        try { const state = await member.request('setup.poll'); assert.notEqual(state.phase,'complete'); return false; }
        catch (error) { assert.match(String(error),/unauthorized/i); return true; }
      }, Boolean, 'Banned account did not receive its admission rejection');
      return null;
    }
    const request = await until(async () => (await session.client.community.joins({kind: 'list'})).rows
      .find(row => row.username === 'ModerationMember' && row.decision == null), Boolean, 'Fresh join request did not arrive');
    await session.client.community.joins({kind: 'review', host_device: request.host_device, request_id: request.request_id,
      identity_id: request.identity_id, device_id: request.device_id, approve: true});
    await until(() => member.request('setup.poll'), value => value.phase === 'complete', 'Join did not complete');
    await member.request('network.start');
    await session.renewCredential();
    return member.connectCommunity();
  };
  let peer = await join();
  let memberId = peer.client.authorId;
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
  await act('kick');
  await until(directory, page => page.rows.some(row => row.id === memberId && row.state === 'removed'), 'Kick did not remove member');
  await until(async () => { try { return !(await peer.client.channel.list()).channels.some(c => c.id === channelId); } catch (error) { if (error.status === 403) return true; throw error; } }, Boolean, 'Removed client did not receive its signed removal');
  await assert.rejects(() => peer.client.message.send('must not send after kick', {channelId}));
  peer = await join();
  assert.notEqual(peer.client.authorId, memberId, 'Fresh admission creates a new community identity');
  memberId = peer.client.authorId;
  await act('ban');
  await until(async () => { try { return !(await peer.client.channel.list()).channels.some(c => c.id === channelId); } catch (error) { if (error.status === 403) return true; throw error; } }, Boolean, 'Banned client did not receive its signed removal');
  await assert.rejects(() => peer.client.message.send('must not send after ban', {channelId}));
  await join(true);
  await act('unban');
  assert((await directory()).rows.find(row => row.id === memberId)?.state === 'removed');
  peer = await join();
  assert.notEqual(peer.client.authorId, memberId, 'Unban permits fresh admission');
  memberId = peer.client.authorId;
  await until(directory, page => page.rows.some(row => row.id === memberId && row.can_block_ip), 'No authenticated direct IP observation');
  const existing = new Set((await session.client.community.invites({kind:'list'})).items.map(i=>i.invite_id));
  const invite = (await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.find(i=>!existing.has(i.invite_id));
  await act('ban', true);
  const stranger = await open('DifferentAccount',58964);
  await assert.rejects(() => stranger.request('setup.inspect',{invite_uri:invite.invite_uri}), 'IP ban must block a different account on the same direct address');
  await act('unban');
  const preview = await stranger.request('setup.inspect',{invite_uri:invite.invite_uri});
  assert.equal(preview.phase,'invite_preview','Unban must remove the IP rule');
  await stranger.request('setup.cancel');
});
