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

test('expired and exhausted invites stay on their URL with Invite Unavailable and Back', {timeout: 120000}, async t => {
  const directory = await testDirectory(t, 'invite-unavailable-');
  const service = `pulchra-account-acceptance-${randomUUID()}`;
  const origin = process.env.PULCHRA_FRONTEND_URL ?? 'http://127.0.0.1:4201';
  const hosts = [];
  let bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    if (bridge?.server.listening) {
      bridge.server.closeAllConnections();
      await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    }
    for (const host of hosts.toReversed()) await attempt(() => host.stop());
    for (const namespace of [service, service + '-peer']) await attempt(() => cleanupCredentials(namespace));
  });
  const start = async (username, peer) => {
    const host = await startAccountHost({consent: true}, {dataRoot: path.join(directory, username),
      credentialService: service + (peer ? '-peer' : ''), listenerPort: peer ? 58987 : 58986, signal: t.signal, log: () => {}});
    hosts.push(host);
    await host.request('account.enroll', {username, passphrase: `Acceptance!7${randomUUID()}`,
      enable_mfa: false, enable_windows_hello: false, focus_pin: null});
    return host;
  };
  const owner = await start('UnavailableOwner', false);
  await owner.request('community.create', {display_name: 'Unavailable invites'});
  await owner.request('network.start');
  const session = await owner.connectCommunity();
  const issue = async expiry => (await session.client.community.invites({kind: 'create', use_limit: 1,
    expires_at_unix_ms: expiry, approval_mode: 'approval_required'})).items.find(invite => invite.expires_at_unix_ms === expiry);
  const spent = await issue(Date.now() + 3600000);
  const expired = await issue(Date.now() + 1500);
  const peer = await start('UnavailablePeer', true);
  await peer.request('setup.inspect', {invite_uri: spent.invite_uri});
  await peer.request('setup.confirm');
  let pending;
  for (let attempt = 0; attempt < 60 && !pending; attempt++) {
    pending = (await session.client.community.joins({kind: 'list'})).rows.find(row => row.username === 'UnavailablePeer');
    if (!pending) await delay(100);
  }
  assert(pending);
  await session.client.community.joins({kind: 'review', host_device: pending.host_device, request_id: pending.request_id,
    identity_id: pending.identity_id, device_id: pending.device_id, approve: true});
  let memberships = [];
  for (let attempt = 0; attempt < 60 && memberships.length === 0; attempt++) {
    memberships = await peer.request('community.list');
    if (memberships.length === 0) await delay(100);
  }
  assert.equal(memberships.length, 1, 'The one-use invite admitted its recipient');
  await delay(Math.max(0, expired.expires_at_unix_ms - Date.now() + 100), undefined, {signal: t.signal});
  bridge = createBridge({origin, launch: async () => owner, signal: t.signal});
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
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
    }).catch(async () => {await route.abort('failed'); return null;});
    if (response) await route.fulfill(response);
  });
  try {
    for (const invite of [expired, spent]) {
      const url = origin + new URL(invite.invite_uri).pathname;
      await page.goto(url);
      await page.getByRole('heading', {name: 'Invite Unavailable', exact: true}).waitFor();
      assert.equal(page.url(), url);
      assert.equal(await page.getByRole('button', {name: 'Request to join', exact: true}).count(), 0);
      await page.reload();
      await page.getByRole('heading', {name: 'Invite Unavailable', exact: true}).waitFor();
      await page.getByRole('button', {name: 'Back', exact: true}).click();
      await page.waitForURL('**/community-hub');
    }
  } catch (error) {
    t.diagnostic(page.url());
    t.diagnostic((await page.locator('body').innerText()).slice(0, 2500));
    throw error;
  }
});
