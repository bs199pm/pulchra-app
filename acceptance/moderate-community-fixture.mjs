import assert from 'node:assert/strict';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

export async function populateModerateCommunity(t, owner, root, binary) {
  const id = (prefix, key) => `${prefix}_${key === undefined ? randomBytes(32).toString('hex') : createHash('sha256').update(`${root}:${prefix}:${key}`).digest('hex')}`;
  let peer;
  const services = [];
  onCleanup(t, async attempt => {
    await attempt(() => peer?.stop());
    for (const service of services) await attempt(() => cleanupCredentials(service));
  });
  const poll = async (read, ready, label) => {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      const value = await read();
      if (ready(value)) return value;
      await delay(100);
    }
    assert.fail(label);
  };
  await owner.request('network.start');
  let session = await owner.connectCommunity();
  const listPending = async () => {
    const rows = [];
    let cursor;
    do {
      const page = await session.client.community.joins({kind: 'list', ...(cursor ? {cursor} : {})});
      rows.push(...page.rows); cursor = page.next_cursor;
    } while (cursor);
    return {rows};
  };
  // Interrupted attempts may leave an uncommitted request; resume with a fresh peer.
  for (const row of (await listPending()).rows.filter(row => /^StartupMember\d+$/.test(row.username))) {
    await session.client.community.joins({kind: 'review', host_device: row.host_device, request_id: row.request_id,
      identity_id: row.identity_id, device_id: row.device_id, approve: false});
  }
  const initialMembers = await session.client.community.getMemberCount();
  assert.ok(initialMembers >= 1 && initialMembers <= 50);
  const invite = initialMembers < 50
    ? (await session.client.community.invites({kind: 'create', use_limit: 50 - initialMembers, approval_mode: 'approval_required'})).items.at(-1) : null;
  for (let member = initialMembers; member < 50; member++) {
    const started = performance.now();
    console.log(`Fixture: admitting member ${member + 1}/50`);
    const service = `pulchra-account-acceptance-${randomUUID()}`;
    services.push(service);
    peer = await startAccountHost({consent: true}, {dataRoot: path.join(root, `member-${member}-${randomUUID()}`),
      credentialService: service, listenerPort: 59000 + member, binary, signal: t.signal, log: (message, options) => { if (options?.level === 'error') console.error(`Fixture member ${member + 1}: ${message}`); }});
    await peer.request('account.enroll', {username: `StartupMember${member}`, passphrase: `Acceptance!7${randomBytes(24).toString('hex')}`,
      enable_mfa: false, enable_windows_hello: false, focus_pin: null});
    await peer.request('setup.inspect', {invite_uri: invite.invite_uri});
    await peer.request('setup.confirm');
    session = await owner.connectCommunity();
    const pending = (await poll(listPending,
      value => value.rows.some(row => row.username === `StartupMember${member}`), 'Join request missing')).rows.find(row => row.username === `StartupMember${member}`);
    const approvalStarted = performance.now();
    await session.client.community.joins({kind: 'review', host_device: pending.host_device, request_id: pending.request_id,
      identity_id: pending.identity_id, device_id: pending.device_id, approve: true});
    let admissionView = session;
    try {
      await poll(async () => {
        try {
          admissionView ??= await owner.connectCommunity();
          return await admissionView.client.community.getMemberCount();
        } catch (error) {
          admissionView?.stop(); admissionView = undefined;
          if (error.error?.display_code === 'resource_unavailable'
              || [401, 403, 503].includes(error.status)) return null;
          throw error;
        }
      }, count => count === member + 1, 'Owner did not commit the admission');
    } finally { admissionView?.stop(); }
    await poll(() => peer.request('setup.poll'), value => value.phase === 'complete',
      `Member ${member + 1} did not receive and acknowledge its admission`);
    console.log(`Fixture: member ${member + 1} admitted; approval to completion ${Math.round(performance.now() - approvalStarted)} ms; total ${Math.round(performance.now() - started)} ms`);
    await peer.stop(); peer = undefined;
    await cleanupCredentials(service);
    services.splice(services.indexOf(service), 1);
    if (member % 10 === 0) console.log(`Fixture: ${member + 1}/50 real members admitted`);
  }
  session = await owner.connectCommunity();
  assert.equal(await session.client.community.getMemberCount(), 50);
  const call = async (method, value) => (await session.client.message[method]({contract: 'app-api/0.5',
    message: {kind: `${method}_request`, args: {value}}})).message.args.value;
  const command = async command => assert.equal((await call('command', {command})).kind, 'committed');
  const groups = (await call('query', {query: {kind: 'channel_groups', args: {page: {cursor: null, limit: 100}}}})).args.value.rows.map(row => row.channel_group_id);
  for (let n = groups.length; n < 12; n++) {
    const group = id('channel_group05'); groups.push(group);
    await command({kind: 'create_channel_group', args: {operation_id: id('op05'), channel_group_id: group, name: `Category ${n}`, description: ''}});
  }
  const channels = (await call('query', {query: {kind: 'channels', args: {page: {cursor: null, limit: 100}}}})).args.value.rows.map(row => row.channel_id);
  for (let n = channels.length; n < 100; n++) {
    const channel = id('channel05'); channels.push(channel);
    await command({kind: 'create_channel', args: {operation_id: id('op05'), channel_id: channel,
      channel_group_id: groups[n % groups.length], name: `Board ${n}`, description: '', nsfw: false, minimum_role: 'member'}});
  }
  const page = {cursor: null, limit: 100};
  const catalog = await call('query', {query: {kind: 'channels', args: {page}}});
  assert.equal(catalog.args.value.rows.length, 100);
  assert.equal(catalog.args.value.next_cursor, null);
  const categories = await call('query', {query: {kind: 'channel_groups', args: {page}}});
  assert.equal(categories.args.value.rows.length, 12);
  channels.sort();
  for (let n = 0; n < 1000; n++) {
    await command({kind: 'create_post', args: {operation_id: id('op05', n), post_id: id('post05', n), channel_id: channels[n % channels.length],
      reply_to_post_id: null, body: `Persisted startup message ${n}`, content_warning: null, attachments: [], mention_profile_ids: []}});
    if ((n + 1) % 250 === 0) console.log(`Fixture: ${n + 1}/1000 messages stored`);
  }
  console.log('Fixture ready: 100 channels, 12 categories, 50 real members, 1000 messages; other members offline');
}
