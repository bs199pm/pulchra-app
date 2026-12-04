import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {onCleanup, testDirectory} from './test-workspace.mjs';

test('hub search and create controls do not dim during refocus or refresh', {timeout: 90000}, async t => {
  const dataRoot = await testDirectory(t, 'hub-controls-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const origin = process.env.PULCHRA_FRONTEND_URL ?? 'http://127.0.0.1:4201';
  let host, bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    if (bridge?.server.listening) {
      bridge.server.closeAllConnections();
      await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    }
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent: true}, {dataRoot, credentialService, listenerPort: 58985, signal: t.signal});
  await host.request('account.enroll', {username: 'StableHub', passphrase: `Acceptance!7${randomUUID()}`,
    enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  await host.request('community.create', {display_name: 'Stable community'});
  bridge = createBridge({origin, launch: async () => host, signal: t.signal});
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const page = await browser.newPage();
  await page.addInitScript(() => {
    window.hubControlFrames = [];
    const sample = () => {
      const search = document.querySelector('#community-discovery-query');
      const create = document.querySelector('.community-list-controls button');
      if (search?.getClientRects().length && create?.getClientRects().length) {
        window.hubControlFrames.push({searchDisabled: search.disabled, createDisabled: create.disabled,
          searchOpacity: getComputedStyle(search.closest('[data-slot="input-group"]') ?? search).opacity,
          createOpacity: getComputedStyle(create).opacity});
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    if (incoming.postDataJSON()?.command === 'network.diagnostics') await delay(250);
    const response = await new Promise((resolve, reject) => {
      const upstream = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(),
        headers: {...incoming.headers(), host: new URL(origin).host}}, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      });
      upstream.on('error', reject); upstream.end(incoming.postDataBuffer());
    }).catch(async () => {await route.abort('failed'); return null;});
    if (response) await route.fulfill(response);
  });
  const search = page.getByRole('textbox', {name: 'Search public communities or use an invite link', exact: true});
  const ready = async () => {
    await search.waitFor();
    await page.waitForFunction(() => !document.querySelector('#community-discovery-query')?.disabled);
  };
  const stable = async label => {
    const frames = await page.evaluate(() => window.hubControlFrames);
    assert(frames.length > 0, `${label}: controls were sampled`);
    const dimmed = frames.filter(frame => Number(frame.searchOpacity) < 1 || Number(frame.createOpacity) < 1);
    assert.deepEqual(dimmed, [], `${label}: read-only refresh must not dim hub controls`);
  };
  await page.goto(origin + '/community-hub');
  await ready();
  await page.evaluate(() => {window.hubControlFrames = [];});
  const refreshed = page.waitForResponse(response => response.url().endsWith('/api/invoke') && response.request().postDataJSON()?.command === 'network.diagnostics');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await refreshed;
  await ready();
  await stable('refocus');
  await page.reload();
  await ready();
  await stable('reload');
});
