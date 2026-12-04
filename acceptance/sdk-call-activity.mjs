import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {onCleanup, testDirectory} from './test-workspace.mjs';
import {serveFrontend} from './fixtures/legacy-http/static.mjs';
import {chromium} from 'playwright-core';

test('SDK activity renders full assets, shares actions with late joiners, and disconnects cleanly over WebRTC', {timeout:60000}, async t => {
  let browser;
  const root = await testDirectory(t, 'sdk-activity-');
  const bundle = await build({stdin:{contents:"export {createCallActivity, CallActivity} from '@pulchra/standard-library/activities'; export {connectActivityFrame} from './src/core/services/call-activity-frame';",resolveDir:process.cwd()}, bundle:true, write:false, platform:'browser', format:'esm'});
  await writeFile(path.join(root,'index.html'), '<!doctype html><link rel="icon" href="data:,"><title>Installed frontend SDK activity</title><body>');
  await writeFile(path.join(root,'activities.js'),bundle.outputFiles[0].text);
  const server = createServer((req, res) => {
    void serveFrontend(root,req,res);
  });
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => server.closeAllConnections());
    if (server.listening) await attempt(() => new Promise(resolve => server.close(resolve)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({channel:process.env.PULCHRA_TEST_BROWSER || 'msedge', headless:true});
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {if(message.type()==='error') errors.push(message.text());});
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.evaluate(async () => {
    const {createCallActivity, CallActivity, connectActivityFrame} = await import('/activities.js');
    window.counter = 0; window.allowed = true; window.connections = []; window.clients = []; window.disposers = []; window.audio = []; window.stoppedAudio = 0;
    // Large Unicode document and an original SVG deliberately exceed the old wire limits.
    const artwork = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="purple"/><!--' + 'original-image'.repeat(10000) + '--></svg>';
    window.assetBytes = new TextEncoder().encode(artwork).length;
    const html = `<h1>Shared activity</h1><button>Increment</button><output>Loading</output><img alt="Original artwork"><script>
      const api = window.callActivity;
      api.onAudioLevels(levels => document.body.dataset.levels = JSON.stringify(levels));
      api.onEvent((name, value) => {if(name === 'count') document.querySelector('output').textContent = value;});
      api.request('count').then(value => document.querySelector('output').textContent = value);
      document.querySelector('button').onclick = () => api.request('increment');
      api.resource('cover.svg').then(url => {document.querySelector('img').src = url;});
    <\/script><!--` + 'éŸ³æ¥½ðŸŽµ'.repeat(20000) + '-->';
    window.host = createCallActivity({page:{title:'Example activity',html},
      request(method, args, context) {
        if (context.participant !== 'member') throw new Error('Wrong participant');
        if (method === 'increment') {window.host.publish('count', ++window.counter); return window.counter;}
        if (method === 'count') return window.counter;
        if (method === 'fail') throw new Error('Application error');
        if (method === 'wait') return new Promise(resolve => context.signal.addEventListener('abort', () => {window.aborted = true; resolve(null);}, {once:true}));
        throw new Error('Unknown action');
      },
      resource(path) {if(path !== 'cover.svg') throw new Error('Missing resource'); return new Response(artwork, {headers:{'Content-Type':'image/svg+xml'}});},
    });
    window.addViewer = async () => {
      const a = new RTCPeerConnection({iceServers:[]}), b = new RTCPeerConnection({iceServers:[]});
      window.connections.push(a,b);
      window.host.attach(a, {participant:'member', authorize:() => window.allowed});
      const client = new CallActivity(b); window.clients.push(client);
      // Gather ICE before exchanging SDP: no artificial signaling implementation is needed.
      const gather = pc => pc.iceGatheringState === 'complete' ? Promise.resolve() : new Promise(resolve => pc.addEventListener('icegatheringstatechange', function done() {
        if (pc.iceGatheringState === 'complete') {pc.removeEventListener('icegatheringstatechange',done); resolve();}
      }));
      await a.setLocalDescription(await a.createOffer()); await gather(a);
      await b.setRemoteDescription(a.localDescription); await b.setLocalDescription(await b.createAnswer()); await gather(b);
      await a.setRemoteDescription(b.localDescription);
      await client.ready;
      const frame = document.createElement('iframe'); frame.title = 'Viewer ' + window.clients.length;
      frame.sandbox = 'allow-scripts allow-forms';
      frame.src = '/call-activity/index.html';
      frame.addEventListener('load', () => window.disposers.push(connectActivityFrame(frame, client, publish => {
        window.audio.push(publish); return () => {window.stoppedAudio++;};
      })), {once:true});
      document.body.append(frame);
    };
    await window.addViewer();
  });
  const first = page.frameLocator('iframe').first();
  try {await first.getByRole('button', {name:'Increment'}).click({timeout:5000});}
  catch(error) {t.diagnostic(JSON.stringify({errors,frames:page.frames().map(frame=>frame.url())})); throw error;}
  await first.locator('output').filter({hasText:/^1$/}).waitFor();
  await first.locator('img').evaluate(image => image.decode());
  assert.equal(await first.locator('img').evaluate(async image => (await (await fetch(image.src)).arrayBuffer()).byteLength), await page.evaluate(() => window.assetBytes));
  assert.equal(await first.locator('img').evaluate(image => image.naturalWidth), 640);
  await page.evaluate(() => window.audio[0]([0.25,0.5]));
  await first.locator('body[data-levels="[0.25,0.5]"]').waitFor();
  assert.equal(await first.locator('body').evaluate(() => {try {return !!parent.document.body;} catch {return false;}}),false);
  await page.evaluate(() => window.addViewer());
  const second = page.frameLocator('iframe').nth(1);
  await second.locator('output').filter({hasText:/^1$/}).waitFor();
  await second.getByRole('button', {name:'Increment'}).click();
  await first.locator('output').filter({hasText:/^2$/}).waitFor();
  assert.equal(await page.evaluate(() => window.clients[0].request('fail').catch(error => error.message)), 'Application error');
  await page.evaluate(() => {window.allowed = false;});
  assert.match(await page.evaluate(() => window.clients[0].request('increment').catch(error => error.message)), /authorized/i);
  assert.equal(await page.evaluate(() => window.counter), 2);
  await page.evaluate(() => {window.allowed = true;window.disposers[1]();window.disposers[1]();});
  assert.equal(await page.evaluate(() => window.stoppedAudio), 1);
  assert.equal(await page.evaluate(() => window.clients[1].request('count')), 2, 'closing a panel preserves the shared call peer');
  await page.evaluate(() => {window.allowed = true; window.waiting = window.clients[0].request('wait').catch(error => error.message);});
  await page.waitForTimeout(100);
  await page.evaluate(() => window.host.close());
  assert.match(await page.evaluate(() => window.waiting), /disconnected/i);
  assert.equal(await page.evaluate(() => window.aborted), true);
  assert.deepEqual(errors, []);
});
