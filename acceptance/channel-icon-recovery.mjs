import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, writeFile, cp} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('channel icons recover from temporary media failures without navigation', {timeout: 120000}, async t => {
  const root = await testDirectory(t, 'channel-icon-recovery-');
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
  const owner = await enroll('FilesOwner', '', 58948);
  const peer = await enroll('FilesObserver', '-peer', 58949);
  await owner.request('community.create', {display_name: 'Files acceptance'});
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
      body: 'Multiple attachment acceptance', content_warning: null, attachments: [], mention_profile_ids: []}}}}}});
  assert.equal(posted.message.kind, 'command_outcome', JSON.stringify(posted));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  const pages = [];
  for (const host of [owner, peer]) {
    const bridge = createBridge({origin:null, frontendRoot:uiRoot, launch: async () => host, signal: t.signal}); bridges.push(bridge);
    await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
    const page = await browser.newPage(); pages.push(page); page.setDefaultTimeout(20000);
    await page.goto(`http://127.0.0.1:${bridge.server.address().port}/message-boards`);
    const open = page.getByRole('button', {name: 'Open Files acceptance', exact: true});
    if (await open.isVisible()) await open.click();
    await page.getByText('Multiple attachment acceptance', {exact:true}).waitFor();
  }
  const [editor, observer] = pages;

  await editor.getByRole('tab', {name:'Channel Settings', exact:true}).click();
  const chooser = editor.waitForEvent('filechooser');
  await editor.getByRole('button', {name:'Upload image', exact:true}).click();
  await (await chooser).setFiles('acceptance/fixtures/emoji.png');
  await editor.locator('.channel-icon-preview img').waitFor();
  await editor.getByRole('button', {name:'Save changes', exact:true}).click();
  await editor.getByText('Changes saved.', {exact:true}).waitFor();
  await observer.locator('.channel-button media-display:not(.channel-icon-hidden) img').first().waitFor();
  let failures = 0;
  let recoverAt = Date.now() + 3500;
  await observer.route('**/api/media', route => {
    if (Date.now() < recoverAt) { failures++; return route.fulfill({status:503, body:'Temporarily unavailable'}); }
    return route.continue();
  });
  await observer.reload();
  const icon = observer.locator('.channel-button media-display:not(.channel-icon-hidden) img').first();
  await icon.waitFor({timeout:20000});
  await icon.evaluate(image => image.decode());
  assert.ok(failures > 0, 'The first icon read must fail');
  assert.ok(await icon.evaluate(image => image.complete && image.naturalWidth > 0));
  await mkdir('test-results', {recursive:true});
  await observer.unroute('**/api/media');
  await observer.route('**/api/media', route => route.fulfill({status:404, body:'Missing'}));
  await observer.reload();
  const fallback = observer.locator('.channel-button media-display:not(.channel-icon-hidden) [aria-label="Default channel icon"]').first();
  await fallback.waitFor({timeout:25000});
  assert.equal(await observer.locator('.channel-button media-display .media-loading-state').count(), 0);
  await observer.screenshot({path:'test-results/channel-icon-recovery.png'});
});

