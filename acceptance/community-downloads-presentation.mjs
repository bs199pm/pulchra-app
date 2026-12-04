import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {randomBytes, randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('download popup shows only files and progress, stays above avatars, and fades out', {timeout:90000}, async t => {
  const dataRoot = await testDirectory(t, 'downloads-idle-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort:59200, signal:t.signal});
  let browser, page;
  onCleanup(t, async attempt => {
    if (page) await attempt(async () => t.diagnostic((await page.locator('body').innerText()).slice(0,2000)));
    await attempt(() => browser?.close());
    await attempt(() => bridge.server.closeAllConnections());
    await attempt(() => bridge.stop());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  page = await browser.newPage();
  page.on('pageerror', error => t.diagnostic(error.message));
  page.setDefaultTimeout(20000);
  let media = {phase:'idle', completed:0, total:null};
  let records = {phase:'complete',completed:12,total:12};
  let downloadPolls = 0;
  let communityId;
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname:'127.0.0.1', port:bridge.server.address().port,
        path:new URL(incoming.url()).pathname, method:incoming.method(),
        headers:{...incoming.headers(), host:'127.0.0.1:4200'}}, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status:res.statusCode, headers:res.headers, body:Buffer.concat(chunks)}));
      });
      req.on('error', reject); req.end(incoming.postDataBuffer());
    });
    if (incoming.postDataJSON()?.command === 'network.downloads' && response.status === 200) {
      const value = communityId ? [{community_id:communityId, connected:true, records, media}] : [];
      downloadPolls++;
      response.body = Buffer.from(JSON.stringify({value}));
      delete response.headers['content-length'];
    }
    await route.fulfill(response);
  });
  await page.goto('http://127.0.0.1:4200');
  const passphrase = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username', {exact:true}).fill('IdleDownloadOwner');
  await page.getByLabel('Password', {exact:true}).fill(passphrase);
  await page.getByLabel('Repeat password', {exact:true}).fill(passphrase);
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Continue', exact:true}).click();
  await page.getByRole('button', {name:'Create Account', exact:true}).click();
  await page.getByRole('heading', {name:'My Communities', exact:true}).waitFor();
  await page.getByRole('button', {name:'Create community', exact:true}).click();
  await page.getByLabel('Community name', {exact:true}).fill('Idle download acceptance');
  await page.getByRole('button', {name:'Create community', exact:true}).click();
  await page.waitForURL('**/message-boards');
  communityId = await page.evaluate(() => window.ng.getComponent(document.querySelector('app-message-boards')).boards.prototype.activeCommunity().community_id);
  const indicator = page.locator('.community-banner community-downloads button');
  // Feed routine record updates through the real polling service and sidebar.
  // These are controlled progress snapshots, not evidence of native transfers.
  const nextPoll = async () => {
    const previous = downloadPolls;
    while (downloadPolls === previous) await new Promise(resolve => setTimeout(resolve, 50));
    await page.waitForTimeout(200);
  };
  await nextPoll();
  for (const completed of [13,14,15]) {
    records = {phase:'complete',completed,total:completed};
    await nextPoll();
    assert.equal(await indicator.count(), 0, 'Routine record updates must not announce zero file downloads');
  }
  media = {phase:'downloading', completed:2, total:8};
  await indicator.waitFor();
  await indicator.click();
  const panel = page.getByRole('region', {name:'Community downloads'});
  await panel.waitFor();
  assert.equal((await panel.innerText()).replace(/\s+/g, ' ').trim(), '2 of 8 files downloaded 25%');
  assert.equal(await panel.getByRole('progressbar').getAttribute('aria-valuenow'), '25');
  // Exercise the same image layer that escapes from a channel avatar. Move it
  // beneath the panel so this remains a stacking test after the popup shrinks.
  const stacking = await page.evaluate(() => {
    const panel = document.querySelector('.download-panel');
    const content = document.querySelector('.home-board-sidebar-content');
    const avatar = document.querySelector('pm-user-display .profile-picture-container').cloneNode(true);
    avatar.setAttribute('data-download-overlap-probe', '');
    content.append(avatar);
    const bounds = panel.getBoundingClientRect();
    const parent = content.getBoundingClientRect();
    avatar.style.cssText = `position:absolute; left:${bounds.x + 10 - parent.x}px; top:${bounds.y + 10 - parent.y}px; width:22px; height:22px; z-index:3; pointer-events:auto`;
    content.style.overflow = 'visible';
    const front = document.elementFromPoint(bounds.x+20, bounds.y+20);
    const covered = panel.contains(front);
    avatar.remove(); content.style.overflow = '';
    return covered;
  });
  assert.equal(stacking, true, 'The popup must cover channel avatar media layers');
  media = {phase:'downloading', completed:3, total:null};
  await page.waitForFunction(() => document.querySelector('.download-panel')?.textContent.includes('3 files downloaded'));
  assert.equal(await panel.getByRole('progressbar').getAttribute('aria-valuenow'), null);
  await page.screenshot({path:'test-results/community-downloads-minimal.png'});
  await page.evaluate(() => {
    window.downloadFadeObserved = new Promise(resolve => {
      document.addEventListener('animationstart', function started(event) {
        if (!event.animationName.includes('download-fade-out')) return;
        document.removeEventListener('animationstart', started);
        const target = event.target;
        setTimeout(() => resolve({connected:target.isConnected, opacity:Number(getComputedStyle(target).opacity)}), 120);
      });
    });
  });
  media = {phase:'complete', completed:8, total:8};
  const faded = await page.evaluate(() => Promise.race([window.downloadFadeObserved, new Promise((_, reject) => setTimeout(() => reject(new Error('Completion did not fade')), 10000))]));
  assert.ok(faded.connected && faded.opacity > 0 && faded.opacity < 1, JSON.stringify(faded));
  await indicator.waitFor({state:'detached'});
  t.diagnostic('File count, determinate/indeterminate progress, avatar stacking and visible fade before removal verified in the real sidebar.');
});
