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

test('channel media shows uploader avatars at the bottom left', {timeout: 120000}, async t => {
  const root = await testDirectory(t, 'media-uploaders-');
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
  const owner = await enroll('FilesOwner', '', 58946);
  const peer = await enroll('FilesObserver', '-peer', 58947);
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

  const chooserEvent = editor.waitForEvent('filechooser');
  await editor.getByRole('button', {name:'Add files', exact:true}).click();
  const chooser = await chooserEvent;
  await chooser.setFiles('acceptance/fixtures/emoji.png');
  await editor.getByRole('button', {name:'Send message', exact:true}).click();
  await observer.locator('user-message .media-open-button').waitFor();
  await editor.goto(new URL('/a/u/settings', editor.url()).href);
  await editor.getByLabel('Choose profile picture', {exact:true}).setInputFiles('acceptance/fixtures/emoji.png');
  await editor.getByRole('button', {name: 'Use picture', exact: true}).click();
  await editor.getByAltText('Selected profile picture', {exact:true}).waitFor();
  const saved = editor.waitForResponse(response => response.url().endsWith('/api/invoke')
    && response.request().postDataJSON()?.request?.method === 'PATCH'
    && response.request().postDataJSON()?.request?.path === '/users/me');
  await editor.getByRole('button', {name:'Save changes', exact:true}).click();
  assert.equal((await (await saved).json()).value.status, 200);
  await observer.getByRole('tab', {name:'Channel Media', exact:true}).click();
  const tile = observer.locator('.channel-media-tile').first();
  await tile.waitFor();
  const avatar = tile.locator('.media-uploader');
  await avatar.waitFor({timeout:5000});
  assert.equal(await avatar.getAttribute('aria-label'), 'Uploaded by FilesOwner');
  const picture = avatar.getByAltText('FilesOwner profile picture', {exact:true});
  await picture.waitFor();
  await picture.evaluate(image => image.decode());
  const geometry = await tile.evaluate(element => {
    const tile = element.getBoundingClientRect();
    const avatar = element.querySelector('.media-uploader').getBoundingClientRect();
    return {left:avatar.left-tile.left, bottom:tile.bottom-avatar.bottom, width:avatar.width};
  });
  assert.ok(geometry.left >= 5 && geometry.left <= 12, JSON.stringify(geometry));
  assert.ok(geometry.bottom >= 5 && geometry.bottom <= 12, JSON.stringify(geometry));
  assert.ok(geometry.width >= 28 && geometry.width <= 36, JSON.stringify(geometry));
  await mkdir('test-results', {recursive:true});
  await observer.screenshot({path:'test-results/media-uploaders.png'});
  await tile.locator('.media-open-button').click({position:{x:10,y:10}});
  await observer.locator('full-size-media-viewer').waitFor();
});
