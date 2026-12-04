import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('long code stays inside the composer and keeps the caret visible', {timeout: 120000}, async t => {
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
  await page.setViewportSize({width: 1100, height: 700});
  await editor.focus();
  await page.keyboard.type('```js');
  await page.keyboard.press('Enter');
  for (let i = 0; i < 30; i++) {
    await page.keyboard.type(`const value${i} = ${i};`);
    await page.keyboard.press('Enter');
  }
  await page.keyboard.type('last line');
  for (const viewport of [{width:1100,height:700}, {width:900,height:450}]) {
  await page.setViewportSize(viewport);
  await editor.focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('!');
  const bounds = await editor.evaluate(el => {
    const box = el.getBoundingClientRect();
    const container = el.closest('.send-message-container').getBoundingClientRect();
    const selection = document.getSelection();
    const caret = selection.getRangeAt(0).getBoundingClientRect();
    return {bottom: box.bottom, containerBottom: container.bottom, containerTop: container.top, caretTop: caret.top, caretBottom: caret.bottom, top: box.top, scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, height: el.clientHeight};
  });
  t.diagnostic(JSON.stringify(bounds));
  await page.screenshot({path:'test-results/composer-code-scroll.png'});
  assert.ok(bounds.bottom <= bounds.containerBottom && bounds.top >= bounds.containerTop, 'Editor scroll area must fit inside composer');
  assert.ok(bounds.caretBottom <= bounds.bottom && bounds.caretTop >= bounds.top, 'Typing caret must stay visible');
  assert.ok(bounds.scrollTop > 0, 'Long code must scroll while typing');
  const send = await page.getByRole('button', {name:'Send message',exact:true}).boundingBox();
  assert.ok(send.y + send.height <= viewport.height, 'Send remains on screen');
  }
});
