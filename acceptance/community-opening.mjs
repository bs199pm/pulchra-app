import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {request} from 'node:http';
import {randomBytes, randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('community opening uses a shared skeleton until rules arrive', {timeout:180000}, async t => {
  const root = await testDirectory(t, 'community-opening-');
  const service = `pulchra-account-acceptance-${randomUUID()}`;
  const origin = process.env.PULCHRA_FRONTEND_URL ?? 'http://127.0.0.1:4200';
  let host, bridge, browser, page, gate;
  const channelsGate=Promise.withResolvers();
  onCleanup(t, async attempt => {
    gate?.resolve();channelsGate.resolve();
    if (!t.passed && page) await attempt(async () => {
      t.diagnostic((await page.locator('body').innerText()).slice(-4000));
      await page.screenshot({path:'test-results/community-opening-failure.png',fullPage:true});
    });
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(service));
  });
  host = await startAccountHost({consent:true}, {dataRoot:path.join(root,'account'),credentialService:service,
    listenerPort:58963,signal:t.signal});
  await host.request('account.enroll',{username:'LoadingOwner',passphrase:'Acceptance!7'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'Loading acceptance'});
  bridge=createBridge({origin,launch:async()=>host,signal:t.signal});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  page=await browser.newPage({viewport:{width:1400,height:1000}});
  page.setDefaultTimeout(10000);
  await page.route('**/api/**', async route => {
    const incoming=route.request(), body=incoming.postData() ?? '';
    const pending=body.includes('read_rules') ? gate : /"kind"\s*:\s*"channels"/.test(body) ? channelsGate : null;
    const response=await new Promise((resolve,reject)=> {
      const req=request({hostname:'127.0.0.1',port:bridge.server.address().port,path:new URL(incoming.url()).pathname,
        method:incoming.method(),headers:{...incoming.headers(),host:new URL(origin).host}},res=> {
        const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });req.on('error',reject);req.end(incoming.postDataBuffer());
    });
    if (pending) await pending.promise;
    await route.fulfill(response);
  });
  gate=Promise.withResolvers();
  await page.goto(`${origin}/message-boards`);
  const loading=page.locator('community-rules-gate');
  await loading.waitFor();
  await loading.locator('app-skeleton-layout[layout="community"]').waitFor();
  assert.doesNotMatch(await loading.innerText(), /Opening community|Connecting to the community|Try again/);
  assert.ok(await loading.locator('app-skeleton').count() > 10);
  const headerPlaceholder=await loading.locator('.channel-banner-area').boundingBox();
  const headerIconPlaceholder=await loading.locator('.channel-title ng-icon').boundingBox();
  const actionPlaceholders=await loading.locator('.channel-actions [data-slot="tabs-trigger"]').evaluateAll(els => els.map(el => ({x:el.getBoundingClientRect().x,width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height,disabled:el.disabled})));
  assert.equal(actionPlaceholders.length,6);
  assert.ok(actionPlaceholders.every(action => action.disabled));
  const channelPlaceholder=await loading.locator('.channel-row').first().boundingBox();
  const iconPlaceholder=await loading.locator('.channel-icon').first().boundingBox();
  await page.screenshot({path:'test-results/community-opening-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  assert.ok(await loading.evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.screenshot({path:'test-results/community-opening-mobile.png',fullPage:true});
  gate.resolve();gate=null;
  const catalogLoading=page.locator('app-skeleton-layout[layout="conversation"]');
  await catalogLoading.waitFor();
  assert.doesNotMatch(await page.locator('app-message-boards').innerText(), /Loading message boards|Reading the local protocol view/);
  await page.screenshot({path:'test-results/channel-catalog-loading-mobile.png',fullPage:true});
  await page.setViewportSize({width:1400,height:1000});
  await page.screenshot({path:'test-results/channel-catalog-loading-desktop.png',fullPage:true});
  channelsGate.resolve();
  await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
  await loading.waitFor({state:'hidden'});
  const header=await page.locator('channel-display .channel-banner-area').boundingBox();
  const headerIcon=await page.locator('channel-display channel-header channel-name ng-icon').boundingBox();
  for (const property of ['width','height']) assert.equal(headerIconPlaceholder[property],headerIcon[property], `header hash ${property}`);
  for (const property of ['x','y','width','height']) assert.ok(Math.abs(headerPlaceholder[property]-header[property]) <= 1,
    `header ${property}: skeleton ${headerPlaceholder[property]}, loaded ${header[property]}`);
  const actions=await page.locator('channel-display .channel-actions [data-slot="tabs-trigger"]').evaluateAll(els => els.map(el => ({x:el.getBoundingClientRect().x,width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height})));
  assert.equal(actions.length, actionPlaceholders.length);
  actions.forEach((action,index) => {for (const property of ['x','width','height']) assert.ok(Math.abs(action[property]-actionPlaceholders[index][property]) <= 1, `header action ${index} ${property}`);});
  const channel=await page.locator('channel-list .channel-button').first().boundingBox();
  const icon=await page.locator('channel-list .channel-icon-container').first().boundingBox();
  for (const property of ['x','y','width','height']) {
    assert.ok(Math.abs(channelPlaceholder[property]-channel[property]) <= 1,
      `channel ${property}: skeleton ${channelPlaceholder[property]}, loaded ${channel[property]}`);
  }
  for (const property of ['width','height']) {
    assert.ok(Math.abs(iconPlaceholder[property]-icon[property]) <= 1,
      `channel icon ${property}: skeleton ${iconPlaceholder[property]}, loaded ${icon[property]}`);
  }
  await page.screenshot({path:'test-results/community-opening-loaded.png',fullPage:true});
});
