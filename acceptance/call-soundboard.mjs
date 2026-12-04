import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {onCleanup} from './test-workspace.mjs';

test('soundboard events cross real WebRTC peers without replay', {timeout:30000}, async t => {
  let browser;
  onCleanup(t, async attempt => { await attempt(() => browser?.close()); });
  const bundle = await build({entryPoints:['src/core/services/call-soundboard.ts'], bundle:true, write:false, format:'iife', globalName:'Soundboard'});
  browser = await chromium.launch({channel:'msedge',headless:true});
  const page = await browser.newPage();
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.evaluate(async () => {
    window.received = [[], []];
    const a = new RTCPeerConnection(), b = new RTCPeerConnection();
    window.peers = [a,b];
    window.channels = [new Soundboard.CallSoundboardChannel(a, e => received[0].push(e)), new Soundboard.CallSoundboardChannel(b, e => received[1].push(e))];
    a.onicecandidate = e => {if(e.candidate) b.addIceCandidate(e.candidate);};
    b.onicecandidate = e => {if(e.candidate) a.addIceCandidate(e.candidate);};
    await a.setLocalDescription(await a.createOffer());
    await b.setRemoteDescription(a.localDescription);
    await b.setLocalDescription(await b.createAnswer());
    await a.setRemoteDescription(b.localDescription);
  });
  await page.waitForFunction(() => channels.every(c => c.outgoing.readyState === 'open'));
  await page.evaluate(() => {channels[0].send('sb_aaaaaaaaaaaaaaaaaaaaaaaaaaaa');channels[1].send('sb_bbbbbbbbbbbbbbbbbbbbbbbbbbbb');});
  await page.waitForFunction(() => received.every(r => r.length === 1));
  assert.deepEqual(await page.evaluate(() => received), [['sb_bbbbbbbbbbbbbbbbbbbbbbbbbbbb'],['sb_aaaaaaaaaaaaaaaaaaaaaaaaaaaa']]);
  await page.evaluate(() => {channels.forEach(c => c.close()); channels[0].send('sb_cccccccccccccccccccccccccccc');peers.forEach(p=>p.close());});
  assert.deepEqual(await page.evaluate(() => received), [['sb_bbbbbbbbbbbbbbbbbbbbbbbbbbbb'],['sb_aaaaaaaaaaaaaaaaaaaaaaaaaaaa']]);
});
