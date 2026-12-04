import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {randomBytes, randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

for(const hasCommunity of [false, true]) test(`login lands ${hasCommunity ? 'in the remembered community' : 'on your profile without communities'}`, {timeout:60000}, async t => {
  const dataRoot = await testDirectory(t, 'login-landing-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort:58966, signal:t.signal});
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
  const page = await browser.newPage(); page.setDefaultTimeout(15000);
  const origin = `http://127.0.0.1:${proxy.address().port}`;
  await page.goto(origin);
  const username = 'LoginLanding';
  const password = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username', {exact:true}).fill(username);
  await page.getByLabel('Password', {exact:true}).fill(password);
  await page.getByLabel('Repeat password', {exact:true}).fill(password);
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Create Account', exact:true}).click();
  await page.getByRole('heading', {name:'My Communities', exact:true}).waitFor();
  if(hasCommunity) {
    await page.getByRole('button', {name:'Create community', exact:true}).click();
    await page.getByLabel('Community name', {exact:true}).fill('Remembered community');
    await page.getByRole('button', {name:'Create community', exact:true}).click();
    await page.getByRole('textbox', {name:'New message text', exact:true}).waitFor();
  }
  await page.getByRole('button', {name:'Open account menu', exact:true}).click();
  await page.getByRole('button', {name:'Log out', exact:true}).click();
  await page.getByRole('heading', {name:'Sign in', exact:true}).waitFor();
  await page.getByLabel('Username', {exact:true}).fill(username);
  await page.getByLabel('Password', {exact:true}).fill(password);
  await page.getByRole('button', {name:'Login', exact:true}).click();
  if(hasCommunity) {
    await page.waitForURL('**/message-boards', {timeout:10000});
    await page.getByRole('region', {name:'Selected message board'}).waitFor();
    await page.locator('site-header .current-community').getByText('Remembered community', {exact:true}).waitFor();
  } else {
    await page.waitForURL(url => /^\/a\/u\/[0-9a-f]{64}$/.test(url.pathname), {timeout:5000});
    await page.locator('user-profile').getByRole('heading', {name:username, exact:true}).waitFor();
    // An already authenticated visit to sign-in must choose the same destination.
    await page.goto(origin + '/login');
    await page.waitForURL(url => /^\/a\/u\/[0-9a-f]{64}$/.test(url.pathname), {timeout:5000});
    assert.equal(await page.getByRole('heading', {name:'My Communities', exact:true}).count(), 0);
  }
});
