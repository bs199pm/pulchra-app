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
test('channel context menu quick joins a real voice call without enabling the camera', {timeout:90000}, async t => {
  const dataRoot = await testDirectory(t, 'channel-quick-join-');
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
  await host.request('account.enroll', {username:'QuickJoinAcceptance',
    passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Quick join', description:'', visibility:'private'});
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
  await page.getByRole('button',{name:/Create (uncategorized message board|message board in)/}).first().click();
  await page.locator('#create-channel-name').fill('Other channel');
  await page.getByRole('button',{name:'Create message board',exact:true}).click();
  await page.getByRole('heading',{name:'Create a message board',exact:true}).waitFor({state:'hidden'});
  await page.locator('channel-list .channel-button').filter({hasText:'Other channel'}).click();
  const channel=page.locator('channel-list .channel-button').first();
  await channel.click({button:'right'});
  const join=page.getByRole('menuitem',{name:'Join voice chat',exact:true});
  await join.waitFor({timeout:3000});
  await join.click({timeout:3000});
  await page.getByRole('button',{name:'Leave call',exact:true}).waitFor();
  const runtimeState = () => page.evaluate(() => {
    const calls=window.ng.getComponent(document.querySelector('channel-list')).calls;
    return {inCall:calls.inCall(),channel:calls.activeChannelID(),camera:calls.cameraEnabled(),live:calls.localStream()?.getAudioTracks().every(track=>track.readyState==='live')};
  });
  const joined=await runtimeState();
  assert.equal(joined.inCall,true); assert.equal(joined.camera,false); assert.equal(joined.live,true);
  await page.waitForURL(url=>url.searchParams.get('channelTab')==='vc' && url.searchParams.get('selectedChannelID')===joined.channel,{timeout:3000});
  await page.locator('channel-call-tab .call-stage').waitFor();
  assert.equal(await page.getByRole('complementary',{name:'Active channel call'}).count(),0,'Quick join opens the full VC instead of leaving it in a popout');

  await channel.click({button:'right'});
  assert.equal(await join.count(),0,'Already joined channels have no join action');
  assert.equal(await page.getByRole('menuitem',{name:/Leave (voice chat|call)/}).count(),0);
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Leave call',exact:true}).click();
  await channel.click({button:'right'});
  await join.waitFor();
  await page.screenshot({path:'test-results/channel-quick-join.png'});
  await page.keyboard.press('Escape');
  assert.equal((await runtimeState()).inCall,false);
});
