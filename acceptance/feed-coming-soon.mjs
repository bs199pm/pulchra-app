import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {mkdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('My Feed shows Coming soon, stays disabled, and its URL redirects to the profile', {timeout:60000}, async t => {
  const dataRoot = await testDirectory(t, 'feed-coming-soon-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort:58908, signal:t.signal});
  const proxy = createServer((req, res) => {
    const upstream = request({hostname:'127.0.0.1', port:req.url.startsWith('/api/') ? bridge.server.address().port : 4200,
      path:req.url, method:req.method, headers:{...req.headers, host:'127.0.0.1:4200', origin:'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  let browser, page;
  onCleanup(t, async attempt => {
    if (!t.passed && page) await attempt(async () => t.diagnostic((await page.locator('body').innerText()).slice(0, 2000)));
    await attempt(() => browser?.close());
    await attempt(() => proxy.closeAllConnections());
    if(proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge.stop());
    await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({channel:'msedge', headless:true});
  page = await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(10000);
  const origin = `http://127.0.0.1:${proxy.address().port}`;
  await page.goto(origin);
  const password = `Acceptance!7${randomUUID()}`;
  await page.getByLabel('Username', {exact:true}).fill('FeedSoon');
  await page.getByLabel('Password', {exact:true}).fill(password);
  await page.getByLabel('Repeat password', {exact:true}).fill(password);
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Create Account', exact:true}).click();
  await page.getByRole('button', {name:'Open account menu', exact:true}).click();
  const sheet = page.locator('.account-sheet');
  await sheet.waitFor();
  assert.equal(await sheet.getByRole('link', {name:'My Feed', exact:true}).count(), 0, 'My Feed must not expose a navigable link.');
  const feed = sheet.getByRole('button', {name:'My Feed Coming soon', exact:true});
  assert.equal(await feed.isDisabled(), true);
  const before = page.url();
  await feed.evaluate(button => button.click());
  assert.equal(page.url(), before);
  assert.equal(await sheet.isVisible(), true);
  await mkdir('test-results', {recursive:true});
  await page.screenshot({path:'test-results/feed-coming-soon.png', animations:'disabled'});
  const badge = await feed.getByText('Coming soon', {exact:true}).boundingBox();
  assert.ok(badge && badge.x >= 0 && badge.x + badge.width <= 1440, 'The badge must be visible within the account sheet.');
  await page.goto(`${origin}/my-feed`);
  await page.waitForURL('**/profile');
  await page.locator('user-profile').waitFor();
  assert.equal(await page.locator('app-my-feed').count(), 0);
});
