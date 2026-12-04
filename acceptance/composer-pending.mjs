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

test('pending uploads support adding, cancellation, spoilers and the attachment limit', {timeout: 120000}, async t => {
  const root = await testDirectory(t, 'composer-pending-');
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

  const files = ['first.txt', 'second.txt'].map(name => path.join(root, name));
  for (const file of files) await writeFile(file, path.basename(file));
  const chooserEvent = editor.waitForEvent('filechooser');
  await editor.getByRole('button', {name:'Add files', exact:true}).click();
  const chooser = await chooserEvent;
  assert.equal(chooser.isMultiple(), true, 'Composer picker must allow multiple files');
  let releaseUpload;
  let uploadReached;
  const held = new Promise(resolve => {uploadReached = resolve;});
  const release = new Promise(resolve => {releaseUpload = resolve;});
  onCleanup(t, async () => releaseUpload());
  await editor.route('**/api/invoke', async route => {
    const payload = route.request().postDataJSON();
    if (payload?.command === 'media.chunk' && payload.request.complete) {
      const response = await route.fetch();
      uploadReached(); await release;
      return route.fulfill({response});
    }
    return route.continue();
  });
  await chooser.setFiles(files);
  await held;
  const add = editor.getByRole('button', {name:'Add files', exact:true});
  assert.equal(await add.isEnabled(), true, 'Adding files remains available during upload');
  assert.equal(await editor.locator('message-composer app-skeleton').count(), 2);
  await editor.getByRole('button', {name:'Remove first.txt', exact:true}).click();
  const second = editor.locator('message-composer .attachment').filter({hasText:'second.txt'});
  await second.getByRole('button', {name:'Mark as spoiler', exact:true}).click();
  const extra = Array.from({length:10}, (_, i) => path.join(root, `extra-${i}.txt`));
  for (const file of extra) await writeFile(file, path.basename(file));
  const nextChooser = editor.waitForEvent('filechooser');
  await add.click();
  await (await nextChooser).setFiles(extra);
  await editor.waitForFunction(() => document.querySelectorAll('message-composer .attachment').length === 10);
  assert.equal(await add.isDisabled(), true, 'Ready and pending files share the ten-file limit');
  await mkdir('test-results', {recursive:true});
  for (const width of [1916, 900]) {
    await editor.setViewportSize({width, height:1125});
    const layout = await editor.locator('message-composer').evaluate(root => {
      const grid = root.querySelector('.attachment-list');
      const cards = [...grid.children].map(item => item.getBoundingClientRect());
      const actions = root.querySelector('.action-buttons').getBoundingClientRect();
      return {rows: new Set(cards.map(card => card.top)).size,
        height: grid.getBoundingClientRect().height,
        noOverflow: grid.scrollWidth <= grid.clientWidth && root.scrollWidth <= root.clientWidth,
        controlsBelow: actions.top >= grid.getBoundingClientRect().bottom,
        cardHeight: cards[0].height};
    });
    assert.equal(layout.noOverflow, true, 'Attachment grid fits without horizontal scrolling');
    assert.equal(layout.controlsBelow, true, 'Composer actions sit below the attachment grid');
    assert.ok(layout.cardHeight <= 72, 'Attachment cards remain compact');
    if (width === 1916) {
      assert.equal(layout.rows, 2, 'Ten attachments fit in two rows of five');
      assert.ok(layout.height <= 160, 'Ten attachments use at most 160px');
    }
    await editor.locator('message-composer').screenshot({path:`test-results/composer-compact-${width}.png`});
  }
  for (let i = 0; i < 9; i++) await editor.getByRole('button', {name:`Remove extra-${i}.txt`, exact:true}).click();
  assert.equal(await add.isEnabled(), true, 'Removing pending files frees attachment slots');
  releaseUpload();
  await editor.locator('message-composer .attachment-processing').waitFor({state:'hidden'});
  assert.equal(await editor.locator('message-composer .attachment').count(), 1, 'Cancelled uploads never reappear');
  assert.equal(await second.getByRole('button', {name:'Remove spoiler', exact:true}).getAttribute('aria-pressed'), 'true');
  assert.equal(await second.locator('.attachment-file-tile').innerText(), 'TXT');
  await second.getByRole('button', {name:'Remove spoiler', exact:true}).click();
  await second.screenshot({path:'test-results/composer-document-tile.png'});
  await second.getByRole('button', {name:'Mark as spoiler', exact:true}).click();
  await editor.getByRole('button', {name:'Send message', exact:true}).click();
  await observer.getByRole('button', {name:'Reveal spoiler attachment', exact:true}).click();
  await observer.locator('user-message').getByText('second.txt', {exact:true}).waitFor();
  assert.equal(await observer.locator('user-message').getByText('first.txt', {exact:true}).count(), 0);
  assert.equal(await editor.locator('message-composer .attachment').count(), 0);
});
