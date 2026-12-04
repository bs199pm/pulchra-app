import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('formatting toolbar retains the selected text through actions and submenus', {timeout: 120000}, async t => {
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
  const page = await browser.newPage({reducedMotion: 'no-preference'});
  page.setDefaultTimeout(15000);
  const base = 'http://127.0.0.1:4200';
  await page.goto(`${base}/a/c/${second}`);
  const editor = page.getByRole('textbox', {name: 'New message text', exact: true});
  await editor.waitFor();
  await editor.fill('before testing 123 after');
  await editor.evaluate(element => {
    element.focus();
    const node = element.firstChild.firstChild, range = document.createRange();
    range.setStart(node, 7); range.setEnd(node, 18);
    getSelection().removeAllRanges(); getSelection().addRange(range);
  });
  const selected = async () => {
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => getSelection()?.toString()), 'testing 123');
  };
  await page.getByRole('button', {name: 'Bold', exact: true}).click();
  assert.equal(await editor.locator('strong').innerText(), 'testing 123');
  await selected();
  await page.getByRole('button', {name: 'Italic', exact: true}).click();
  assert.equal(await editor.locator('strong em, em strong').innerText(), 'testing 123');
  await selected();
  await page.getByRole('button', {name: 'Heading style', exact: true}).click();
  await selected();
  await page.getByRole('button', {name: 'Heading 2', exact: true}).click();
  assert.equal(await editor.locator('h2').innerText(), 'before testing 123 after');
  await selected();
  await page.getByRole('button', {name: 'Back to formatting', exact: true}).click();
  await selected();
  await page.getByRole('button', {name: 'Text effect', exact: true}).click();
  await selected();
  await page.getByRole('button', {name: 'Wave', exact: true}).click();
  await selected();
  assert.equal(await editor.locator('.markdown-effect-wave').innerText(), 'testing 123');
  await page.getByRole('button', {name: 'Back to formatting', exact: true}).click();
  const color = page.getByLabel('Text color', {exact: true});
  await color.fill('#123456');
  await selected();
  await page.getByRole('button', {name: 'Clear formatting', exact: true}).click();
  await selected();
  assert.equal(await editor.locator('strong, em, h2, .markdown-effect-wave').count(), 0);
  assert.equal(await editor.innerText(), 'before testing 123 after');
  await page.keyboard.type('replacement');
  assert.equal(await editor.innerText(), 'before replacement after');
});
