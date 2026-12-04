import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomBytes, randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('a departed member disappears from the directory and committed capacity, including after restart', {timeout: 180000}, async t => {
  const root = await testDirectory(t, 'community-departure-');
  const namespace = `pulchra-account-acceptance-${randomUUID()}`;
  const secret = `Departure!7${randomBytes(20).toString('hex')}`;
  let owner, peer;
  onCleanup(t, async attempt => {
    await attempt(() => peer?.stop());
    await attempt(() => owner?.stop());
    await attempt(() => cleanupCredentials(namespace));
    await attempt(() => cleanupCredentials(namespace + '-peer'));
  });
  const options = {dataRoot: path.join(root, 'owner'), credentialService: namespace,
    listenerPort: 58875, binary: process.env.PULCHRA_TEST_HOST, signal: t.signal};
  const poll = async (read, accepts, label) => {
    const deadline = Date.now() + 45000;
    let value;
    do { value = await read(); if (accepts(value)) return value; await delay(250); } while (Date.now() < deadline);
    assert.fail(`${label}: ${JSON.stringify(value)}`);
  };
  const enroll = (host, username) => host.request('account.enroll', {username, passphrase: secret,
    enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  const social = async (host, method, route, body = null) => {
    const result = await host.request('social.request', {contract:'pulchra-social/1',
      operation_id:randomUUID(), method, path:route, query:{}, body});
    assert.equal(result.status, 200, JSON.stringify(result));
    return result.body;
  };
  owner = await startAccountHost({consent: true}, options);
  await enroll(owner, 'DepartureOwner');
  await owner.request('community.create', {display_name: 'Departure accounting'});
  await owner.request('network.start');
  let session = await owner.connectCommunity();
  const community = (await owner.request('community.list'))[0];
  const members = () => session.client.permission.admin({kind: 'list_members',
    filter: {search: '', role_id: null, state: null}, cursor: null, limit: 100});
  const administer = async (connection, id, operation) => (await connection.client.permission.administration({
    contract: 'app-api/0.5', message: {kind: 'administration_request', value: {community_id: id, operation}},
  })).message.value;
  const capacity = () => administer(session, community.community_id, {kind: 'committed_capacity'});
  await social(owner, 'GET', '/users/me/storage');
  const baseline = await poll(capacity, value => Number(value.bytes) > 0, 'Owner capacity published');
  assert.equal(baseline.kind, 'committed_capacity');
  const originalMembers = await members();
  assert.equal(originalMembers.kind, 'members');
  const invite = (await session.client.community.invites({kind: 'create', use_limit: 1, approval_mode: 'approval_required'})).items[0];
  peer = await startAccountHost({consent: true}, {...options, dataRoot: path.join(root, 'peer'),
    credentialService: namespace + '-peer', listenerPort: 58876});
  await enroll(peer, 'DepartingMember');
  await peer.request('setup.inspect', {invite_uri: invite.invite_uri});
  await peer.request('setup.confirm');
  const join = await poll(async () => (await session.client.community.joins({kind: 'list'})).rows[0], Boolean, 'Join request');
  await session.client.community.joins({kind: 'review', host_device: join.host_device, request_id: join.request_id,
    identity_id: join.identity_id, device_id: join.device_id, approve: true});
  await poll(() => peer.request('setup.poll'), value => value.phase === 'complete', 'Admission');
  await peer.request('network.start');
  const peerCommunity = (await poll(() => peer.request('community.list'), rows => rows.some(row => row.admission_state === 'active'), 'Initial sync'))[0];
  await peer.connectCommunity();
  await session.renewCredential();
  console.log('Both members admitted; measuring contribution');
  const storage = await social(peer, 'GET', '/users/me/storage');
  const budget = storage.communities.find(row => row.id === peerCommunity.community_id);
  const offered = 750_000_000;
  await social(peer, 'PUT', '/users/me/storage/community', {communityId:peerCommunity.community_id,
    operationId:randomBytes(32).toString('hex'), expectedRevision:budget.offerRevision, bytes:offered});
  await poll(capacity, value => Number(value.bytes) === Number(baseline.bytes) + offered, 'Peer capacity received');
  await poll(members, value => value.total_matches === originalMembers.total_matches + 1, 'Member admitted');
  console.log('Contribution and member visible; leaving community');
  try { await peer.request('community.leave', {community_id: peerCommunity.community_id}); }
  catch (error) {
    // Windows may defer filesystem cleanup; the signed departure must still count.
    assert.equal((await peer.request('profile.state')).state, 'missing', String(error));
  }
  await poll(() => session.client.community.realtimeSnapshot(), rows => !rows.some(row => row.identity_id === join.identity_id && !row.departed), 'Departure received');
  const verify = async () => {
    const rows = await members();
    assert.equal(rows.total_matches, originalMembers.total_matches);
    assert.ok(rows.rows.every(row => row.id !== join.identity_id), 'No former-member placeholder');
    assert.equal((await capacity()).bytes, baseline.bytes, 'Former capacity is excluded');
  };
  await verify();
  console.log('Departed member and capacity removed; checking restart');
  await owner.stop();
  owner = await startAccountHost({consent: true}, options);
  await owner.request('account.authenticate', {username: 'DepartureOwner', passphrase: secret, mfa_code: null});
  await owner.request('core.handshake', await owner.request('core.binding'));
  const unlock = await owner.request('core.command', {correlation_id: 'correlation_departure-unlock',
    idempotency_key: 'idempotency_departure-unlock', command: {kind: 'begin_unlock', args: {method: 'operating_system'}}});
  await poll(() => owner.request('core.query', {correlation_id: 'correlation_departure-status',
    query: {kind: 'operation_status', args: {operation_id: unlock.args.receipt.operation_id}}}),
  value => value.args.value.phase === 'succeeded', 'Account unlock');
  session = await owner.connectCommunity();
  await verify();
});
