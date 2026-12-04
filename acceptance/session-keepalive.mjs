import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Serve Angular on 4200 without a bridge on 4318. Supply a host built with
// production-system-harness; only its disposable namespace allows short expiry.
test('idle unlocked app renews its real native session; focus shield allows expiry', {timeout:120000}, async t => {
  const binary = process.env.PULCHRA_ACCEPTANCE_HOST;
  assert.ok(binary, 'Supply the acceptance host executable');
  const dataRoot = await testDirectory(t, 'session-keepalive-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let host, bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    await attempt(() => host?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  const previousTimeout = process.env.PULCHRA_ACCEPTANCE_SESSION_TIMEOUT_MS;
  process.env.PULCHRA_ACCEPTANCE_SESSION_TIMEOUT_MS = '15000';
  try {
    host = await startAccountHost({consent:true}, {binary, dataRoot, credentialService, listenerPort:58868, signal:t.signal});
  } finally {
    if (previousTimeout === undefined) delete process.env.PULCHRA_ACCEPTANCE_SESSION_TIMEOUT_MS;
    else process.env.PULCHRA_ACCEPTANCE_SESSION_TIMEOUT_MS = previousTimeout;
  }
  const passphrase = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await host.request('account.enroll', {username:'KeepAliveAcceptance', passphrase,
    enable_mfa:false, enable_windows_hello:false, focus_pin:'2468'});
  await host.request('community.create', {display_name:'Keep alive acceptance'});
  await host.request('account.lock', {});
  bridge = createBridge({launch:async () => host});
  await new Promise((resolve, reject) => {bridge.server.once('error', reject); bridge.server.listen(4318, '127.0.0.1', resolve);});
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  const page = await browser.newPage();
  await page.clock.install();
  page.setDefaultTimeout(20000);
  let renewals = 0;
  page.on('response', async response => {
    if (response.url().endsWith('/api/invoke') && response.request().postDataJSON()?.command === 'account.keep_alive') {
      if (response.ok()) renewals++;
    }
  });
  await page.goto('http://127.0.0.1:4200');
  await page.getByLabel('Username', {exact:true}).fill('KeepAliveAcceptance');
  await page.getByLabel('Password', {exact:true}).fill(passphrase);
  await page.getByRole('button', {name:'Login', exact:true}).click();
  await page.getByRole('region', {name:'Selected message board'}).waitFor();
  // Speed only the renderer timer. Native time passes normally; no user input,
  // mocked session flags, or fabricated session-invalidation events are used.
  for (let i = 0; i < 4; i++) {
    const before = renewals;
    await page.clock.runFor(5 * 60_000);
    for (let wait = 0; renewals === before && wait < 100; wait++) await delay(50);
    assert.ok(renewals > before, 'Idle renderer must send its next keep-alive');
    await delay(5000);
    assert.equal(await page.getByRole('region', {name:'Selected message board'}).isVisible(), true);
    assert.equal((await host.request('account.events', {})).authenticated, true);
  }
  t.diagnostic('Unlocked rendered app stayed authenticated beyond the real 15-second native deadline without input.');
  // Renderer reattachment uses the actual native focus shield and PIN policy,
  // including in development where automatic blur shielding is disabled.
  await page.reload();
  await page.locator('focus-lock-screen').waitFor();
  const shieldRenewals = renewals;
  await page.clock.runFor(10 * 60_000);
  await page.getByRole('heading', {name:'Sign in', exact:true}).waitFor({timeout:25000});
  assert.equal(renewals, shieldRenewals, 'Focus shield must stop renewal');
  assert.equal(await page.locator('focus-lock-screen').count(), 0);
  assert.equal((await host.request('account.events', {})).authenticated, false);
  t.diagnostic('Leaving the focus shield up expired the real session and displayed login without interaction.');
});
