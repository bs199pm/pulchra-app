import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {mkdir, writeFile} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('channel media mosaic reveals settled proportions without shifting during downloads', {timeout: 90000}, async t => {
  const dataRoot = await testDirectory(t, 'media-mosaic-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort: 58963, signal: t.signal});
  let holdMedia = false, held = 0, release, releaseHeaders;
  const headersGate = new Promise(resolve => {releaseHeaders = resolve;});
  const gate = new Promise(resolve => {release = resolve;});
  const uiPort = Number(process.env.PULCHRA_UI_PORT ?? 4200);
  const proxy = createServer((req, res) => {
    const upstream = request({hostname: '127.0.0.1', port: req.url.startsWith('/api/') ? bridge.server.address().port : uiPort,
      path: req.url, method: req.method,
      headers: {...req.headers, host: '127.0.0.1:4200', origin: 'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers);
      if (!holdMedia || req.url !== '/api/media' || reply.statusCode !== 200) {reply.pipe(res); return;}
      reply.once('data', chunk => {
        reply.pause();
        const prefix = Math.min(8192, chunk.length);
        held++;
        void headersGate.then(() => {if (!res.destroyed) res.write(chunk.subarray(0, prefix));});
        void gate.then(() => {if (res.destroyed) return; res.write(chunk.subarray(prefix)); reply.pipe(res); reply.resume();});
      });
    });
    upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  let browser, page;
  const report = {};
  onCleanup(t, async attempt => {
    if (!t.passed && page) report.body = await page.locator('body').innerText().catch(() => '');
    releaseHeaders(); release();
    await attempt(() => browser?.close());
    await attempt(() => proxy.closeAllConnections());
    if (proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
    await attempt(() => mkdir('test-results', {recursive: true}));
    await attempt(() => writeFile('test-results/media-mosaic.json', JSON.stringify(report, null, 2)));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  page = await browser.newPage({viewport: {width: 1200, height: 900}});
  page.setDefaultTimeout(20000);
  await page.goto(`http://127.0.0.1:${proxy.address().port}`);
  const password = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username', {exact: true}).fill('MediaMosaic');
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByLabel('Repeat password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Create Account', exact: true}).click();
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  await page.getByLabel('Community name', {exact: true}).fill('Media mosaic');
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  await page.getByRole('textbox', {name: 'New message text', exact: true}).waitFor();
  const pngs = await page.evaluate(() => [[320, 640], [640, 320], [400, 400], [240, 720]].map(([width, height]) => {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d'); const pixels = context.createImageData(width, height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data[i] = Math.random() * 256; pixels.data[i + 1] = Math.random() * 256;
      pixels.data[i + 2] = Math.random() * 256; pixels.data[i + 3] = 255;
    }
    context.putImageData(pixels, 0, 0); return canvas.toDataURL('image/png').split(',')[1];
  }));
  for (const [i, bytes] of pngs.entries()) {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', {name: 'Add files', exact: true}).click();
    await (await chooser).setFiles({name: `${i ? 'landscape' : 'portrait'}.png`, mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64')});
  }
  await page.getByRole('button', {name: 'Send message', exact: true}).click();
  await page.locator('user-message .media-open-button').nth(1).waitFor();
  holdMedia = true;
  const destination = new URL(page.url()); destination.searchParams.set('channelTab', 'media');
  await page.goto(destination.href);
  await page.locator('.channel-media-tile').nth(3).waitFor({state: 'attached'});
  const geometry = () => page.locator('.channel-media-tile').evaluateAll(tiles => tiles.map(tile => {
    const rect = tile.getBoundingClientRect(); const media = tile.querySelector('media-display');
    return {x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      ratio: Number(media.style.getPropertyValue('--media-aspect-ratio')), decoded: !!media.querySelector('img')?.complete};
  }));
  report.initial = await geometry();
  assert.equal(report.initial.length, 4);
  assert.equal(await page.locator('.channel-media-mosaic').isVisible(), false, 'Do not expose temporary square proportions');
  assert.equal(await page.locator('.media-sizing').isVisible(), true);
  await page.evaluate(() => {
    window.mosaicFrames = [];
    const sample = () => {
      const mosaic = document.querySelector('.channel-media-mosaic');
      if (mosaic && getComputedStyle(mosaic).visibility === 'visible') {
        window.mosaicFrames.push([...mosaic.querySelectorAll('.channel-media-tile')].map(tile => {
          const {x, y, width, height} = tile.getBoundingClientRect();
          return {x, y, width, height};
        }));
      }
      window.mosaicFrame = requestAnimationFrame(sample);
    };
    sample();
  });
  releaseHeaders();
  await page.locator('.channel-media-mosaic').waitFor({state: 'visible'});
  report.before = await geometry(); report.heldStreams = held;
  assert.equal(report.heldStreams, 4);
  const placeholders = page.locator('.channel-media-tile media-display app-skeleton');
  assert.equal(await placeholders.count(), 4, 'Loading media uses the shared skeleton');
  assert.equal(await page.getByText(/Loading media/).count(), 0);
  for (const placeholder of await placeholders.all()) {
    const box = await placeholder.boundingBox();
    assert(box && box.width > 0 && box.height > 0, 'The loading skeleton fills the reserved media space');
  }
  assert(report.before.every(tile => !tile.decoded), 'Dimensions must arrive before any image is decoded');
  release();
  await page.waitForFunction(() => [...document.querySelectorAll('.channel-media-tile img')].length === 4 && [...document.querySelectorAll('.channel-media-tile img')].every(img => img.complete && img.naturalWidth > 0));
  report.after = await geometry();
  assert.deepEqual(report.before.map(tile => tile.ratio), [0.5, 2, 1, 1 / 3]);
  await page.locator('.channel-media-tile img').first().dispatchEvent('error');
  await page.getByRole('button', {name: 'Retry media', exact: true}).waitFor();
  report.failed = await geometry();
  report.frames = await page.evaluate(() => {cancelAnimationFrame(window.mosaicFrame); return window.mosaicFrames;});
  assert(report.frames.length > 0);
  for (const frame of [...report.frames, report.after, report.failed]) for (let i = 0; i < report.before.length; i++) for (const key of ['x', 'y', 'width', 'height']) {
    assert(Math.abs(report.before[i][key] - frame[i][key]) <= 1, `Tile ${i} shifted ${key}: ${report.before[i][key]} -> ${frame[i][key]}`);
  }
  t.diagnostic('The mosaic waits for intrinsic proportions, then keeps every visible frame stable through completed downloads and an image error.');
});
