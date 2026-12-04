import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Run with the development frontend served on 4201. All account data is disposable.
test('emoji tooltips dismiss while scrolling and after virtual rows are recycled', {timeout:90000}, async t => {
  const dataRoot = await testDirectory(t, 'emoji-tooltip-scroll-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let host, bridge, browser, page;
  onCleanup(t, async attempt => {
    await attempt(() => page?.unrouteAll({behavior:'ignoreErrors'}));
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    await attempt(() => host?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent:true}, {dataRoot, credentialService, listenerPort:58865, signal:t.signal});
  await host.request('account.enroll', {username:'EmojiTooltipAcceptance',
    passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Emoji tooltips', description:'', visibility:'private'});
  await host.request('core.handshake', SDK_BINDING);
  bridge = createBridge({origin:'http://127.0.0.1:4201', launch:async () => host});
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${bridge.server.address().port}`;
  browser = await chromium.launch({channel:'msedge', headless:true,
    args:['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
  page = await browser.newPage({viewport:{width:1920, height:1080}});
  page.on('pageerror', error => t.diagnostic(error.message));
  page.setDefaultTimeout(15000);
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const response = await route.fetch({url:origin + url.pathname + url.search,
      headers:{...route.request().headers(), host:'127.0.0.1:4201'}});
    await route.fulfill({response});
  });
  await page.goto('http://127.0.0.1:4201/message-boards');
  const verifyPicker = async () => {
    const picker = page.locator('emoji-panel');
    const viewport = picker.locator('cdk-virtual-scroll-viewport');
    await viewport.waitFor();
    const first = picker.locator('.grid-cell').first();
    await first.hover();
    const label = await first.getAttribute('aria-label');
    await page.getByRole('tooltip').waitFor();
    // A small scroll keeps the same button beneath a stationary pointer, so
    // pointerleave cannot accidentally hide a missing scroll dismissal.
    await viewport.evaluate(element => element.scrollTo({top:1}));
    await page.waitForTimeout(400);
    assert.equal(await page.getByRole('tooltip').count(), 0, 'Scrolling dismisses the tooltip without pointer movement');
    await page.mouse.move(10, 300);
    await first.hover();
    await page.getByRole('tooltip').waitFor();
    // Recycle the hovered row without moving the pointer. CDK caches these views,
    // so destroying the directive cannot be relied on to dismiss its tooltip.
    await viewport.evaluate(element => element.scrollTo({top:1200}));
    await page.mouse.move(10, 300);
    await page.waitForTimeout(1200);
    assert.equal(await page.getByRole('tooltip').count(), 0, `No stale tooltip for ${label} after scrolling`);
    for (let i = 0; i < 3; i++) {
      await viewport.hover({position:{x:80, y:100}});
      await page.getByRole('tooltip').waitFor();
      await page.mouse.wheel(0, 420);
      await page.mouse.move(10, 300);
      await page.waitForTimeout(1200);
      assert.equal(await page.getByRole('tooltip').count(), 0, 'Wheel scrolling leaves no orphan tooltip');
    }
    await page.keyboard.press('Escape');
    await picker.waitFor({state:'hidden'});
    assert.equal(await page.getByRole('tooltip').count(), 0);
  };
  await page.getByRole('button', {name:'Insert emoji', exact:true}).click();
  await verifyPicker();
  await page.getByRole('textbox', {name:'New message text', exact:true}).fill('Reaction tooltip scrolling');
  await page.getByRole('button', {name:'Send message', exact:true}).click();
  const message = page.locator('user-message').filter({hasText:'Reaction tooltip scrolling'}).first();
  await message.hover();
  await message.getByRole('button', {name:'Add reaction', exact:true}).click();
  await verifyPicker();
});
