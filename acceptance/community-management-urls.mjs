import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('community management uses scoped URLs for links, tabs, reload and direct entry', {timeout: 120000}, async t => {
  const dataRoot = await testDirectory(t, 'community-urls-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let host, bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => bridge?.server.closeAllConnections());
    await attempt(() => bridge?.stop());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent: true}, {dataRoot, credentialService,
    binary: process.env.PULCHRA_TEST_HOST, signal: t.signal, log: () => {}});
  await host.request('account.enroll', {username: 'UrlTester', passphrase: `Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  await host.request('community.create', {display_name: 'URL First'});
  const first = (await host.request('community.list')).find(row => row.active).community_id;
  await host.request('community.add');
  await host.request('community.create', {display_name: 'URL Second'});
  const second = (await host.request('community.list')).find(row => row.active).community_id;
  bridge = createBridge({launch: async () => host, signal: t.signal});
  await new Promise(resolve => bridge.server.listen(4318, '127.0.0.1', resolve));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const base = 'http://127.0.0.1:4200';
  // Controlled progress verifies presentation through the production service;
  // it does not represent a native transfer.
  await page.route('**/api/invoke', async route => {
    if (route.request().postDataJSON()?.command !== 'network.downloads') return route.continue();
    await route.fulfill({json: {value: [first, second].map(community_id => ({community_id,
      connected: true, records: {phase: 'complete', completed: 12, total: 12},
      media: {phase: 'downloading', completed: 2, total: 8}}))}});
  });
  const checkSync = async () => {
    const indicator = page.locator('.community-banner community-downloads button');
    assert.equal(await indicator.count(), 0);
  };
  const management = `${base}/a/c/${second}/community-management`;
  await page.goto(`${base}/a/c/${second}`);
  await page.locator('channel-display').waitFor();
  await checkSync();
  await page.getByRole('button', {name: 'Community menu', exact: true}).click();
  const manage = page.getByRole('menuitem', {name: 'Manage community', exact: true});
  await manage.waitFor();
  assert.equal(await manage.getAttribute('href'), `/a/c/${second}/community-management`);
  await manage.click();
  await page.waitForURL(`${management}/invites`);
  await page.getByRole('heading', {name: 'Invite links', exact: true}).waitFor();
  await checkSync();
  await page.getByRole('link', {name: 'Rules & Terms', exact: true}).click();
  await page.waitForURL(`${management}/rules`);
  await page.reload();
  await page.getByRole('link', {name: 'Rules & Terms', exact: true}).waitFor();
  await checkSync();
  assert.equal(new URL(page.url()).pathname, `/a/c/${second}/community-management/rules`);
  await page.getByRole('link', {name: 'Back to channels', exact: true}).click();
  await page.waitForURL(`${base}/a/c/${second}`);
  await page.locator('channel-display').waitFor();
  await page.goto(`${base}/a/c/${first}/community-management/invites`);
  await page.getByRole('heading', {name: 'Invite links', exact: true}).waitFor();
  await checkSync();
  assert.equal((await host.request('community.list')).find(row => row.active).community_id, first);
  await page.goto(`${base}/community-management/${first}/rules`);
  await page.waitForURL(`${base}/a/c/${first}/community-management/rules`);
  await page.getByRole('link', {name: 'Rules & Terms', exact: true}).waitFor();
  await checkSync();
});
