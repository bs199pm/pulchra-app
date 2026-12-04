import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {request} from 'node:http';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {onCleanup, testDirectory} from './test-workspace.mjs';

test('pending joins are reused across invite links and restart, and the invite page manages the existing request', {timeout: 120000}, async t => {
  const directory = await testDirectory(t, 'pending-invite-request-');
  const service = `pulchra-account-acceptance-${randomUUID()}`;
  const origin = process.env.PULCHRA_FRONTEND_URL ?? 'http://127.0.0.1:4201';
  const password = `Acceptance!7${randomUUID()}`;
  const hosts = [];
  let bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    for (const host of hosts.toReversed()) await attempt(() => host.stop());
    if (bridge?.server.listening) {
      await attempt(() => bridge.server.closeAllConnections());
      await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    }
    for (const namespace of [service, service + '-peer']) await attempt(() => cleanupCredentials(namespace));
  });
  const start = async (name, enrolling = true) => {
    const owner = name === 'PendingIssuer';
    const host = await startAccountHost({consent: true}, {binary: process.env.PULCHRA_TEST_HOST,
      dataRoot: path.join(directory, owner ? 'issuer' : 'applicant'),
      credentialService: owner ? service : service + '-peer', listenerPort: owner ? 58983 : 58984,
      signal: t.signal, log: () => {}});
    hosts.push(host);
    await host.request(enrolling ? 'account.enroll' : 'account.authenticate', enrolling
      ? {username: name, passphrase: password, enable_mfa: false, enable_windows_hello: false, focus_pin: null}
      : {username: name, passphrase: password, mfa_code: null});
    return host;
  };
  const issuer = await start('PendingIssuer');
  const issue = async () => (await (await issuer.connectCommunity()).client.community.invites({kind: 'create',
    use_limit: 1, expires_at_unix_ms: Date.now() + 3600000, approval_mode: 'approval_required'})).items.at(-1);
  await issuer.request('community.create', {display_name: 'Pending target'});
  await issuer.request('network.start');
  const targetId = (await issuer.request('community.list'))[0].community_id;
  const first = await issue(), second = await issue();
  await issuer.request('community.add');
  await issuer.request('community.create', {display_name: 'Other pending target'});
  await issuer.request('network.start');
  const other = await issue();
  let applicant = await start('PendingApplicant');
  if (process.env.PULCHRA_PENDING_ZERO_COMMUNITY !== '1') await applicant.request('community.create', {display_name: 'Saved source'});
  const inspect = async invite => {
    await applicant.request('community.add');
    return applicant.request('setup.inspect', {invite_uri: invite.invite_uri});
  };
  assert.equal((await inspect(first)).phase, 'invite_preview');
  assert.equal((await applicant.request('setup.confirm')).phase, 'waiting_for_approval');
  const original = (await applicant.request('setup.requests'))[0];
  for (const invite of [first, second]) {
    assert.equal((await inspect(invite)).phase, 'waiting_for_approval', 'Another invite must resume the submitted request');
    const replies = await Promise.all([applicant.request('setup.confirm'), applicant.request('setup.confirm')]);
    assert(replies.every(reply => reply.phase === 'waiting_for_approval'));
    assert.deepEqual((await applicant.request('setup.requests')).map(row => row.request_id), [original.request_id]);
  }
  await issuer.request('community.select', {community_id: targetId});
  await issuer.request('network.start');
  const target = await issuer.connectCommunity(targetId);
  let queue = [];
  for (let attempt = 0; attempt < 40 && queue.length === 0; attempt++) {
    queue = (await target.client.community.joins({kind: 'list'})).rows.filter(row => row.username === 'PendingApplicant');
    if (!queue.length) await delay(100);
  }
  assert.equal(queue.length, 1, 'Administrator receives only one request');
  const queuedId = queue[0].request_id;
  assert.equal((await inspect(other)).phase, 'invite_preview', 'Another community remains independently joinable');
  await applicant.request('setup.confirm');
  const requestIds = (await applicant.request('setup.requests')).map(row => row.request_id).sort();
  assert.equal(requestIds.length, 2);
  await applicant.stop();
  applicant = await start('PendingApplicant', false);
  assert.deepEqual((await applicant.request('setup.requests')).map(row => row.request_id).sort(), requestIds);
  assert.equal((await inspect(second)).phase, 'waiting_for_approval');
  await applicant.request('setup.confirm');
  assert.deepEqual((await applicant.request('setup.requests')).map(row => row.request_id).sort(), requestIds);
  assert.deepEqual((await target.client.community.joins({kind: 'list'})).rows.filter(row => row.username === 'PendingApplicant').map(row => row.request_id), [queuedId]);
  const unused = async () => {
    const invites = (await target.client.community.invites({kind: 'list'})).items;
    for (const invite of [first, second]) assert.equal(invites.find(row => row.invite_id === invite.invite_id).use_count, 0);
  };
  await unused();
  if (process.env.PULCHRA_PENDING_REQUEST_CHECKPOINT === 'native') return;
  bridge = createBridge({origin, launch: async () => applicant, signal: t.signal});
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const navigation = [], commands = [];
  page.on('framenavigated', frame => {if (frame === page.mainFrame()) navigation.push(frame.url());});
  page.on('response', response => {
    if (new URL(response.url()).pathname === '/api/invoke') commands.push({command: response.request().postDataJSON()?.command, status: response.status()});
  });
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    const response = await new Promise((resolve, reject) => {
      const upstream = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(),
        headers: {...incoming.headers(), host: new URL(origin).host}}, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      });
      upstream.on('error', reject); upstream.end(incoming.postDataBuffer());
    });
    await route.fulfill(response);
  });
  const open = invite => page.goto(origin + '/?open=' + encodeURIComponent(invite.invite_uri));
  try {
    await open(second);
    await page.getByRole('heading', {name: 'Request pending', exact: true}).waitFor();
    assert.equal(new URL(page.url()).pathname, new URL(second.invite_uri).pathname);
    await page.reload();
    await page.getByRole('heading', {name: 'Request pending', exact: true}).waitFor();
    assert.equal(new URL(page.url()).pathname, new URL(second.invite_uri).pathname);
    assert.equal(await page.getByRole('button', {name: 'Request to join', exact: true}).count(), 0);
    await page.getByRole('button', {name: 'View request', exact: true}).click();
    await page.waitForURL('**/community-hub');
    await page.locator('.pending-community-card').filter({hasText: 'Pending target'}).first().waitFor();
    const search = page.getByRole('textbox', {name: 'Search public communities or use an invite link', exact: true});
    await search.fill(first.invite_uri);
    await search.press('Enter');
    await page.getByRole('heading', {name: 'Request pending', exact: true}).waitFor();
    assert.deepEqual((await applicant.request('setup.requests')).map(row => row.request_id).sort(), requestIds);
    await page.getByRole('button', {name: 'Cancel request', exact: true}).click();
    await page.waitForURL('**/community-hub');
    const remaining = await applicant.request('setup.requests');
    assert.equal(remaining.length, 1);
    assert.notEqual(remaining[0].request_id, original.request_id, 'Cancelling this request preserves the other community request');
    await page.goto(origin + new URL(second.invite_uri).pathname);
    await page.getByRole('button', {name: 'Request to join', exact: true}).waitFor();
    assert.equal(await page.getByRole('heading', {name: 'Request pending', exact: true}).count(), 0);
    await unused();
    assert.deepEqual(errors, []);
    t.diagnostic('Same and different invite links, repeated native confirmation, restart, pending UI, and targeted cancellation verified.');
  } catch (error) {
    t.diagnostic(JSON.stringify({url: page.url(), errors, navigation, commands}));
    t.diagnostic((await page.locator('body').innerText()).slice(0, 3500));
    throw error;
  }
});
