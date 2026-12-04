import test from 'node:test';
import {request} from 'node:http';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, cp} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('channel composer records, cancels and sends playable audio in the channel', {timeout: 120000}, async t => {
  const root = await testDirectory(t, 'audio-message-');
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
  const origin = process.env.PULCHRA_AUDIO_UI ?? 'http://127.0.0.1:4200';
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
    await attempt(() => cleanupCredentials(service));
  });
  const enroll = async (name, suffix, listenerPort) => {
    const host = await startAccountHost({consent: true}, {dataRoot: path.join(root, name),
      credentialService: service + suffix, listenerPort, binary: hostBinary, signal: t.signal});
    hosts.push(host);
    await host.request('account.enroll', {username: name, passphrase: 'Acceptance!7' + randomBytes(24).toString('hex'),
      enable_mfa: false, enable_windows_hello: false, focus_pin: null});
    return host;
  };
  const owner = await enroll('AudioOwner', '', 58966);
  await owner.request('community.create', {display_name: 'Audio acceptance'});
  await owner.request('network.start');
  const session = await owner.connectCommunity();
  const result = await session.client.message.query({contract: 'app-api/0.5', message: {kind: 'query_request', args: {value: {
    query: {kind: 'channels', args: {page: {cursor: null, limit: 100}}}}}}});
  const channel = result.message.args.value.args.value.rows.find(row => !row.internal).channel_id;
  const posted = await session.client.message.command({contract: 'app-api/0.5', message: {kind: 'command_request', args: {value: {
    command: {kind: 'create_post', args: {operation_id: 'op05_' + randomBytes(32).toString('hex'),
      post_id: 'post05_' + randomBytes(32).toString('hex'), channel_id: channel, reply_to_post_id: null,
      body: 'Audio message acceptance', content_warning: null, attachments: [], mention_profile_ids: []}}}}}});
  assert.equal(posted.message.kind, 'command_outcome', JSON.stringify(posted));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
  const pages = [];
  for (const host of [owner]) {
    const bridge = createBridge({origin, launch: async () => host, signal: t.signal}); bridges.push(bridge);
    await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
    const page = await browser.newPage(); pages.push(page); page.setDefaultTimeout(20000);
    await page.route('**/api/**', async route => {
      const incoming = route.request();
      const response = await new Promise((resolve, reject) => {
        const req = request({hostname:'127.0.0.1', port:bridge.server.address().port,
          path:new URL(incoming.url()).pathname, method:incoming.method(),
          headers:{...incoming.headers(), host:new URL(origin).host}}, res => {
          const chunks=[]; res.on('data', chunk => chunks.push(chunk));
          res.on('end', () => resolve({status:res.statusCode, headers:res.headers, body:Buffer.concat(chunks)}));
        }); req.on('error', reject); req.end(incoming.postDataBuffer());
      });
      await route.fulfill(response);
    });
    await page.goto(origin + '/message-boards');
    const open = page.getByRole('button', {name: 'Open Audio acceptance', exact: true});
    if (await open.isVisible()) await open.click();
    await page.getByText('Audio message acceptance', {exact:true}).waitFor();
  }
  const [editor] = pages;
  const observer = editor;

  const record = editor.getByRole('button', {name:'Record audio message', exact:true});
  await record.waitFor();
  await editor.getByRole('textbox', {name:'New message text', exact:true}).fill('Draft to preserve');
  await record.click();
  await editor.getByRole('textbox', {name:'New message text', exact:true}).waitFor({state:'detached'});
  assert.equal(await editor.getByRole('button', {name:'Add files', exact:true}).count(), 0);
  assert.equal(await editor.getByRole('button', {name:'Send message', exact:true}).count(), 0);
  await editor.waitForFunction(() => document.querySelectorAll('.recording-waveform-bar').length >= 4);
  await editor.getByRole('button', {name:'Cancel recording', exact:true}).click();
  await editor.locator('.recording-waveform').waitFor({state:'detached'});
  assert.equal(await editor.locator('message-composer .attachment').count(), 0);
  assert.equal(await editor.getByRole('textbox', {name:'New message text', exact:true}).innerText(), 'Draft to preserve');
  await editor.getByRole('textbox', {name:'New message text', exact:true}).fill('');
  await record.click();
  await editor.getByRole('button', {name:'Stop recording', exact:true}).waitFor();
  await editor.waitForFunction(() => {
    const bars = [...document.querySelectorAll('.recording-waveform-bar')];
    return bars.length >= 12 && bars.some(bar => bar.getBoundingClientRect().height > 2);
  });
  await editor.mouse.move(0, 0);
  await editor.getByRole('tooltip').waitFor({state:'hidden'});
  await editor.getByRole('button', {name:'Restart recording', exact:true}).click();
  await editor.waitForFunction(() => {
    const timer = document.querySelector('.recording-time');
    return timer?.textContent?.trim().startsWith('0:00') && document.querySelectorAll('.recording-waveform-bar').length < 12;
  });
  assert.equal(await editor.locator('message-composer .attachment').count(), 0, 'Restart discards the previous take');
  await editor.waitForFunction(() => document.querySelectorAll('.recording-waveform-bar').length >= 12);
  const barWidths = await editor.locator('.recording-waveform-bar').evaluateAll(bars => bars.map(bar => bar.getBoundingClientRect().width));
  assert.ok(barWidths.every(width => width === 2), 'Waveform bars keep their width instead of stretching');
  await editor.mouse.move(0, 0);
  const layout = await editor.locator('message-composer').evaluate(root => {
    const display = root.querySelector('.recording-display').getBoundingClientRect();
    const actions = root.querySelector('.action-buttons').getBoundingClientRect();
    return {height:root.getBoundingClientRect().height, aligned:Math.abs((display.top + display.height / 2) - (actions.top + actions.height / 2)) < 2};
  });
  assert.ok(layout.height <= 64, 'Recording stays in a compact single row');
  assert.equal(layout.aligned, true, 'Recording display and controls share the same row');
  await mkdir('test-results', {recursive:true});
  await editor.locator('message-composer').screenshot({path:'test-results/audio-recording-composer.png'});
  await editor.getByRole('button', {name:'Stop recording', exact:true}).click();
  await editor.getByRole('button', {name:/Remove Audio message/}).waitFor();
  assert.equal(await editor.locator('message-composer .attachment').count(), 1, 'Only the restarted take is attached');
  await editor.getByRole('button', {name:'Send message', exact:true}).click();
  const audio = observer.locator('user-message audio');
  await audio.waitFor({state:'attached'});
  assert.equal(await audio.evaluate(element => element.controls), false, 'Native controls are replaced');
  await observer.getByRole('button', {name:'Play audio', exact:true}).click();
  await observer.waitForFunction(() => document.querySelector('user-message audio')?.currentTime > 0);
  await observer.getByRole('button', {name:'Pause audio', exact:true}).click();
  assert.equal(await audio.evaluate(element => element.paused), true);
  const seek = observer.getByRole('slider', {name:'Seek audio', exact:true});
  await seek.fill('0.5');
  assert.ok(Math.abs(await audio.evaluate(element => element.currentTime) - 0.5) < 0.2);
  const player = observer.locator('user-message .audio-player');
  assert.equal(await player.getByRole('button', {name:/Mute|Unmute/}).count(), 0);
  assert.equal(await player.getByRole('link', {name:'Download audio'}).count(), 0);
  await observer.waitForFunction(() => document.querySelectorAll('user-message .audio-waveform-bars span').length >= 48);
  await player.evaluate(root => { root.style.width = '220px'; });
  const viewport = player.locator('.audio-waveform-scroll');
  assert.equal(await viewport.evaluate(element => getComputedStyle(element).scrollbarWidth), 'none');
  await seek.fill('0');
  await observer.getByRole('button', {name:'Play audio', exact:true}).click();
  await observer.waitForFunction(() => document.querySelector('user-message .audio-waveform-scroll').scrollLeft > 0);
  const ahead = await player.evaluate(root => {
    const audio = root.querySelector('audio');
    const viewport = root.querySelector('.audio-waveform-scroll');
    const track = root.querySelector('.audio-waveform-track');
    return viewport.clientWidth - (audio.currentTime / audio.duration * track.offsetWidth - viewport.scrollLeft);
  });
  assert.ok(ahead >= 25 && ahead <= 55, 'Playback keeps upcoming bars visible near the right edge');
  await observer.getByRole('button', {name:'Pause audio', exact:true}).click();
  await player.evaluate(root => { root.style.width = ''; });
  const attachmentHeight = await player.evaluate(root => ({
    player: root.getBoundingClientRect().height,
    attachment: root.closest('.message-attachments').getBoundingClientRect().height,
  }));
  assert.ok(attachmentHeight.attachment <= attachmentHeight.player + 2, 'Audio attachment container hugs the player instead of reserving image-grid height');
  const playerLayout = await player.evaluate(root => {
    const center = selector => { const r = root.querySelector(selector).getBoundingClientRect(); return r.top + r.height / 2; };
    return {height:root.getBoundingClientRect().height, button:center('.audio-play'), waveform:center('.audio-waveform-scroll'), time:center('.audio-time'),
      mask:getComputedStyle(root.querySelector('.audio-waveform-scroll')).maskImage};
  });
  assert.ok(playerLayout.height <= 52, 'Timestamp does not add a second row');
  assert.ok(Math.abs(playerLayout.button - playerLayout.waveform) < 1 && Math.abs(playerLayout.time - playerLayout.waveform) < 1, 'Play, waveform and time align in one row');
  assert.match(playerLayout.mask, /linear-gradient/, 'Older audio fades at the viewport edge');
  await observer.locator('user-message .audio-player').screenshot({path:'test-results/audio-message-player.png'});
  assert.equal(await editor.locator('message-composer .attachment').count(), 0);
  const chooser = editor.waitForEvent('filechooser');
  await editor.getByRole('button', {name:'Add files', exact:true}).click();
  await (await chooser).setFiles(['first.txt', 'second.txt'].map(name => ({name, mimeType:'text/plain', buffer:Buffer.from('Document layout acceptance')})));
  for (const name of ['first.txt', 'second.txt']) await editor.getByRole('button', {name:`Remove ${name}`, exact:true}).waitFor();
  const pendingDocument = editor.locator('message-composer .attachment').filter({hasText:'first.txt'});
  await pendingDocument.locator('file-type-icon').waitFor();
  await pendingDocument.getByRole('button', {name:'Mark as spoiler', exact:true}).click();
  await pendingDocument.getByRole('button', {name:'Remove spoiler', exact:true}).click();
  assert.equal(await pendingDocument.locator('file-type-icon').count(), 1);
  assert.equal(await pendingDocument.locator('.attachment-type').innerText(), 'TXT');
  await editor.locator('message-composer').screenshot({path:'test-results/file-cards-composer.png'});
  await editor.setViewportSize({width:390, height:844});
  assert.ok(await pendingDocument.evaluate(card => card.getBoundingClientRect().right <= window.innerWidth), 'Pending file card fits a narrow viewport');
  await editor.setViewportSize({width:1280, height:720});
  await editor.getByRole('button', {name:'Send message', exact:true}).click();
  const documents = editor.locator('user-message .message-attachments').filter({has:editor.getByText('first.txt', {exact:true})});
  await documents.getByText('second.txt', {exact:true}).waitFor();
  const documentLayout = await documents.evaluate(root => {
    const cards = [...root.querySelectorAll('.media-download')].map(card => card.getBoundingClientRect());
    return {height:root.getBoundingClientRect().height, content:cards.reduce((sum, card) => sum + card.height, 0), stacked:cards[1].top >= cards[0].bottom};
  });
  assert.equal(documentLayout.stacked, true, 'Documents stack as compact cards');
  assert.ok(documentLayout.height <= documentLayout.content + 6, 'Documents do not reserve image-grid height');
  const card = documents.locator('.media-download').filter({hasText:'first.txt'});
  assert.equal(await card.getAttribute('title'), null);
  assert.match(await card.locator('.file-meta').innerText(), /^TXT · /);
  assert.equal(await card.locator('file-type-icon').count(), 1);
  assert.ok((await card.boundingBox()).height <= 66);
  await documents.screenshot({path:'test-results/file-cards-sent.png'});
  let accidentalDownloads = 0;
  const countDownload = () => accidentalDownloads++;
  observer.on('download', countDownload);
  await card.locator('.file-name').click();
  await card.click({position:{x:3,y:3}});
  await observer.waitForTimeout(250);
  assert.equal(accidentalDownloads, 0, 'Filename and card background must not download');
  observer.off('download', countDownload);
  const download = observer.waitForEvent('download');
  await card.getByRole('link', {name:'Download first.txt', exact:true}).click();
  assert.equal((await download).suggestedFilename(), 'first.txt');
  await observer.getByRole('tab', {name:'Channel Media', exact:true}).click();
  await observer.getByRole('heading', {name:'No media yet', exact:true}).waitFor();
  assert.equal(await observer.locator('channel-media-tab .audio-player').count(), 0, 'Audio is not rendered in the image/video gallery');
  assert.equal(await observer.locator('channel-media-tab .channel-media-tile:visible').count(), 0);
});
