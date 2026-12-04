import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {randomBytes, randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Real account/channel/composer, with a controlled catalog and a stalled usage
// response to isolate picker latency from host history performance.
test('typing slash renders cached commands under one second while usage is stalled', {timeout: 90000}, async t => {
  const dataRoot = await testDirectory(t, 'slash-commands-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort: 58961, signal: t.signal});
  const proxy = createServer((req, res) => {
    const upstream = request({hostname: '127.0.0.1',
      port: req.url.startsWith('/api/') ? bridge.server.address().port : 4200,
      path: req.url, method: req.method,
      headers: {...req.headers, host: '127.0.0.1:4200', origin: 'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  let browser, page;
  let releaseUsage;
  const usageGate = new Promise(resolve => {releaseUsage = resolve;});
  onCleanup(t, async attempt => {
    releaseUsage();
    await attempt(async () => { if (page) t.diagnostic((await page.locator('body').innerText()).slice(0, 2000)); });
    await attempt(() => browser?.close());
    await attempt(() => proxy.closeAllConnections());
    if (proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge.stop());
    await attempt(() => bridge.server.closeAllConnections());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  page = await browser.newPage();
  page.setDefaultTimeout(15000);
  let catalogReads = 0;
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    const body = incoming.method() === 'POST' ? incoming.postDataJSON() : null;
    if (body?.command === 'command.request' && ['catalog', 'usage'].includes(body.request.kind)) {
      if (body.request.kind === 'usage') await usageGate;
      else catalogReads++;
      const value = body.request.kind === 'usage' ? {kind: 'usage', rows: [], next: '0'} : {
        kind: 'page', can_use: true, next: '0', rows: [{actor: 'a'.repeat(64), id: 'b'.repeat(64),
          action: {kind: 'register', commands: [{name: 'ping', description: 'Latency acceptance command', options: []}]}}],
      };
      return route.fulfill({json: {value}});
    }
    await route.continue();
  });
  await page.goto(`http://127.0.0.1:${proxy.address().port}`);
  const password = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username', {exact: true}).fill('SlashLatency');
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByLabel('Repeat password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Create Account', exact: true}).click();
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  await page.getByLabel('Community name', {exact: true}).fill('Slash acceptance');
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  const editor = page.getByRole('textbox', {name: 'New message text', exact: true});
  await editor.waitFor();
  const option = page.getByRole('option', {name: '/ping: Latency acceptance command', exact: true});
  for (const text of ['/', '/p', '', '/']) {
    const start = performance.now();
    await editor.fill(text);
    if (text) {
      await option.waitFor({timeout: 950});
      const elapsed = performance.now() - start;
      t.diagnostic(`${JSON.stringify(text)} to visible command: ${elapsed.toFixed(1)} ms`);
      assert(elapsed < 1000);
    }
  }
  assert.equal(catalogReads, 1, 'Typing and reopening must reuse the loaded catalog');
});
