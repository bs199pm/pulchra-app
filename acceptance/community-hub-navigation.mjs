import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('hub cards open communities without an overflow menu', {timeout:90000}, async t => {
  const dataRoot = await testDirectory(t, 'hub-menu-');
  const credentialService = 'pulchra-account-acceptance-' + randomUUID();
  let host, bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close()); await attempt(() => bridge?.stop());
    if (bridge) { bridge.server.closeAllConnections(); if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve))); }
    await attempt(() => host?.stop()); await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent:true}, {dataRoot, credentialService, listenerPort:58954, signal:t.signal});
  const passphrase = 'Acceptance!7' + randomUUID();
  await host.request('account.enroll', {username:'HubLayout', passphrase, enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Short description', description:'One line.'});
  await host.request('community.add');
  await host.request('community.create', {display_name:'Long description', description:'A long community description that should occupy only two lines. '.repeat(8)});
  await host.request('account.lock');
  bridge = createBridge({launch:async () => host});
  await new Promise(resolve => bridge.server.listen(4318, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  const page = await browser.newPage({viewport:{width:1280, height:900}});
  await page.goto('http://127.0.0.1:4200/login');
  await page.getByLabel('Username', {exact:true}).fill('HubLayout');
  await page.getByLabel('Password', {exact:true}).fill(passphrase);
  await page.getByRole('button', {name:'Login', exact:true}).click();
  await page.waitForURL('**/message-boards');
  await page.goto('http://127.0.0.1:4200/community-hub');
  const open = page.getByRole('button', {name:'Open Short description',exact:true});
  await open.waitFor();
  assert.equal(await page.locator('.community-overflow').count(), 0);
  assert.equal(await page.getByRole('button', {name:/Actions for/}).count(), 0);
  await open.click();
  await page.waitForURL('**/message-boards');
});
