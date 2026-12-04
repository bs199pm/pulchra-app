import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('settings loading follows the selected tab and matches the profile geometry', {timeout:90000}, async t => {
  const dataRoot = await testDirectory(t, 'settings-loading-');
  const credentialService = 'pulchra-account-acceptance-' + randomUUID();
  let host, bridge, browser, release;
  onCleanup(t, async attempt => {
    release?.();
    await attempt(() => browser?.close()); await attempt(() => bridge?.stop());
    if (bridge) { bridge.server.closeAllConnections(); if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve))); }
    await attempt(() => host?.stop()); await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent:true}, {dataRoot, credentialService, listenerPort:58953, signal:t.signal});
  await host.request('account.enroll', {username:'SettingsLoader', passphrase:'Acceptance!7' + randomUUID(), enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  bridge = createBridge({launch:async () => host});
  await new Promise(resolve => bridge.server.listen(4318, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  const page = await browser.newPage({viewport:{width:1280, height:900}});
  const gate = new Promise(resolve => release = resolve);
  await page.route('**/api/invoke', async route => {
    const request = route.request().postDataJSON();
    if (request.command === 'social.request' && request.request?.path === '/users/me/settings') await gate;
    await route.continue();
  });
  await page.goto('http://127.0.0.1:4200/a/u/settings');
  const nav = page.getByRole('navigation', {name:'Settings sections'});
  const shapes = new Set();
  for (const [tab, name] of [['profile','Profile'], ['name-style','Name style'], ['theme','Profile theme'], ['privacy','Privacy']]) {
    await nav.getByRole('link', {name, exact:true}).click();
    const loader = page.locator(`[data-loading-tab="${tab}"]`);
    await loader.waitFor();
    shapes.add(await loader.innerHTML());
    await page.screenshot({path:`test-results/settings-loading-${tab}.png`});
  }
  assert.equal(shapes.size, 4);
  for (const [name, selector] of [['Storage','app-storage-settings'], ['Content warnings','app-content-warning-settings'], ['Security','app-security-settings']]) {
    await nav.getByRole('link', {name, exact:true}).click();
    await page.locator(selector).waitFor();
    assert.equal(await page.locator('.settings-loading').count(), 0);
  }
  await nav.getByRole('link', {name:'Profile', exact:true}).click();
  const avatar = await page.locator('.settings-loading .avatar-editor__preview').boundingBox();
  const fields = await page.locator('.settings-loading .profile-fields').boundingBox();
  await page.setViewportSize({width:390, height:844});
  await page.screenshot({path:'test-results/settings-loading-mobile.png'});
  assert.equal(await page.locator('.settings-scroll').evaluate(el => el.scrollWidth > el.clientWidth), false);
  await page.setViewportSize({width:1280, height:900});
  release();
  await page.getByLabel('Display name', {exact:true}).waitFor();
  const actualAvatar = await page.locator('.settings-panel:not([hidden]) .avatar-editor__preview').boundingBox();
  const actualFields = await page.locator('.settings-panel:not([hidden]) .profile-fields').boundingBox();
  for (const key of ['x','y','width','height']) assert.ok(Math.abs(avatar[key] - actualAvatar[key]) <= 3, `Avatar ${key} aligns`);
  for (const key of ['x','y','width']) assert.ok(Math.abs(fields[key] - actualFields[key]) <= 3, `Fields ${key} align`);
});
