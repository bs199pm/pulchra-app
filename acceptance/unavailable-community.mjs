import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {open, access} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {request} from 'node:http';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('unopenable communities can be purged without blanking the signed-in hub', {timeout:180000}, async t => {
  const dataRoot = await testDirectory(t, 'unavailable-community-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const binary = process.env.PULCHRA_ISOLATION_HOST;
  const options = {binary, dataRoot, credentialService, listenerPort:58864, signal:t.signal};
  let host, bridge, browser, releaseLeave;
  onCleanup(t, async attempt => {
    releaseLeave?.();
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    if (bridge?.server.listening) {
      bridge.server.closeAllConnections();
      await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    }
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(credentialService));
  });
  const auth = {username:'IsolationOwner', passphrase:'Isolation correct horse battery 7!', mfa_code:null};
  const communityPath = id => path.join(dataRoot, 'native/Pulchra/communities', id);
  const breakCommunity = async id => {
    const db = await open(path.join(communityPath(id), 'community-administration.sqlite3'), 'r+');
    try { await db.write(Buffer.alloc(4), 0, 4, 60); } finally { await db.close(); }
  };
  host = await startAccountHost({consent:true}, options);
  await host.request('account.enroll', {...auth, mfa_code:undefined, enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Broken community'});
  const bad = (await host.request('community.list', {}))[0].community_id;
  await host.request('community.add', {});
  await host.request('community.create', {display_name:'Healthy community'});
  const good = (await host.request('community.list', {})).find(row => row.community_id !== bad).community_id;
  await host.request('community.select', {community_id:bad});
  await host.stop(); host = undefined;
  await breakCommunity(bad);
  host = await startAccountHost({consent:true}, options);
  assert.equal((await host.request('account.status', {})).kind, 'ready');
  await assert.rejects(host.request('community.leave', {community_id:bad}), 'locked accounts cannot purge');
  await host.request('account.authenticate', auth);
  await host.request('core.handshake', await host.request('core.binding', {}));
  await host.request('core.command', {correlation_id:'correlation_isolation-unlock', idempotency_key:'idempotency_isolation-unlock',
    command:{kind:'begin_unlock', args:{method:'operating_system'}}});
  let rows = await host.request('community.list', {});
  assert.equal(rows.find(row => row.community_id === bad).admission_state, 'unavailable');
  assert.equal(rows.find(row => row.community_id === good).admission_state, 'active');
  await assert.rejects(host.request('community.select', {community_id:bad}));
  await host.request('community.select', {community_id:good});
  await host.request('account.lock', {});
  await host.request('account.add', {});
  const otherAuth = {username:'OtherOwner', passphrase:'Other isolation correct horse 8!', mfa_code:null};
  await host.request('account.enroll', {...otherAuth, mfa_code:undefined, enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Other account community'});
  const other = (await host.request('community.list', {}))[0].community_id;
  await assert.rejects(host.request('community.leave', {community_id:bad}), 'other accounts cannot purge');
  await host.request('account.lock', {});
  await host.request('account.authenticate', auth);
  await host.stop(); host = undefined;
  await breakCommunity(good);
  // Now every community is unavailable. The signed-in hub must retain its
  // presentation through leave and cleanup, with no database repair involved.
  const origin = process.env.PULCHRA_TEST_ORIGIN ?? 'http://127.0.0.1:58919';
  bridge = createBridge({...options, origin, frontendRoot:path.resolve('.package-work/ui/browser')});
  await new Promise(resolve => bridge.server.listen(58919, '127.0.0.1', resolve));
  await (await bridge.open()).request('account.authenticate', auth);
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  const page = await browser.newPage(); page.setDefaultTimeout(20000);
  let leaveStarted, leaveGate;
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    if (incoming.method() === 'POST' && incoming.postDataJSON()?.command === 'community.leave') {
      leaveStarted?.();
      await leaveGate;
    }
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(),
        headers: {...incoming.headers(), host: new URL(origin).host}}, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      });
      req.on('error', reject); req.end(incoming.postDataBuffer());
    });
    await route.fulfill(response);
  });
  await page.goto(`${origin}/community-hub`);
  const hubHeading = page.locator('#my-communities-title');
  try {await hubHeading.waitFor();}
  catch (error) {t.diagnostic(`${page.url()}\n${await page.locator('body').innerText()}`); throw error;}
  const unavailable = page.getByRole('list', {name:'My Communities', exact:true});
  await unavailable.getByRole('button', {name:'Leave community', exact:true}).nth(1).waitFor();
  assert.equal(await unavailable.getByRole('button', {name:'Leave community', exact:true}).count(), 2);
  for (const width of [1920, 390]) {
    await page.setViewportSize({width, height:1080});
    assert.equal(await page.locator('.empty-communities').count(), 0, 'unavailable communities are not an empty hub');
    for (const entry of await unavailable.locator('li').all()) {
      const card = await entry.locator('community-card').boundingBox();
      const button = await entry.getByRole('button', {name:'Leave community', exact:true}).boundingBox();
      assert.ok(card && button && button.x >= card.x && button.y >= card.y &&
        button.x + button.width <= card.x + card.width && button.y + button.height <= card.y + card.height,
        `leave icon stays inside the card at ${width}px`);
    }
  }
  await unavailable.getByRole('button', {name:'Leave community', exact:true}).first().click();
  await page.getByRole('alertdialog').getByRole('button', {name:'Cancel', exact:true}).click();
  await access(communityPath(bad)); await access(communityPath(good));
  for (let remaining = 2; remaining > 0; remaining--) {
    const started = new Promise(resolve => {leaveStarted = resolve;});
    leaveGate = new Promise(resolve => {releaseLeave = resolve;});
    await unavailable.getByRole('button', {name:'Leave community', exact:true}).first().click();
    await page.evaluate(() => {
      window.leaveHubMissing = false;
      window.watchingLeave = true;
      const inspect = () => {
        if (!window.watchingLeave) return;
        if (!document.querySelector('app-community-hub')?.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})) window.leaveHubMissing = true;
        requestAnimationFrame(inspect);
      };
      requestAnimationFrame(inspect);
    });
    await page.getByRole('alertdialog').getByRole('button', {name:'Leave community', exact:true}).click();
    await started;
    try {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await hubHeading.isVisible(), true, 'Leaving must retain the hub while native cleanup is pending');
    } finally {releaseLeave(); leaveGate = null;}
    await page.waitForFunction(count => document.querySelectorAll('ul[aria-label="My Communities"] li').length === count, remaining - 1);
    await page.waitForFunction(() => document.querySelector('.community-list-controls button')?.disabled === false);
    assert.equal(await page.evaluate(() => {window.watchingLeave = false; return window.leaveHubMissing;}), false,
      'The hub must stay visible through leave and session refresh');
    assert.equal(new URL(page.url()).pathname, '/community-hub');
  }
  await assert.rejects(access(communityPath(bad)));
  await assert.rejects(access(communityPath(good)));
  await access(communityPath(other));
  await browser.close(); browser = undefined;
  await bridge.stop(); bridge.server.closeAllConnections();
  await new Promise(resolve => bridge.server.close(resolve)); bridge = undefined;
  host = await startAccountHost({consent:true}, options);
  await host.request('account.authenticate', auth);
  assert.deepEqual(await host.request('community.list', {}), []);
  await host.request('community.create', {display_name:'Replacement community'});
  assert.equal((await host.request('community.list', {}))[0].admission_state, 'active');
  await host.request('account.lock', {});
  await host.request('account.authenticate', otherAuth);
  assert.equal((await host.request('community.list', {}))[0].community_id, other);
  await host.request('account.lock', {});
  await host.request('account.authenticate', auth);
  assert.equal((await host.request('community.list', {}))[0].community_name, 'Replacement community');
});
