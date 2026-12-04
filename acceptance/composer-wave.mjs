import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('wave animation keeps its phase while editing text', {timeout: 120000}, async t => {
  const dataRoot = await testDirectory(t, 'community-urls-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let host, bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => bridge?.server.closeAllConnections());
    await attempt(() => bridge?.stop());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent: true}, {dataRoot, credentialService,
    binary: process.env.PULCHRA_TEST_HOST, signal: t.signal, log: () => {}});
  await host.request('account.enroll', {username: 'UrlTester', passphrase: `Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  await host.request('community.create', {display_name: 'URL First'});
  const first = (await host.request('community.list')).find(row => row.active).community_id;
  await host.request('community.add');
  await host.request('community.create', {display_name: 'URL Second'});
  const second = (await host.request('community.list')).find(row => row.active).community_id;
  bridge = createBridge({launch: async () => host, signal: t.signal});
  await new Promise(resolve => bridge.server.listen(4318, '127.0.0.1', resolve));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const page = await browser.newPage({reducedMotion: 'no-preference'});
  page.setDefaultTimeout(15000);
  const base = 'http://127.0.0.1:4200';
  await page.goto(`${base}/a/c/${second}`);
  const editor = page.getByRole('textbox', {name: 'New message text', exact: true});
  await editor.waitFor();
  await editor.fill('[wave]testing testing123[/wave]');
  const character = editor.locator('.markdown-effect-wave-character').first();
  await character.waitFor();
  await page.waitForTimeout(250);
  const timing = () => character.evaluate(element => {
    const animation = element.getAnimations()[0];
    if (!animation) throw new Error(JSON.stringify({animation: getComputedStyle(element).animation, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches}));
    return {start: animation.startTime, time: animation.currentTime, frames: animation.effect.getKeyframes()};
  });
  const before = await timing();
  await page.waitForTimeout(400);
  const idle = await timing();
  assert.equal(idle.start, before.start, 'Idle rendering must not restart the wave');
  await character.evaluate(element => {
    const range = document.createRange();
    range.setStart(element.firstChild, 1); range.collapse(true);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
    element.closest('[contenteditable]').focus();
  });
  await page.keyboard.type('xyz', {delay: 100});
  await page.waitForTimeout(80);
  const after = await timing();
  console.log('Wave animation timing', {before, idle, after});
  assert.equal(after.start, before.start, 'Typing must preserve the running wave phase');
  assert.match(await editor.innerText(), /txyzesting/);
  const motion = await character.evaluate(element => {
    const animation = element.getAnimations()[0]; animation.pause();
    const duration = Number(animation.effect.getTiming().duration), samples = [];
    for (let i = 0; i <= 240; i++) {
      animation.currentTime = duration * i / 240;
      samples.push(new DOMMatrix(getComputedStyle(element).transform).m42);
    }
    const low = Math.min(...samples), high = Math.max(...samples), range = high - low;
    const deltas = samples.slice(1).map((y, i) => Math.abs(y - samples[i]));
    const fastest = Math.max(...deltas);
    return {range, interiorStalls: deltas.filter((delta, i) =>
      samples[i] > low + range * .1 && samples[i] < high - range * .1 && delta < fastest * .1).length};
  });
  assert.ok(motion.range > 0, 'Wave moves vertically');
  assert.equal(motion.interiorStalls, 0, 'Wave slows only at its peaks, not at the baseline');
  await page.emulateMedia({reducedMotion: 'reduce'});
  assert.equal(await character.evaluate(element => getComputedStyle(element).animationName), 'none');
});
