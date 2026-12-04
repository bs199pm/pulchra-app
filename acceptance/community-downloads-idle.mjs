import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {randomBytes, randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('a community with no active downloads has no sidebar download indicator', {timeout:90000}, async t => {
  const dataRoot = await testDirectory(t, 'downloads-idle-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort:59200, signal:t.signal});
  let browser, page;
  onCleanup(t, async attempt => {
    if (page) await attempt(async () => t.diagnostic((await page.locator('body').innerText()).slice(0,2000)));
    await attempt(() => browser?.close());
    await attempt(() => bridge.server.closeAllConnections());
    await attempt(() => bridge.stop());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  page = await browser.newPage();
  page.on('pageerror', error => t.diagnostic(error.message));
  page.setDefaultTimeout(20000);
  const snapshots = [];
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname:'127.0.0.1', port:bridge.server.address().port,
        path:new URL(incoming.url()).pathname, method:incoming.method(),
        headers:{...incoming.headers(), host:'127.0.0.1:4200'}}, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status:res.statusCode, headers:res.headers, body:Buffer.concat(chunks)}));
      });
      req.on('error', reject); req.end(incoming.postDataBuffer());
    });
    if (incoming.postDataJSON()?.command === 'network.downloads' && response.status === 200) {
      snapshots.push(JSON.parse(response.body).value);
    }
    await route.fulfill(response);
  });
  await page.goto('http://127.0.0.1:4200');
  const passphrase = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username', {exact:true}).fill('IdleDownloadOwner');
  await page.getByLabel('Password', {exact:true}).fill(passphrase);
  await page.getByLabel('Repeat password', {exact:true}).fill(passphrase);
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Create Account', exact:true}).click();
  await page.getByRole('heading', {name:'My Communities', exact:true}).waitFor();
  await page.getByRole('button', {name:'Create community', exact:true}).click();
  await page.getByLabel('Community name', {exact:true}).fill('Idle download acceptance');
  await page.getByRole('button', {name:'Create community', exact:true}).click();
  await page.waitForURL('**/message-boards');
  // Wait for real host observations, including the normal completion grace period.
  const deadline = Date.now() + 15000;
  while (snapshots.length < 5 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const latest = snapshots.at(-1);
  assert.ok(snapshots.length >= 5, 'The real host returned repeated download snapshots');
  assert.ok(latest.every(row => !row.connected), JSON.stringify(latest));
  assert.equal(await page.locator('.community-banner community-downloads button').count(), 0,
    `No indicator should appear without connected peers: ${JSON.stringify(latest)}`);
  t.diagnostic('Real disconnected community shows no sidebar download indicator.');
});
