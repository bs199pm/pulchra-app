import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('typing a code fence opens an editable Spartan frame on Enter', {timeout: 120000}, async t => {
  const dataRoot = await testDirectory(t, 'markdown-tools-');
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
  await host.request('account.enroll', {username: 'MarkdownTester', passphrase: `Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  await host.request('community.create', {display_name: 'Markdown Tools'});
  const second = (await host.request('community.list')).find(row => row.active).community_id;
  bridge = createBridge({origin: process.env.PULCHRA_TEST_URL ?? 'http://127.0.0.1:4200', launch: async () => host, signal: t.signal});
  await new Promise(resolve => bridge.server.listen(Number(process.env.PULCHRA_TEST_BRIDGE_PORT ?? 4318), '127.0.0.1', resolve));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const page = await browser.newPage({reducedMotion: 'no-preference', permissions: ['clipboard-read', 'clipboard-write']});
  page.setDefaultTimeout(15000);
  const base = process.env.PULCHRA_TEST_URL ?? 'http://127.0.0.1:4200';
  await page.goto(`${base}/a/c/${second}`);
  const editor = page.getByRole('textbox', {name: 'New message text', exact: true});
  await editor.waitFor();
  await editor.focus();
  await page.keyboard.type('```bash');
  assert.equal(await editor.innerText(), '```bash');
  assert.equal(await editor.locator('pre').count(), 0);
  await page.keyboard.press('Enter');
  const frame = editor.locator('editable-code-block hlm-code-block');
  await frame.waitFor();
  assert.equal(await frame.getByRole('combobox', {name: 'Code language'}).innerText(), 'Bash');
  await frame.locator('hlm-code-block-title > code-language-icon img').waitFor();
  assert.match(await frame.locator('hlm-code-block-title > code-language-icon img').getAttribute('src'), /bash\.svg$/);
  await page.keyboard.type('first line');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second line');
  assert.equal(await frame.locator('pre').textContent(), 'first line\nsecond line');
  assert.equal(await frame.locator('[aria-hidden="true"][contenteditable="false"] > div').count(), 2);
  assert.equal(await page.locator('user-message').count(), 0, 'Enter must edit code instead of sending');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), 'first line\nsecond line');
  assert.ok(await frame.evaluate(el => parseFloat(getComputedStyle(el).borderRadius) > 0));
  await page.screenshot({path: 'test-results/editable-code-block.png'});
});
