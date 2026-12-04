import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';

test('first login waits for native connection startup without a false service warning', {timeout: 90000}, async t => {
  const dataRoot = await testDirectory(t, 'connection-startup-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let browser, bridge, releaseStart;
  onCleanup(t, async attempt => {
    releaseStart?.();
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  bridge = createBridge({origin: null, dataRoot, credentialService, listenerPort: 59600, signal: t.signal,
    frontendRoot: path.resolve('.package-work/ui/browser')});
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const username = 'StartupAcceptance', password = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.goto(`http://127.0.0.1:${bridge.server.address().port}`);
  await page.getByLabel('Username', {exact: true}).fill(username);
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByLabel('Repeat password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Create Account', exact: true}).click();
  await page.getByRole('heading', {name: 'My Communities', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  await page.getByLabel('Community name', {exact: true}).fill('Startup Community');
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  await page.getByRole('textbox', {name: 'New message text', exact: true}).waitFor();
  await page.evaluate(async () => {
    const response = await fetch('/api/invoke', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Pulchra-UI': '1'},
      body: JSON.stringify({command: 'account.lock', request: {}})});
    if (!response.ok) throw new Error('Could not lock disposable account');
  });
  await page.getByRole('heading', {name: 'Sign in', exact: true}).waitFor();
  const pending = new Promise(resolve => {releaseStart = resolve;});
  let starts = 0, startSeen;
  const started = new Promise(resolve => {startSeen = resolve;});
  // Hold only the start request; all state comes from the real host unchanged.
  await page.route('**/api/invoke', async route => {
    if (route.request().postDataJSON()?.command === 'network.start') {
      starts++;
      startSeen();
      await pending;
    }
    await route.continue();
  });
  await page.evaluate(() => {
    window.startupWarnings = [];
    new MutationObserver(() => {
      const text = document.body.innerText;
      if (text.includes("automatic connection service is not running")) window.startupWarnings.push(text);
    }).observe(document.body, {childList: true, subtree: true, characterData: true});
  });
  await page.getByLabel('Username', {exact: true}).fill(username);
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Login', exact: true}).click();
  await started;
  await page.getByRole('textbox', {name: 'New message text', exact: true}).waitFor();
  // Keep startup pending long enough for both login callers and native status reads to settle.
  await page.waitForTimeout(500);
  assert.deepEqual(await page.evaluate(() => window.startupWarnings), [], 'No service-stopped popup while startup is pending');
  assert.equal(starts, 1, 'Concurrent login callers share a single connection start');
  const finished = page.waitForResponse(response => response.url().endsWith('/api/invoke') && response.request().postDataJSON()?.command === 'network.start');
  releaseStart();
  assert.equal((await finished).status(), 200);
  await page.getByRole('textbox', {name: 'New message text', exact: true}).fill('Connected after login');
  await page.getByRole('button', {name: 'Send message', exact: true}).click();
  await page.locator('user-message').getByText('Connected after login', {exact: true}).waitFor();
  assert.deepEqual(await page.evaluate(() => window.startupWarnings), []);
  t.diagnostic('Real account login remained usable during delayed startup and sent a message after startup completed.');
});
