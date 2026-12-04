import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {mkdir, writeFile} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('emoji suggestions appear while typing and insert without sending', {timeout: 90000}, async t => {
  const dataRoot = await testDirectory(t, 'emoji-suggestions-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort: 58964, signal: t.signal});
  const proxy = createServer((req, res) => {
    const upstream = request({hostname: '127.0.0.1', port: req.url.startsWith('/api/') ? bridge.server.address().port : 4200,
      path: req.url, method: req.method,
      headers: {...req.headers, host: '127.0.0.1:4200', origin: 'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers);
      reply.pipe(res);
    });
    upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  let browser, page;
  const report = {};
  onCleanup(t, async attempt => {
    if (!report.passed && page && !page.isClosed()) {
      await attempt(() => mkdir('test-results', {recursive: true}));
      await attempt(() => page.screenshot({path: 'test-results/emoji-suggestions-failure.png'}));
    }
    await attempt(() => browser?.close());
    await attempt(() => proxy.closeAllConnections());
    if (proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
    await attempt(() => mkdir('test-results', {recursive: true}));
    await attempt(() => writeFile('test-results/emoji-suggestions.json', JSON.stringify(report, null, 2)));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  page = await browser.newPage({viewport: {width: 1200, height: 900}});
  page.setDefaultTimeout(20000);
  await page.goto(`http://127.0.0.1:${proxy.address().port}`);
  const password = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username', {exact: true}).fill('EmojiSuggestions');
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByLabel('Repeat password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Create Account', exact: true}).click();
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  await page.getByLabel('Community name', {exact: true}).fill('Emoji suggestions');
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  await page.getByRole('textbox', {name: 'New message text', exact: true}).waitFor();
  const editor = page.getByRole('textbox', {name: 'New message text', exact: true});
  await editor.focus();
  const started = performance.now();
  await editor.pressSequentially(':fre');
  const options = page.getByRole('listbox', {name: 'Emoji suggestions'}).getByRole('option');
  await options.first().waitFor({timeout: 3000});
  report.suggestionMilliseconds = Math.round(performance.now() - started);
  assert(report.suggestionMilliseconds < 1000, 'Suggestions appear within one second');
  assert((await options.count()) > 0 && (await options.count()) <= 3);
  await editor.fill(':face');
  await page.waitForFunction(() => [...document.querySelectorAll('.emoji-suggestions [role="option"]')].some(option => option.getAttribute('aria-label').includes('face')));
  await page.waitForFunction(() => document.querySelectorAll('.emoji-suggestions [role="option"]').length === 3);
  const second = await options.nth(1).getAttribute('aria-label');
  await editor.press('ArrowDown');
  await editor.press('Enter');
  assert.equal(await editor.locator('img').getAttribute('alt'), second);
  assert.equal(await page.locator('user-message').count(), 0, 'Selecting does not send');
  await editor.fill('Before :fre');
  await page.waitForFunction(() => [...document.querySelectorAll('.emoji-suggestions [role="option"]')].some(option => option.getAttribute('aria-label').includes('fre')));
  await options.first().waitFor();
  const first = await options.first().getAttribute('aria-label');
  await options.first().click();
  assert.equal(await editor.innerText(), 'Before ');
  assert.equal(await editor.locator('img').getAttribute('alt'), first);
  await editor.press('Control+z');
  assert.equal(await editor.innerText(), 'Before :fre');
  await editor.fill(':face');
  await page.waitForFunction(() => [...document.querySelectorAll('.emoji-suggestions [role="option"]')].some(option => option.getAttribute('aria-label').includes('face')));
  await options.first().waitFor();
  await editor.press('Escape');
  await options.first().waitFor({state: 'hidden'});
  assert.equal(await options.count(), 0);
  await editor.press('End');
  assert.equal(await options.count(), 0, 'Dismissal survives unchanged selection');
  await editor.fill('https://example.org/:face');
  await options.first().waitFor({state: 'hidden'});
  assert.equal(await options.count(), 0);
  await editor.fill(':no_such_emoji_zzz');
  await options.first().waitFor({state: 'hidden'});
  assert.equal(await options.count(), 0);
  const unicode = '😍 👍🏽 👨‍👩‍👧‍👦 🇬🇧 ❤️ 1️⃣';
  const expected = ['1f60d', '1f44d-1f3fd', '1f468-200d-1f469-200d-1f467-200d-1f466', '1f1ec-1f1e7', '2764', '31-20e3']
    .map(code => `/twemoji/svg/${code}.svg`);
  await editor.fill(unicode);
  const imagePaths = locator => locator.locator('img').evaluateAll(images => images.map(image => new URL(image.src).pathname));
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="New message text"] img').length === 6);
  assert.deepEqual(await imagePaths(editor), expected, 'Composer uses bundled Unicode artwork');
  await page.getByRole('button', {name: 'Send message', exact: true}).click();
  const message = page.locator('user-message markdown-renderer').filter({has: page.locator('img[alt="😍"]')}).first();
  await message.locator('img').first().waitFor();
  await page.locator('user-message .message-state').waitFor({state: 'hidden'});
  assert.deepEqual(await imagePaths(message), expected, 'Sent message uses the same artwork');
  await page.waitForFunction(() => [...document.querySelectorAll('user-message markdown-renderer img')]
    .filter(image => image.classList.contains('markdown-emoji')).every(image => image.complete && image.naturalWidth > 0 && getComputedStyle(image).visibility === 'visible'));
  await page.getByRole('button', {name: 'Insert emoji', exact: true}).click();
  await page.getByRole('searchbox', {name: 'Search emoji', exact: true}).fill('smiling face with heart eyes');
  const pickerEmoji = page.locator('emoji-panel img[alt="😍"]').first();
  await pickerEmoji.waitFor();
  assert.equal(new URL(await pickerEmoji.getAttribute('src'), page.url()).pathname, expected[0], 'Picker and message heart-eyes match');
  await page.screenshot({path: 'test-results/emoji-unicode-consistency.png'});
  report.unicodeArtworkConsistent = true;
  report.passed = true;
});
