// Run against the frontend development server on port 4201; its proxy uses port 4318.
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';

import {startAccountHost} from '@pulchra/standard-library';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('account avatar crop selection, cancellation and stored size', {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t, 'account-avatar-crop-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  let host;
  const bridge=createBridge({launch:async (...args) => host=await startAccountHost(...args),origin:'http://127.0.0.1:4201',binary:process.env.PULCHRA_TEST_HOST,dataRoot,credentialService,listenerPort:58800,signal:t.signal,
    log:(line,meta) => {if (meta?.stream === 'stderr') t.diagnostic(line);}});
  let browser, page;
  onCleanup(t, async attempt => {
    await attempt(() => page?.unrouteAll({behavior:'ignoreErrors'}));
    await attempt(() => browser?.close()); await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  // Use the development proxy directly so native session events stay streamed.
  await new Promise((resolve,reject) => {
    bridge.server.once('error',reject);
    bridge.server.listen(4318,'127.0.0.1',resolve);
  });
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  page=await browser.newPage();
  page.setDefaultTimeout(15000);
  await page.goto('http://127.0.0.1:4201');
  await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor({timeout:20000});
  const username = 'BrowserAcceptance';
  const passphrase = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username',{exact:true}).fill(username);
  await page.getByLabel('Password',{exact:true}).fill(passphrase);
  await page.getByLabel('Repeat password',{exact:true}).fill(passphrase);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor({timeout:15000});

  await page.goto('http://127.0.0.1:4201/a/u/settings');
  const fixture = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 300; canvas.height = 600;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = 'red'; ctx.fillRect(0, 0, 300, 300);
    ctx.fillStyle = 'blue'; ctx.fillRect(0, 300, 300, 300); return canvas.toDataURL();
  });
  const file = {name: 'portrait.png', mimeType: 'image/png', buffer: Buffer.from(fixture.split(',')[1], 'base64')};
  const pick = () => page.getByLabel('Choose profile picture', {exact: true}).setInputFiles(file);
  await pick();
  await page.getByRole('heading', {name: 'Crop profile picture', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Zoom in', exact: true}).click();
  await page.getByRole('group', {name: 'Square crop position'}).press('End');
  await page.getByRole('button', {name: 'Use picture', exact: true}).click();
  const avatar = page.getByAltText('Selected profile picture', {exact: true});
  await avatar.waitFor();
  await avatar.evaluate(img => img.decode());
  assert.deepEqual(await avatar.evaluate(img => [img.naturalWidth, img.naturalHeight]), [128, 128]);
  const selected = await avatar.getAttribute('src');
  assert.deepEqual(await avatar.evaluate(img => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(64, 64, 1, 1).data];
  }), [0, 0, 255, 255], 'Bottom crop selects blue pixels');
  await pick();
  await page.getByRole('heading', {name: 'Crop profile picture', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Cancel', exact: true}).click();
  assert.equal(await avatar.getAttribute('src'), selected, 'Cancel preserves the prior selection');
  const saved = page.waitForResponse(response => response.url().endsWith('/api/invoke')
    && response.request().postDataJSON()?.request?.method === 'PATCH'
    && response.request().postDataJSON()?.request?.path === '/users/me');
  await page.getByRole('button', {name: 'Save changes', exact: true}).click();
  assert.equal((await (await saved).json()).value.status, 200);
  await page.reload();
  await avatar.waitFor();
  await avatar.evaluate(img => img.decode());
  assert.deepEqual(await avatar.evaluate(img => [img.naturalWidth, img.naturalHeight]), [128, 128]);
  const response = await host.request('social.request', {contract: 'pulchra-social/1', operation_id: randomUUID(),
    method: 'GET', path: '/users/me', query: {}, body: null});
  assert.equal(response.status, 200);
  const media = await host.request('social.read_media', {media_id: response.body.profile.profilePicture.imageMediaID, offset: 0, limit: 65536});
  assert.equal(media.media_type, 'image/webp');
  const pixel = await avatar.evaluate(img => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(64, 64, 1, 1).data];
  });
  assert(pixel[2] > 240 && pixel[0] < 15 && pixel[1] < 15, 'Saved WebP preserves the chosen blue crop');
  t.diagnostic('Verified crop positioning, zoom, cancellation and persisted 128px WebP after reload.');
});
