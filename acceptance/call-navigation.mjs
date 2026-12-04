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
test('voice call and popout survive navigation away from message boards', {timeout:90000}, async t => {
  const dataRoot = await testDirectory(t, 'call-navigation-');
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
  host = await startAccountHost({consent:true}, {dataRoot, credentialService, listenerPort:58864, signal:t.signal});
  await host.request('account.enroll', {username:'CallNavigationAcceptance',
    passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Call navigation', description:'', visibility:'private'});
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
  try { await page.getByRole('tab', {name:'Voice Chat', exact:true}).waitFor(); }
  catch (error) { t.diagnostic(await page.locator('body').innerText()); throw error; }
  await page.getByRole('tab', {name:'Voice Chat', exact:true}).click();
  await page.locator('channel-call-tab .call-join').click();
  await page.getByRole('button', {name:'Leave call', exact:true}).waitFor();
  // Active call controls can collapse the channel tabs into their menu.
  const messages = page.getByRole('tab', {name:'Channel Messages', exact:true});
  if (await messages.isVisible()) await messages.click();
  else {
    await page.getByRole('button', {name:'Open channel views menu', exact:true}).click();
    await page.getByRole('menuitem', {name:'Channel Messages', exact:true}).click();
  }
  const popout = page.getByRole('complementary', {name:'Active channel call'});
  await popout.waitFor();
  await popout.locator('.call-popout-channel').press('Alt+ArrowLeft');
  const before = await page.evaluate(() => {
    const component = window.ng.getComponent(document.querySelector('call-popout'));
    window.navigationCall = component.calls;
    window.navigationStream = component.calls.localStream();
    window.navigationPopout = component;
    return component.position();
  });
  const openHub = async () => {
    await page.getByRole('button', {name:'Open communities', exact:true}).click();
    await page.getByRole('link', {name:'Community hub', exact:true}).click();
    await page.waitForURL('**/community-hub');
  };
  await openHub();
  try { await popout.waitFor({timeout:3000}); }
  catch (error) {
    t.diagnostic(JSON.stringify(await page.evaluate(() => ({
      url:location.href, inCall:window.navigationCall?.inCall(),
      popouts:document.querySelectorAll('call-popout').length,
      body:document.body.innerText,
    }))));
    throw error;
  }
  assert.deepEqual(await page.evaluate(() => {
    const component = window.ng.getComponent(document.querySelector('call-popout'));
    return {same:component === window.navigationPopout, position:component.position(),
      inCall:component.calls.inCall(), sameStream:component.calls.localStream() === window.navigationStream,
      live:window.navigationStream.getAudioTracks().every(track => track.readyState === 'live')};
  }), {same:true, position:before, inCall:true, sameStream:true, live:true});
  await popout.getByRole('button', {name:'Mute microphone', exact:true}).click();
  await popout.getByRole('button', {name:'Unmute microphone', exact:true}).waitFor();
  await popout.locator('.call-popout-channel').click();
  await page.waitForURL('**/message-boards?*channelTab=vc*');
  await popout.waitFor({state:'hidden'});
  await page.getByRole('button', {name:'Leave call', exact:true}).waitFor();
  await openHub();
  await popout.getByRole('button', {name:'Leave call', exact:true}).click();
  await popout.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(() => window.navigationCall.inCall()), false);
  assert.equal(await page.evaluate(() => window.navigationStream.getTracks().every(track => track.readyState === 'ended')), true);
});

