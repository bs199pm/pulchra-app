import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, writeFile, stat, cp, readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes, randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('iPhone HEIC photos and HEVC MOV videos convert and render for sender and recipient', {timeout: 180000}, async t => {
  const root = await testDirectory(t, 'iphone-media-');
  let hostBinary;
  if (process.env.PULCHRA_TEST_HOST) {
    hostBinary = path.join(root, 'host/pulchra-host.exe');
    await mkdir(path.dirname(hostBinary));
    await cp(process.env.PULCHRA_TEST_HOST, hostBinary);
    await cp('node_modules/@pulchra/standard-library/bin/media-tools', path.join(root, 'host/media-tools'), {recursive:true});
  }
  const service = 'pulchra-account-acceptance-' + randomUUID();
  const hosts = [], bridges = [];
  let browser;
  const uiRoot = path.resolve(process.env.PULCHRA_MEDIA_UI ?? '.package-work/ui/browser');
  onCleanup(t, async attempt => {
    if (!t.passed && browser) for (const page of browser.contexts().flatMap(context => context.pages())) {
      t.diagnostic((await page.locator('body').innerText().catch(() => '')).slice(0, 5000));
    }
    await attempt(() => browser?.close());
    for (const bridge of bridges) {
      await attempt(() => bridge.stop());
      await attempt(() => bridge.server.closeAllConnections());
      if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    }
    for (const host of hosts) await attempt(() => host.stop());
    for (const suffix of ['', '-peer']) await attempt(() => cleanupCredentials(service + suffix));
  });
  const enroll = async (name, suffix, listenerPort) => {
    const host = await startAccountHost({consent: true}, {dataRoot: path.join(root, name),
      credentialService: service + suffix, listenerPort, binary: hostBinary, signal: t.signal});
    hosts.push(host);
    await host.request('account.enroll', {username: name, passphrase: 'Acceptance!7' + randomBytes(24).toString('hex'),
      enable_mfa: false, enable_windows_hello: false, focus_pin: null});
    return host;
  };
  const poll = async (read, ready, label) => {
    for (let n = 0; n < 100; n++) { const value = await read(); if (ready(value)) return value; await delay(150); }
    assert.fail(label);
  };
  const owner = await enroll('VideoOwner', '', 58944);
  const peer = await enroll('VideoObserver', '-peer', 58945);
  await owner.request('community.create', {display_name: 'Video acceptance'});
  await owner.request('network.start');
  let session = await owner.connectCommunity();
  const invite = (await session.client.community.invites({kind: 'create', use_limit: 1, approval_mode: 'approval_required'})).items.at(-1);
  await peer.request('setup.inspect', {invite_uri: invite.invite_uri}); await peer.request('setup.confirm');
  const pending = (await poll(() => session.client.community.joins({kind: 'list'}), value => value.rows.length, 'Join request')).rows[0];
  await session.client.community.joins({kind: 'review', host_device: pending.host_device, request_id: pending.request_id,
    identity_id: pending.identity_id, device_id: pending.device_id, approve: true});
  await poll(() => peer.request('setup.poll'), value => value.phase === 'complete', 'Join completion');
  await peer.request('network.start'); session = await owner.connectCommunity();
  const result = await session.client.message.query({contract: 'app-api/0.5', message: {kind: 'query_request', args: {value: {
    query: {kind: 'channels', args: {page: {cursor: null, limit: 100}}}}}}});
  const channel = result.message.args.value.args.value.rows.find(row => !row.internal).channel_id;
  const posted = await session.client.message.command({contract: 'app-api/0.5', message: {kind: 'command_request', args: {value: {
    command: {kind: 'create_post', args: {operation_id: 'op05_' + randomBytes(32).toString('hex'),
      post_id: 'post05_' + randomBytes(32).toString('hex'), channel_id: channel, reply_to_post_id: null,
      body: 'Video thumbnail acceptance', content_warning: null, attachments: [], mention_profile_ids: []}}}}}});
  assert.equal(posted.message.kind, 'command_outcome', JSON.stringify(posted));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  const pages = [];
  for (const host of [owner, peer]) {
    const bridge = createBridge({origin:null, frontendRoot:uiRoot, launch: async () => host, signal: t.signal}); bridges.push(bridge);
    await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
    const page = await browser.newPage(); pages.push(page); page.setDefaultTimeout(20000);
    await page.goto(`http://127.0.0.1:${bridge.server.address().port}/message-boards`);
    const open = page.getByRole('button', {name: 'Open Video acceptance', exact: true});
    if (await open.isVisible()) await open.click();
    await page.getByText('Video thumbnail acceptance', {exact:true}).waitFor();
  }
  const [editor, observer] = pages;
  const originalMedia = /\/api\/(?:media$|video\?)/;
  const file = path.join(root, 'IPHONE.MOV');
  await promisify(execFile)(path.resolve('node_modules/@pulchra/standard-library/bin/media-tools/ffmpeg.exe'),
    ['-nostdin', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=15', '-f','lavfi','-i','sine=frequency=660:duration=3', '-t', '3', '-c:v', 'libx265', '-tag:v', 'hvc1',
      '-crf', '10', '-c:a','aac', '-pix_fmt', 'yuv420p10le', '-movflags', '+faststart', file], {windowsHide:true});
  const audioFile = path.join(root,'Recording.webm');
  await promisify(execFile)(path.resolve('node_modules/@pulchra/standard-library/bin/media-tools/ffmpeg.exe'),
    ['-nostdin','-f','lavfi','-i','sine=frequency=440:duration=1','-c:a','libopus',audioFile], {windowsHide:true});
  const chooser = editor.waitForEvent('filechooser');
  await editor.getByRole('button', {name:'Add files', exact:true}).click();
  await (await chooser).setFiles([
    {name:'IPHONE.MOV', mimeType:'application/octet-stream', buffer:await readFile(file)},
    {name:'PHOTO.HEIC', mimeType:'application/octet-stream', buffer:await readFile(process.env.PULCHRA_TEST_HEIC ?? 'acceptance/fixtures/example.heic')},
    {name:'Recording.webm', mimeType:'audio/webm', buffer:await readFile(audioFile)},
    {name:'notes.txt', mimeType:'text/plain', buffer:Buffer.from('Keep ordinary attachments as files.')},
  ]);
  await editor.getByRole('button', {name:'Remove PHOTO.webp',exact:true}).waitFor();
  await editor.getByRole('button', {name:'Remove IPHONE.mp4',exact:true}).waitFor();
  await editor.getByRole('button', {name:'Send message', exact:true}).click();
  const trigger = observer.getByRole('button', {name:'View video: IPHONE.mp4 full size', exact:true});
  await trigger.waitFor();
  const tile = observer.locator('media-display').filter({has:trigger});
  assert.ok(await tile.locator('img').isVisible());
  const preview = await tile.locator('img').evaluate(image => ({ready:image.complete && image.naturalWidth > 0,
    width:image.naturalWidth, url:image.src}));
  assert.ok(preview.ready); assert.ok(preview.width <= 320);
  assert.ok(preview.url.startsWith('data:image/webp;base64,'));
  assert.ok(Buffer.from(preview.url.split(',')[1], 'base64').length <= 24576);
  assert.equal(await tile.locator('video').count(), 0);
  await mkdir('test-results', {recursive:true});
  await tile.screenshot({path:'test-results/iphone-media-feed.png'});
  const report = {videoBytes:(await stat(file)).size, thumbnailBytes:Buffer.from(preview.url.split(',')[1], 'base64').length,
    normalizedFormats:['image/webp','video/mp4']};
  await observer.locator('user-message').getByText('notes.txt',{exact:true}).waitFor();
  await observer.getByRole('button',{name:'Play audio',exact:true}).waitFor();
  const photo = observer.getByRole('button', {name:'View PHOTO.webp full size',exact:true});
  await photo.waitFor();
  const image = observer.locator('media-display').filter({has:photo}).locator('img');
  await image.waitFor();
  await image.evaluate(img => img.decode());
  report.photoWidth = await image.evaluate(img => img.naturalWidth);
  assert.ok(report.photoWidth > 0);
  report.photoHeight = await image.evaluate(img => img.naturalHeight);
  if (process.env.PULCHRA_TEST_HEIC_DIMENSIONS) {
    assert.equal(`${report.photoWidth}x${report.photoHeight}`, process.env.PULCHRA_TEST_HEIC_DIMENSIONS,
      'The complete primary image must be assembled, oriented, and resized, not a single tile');
  }
  await photo.screenshot({path:'test-results/iphone-media-photo.png'});
  await editor.getByRole('button', {name:'View PHOTO.webp full size',exact:true}).waitFor();
  await editor.getByRole('button', {name:'View video: IPHONE.mp4 full size',exact:true}).waitFor();
  let fullReads = 0;
  observer.on('request', request => {if (originalMedia.test(request.url())) fullReads++;});
  await trigger.click();
  const video = observer.locator('full-size-media-viewer video'); await video.waitFor();
  await observer.waitForFunction(() => document.querySelector('full-size-media-viewer video')?.readyState >= 2);
  assert.ok(fullReads > 0, 'Opening the viewer must request the full video');
  await video.evaluate(element => element.play());
  await observer.waitForFunction(() => document.querySelector('full-size-media-viewer video')?.currentTime > 0);
  await mkdir('test-results', {recursive:true});
  await observer.screenshot({path:'test-results/iphone-media.png'});
  await writeFile('test-results/iphone-media.json', JSON.stringify({...report, readsAfterOpen:fullReads}, null, 2));
  t.diagnostic(JSON.stringify(report));
});
