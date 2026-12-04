import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {mkdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('Security loading skeleton matches its settings rows and responsive layout', {timeout:60000}, async t => {
  const dataRoot = await testDirectory(t, 'security-loading-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort:58907, signal:t.signal});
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
  await page.getByLabel('Username', {exact:true}).fill('SecurityLoading');
  await page.getByLabel('Password', {exact:true}).fill(password);
  await page.getByLabel('Repeat password', {exact:true}).fill(password);
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Create Account', exact:true}).click();
  await page.getByRole('button', {name:'Open account menu', exact:true}).waitFor();
  let release;
  const held = new Promise(resolve => {release = resolve;});
  onCleanup(t, async () => release());
  await page.route('**/api/invoke', async route => {
    if (route.request().postDataJSON()?.command !== 'account.security') return route.continue();
    const response = await route.fetch();
    await held; await route.fulfill({response});
  });
  await page.goto(`${origin}/a/u/settings?tab=security`);
  const settings = page.locator('app-security-settings');
  const skeleton = settings.getByRole('status', {name:'Loading security settings', exact:true});
  await skeleton.waitFor({timeout:3000});
  assert.equal(await skeleton.locator('.security-row').count(), 5);
  assert.equal(await skeleton.getByRole('button').count(), 0);
  assert.equal(await settings.getByText('Loading security settings?', {exact:true}).count(), 0);
  const geometry = locator => locator.locator('.security-row').evaluateAll(rows => rows.map(row => {
    const rect = row.getBoundingClientRect();
    const action = row.lastElementChild.getBoundingClientRect();
    return {x:rect.x, y:rect.y, height:rect.height, actionX:action.x};
  }));
  const loadingRows = await geometry(skeleton);
  await mkdir('test-results', {recursive:true});
  await page.screenshot({path:'test-results/security-loading.png', animations:'disabled'});
  await page.setViewportSize({width:600,height:1000});
  assert.ok(await skeleton.locator('.security-row').first().evaluate(row => {
    const copy = row.firstElementChild.getBoundingClientRect();
    const action = row.lastElementChild.getBoundingClientRect();
    return action.y >= copy.bottom && Math.abs(action.x - copy.x) <= 1;
  }), 'Narrow layouts must stack actions below their copy.');
  await page.screenshot({path:'test-results/security-loading-mobile.png', animations:'disabled'});
  await page.setViewportSize({width:1440,height:900});
  release();
  await settings.getByRole('button', {name:'Change password', exact:true}).waitFor();
  assert.equal(await skeleton.count(), 0);
  const loadedRows = await geometry(settings);
  for (let i = 0; i < 5; i++) {
    assert.ok(Math.abs(loadingRows[i].y - loadedRows[i].y) <= 2 && Math.abs(loadingRows[i].height - loadedRows[i].height) <= 2,
      `Row ${i + 1} should retain its vertical layout: ${JSON.stringify({loading:loadingRows[i], loaded:loadedRows[i]})}`);
  }
});
