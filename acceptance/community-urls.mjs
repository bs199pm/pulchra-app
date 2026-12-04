import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('community URLs follow selection, tabs, refresh and browser history', {timeout: 120000}, async t => {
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
  const check = async id => {
    await page.waitForURL(url => url.pathname === `/a/c/${id}`);
    await page.locator('.current-community-name').filter({hasText: id === first ? 'URL First' : 'URL Second'}).waitFor().catch(async error => {
      console.error('Community URL mismatch', {url: page.url(), body: await page.locator('body').innerText(), communities: await host.request('community.list')}); throw error;
    });
    await page.locator('channel-display').waitFor();
    assert.equal((await host.request('community.list')).find(row => row.active).community_id, id);
  };
  await page.goto(`${base}/community-hub`);
  await page.getByRole('button', {name: 'Open URL First', exact: true}).click();
  await check(first);
  await page.getByRole('button', {name: 'Open communities', exact: true}).click();
  await page.getByRole('button', {name: 'Open URL Second', exact: true}).click();
  await check(second);
  await page.goBack();
  await check(first);
  await page.goForward();
  await check(second);
  await page.goto(`${base}/a/c/${first}?tab=users`);
  await check(first);
  assert.equal(new URL(page.url()).searchParams.get('tab'), 'users');
  assert.equal(await page.getByRole('tab', {name: 'Channel Users', exact: true}).getAttribute('aria-selected'), 'true');
  await page.getByRole('tab', {name: 'Pinned Messages', exact: true}).click();
  await page.waitForURL(url => url.searchParams.get('tab') === 'pins');
  await page.reload();
  await check(first);
  assert.equal(await page.getByRole('tab', {name: 'Pinned Messages', exact: true}).getAttribute('aria-selected'), 'true');
  await page.goto(`${base}/message-boards?channelTab=pins`);
  await check(first);
  assert.equal(new URL(page.url()).searchParams.get('tab'), 'pins');
  assert.equal(new URL(page.url()).searchParams.has('channelTab'), false);
  await page.goto(`${base}/a/c/unknown?tab=messages`);
  await page.waitForURL('**/community-hub');
});
