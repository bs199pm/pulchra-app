import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {randomBytes, randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('saved favorites appear in the already-open emoji picker when loading completes', {timeout:60000}, async t => {
  const dataRoot = await testDirectory(t, 'emoji-favorites-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort:58965, signal:t.signal});
  const proxy = createServer((req, res) => {
    const upstream = request({hostname:'127.0.0.1', port:req.url.startsWith('/api/') ? bridge.server.address().port : 4200,
      path:req.url, method:req.method, headers:{...req.headers, host:'127.0.0.1:4200', origin:'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  let browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close()); await attempt(() => proxy.closeAllConnections());
    if(proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  const page = await browser.newPage(); page.setDefaultTimeout(10000);
  await page.goto(`http://127.0.0.1:${proxy.address().port}`);
  const password = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username', {exact:true}).fill('EmojiFavorites');
  await page.getByLabel('Password', {exact:true}).fill(password);
  await page.getByLabel('Repeat password', {exact:true}).fill(password);
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Create Account', exact:true}).click();
  await page.getByRole('button', {name:'Create community', exact:true}).click();
  await page.getByLabel('Community name', {exact:true}).fill('Emoji favorites');
  await page.getByRole('button', {name:'Create community', exact:true}).click();
  await page.getByRole('textbox', {name:'New message text', exact:true}).waitFor();
  await page.getByRole('button', {name:'Insert emoji', exact:true}).click();
  await page.getByRole('searchbox', {name:'Search emoji', exact:true}).fill('red heart');
  const usageCall = (call, method) => call.command === 'social.request' && call.request?.method === method
    && call.request.path === '/users/me/preferences/emoji-usage';
  const saved = page.waitForResponse(response => response.url().endsWith('/api/invoke') && usageCall(response.request().postDataJSON(), 'PUT'));
  await page.locator('emoji-panel').getByRole('button', {name:'red heart', exact:true}).click();
  assert.equal((await (await saved).json()).value.status, 200);
  let release;
  const loaded = new Promise(resolve => {release = resolve;});
  onCleanup(t, async () => release());
  await page.route('**/api/invoke', async route => {
    if(usageCall(route.request().postDataJSON(), 'GET')) {
      const response = await route.fetch();
      await loaded;
      await route.fulfill({response});
    } else await route.continue();
  });
  const requested = page.waitForRequest(request => request.url().endsWith('/api/invoke') && usageCall(request.postDataJSON(), 'GET'));
  await page.reload();
  await page.getByRole('button', {name:'Insert emoji', exact:true}).click();
  await requested;
  const panel = page.locator('emoji-panel');
  const originalPanel = await panel.elementHandle();
  assert.equal(await panel.getByRole('button', {name:'Favorites', exact:true}).isDisabled(), true);
  release();
  await page.waitForFunction(() => {
    const favorites = document.querySelector('emoji-panel button[aria-label="Favorites"]');
    return favorites && !favorites.disabled;
  }, null, {timeout:3000});
  await panel.locator('.sticky-category-label').getByText('Favorites', {exact:true}).waitFor();
  await panel.getByRole('button', {name:'red heart', exact:true}).first().waitFor();
  assert.equal(await originalPanel.evaluate(node => node.isConnected), true, 'Favorites update without remounting the picker.');
});
