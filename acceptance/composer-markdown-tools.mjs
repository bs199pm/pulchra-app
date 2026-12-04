import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('new markdown tools render in the editor and persist in sent messages', {timeout: 120000}, async t => {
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
  const page = await browser.newPage({reducedMotion: 'no-preference'});
  page.setDefaultTimeout(15000);
  const base = process.env.PULCHRA_TEST_URL ?? 'http://127.0.0.1:4200';
  await page.goto(`${base}/a/c/${second}`);
  const editor = page.getByRole('textbox', {name: 'New message text', exact: true});
  await editor.waitFor();
  const selectAll = async () => { await editor.focus(); await page.keyboard.press('Control+a'); };
  const send = async (selector, text) => {
    const delivered = page.waitForResponse(response => {
      if (!response.url().endsWith('/api/invoke') || response.request().method() !== 'POST') return false;
      const request = response.request().postDataJSON();
      return request?.command === 'message.command' && request.request?.message?.args?.value?.command?.kind === 'create_post';
    });
    await page.getByRole('button', {name: 'Send message', exact: true}).click();
    const response = await delivered;
    assert.equal(response.ok(), true, await response.text());
    await page.locator('user-message').locator(selector).filter({hasText: text}).last().waitFor();
    await page.waitForFunction(() => document.querySelector('[aria-label="New message text"]')?.textContent === '');
  };
  await editor.fill('underlined'); await selectAll();
  await page.getByRole('button', {name: 'Underline', exact: true}).click();
  assert.equal(await editor.locator('u').innerText(), 'underlined');
  assert.equal(await page.evaluate(() => getSelection().toString()), 'underlined');
  await send('u', 'underlined');
  for (const [name, tag] of [['Unordered list', 'ul'], ['Ordered list', 'ol']]) {
    await editor.fill('first item\nsecond item'); await selectAll();
    await page.getByRole('button', {name, exact: true}).click();
    assert.equal(await editor.locator(`${tag} li`).count(), 2);
    await send(`${tag} li`, 'second item');
  }
  await editor.fill('small print'); await selectAll();
  await page.getByRole('button', {name: 'Heading style', exact: true}).click();
  await page.getByRole('button', {name: 'Subtext', exact: true}).click();
  assert.equal(await editor.locator('.markdown-subtext').innerText(), 'small print');
  await page.getByRole('button', {name: 'Back to formatting', exact: true}).click();
  await send('.markdown-subtext', 'small print');
  await editor.fill('const x = "**literal**";\n<script>'); await selectAll();
  await page.getByRole('button', {name: 'Code block', exact: true}).click();
  assert.equal(await editor.locator('pre').innerText(), 'const x = "**literal**";\n<script>');
  assert.equal(await editor.locator('strong, script').count(), 0);
  await send('pre code', 'const x');
  await page.reload(); await editor.waitFor();
  await page.locator('user-message u').filter({hasText:'underlined'}).waitFor();
  assert.equal(await page.locator('user-message pre code').last().innerText(), 'const x = "**literal**";\n<script>');
});


