import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {onCleanup, testDirectory} from './test-workspace.mjs';

test('community switcher closes once without disappearing and reopening', {timeout: 90000}, async t => {
  const origin = process.env.PULCHRA_FRONTEND_URL ?? 'http://127.0.0.1:4200';
  const dataRoot = await testDirectory(t, 'community-switcher-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({origin, dataRoot, credentialService, listenerPort: 58821, signal: t.signal});
  let browser, heldSelection = null, releaseSelection = () => {};
  onCleanup(t, async attempt => {
    releaseSelection();
    await attempt(() => browser?.close());
    await attempt(() => bridge.stop());
    await attempt(() => bridge.server.closeAllConnections());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    if (incoming.method() === 'POST' && incoming.postDataJSON()?.command === 'community.select' && heldSelection) await heldSelection;
    const response = await new Promise((resolve, reject) => {
      const upstream = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(),
        headers: {...incoming.headers(), host: new URL(origin).host}}, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      });
      upstream.on('error', reject); upstream.end(incoming.postDataBuffer());
    });
    await route.fulfill(response);
  });
  await page.goto(origin);
  const password = `Acceptance!7${randomUUID()}`;
  await page.getByLabel('Username', {exact: true}).fill('SwitcherAcceptance');
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByLabel('Repeat password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Create Account', exact: true}).click();
  await page.getByRole('heading', {name: 'My Communities', exact: true}).waitFor();
  const host = await bridge.open();
  await host.request('community.create', {display_name: 'Switcher Alpha'});
  await host.request('community.add');
  await host.request('community.create', {display_name: 'Switcher Beta'});
  await page.reload();
  for (const name of ['Switcher Alpha', 'Switcher Beta', 'Switcher Alpha', 'Switcher Beta']) {
    await page.getByRole('button', {name: 'Open communities', exact: true}).click();
    heldSelection = new Promise(resolve => {releaseSelection = resolve;});
    await page.evaluate(() => {
      window.switcherWatch = {closed: false, reopened: false, concealed: false, done: false};
      const check = () => {
        const watch = window.switcherWatch, sheet = document.querySelector('.community-sheet');
        const open = sheet?.getAttribute('data-state') === 'open';
        if (!open) watch.closed = true;
        else if (watch.closed) watch.reopened = true;
        if (sheet && document.querySelector('.cdk-overlay-container')?.classList.contains('focus-concealed')) watch.concealed = true;
        if (!watch.done) requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });
    await page.locator(`.community-sheet button[aria-label="Open ${name}"]`).click();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('.community-sheet[data-state="open"]').count(), 0, 'Switcher starts closing before selection completes');
    assert.equal(await page.locator('.cdk-overlay-container').evaluate(element => element.classList.contains('focus-concealed')), false);
    heldSelection = null; releaseSelection();
    await page.locator('.community-banner community-card').getByRole('heading', {name, exact: true}).waitFor();
    await page.getByRole('textbox', {name: 'New message text', exact: true}).waitFor();
    await page.locator('.community-sheet').waitFor({state: 'hidden'});
    const watch = await page.evaluate(() => {window.switcherWatch.done = true; return window.switcherWatch;});
    assert.equal(watch.reopened, false, 'Closed switcher never reopens during the transition');
    assert.equal(watch.concealed, false, 'Closing animation is never hidden by the privacy shield');
    t.diagnostic(`Switched to ${name}; switcher closed once without conceal/reveal.`);
  }
  assert.deepEqual(failures, []);
});
