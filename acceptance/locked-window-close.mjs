import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {_electron as electron} from 'playwright-core';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {launchBackground} from './background-fixture.mjs';

test('closing the locked desktop survives focus restoration during the mouse gesture', {timeout:90000}, async t => {
  const root = await testDirectory(t, 'locked-close-');
  const service = `pulchra-account-acceptance-${randomUUID()}`;
  const executablePath = process.env.PULCHRA_DESKTOP_EXECUTABLE
    ?? path.join(process.env.LOCALAPPDATA, 'Programs/Pulchra Desktop/Pulchra Desktop.exe');
  const env = {...process.env, PULCHRA_DESKTOP_DATA_ROOT:path.join(root, 'account'),
    PULCHRA_DESKTOP_CREDENTIAL_SERVICE:service, PULCHRA_DESKTOP_LISTENER_PORT:'58909'};
  delete env.ELECTRON_RUN_AS_NODE;
  let desktop, background, page;
  onCleanup(t, async attempt => {
    if (!t.passed && page && !page.isClosed()) await attempt(async () => t.diagnostic((await page.locator('body').innerText()).slice(0, 2000)));
    await attempt(() => desktop?.close());
    await attempt(() => background?.close());
    await attempt(() => cleanupCredentials(service));
  });
  background = await launchBackground({executablePath, env});
  desktop = await electron.launch({executablePath, env});
  page = await desktop.firstWindow();
  page.setDefaultTimeout(15000);
  await page.waitForLoadState('domcontentloaded');
  await page.locator('.account-titlebar').waitFor();
  // Keep the production preload, native focus IPC and real background SDK.
  // Serve only UI assets from the current release-mode Angular dev server.
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/')) return route.continue();
    const response = await route.fetch({url:`http://127.0.0.1:4200${url.pathname}${url.search}`});
    await route.fulfill({response});
  });
  await page.reload();
  await page.getByLabel('Username', {exact:true}).fill('LockedClose');
  const password = `Acceptance!7${randomUUID()}`;
  await page.getByLabel('Password', {exact:true}).fill(password);
  await page.getByLabel('Repeat password', {exact:true}).fill(password);
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Create Account', exact:true}).click();
  await page.locator('user-profile').waitFor();
  const primary = await desktop.browserWindow(page);
  await primary.evaluate(window => window.blur());
  await page.locator('.focus-shield').waitFor();
  const close = page.locator('.focus-shield').getByRole('button', {name:'Close window', exact:true});
  const rect = await close.boundingBox();
  assert.ok(rect);
  let closed;
  const closing = new Promise(resolve => {closed = resolve;});
  page.once('close', () => closed());
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  if (!page.isClosed()) {
    // Recreate the native activation race: unlock replaces the pressed button
    // before mouseup, which must not discard the requested window action.
    try {
      await primary.evaluate(window => window.focus());
      await page.locator('.focus-shield').waitFor({state:'hidden'});
      await page.mouse.up();
    } catch (error) { if (!page.isClosed()) throw error; }
  }
  const outcome = await Promise.race([closing.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 2000))]);
  assert.equal(outcome, true, 'Close must close the native window even when focus restoration replaces its titlebar.');
});
