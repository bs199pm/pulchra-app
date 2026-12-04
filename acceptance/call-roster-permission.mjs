import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomBytes, randomUUID} from 'node:crypto';
import {createServer, request} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Run with Angular served on 4200 and the matching local SDK/host installed.
test('roster-only members see a real call without joining and lose access on revocation', {timeout: 150000}, async t => {
  const root = await testDirectory(t, 'call-roster-');
  const service = 'pulchra-account-acceptance-' + randomUUID();
  const hosts = [];
  let bridge, proxy, browser, page;
  onCleanup(t, async attempt => {
    if (!t.passed && page) await attempt(async () => t.diagnostic((await page.locator('body').innerText()).slice(0, 6000)));
    await attempt(() => browser?.close());
    await attempt(() => proxy?.closeAllConnections());
    if (proxy?.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    for (const host of hosts) await attempt(() => host.stop());
    for (const suffix of ['', '-peer']) await attempt(() => cleanupCredentials(service + suffix));
  });
  const enroll = async (username, suffix, listenerPort) => {
    const host = await startAccountHost({consent: true}, {dataRoot: path.join(root, username),
      credentialService: service + suffix, listenerPort, binary: process.env.PULCHRA_TEST_HOST, signal: t.signal});
    hosts.push(host);
    await host.request('account.enroll', {username, passphrase: 'Acceptance!7' + randomBytes(24).toString('hex'),
      enable_mfa: false, enable_windows_hello: false, focus_pin: null});
    return host;
  };
  const poll = async (read, ready, label) => {
    const deadline = Date.now() + 30000;
    do { const value = await read(); if (ready(value)) return value; await delay(250); } while (Date.now() < deadline);
    assert.fail(label);
  };
  const owner = await enroll('RosterOwner', '', 58976);
  const peer = await enroll('RosterObserver', '-peer', 58977);
  await owner.request('community.create', {display_name: 'Roster acceptance'});
  await owner.request('network.start');
  let a = await owner.connectCommunity();
  const invite = (await a.client.community.invites({kind: 'create', use_limit: 1, approval_mode: 'approval_required'})).items.at(-1);
  await peer.request('setup.inspect', {invite_uri: invite.invite_uri});
  await peer.request('setup.confirm');
  const pending = (await poll(() => a.client.community.joins({kind: 'list'}), v => v.rows.length, 'Admission request')).rows[0];
  await a.client.community.joins({kind: 'review', host_device: pending.host_device, request_id: pending.request_id,
    identity_id: pending.identity_id, device_id: pending.device_id, approve: true});
  await poll(() => peer.request('setup.poll'), v => v.phase === 'complete', 'Admission complete');
  await peer.request('network.start');
  a = await owner.connectCommunity();
  const b = await peer.connectCommunity();
  const channels = async client => (await client.message.query({contract: 'app-api/0.5', message: {
    kind: 'query_request', args: {value: {query: {kind: 'channels', args: {page: {cursor: null, limit: 100}}}}}}})).message.args.value.args.value.rows;
  const channel = (await channels(a.client)).find(row => !row.internal).channel_id;
  const scope = channel.replace(/^channel05_/, '');
  const admin = operation => a.client.permission.admin(operation);
  const everyone = (await admin({kind: 'list_roles'})).rows.find(row => row.kind === 'everyone');
  const rosterBit = 1n << 49n;
  const setRoster = async enabled => {
    const current = await admin({kind: 'read_overwrites', scope: {kind: 'channel', id: scope}, target: null, cursor: null, limit: 100});
    assert.equal(current.kind, 'overwrites', JSON.stringify(current));
    const previous = current.rows.find(row => row.target.id === everyone.id);
    const result = await admin({kind: 'set_overwrite', operation_id: randomBytes(32).toString('hex'),
      expected_policy_revision: current.policy_revision, scope_id: scope, expected_scope_revision: current.scope_revision,
      expected_category_revision: current.synced ? current.category?.revision ?? null : null,
      target: {kind: 'role', id: everyone.id, revision: everyone.revision}, expected_overwrite_revision: previous?.revision ?? null,
      value: {allow: String(1n | (enabled ? rosterBit : 0n)), deny: String(64n | (enabled ? 0n : rosterBit))}});
    assert.equal(result.kind, 'saved', JSON.stringify(result));
  };
  await setRoster(true);
  await poll(() => channels(b.client), rows => rows.some(row => row.channel_id === channel && (row.permissions & 16384) && !(row.permissions & 64)), 'Roster permission replicated');
  const call = async (client, kind, value) => (await client.call.request({contract: 'calls_v1', message: {kind, args: {value}}})).message.args.value;
  await call(a.client, 'handshake_request', {extension: 'pulchra.calls.v1'});
  await call(b.client, 'handshake_request', {extension: 'pulchra.calls.v1'});
  bridge = createBridge({launch: async () => peer});
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  proxy = createServer((req, res) => {
    const upstream = request({hostname: '127.0.0.1', port: req.url.startsWith('/api/') ? bridge.server.address().port : 4200,
      path: req.url, method: req.method, headers: {...req.headers, host: '127.0.0.1:4200', origin: 'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  page = await browser.newPage(); page.setDefaultTimeout(20000);
  await page.goto(`http://127.0.0.1:${proxy.address().port}/message-boards`);
  const open = page.getByRole('button', {name: 'Open Roster acceptance', exact: true});
  if (await open.isVisible()) await open.click();
  await page.getByRole('tab', {name: 'Voice Chat', exact: true}).waitFor();
  await call(a.client, 'start_request', {channel_id: channel});
  await assert.rejects(() => call(b.client, 'join_request', {channel_id: channel}));
  await assert.rejects(() => call(b.client, 'start_request', {channel_id: channel}));
  await page.locator('channel-list .voice-participant').filter({hasText: 'RosterOwner'}).waitFor();
  await page.getByRole('tab', {name: 'Voice Chat', exact: true}).click();
  await page.locator('channel-call-tab .call-lobby .call-tile').filter({hasText: 'RosterOwner'}).waitFor();
  assert.equal(await page.locator('channel-call-tab .call-join').count(), 0);
  await page.getByText("You can view the roster, but don't have permission to join this call.", {exact: true}).waitFor();
  await setRoster(false);
  await page.getByText("You can't view this call's roster", {exact: true}).waitFor();
  assert.equal(await page.locator('channel-call-tab .call-tile').count(), 0);
  assert.equal(await page.locator('channel-list .voice-participant').count(), 0);
  t.diagnostic('Real host and browser: roster visible without join authority; revocation removes lobby and sidebar participants.');
});
