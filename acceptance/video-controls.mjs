import test from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {request, createServer} from 'node:http';
import {stat} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, cp} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('received video plays progressively with custom controls and range seeking', {timeout: 120000}, async t => {
  const root = await testDirectory(t, 'video-controls-');
  let hostBinary;
  if (process.env.PULCHRA_TEST_HOST) {
    hostBinary = path.join(root, 'host/pulchra-host.exe');
    await mkdir(path.dirname(hostBinary));
    await cp(process.env.PULCHRA_TEST_HOST, hostBinary);
    await cp('node_modules/@pulchra/standard-library/bin/media-tools', path.join(root, 'host/media-tools'), {recursive:true});
  }
  const service = 'pulchra-account-acceptance-' + randomUUID();
  const hosts = [], bridges = [];
  let browser; const proxies = [];
  let mediaBytes = 0;
  const origin = process.env.PULCHRA_VIDEO_UI ?? 'http://127.0.0.1:4200';
  onCleanup(t, async attempt => {
    if (!t.passed && browser) for (const page of browser.contexts().flatMap(context => context.pages())) {
      t.diagnostic((await page.locator('body').innerText().catch(() => '')).slice(0, 5000));
    }
    await attempt(() => browser?.close());
    for (const proxy of proxies) { await attempt(() => proxy.closeAllConnections());
    if (proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve))); }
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
  const owner = await enroll('VideoOwner', '', 58967);
  await owner.request('community.create', {display_name: 'Video acceptance'});
  await owner.request('network.start');
  let session = await owner.connectCommunity();
  const peer = await enroll('VideoObserver', '-peer', 58968);
  const poll = async (read, ready) => {
    for (let n=0; n<100; n++) {const value=await read(); if (ready(value)) return value; await delay(150);}
    assert.fail('Peer admission did not finish');
  };
  const invite = (await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  await peer.request('setup.inspect',{invite_uri:invite.invite_uri}); await peer.request('setup.confirm');
  const pending = (await poll(() => session.client.community.joins({kind:'list'}), value => value.rows.length)).rows[0];
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
    identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  await poll(() => peer.request('setup.poll'), value => value.phase === 'complete');
  await peer.request('network.start'); session = await owner.connectCommunity();
  const result = await session.client.message.query({contract: 'app-api/0.5', message: {kind: 'query_request', args: {value: {
    query: {kind: 'channels', args: {page: {cursor: null, limit: 100}}}}}}});
  const channel = result.message.args.value.args.value.rows.find(row => !row.internal).channel_id;
  const posted = await session.client.message.command({contract: 'app-api/0.5', message: {kind: 'command_request', args: {value: {
    command: {kind: 'create_post', args: {operation_id: 'op05_' + randomBytes(32).toString('hex'),
      post_id: 'post05_' + randomBytes(32).toString('hex'), channel_id: channel, reply_to_post_id: null,
      body: 'Video controls acceptance', content_warning: null, attachments: [], mention_profile_ids: []}}}}}});
  assert.equal(posted.message.kind, 'command_outcome', JSON.stringify(posted));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
  const pages = [];
  for (const host of [owner, peer]) {
    let bridge;
    const proxy = createServer((incoming, response) => {
      const api = incoming.url.startsWith('/api/');
      const target = api ? new URL(`http://127.0.0.1:${bridge.server.address().port}`) : new URL(origin);
      const upstream = request({hostname:target.hostname, port:target.port, path:incoming.url, method:incoming.method,
        headers:{...incoming.headers, host: api ? incoming.headers.host : target.host}}, result => {
        response.writeHead(result.statusCode, result.headers); result.pipe(response);
      });
      upstream.on('error', () => response.destroy());
      response.on('close', () => upstream.destroy()); incoming.pipe(upstream);
    });
    proxies.push(proxy);
    await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
    const browserOrigin = `http://127.0.0.1:${proxy.address().port}`;
    const measuredHost = new Proxy(host, {get(target, key) {
      if (key !== 'request') return Reflect.get(target, key);
      return async (method, params) => {
        const result = await host.request(method, params);
        if (method === 'media.read') {mediaBytes += Buffer.from(result.content_base64, 'base64').length; await delay(40);}
        return result;
      };
    }});
    bridge = createBridge({origin:browserOrigin, launch: async () => measuredHost, signal: t.signal}); bridges.push(bridge);
    await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
    const page = await browser.newPage(); pages.push(page); page.setDefaultTimeout(20000);
    await page.goto(browserOrigin + '/message-boards');    const open = page.getByRole('button', {name: 'Open Video acceptance', exact: true});
    if (await open.isVisible()) await open.click();
    await page.getByText('Video controls acceptance', {exact:true}).waitFor();
  }
  const [editor, observer] = pages;

  const file = path.join(root, 'controls.mp4');
  await promisify(execFile)(path.resolve('node_modules/@pulchra/standard-library/bin/media-tools/ffmpeg.exe'),
    ['-nostdin', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-t', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file], {windowsHide:true});
  const chooser = editor.waitForEvent('filechooser');
  await editor.getByRole('button', {name:'Add files', exact:true}).click();
  const videoBytes = (await stat(file)).size;
  let releaseUpload, reachedQuarter;
  const uploadHeld = new Promise(resolve => {releaseUpload = resolve;});
  const quarterReached = new Promise(resolve => {reachedQuarter = resolve;});
  let held = false;
  await editor.route('**/api/invoke', async route => {
    const body = route.request().postDataJSON();
    if (!held && body.command === 'media.chunk' && body.request.offset >= videoBytes / 4) {
      held = true;
      reachedQuarter(Math.floor(body.request.offset / videoBytes * 100));
      await uploadHeld;
    }
    await route.continue();
  });
  try {
    await (await chooser).setFiles(file);
    const percentage = await Promise.race([quarterReached, delay(15000).then(() => {throw new Error('Upload did not reach 25%');})]);
    await editor.locator('message-composer').getByText(`${percentage}% uploaded`, {exact:true}).waitFor({timeout:3000});
    assert.equal(await editor.getByRole('button', {name:'Send message', exact:true}).isDisabled(), true);
  } finally { releaseUpload(); }
  await editor.getByRole('button', {name:'Send message', exact:true}).click();
  mediaBytes = 0;
  await observer.getByRole('button', {name:'View video: controls.mp4 full size', exact:true}).click();
  const viewer = observer.locator('full-size-media-viewer');
  const video = viewer.locator('video');
  await observer.waitForFunction(() => document.querySelector('full-size-media-viewer video')?.readyState >= 2);
  assert.equal(await video.evaluate(v => v.controls), false);
  assert.equal(await video.evaluate(v => v.muted), false);
  assert.equal(await viewer.locator('.video-controls button').count(), 1);
  await observer.waitForFunction(() => {
    const video = document.querySelector('full-size-media-viewer video');
    return video && !video.paused && video.currentTime > 0.2;
  }, null, {timeout:5000});
  assert.ok(mediaBytes < videoBytes, 'Playback must start before the complete file is read');
  t.diagnostic(JSON.stringify({bytesAtPlayback:mediaBytes, videoBytes}));
  await observer.waitForFunction(() => {
    const seek = document.querySelector('.video-seek');
    return seek?.style.getPropertyValue('--buffered').includes('linear-gradient');
  });
  await video.click();
  assert.equal(await video.evaluate(v => v.paused), true);
  await viewer.getByRole('button', {name:'Play video', exact:true}).waitFor();
  await video.click();
  await observer.waitForFunction(() => !document.querySelector('full-size-media-viewer video').paused);
  await viewer.getByRole('button', {name:'Pause video', exact:true}).click();
  assert.equal(await video.evaluate(v => v.paused), true);
  await viewer.getByRole('slider', {name:'Seek video'}).fill('2');
  assert.ok(Math.abs(await video.evaluate(v => v.currentTime) - 2) < 0.1);
  assert.match(await viewer.locator('.video-time').innerText(), /0:02.*0:30/);
  await mkdir('test-results', {recursive:true});
  await viewer.screenshot({path:'test-results/video-controls.png'});
  await viewer.getByRole('button', {name:'Play video', exact:true}).click();
  await viewer.getByRole('slider', {name:'Seek video'}).fill('29');
  await observer.waitForFunction(() => document.querySelector('full-size-media-viewer video')?.ended);
  await viewer.getByRole('button', {name:'Play video', exact:true}).click();
  await observer.waitForFunction(() => {const v = document.querySelector('full-size-media-viewer video'); return v && !v.paused && v.currentTime < 2;});
  await viewer.getByRole('button', {name:'Close full-size media'}).click();
  await viewer.waitFor({state:'detached'});
});




