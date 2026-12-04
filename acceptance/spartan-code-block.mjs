import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('Spartan code blocks render safely with copy and wrap controls', {timeout: 120000}, async t => {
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
  const code = 'const html = "<script>literal</script>";\n' + 'long '.repeat(90);
  await editor.fill('```ts\n' + code + '\n```');
  const sent = page.waitForResponse(response => response.url().endsWith('/api/invoke') &&
    response.request().method() === 'POST' && response.request().postDataJSON()?.request?.message?.args?.value?.command?.kind === 'create_post');
  await page.getByRole('button', {name: 'Send message', exact: true}).click();
  assert.equal((await sent).ok(), true);
  await page.reload();
  const block = page.locator('user-message message-code-block');
  await block.waitFor();
  assert.equal(await block.locator('.code-token-keyword').innerText(), 'const');
  assert.equal(await block.locator('.code-token-string').innerText(), '"<script>literal</script>"');
  assert.equal((await block.locator('[data-slot=code-block-line-content]').allTextContents()).join('\n'), code);
  assert.equal(await block.locator('pre').getAttribute('data-numbered'), 'true');
  assert.equal(await block.locator('script').count(), 0);
  assert.equal(await block.locator('hlm-code-block-title').innerText(), 'TypeScript');
  assert.match(await block.locator('hlm-code-block-title code-language-icon img').getAttribute('src'), /typescript\.svg$/);
  await block.getByRole('button', {name: 'Copy code', exact: true}).click();
  await block.getByRole('button', {name: 'Code copied', exact: true}).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()).then(text => text.replace(/\r\n/g, '\n')), code);
  const wrap = block.getByRole('button', {name: 'Wrap lines', exact: true});
  await wrap.click();
  assert.equal(await wrap.getAttribute('aria-pressed'), 'true');
  assert.equal(await block.locator('pre').evaluate(el => getComputedStyle(el).whiteSpace), 'pre-wrap');
  assert.ok(await block.locator('hlm-code-block').evaluate(el => parseFloat(getComputedStyle(el).borderRadius) > 0));
  await page.screenshot({path: 'test-results/spartan-code-block.png'});
  t.diagnostic('Native multiline send, reload, syntax highlighting, copy and wrap passed without response fixtures.');
});
