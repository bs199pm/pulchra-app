import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {cp, mkdir, writeFile} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {chromium} from 'playwright-core';
import {extractAll} from '@electron/asar';
import {startAccountHost} from '@pulchra/standard-library';
import {currentBuild} from '../scripts/release-files.mjs';
import {readRuntime} from './fixtures/legacy-runtime-client.mjs';
import {launchBackground} from './background-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('expanded images fit and videos start playing when opened', {timeout:90000}, async t => {
  const root = await testDirectory(t, 'media-viewer-'), data = path.join(root, 'data'), app = path.join(root, 'app');
  const credentialService = 'pulchra-account-acceptance-' + randomUUID();
  const dataRoot = path.join(data, 'account'), passphrase = 'Login!7' + randomBytes(24).toString('hex');
  let host, background, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close()); await attempt(() => background?.close());
    await attempt(() => host?.stop()); await attempt(() => cleanupCredentials(credentialService));
  });
  const built = await currentBuild(process.cwd()); assert.ok(built);
  extractAll(path.join(built.directory, 'win-unpacked/resources/app.asar'), app);
  for (const name of ['bridge', 'desktop']) await cp(name, path.join(app, name), {recursive:true});
  if (process.env.PULCHRA_MEDIA_UI) await cp(path.resolve(process.env.PULCHRA_MEDIA_UI), path.join(app, 'ui'), {recursive:true});
  host = await startAccountHost({consent:true}, {dataRoot, credentialService, listenerPort:58846, signal:t.signal});
  await host.request('account.enroll', {username:'LoginAcceptance', passphrase, enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Preserved account community'});
  await host.stop(); host = undefined;
  await mkdir(path.join(root, 'browser'));
  await writeFile(path.join(root, 'browser/disabled'), '');
  const env = {...process.env, PULCHRA_DESKTOP_DATA_ROOT:dataRoot, PULCHRA_DESKTOP_CREDENTIAL_SERVICE:credentialService,
    PULCHRA_DESKTOP_LISTENER_PORT:'58846', PULCHRA_BROWSER_DIRECTORY:path.join(root, 'browser')};
  delete env.ELECTRON_RUN_AS_NODE;
  background = await launchBackground({executablePath:path.resolve('node_modules/electron/dist/electron.exe'), args:[app], env});
  const runtime = await readRuntime(data);
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  const page = await browser.newPage(); page.setDefaultTimeout(15000);
  await page.goto(runtime.origin + '/login');
  await page.getByLabel('Username', {exact:true}).fill('LoginAcceptance');
  await page.getByLabel('Password', {exact:true}).fill(passphrase);
  await page.getByRole('button', {name:'Login', exact:true}).click();
  await page.getByRole('region', {name:'Selected message board'}).waitFor();
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 800; canvas.height = 1600;
    const context = canvas.getContext('2d'); context.fillStyle = '#5588bb'; context.fillRect(0, 0, 800, 1600);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', {name:'Add files', exact:true}).click();
  await (await chooser).setFiles({name:'portrait.png', mimeType:'image/png', buffer:Buffer.from(png, 'base64')});
  await page.getByRole('button', {name:'Send message', exact:true}).click();
  await page.locator('user-message .media-open-button').first().click();
  const panel = page.locator('.media-preview-overlay');
  await panel.waitFor();
  for (const [width, height, titlebar] of [[1038,1090,34], [800,600,34], [390,844,0], [1440,900,0]]) {
    await page.setViewportSize({width, height});
    await page.evaluate(value => document.documentElement.style.setProperty('--desktop-titlebar-height', `${value}px`), titlebar);
    await page.waitForFunction(() => !document.querySelector('full-size-media-viewer')?.classList.contains('media-transitioning'));
    // Allow responsive size transitions to finish before measuring layout.
    await page.waitForTimeout(250);
    const geometry = await panel.evaluate(element => {
      const image = element.querySelector('.media-content');
      const bounds = image.getBoundingClientRect();
      return {scrollHeight:element.scrollHeight, clientHeight:element.clientHeight,
        scrollWidth:element.scrollWidth, clientWidth:element.clientWidth,
        top:bounds.top, bottom:bounds.bottom, width:bounds.width, height:bounds.height};
    });
    await mkdir('test-results', {recursive:true});
    await page.screenshot({path:`test-results/media-viewer-${width}.png`});
    assert.ok(geometry.scrollHeight <= geometry.clientHeight, JSON.stringify(geometry));
    assert.ok(geometry.scrollWidth <= geometry.clientWidth, JSON.stringify(geometry));
    assert.ok(geometry.top >= titlebar && geometry.bottom <= height, JSON.stringify(geometry));
    assert.ok(Math.abs(geometry.width / geometry.height - 0.5) < 0.01, JSON.stringify(geometry));
  }
  await page.getByRole('button', {name:'Close full-size media', exact:true}).click();
  await panel.waitFor({state:'detached'});

  // Generate a deterministic first frame, then upload and open through the real feed.
  const videoFile = path.join(root, 'first-frame.mp4');
  await promisify(execFile)(path.resolve('node_modules/@pulchra/standard-library/bin/media-tools/ffmpeg.exe'),
    ['-nostdin', '-f', 'lavfi', '-i', 'color=c=0x5588bb:s=320x180:r=10', '-t', '2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoFile], {windowsHide:true});
  const videoChooser = page.waitForEvent('filechooser');
  await page.getByRole('button', {name:'Add files', exact:true}).click();
  await (await videoChooser).setFiles(videoFile);
  await page.getByRole('button', {name:'Send message', exact:true}).click();
  const videoTrigger = page.getByRole('button', {name:'View video: first-frame.mp4 full size', exact:true});
  await videoTrigger.waitFor();
  const tile = page.locator('media-display').filter({has:videoTrigger});
  assert.equal(await tile.locator('video').count(), 0, 'Feed must render the saved thumbnail, not download/decode the video');
  assert.ok(await tile.locator('img').evaluate(image => image.complete && image.naturalWidth > 0));
  await videoTrigger.click();
  const video = panel.locator('video');
  await video.waitFor();
  await page.waitForFunction(() => document.querySelector('full-size-media-viewer video')?.readyState >= 2);
  await page.waitForFunction(() => !document.querySelector('full-size-media-viewer')?.classList.contains('media-transitioning'));
  await page.waitForTimeout(250);
  const state = await video.evaluate(element => ({paused:element.paused, time:element.currentTime, poster:element.getAttribute('poster')}));
  assert.equal(state.paused, false); assert.ok(state.time > 0);
  const screenshot = await video.screenshot({path:'test-results/video-first-frame.png'});
  const pixel = await page.evaluate(async base64 => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), value => value.charCodeAt(0))], {type:'image/png'}));
    const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext('2d'); context.drawImage(bitmap, 0, 0);
    return Array.from(context.getImageData(Math.floor(bitmap.width / 2), Math.floor(bitmap.height / 2), 1, 1).data);
  }, screenshot.toString('base64'));
  assert.ok(Math.abs(pixel[0] - 85) < 10 && Math.abs(pixel[1] - 136) < 10 && Math.abs(pixel[2] - 187) < 10,
    `Video must be visible during playback: ${JSON.stringify({state, pixel})}`);
  await page.waitForFunction(() => document.querySelector('full-size-media-viewer video')?.currentTime > 0);
  await page.getByRole('button', {name:'Close full-size media', exact:true}).click();
  await panel.waitFor({state:'detached'});
});
