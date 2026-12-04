import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {onCleanup} from './test-workspace.mjs';

test('audio normalization keeps the first ten seconds and preserves shorter clips', async t => {
  let browser;
  onCleanup(t, async attempt => {await attempt(() => browser?.close());});
  const bundle = await build({entryPoints: ['src/core/services/soundbite-audio.ts'], bundle: true, write: false, format: 'iife', globalName: 'SoundbiteAudio'});
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const page = await browser.newPage();
  await page.addScriptTag({content: bundle.outputFiles[0].text});
  for (const seconds of [1, 10, 12]) {
    const result = await page.evaluate(async seconds => {
      const frames = seconds * 48000;
      const input = new ArrayBuffer(44 + frames * 2), view = new DataView(input);
      const text = (at, value) => [...value].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
      text(0, 'RIFF'); view.setUint32(4, input.byteLength - 8, true); text(8, 'WAVEfmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, 48000, true); view.setUint32(28, 96000, true);
      view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, frames * 2, true);
      // Distinct tail confirms trimming keeps the beginning, not the end.
      for (let i = 0; i < frames; i++) view.setInt16(44 + i * 2, i < 480000 ? 8192 : -8192, true);
      const bytes = await SoundbiteAudio.soundbiteWav(new File([input], 'clip.wav', {type: 'audio/wav'}));
      const output = new DataView(bytes.buffer);
      return {frames: output.getUint32(40, true) / 2, rate: output.getUint32(24, true), first: output.getInt16(44 + 200, true), last: output.getInt16(bytes.length - 202, true)};
    }, seconds);
    assert.equal(result.frames, Math.min(seconds, 10) * 48000);
    assert.equal(result.rate, 48000);
    assert.ok(result.first > 8000 && result.last > 8000, JSON.stringify(result));
  }
});
