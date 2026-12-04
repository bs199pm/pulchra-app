import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('hub cards align and pending join checks recover without a button', {timeout:90000}, async t => {
  const dataRoot = await testDirectory(t, 'hub-layout-');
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
  // Control only the admission response to exercise a missed wake and a failed
  // check deterministically; accounts, cards and rendering use the real host.
  let polls = 0, complete = false, failNext = false;
  await page.route('**/api/invoke', async route => {
    if (route.request().postDataJSON().command !== 'setup.poll') return route.continue();
    polls++;
    if (failNext) { failNext = false; return route.fulfill({status:503, contentType:'application/json', body:JSON.stringify({code:'host_request_failed'})}); }
    return route.fulfill({contentType:'application/json', body:JSON.stringify({value:{phase:complete ? 'complete' : 'waiting_for_approval', invite_uri:null, expires_at_unix_ms:null,
      preview:complete ? null : {community_id:'network_pending-test', community_name:'Pending test', description:'', created_at_unix_ms:Date.now(), approval_required:true, approximate_member_count:1, avatar_data_url:null, banner_data_url:null}, pending_request:null}})});
  });
  await page.goto('http://127.0.0.1:4200/login');
  await page.getByLabel('Username', {exact:true}).fill('HubLayout');
  await page.getByLabel('Password', {exact:true}).fill(passphrase);
  await page.getByRole('button', {name:'Login', exact:true}).click();
  await page.waitForURL('**/message-boards');
  await page.goto('http://127.0.0.1:4200/community-hub');
  try { await page.getByText('Awaiting approval', {exact:true}).waitFor({timeout:10000}); }
  catch (error) { t.diagnostic(JSON.stringify({polls,url:page.url(),body:await page.locator('body').innerText()})); throw error; }
  assert.equal(await page.locator('.my-communities .community-grid').count(), 1);
  assert.equal(await page.locator('.my-communities .community-card').count(), 3);
  assert.equal(await page.getByRole('button', {name:'Pending requests (1)', exact:true}).count(), 0);
  assert.equal(await page.getByText('Join not confirmed.', {exact:false}).count(), 0);
  assert.equal(await page.getByRole('button', {name:'Check join status'}).count(), 0);
  const cards = page.locator('.my-communities .community-card');
  await cards.nth(1).waitFor();
  for (const width of [1280, 390]) {
    await page.setViewportSize({width, height:900});
    const boxes = await cards.evaluateAll(nodes => nodes.map(node => {
      const description = node.querySelector('.community-card__details > p');
      return {height:node.getBoundingClientRect().height, description:description.getBoundingClientRect().height,
        lineHeight:parseFloat(getComputedStyle(description).lineHeight), clamp:getComputedStyle(description).webkitLineClamp};
    }));
    assert.ok(Math.abs(boxes[0].height - boxes[1].height) < 1);
    for (const box of boxes) { assert.equal(box.clamp, '2'); assert.ok(Math.abs(box.description - box.lineHeight * 2) < 1); }
    await page.screenshot({path:`test-results/community-hub-${width}.png`});
  }
  failNext = true;
  const beforeFailure = polls;
  await new Promise((resolve, reject) => { const timer = setInterval(() => {if (polls > beforeFailure) { clearInterval(timer); clearTimeout(timeout); resolve(); }}, 50); const timeout = setTimeout(() => {clearInterval(timer); reject(new Error('No automatic recheck'));}, 8000); });
  complete = true;
  await page.getByText('Awaiting approval', {exact:true}).waitFor({state:'hidden', timeout:10000});
  assert.ok(polls > beforeFailure + 1, 'A later background check recovered after the failed check');
});

