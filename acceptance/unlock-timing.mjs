import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import {_electron as electron} from 'playwright-core';
import {launchBackground} from './background-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const count = Number(process.env.PULCHRA_UNLOCK_COUNT ?? 100);
assert.ok(Number.isInteger(count) && count > 0 && count <= 1000);
test('return-to-app unlock latency through the packaged UI and SDK bridge', {timeout: count * 65000 + 120000}, async t => {
  const root = await testDirectory(t, 'unlock-timing-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let desktop, background;
  onCleanup(t, async attempt => {
    await attempt(() => desktop?.close());
    await attempt(() => background?.close());
    await attempt(() => cleanupCredentials(credentialService));
  });
  const executablePath = process.env.PULCHRA_DESKTOP_EXECUTABLE ?? path.join(process.env.LOCALAPPDATA, 'Programs/Pulchra Desktop/Pulchra Desktop.exe');
  const env = {...process.env, PULCHRA_DESKTOP_DATA_ROOT: path.join(root, 'account'),
    PULCHRA_DESKTOP_CREDENTIAL_SERVICE: credentialService, PULCHRA_DESKTOP_LISTENER_PORT: '58864'};
  delete env.ELECTRON_RUN_AS_NODE;
  background = await launchBackground({executablePath, env});
  desktop = await electron.launch({executablePath, env, timeout: 30000});
  const version = await desktop.evaluate(({app}) => app.getVersion());
  const page = await desktop.firstWindow();
  const primary = await desktop.browserWindow(page);
  const leaveWindow = () => primary.evaluate(window => window.minimize());
  const returnToWindow = () => primary.evaluate(window => {window.restore(); window.show(); window.focus();});
  page.setDefaultTimeout(60000);
  const samples = [], failures = [], calls = [];
  let cycle = 0;
  const started = new WeakMap();
  page.on('pageerror', error => failures.push({cycle, error: error.message}));
  page.on('request', req => {
    if (new URL(req.url()).pathname !== '/api/invoke') return;
    const command = req.postDataJSON()?.command;
    if (command) started.set(req, {cycle, command, start: performance.now()});
  });
  page.on('response', res => {
    const timing = started.get(res.request());
    if (timing) calls.push({cycle: timing.cycle, command: timing.command, milliseconds: performance.now() - timing.start, status: res.status()});
  });
  const save = async (complete, error) => {
    const sorted = samples.map(sample => sample.milliseconds).filter(value => value !== null).sort((a, b) => a - b);
    const percentile = p => sorted[Math.ceil(p * sorted.length) - 1] ?? null;
    const summary = {requested: count, attempted: samples.length, completed: sorted.length,
      timeouts: samples.filter(sample => sample.milliseconds === null).length,
      mean: sorted.length ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length : null,
      median: sorted.length ? (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2 : null,
      p95: percentile(.95), p99: percentile(.99), min: sorted[0] ?? null, max: sorted.at(-1) ?? null};
    await mkdir('test-results', {recursive: true});
    await writeFile('test-results/unlock-timings-desktop.json', JSON.stringify({complete, error, measuredAt: new Date().toISOString(),
      version, executablePath, units: 'milliseconds', summary,
      method: 'Actual native minimize/restore/focus through Electron BrowserWindow APIs. Native desktop focus IPC arrival to first animation frame with focus shield gone, editable non-inert composer, all five channels and saved active-channel history. Actual SDK automatic unlock; no PIN/Hello interaction or synthetic focus events. 60-second timeout, nearest-rank percentiles, all measured samples retained. One setup lock/unlock validates window behavior before populating.',
      environment: 'Installed visible Pulchra desktop app and its own production background service/SDK. Newly created real account/community, five channels, sixty saved messages per channel and one image attachment per channel. History checked after reload. Same session throughout. Per twenty cycles: sixteen 1-second, three 5-second, one 30-second minimized intervals.',
      samples, failures, calls}, null, 2));
    return summary;
  };
  try {
    await page.waitForLoadState('domcontentloaded');
    await returnToWindow();
    const password = `UnlockTiming!${randomUUID()}`;
    await page.getByLabel('Username', {exact: true}).fill('UnlockTiming');
    await page.getByLabel('Password', {exact: true}).fill(password);
    await page.getByLabel('Repeat password', {exact: true}).fill(password);
    await page.getByRole('button', {name: 'Continue', exact: true}).click();
    await page.getByRole('button', {name: 'Continue', exact: true}).click();
    await page.getByRole('button', {name: 'Create Account', exact: true}).click();
    await page.getByRole('button', {name: 'Create community', exact: true}).click();
    await page.getByLabel('Community name', {exact: true}).fill('Unlock timing community');
    await page.getByRole('button', {name: 'Create community', exact: true}).click();
    const send = async text => {
      await page.getByRole('textbox', {name: 'New message text', exact: true}).fill(text);
      await page.getByRole('button', {name: 'Send message', exact: true}).click();
      await page.waitForFunction(() => document.querySelector('[aria-label="New message text"]')?.textContent === '');
      await page.locator('user-message').getByText(text, {exact: true}).waitFor();
    };
    await page.getByRole('textbox', {name: 'New message text', exact: true}).waitFor();
    await leaveWindow();
    await page.locator('.focus-shield').waitFor({state: 'visible', timeout: 10000});
    assert.equal(await primary.evaluate(window => window.isFocused()), false);
    await returnToWindow();
    await page.locator('.focus-shield').waitFor({state: 'hidden'});
    assert.equal(await primary.evaluate(window => window.isFocused()), true);
    process.stdout.write('Verified real window focus loss locks Pulchra and returning unlocks it.\n');
    const channels = page.locator('channel-list .channel-button');
    const channelNames = [(await channels.first().innerText()).trim(), 'Project discussion', 'Support', 'Photos', 'Archive'];
    for (let channel = 0; channel < channelNames.length; channel++) {
      if (channel) {
        await page.locator('channel-list button[aria-label^="Create"]').first().click();
        await page.locator('#create-channel-name').fill(channelNames[channel]);
        await page.getByRole('button', {name: 'Create message board', exact: true}).click();
        await channels.filter({hasText: channelNames[channel]}).click();
      }
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('button', {name: 'Add files', exact: true}).click();
      await (await chooser).setFiles('acceptance/fixtures/emoji.png');
      await page.getByRole('button', {name: 'Remove emoji.png', exact: true}).waitFor();
      for (let row = 1; row <= 60; row++) {
        await send(`${channelNames[channel]} history ${row}: ${'Saved community discussion with enough text to exercise message rendering and scrolling. '.repeat(3)}`);
      }
      process.stdout.write(`Populated channel ${channel + 1}/5 with 60 saved messages and an image.\n`);
    }
    await page.reload();
    for (const name of channelNames) {
      await channels.filter({hasText: name}).click();
      await page.locator('user-message').filter({hasText: `${name} history 60:`}).waitFor();
    }
    await page.screenshot({path: 'test-results/unlock-desktop-populated.png'});
    process.stdout.write('Verified all five channels and their saved history after reloading. Starting measured unlocks.\n');
    for (cycle = 1; cycle <= count; cycle++) {
      await leaveWindow();
      await page.locator('.focus-shield').waitFor({state: 'visible', timeout: 10000});
      assert.equal(await primary.evaluate(window => window.isFocused()), false);
      const awayMilliseconds = cycle % 20 === 0 ? 30000 : cycle % 5 === 0 ? 5000 : 1000;
      await delay(awayMilliseconds);
      await page.evaluate(() => {
        window.unlockTiming = null;
        window.unlockNativeFocus = false;
        const stop = window.pulchraDesktop.window.onFocusChanged(focused => {
          if (!focused) return;
          stop();
          window.unlockNativeFocus = true;
          const start = performance.now();
          const check = () => {
            const composer = document.querySelector('[aria-label="New message text"]');
            const message = [...document.querySelectorAll('user-message')].find(element => element.textContent.includes('Archive history 60:'));
            if (!document.querySelector('.focus-shield') && composer?.isContentEditable && composer?.getClientRects().length &&
                document.querySelectorAll('channel-list .channel-button').length === 5 &&
                !composer.closest('[inert], [aria-hidden="true"]') && message?.getClientRects().length) {
              window.unlockTiming = performance.now() - start;
            } else if (performance.now() - start < 60000) requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        });
      });
      await returnToWindow();
      try { await page.waitForFunction(() => typeof window.unlockTiming === 'number', null, {timeout: 60000}); }
      catch (error) { samples.push({cycle, milliseconds: null, timeoutMilliseconds: 60000}); throw error; }
      assert.equal(await page.evaluate(() => window.unlockNativeFocus), true, 'Unlock starts from native desktop focus IPC');
      assert.equal(await primary.evaluate(window => window.isFocused()), true);
      samples.push({cycle, awayMilliseconds, nativeFocus: true, milliseconds: await page.evaluate(() => window.unlockTiming)});
      if (cycle % 10 === 0) process.stdout.write(`Completed ${cycle}/${count} unlocks.\n`);
      await save(false);
    }
    assert.deepEqual(failures, []);
    process.stdout.write(`Unlock timings (ms): ${JSON.stringify(await save(true))}\n`);
  } catch (error) {
    await save(false, error.message);
    await page.screenshot({path: 'test-results/unlock-desktop-failure.png'});
    throw error;
  }
});
