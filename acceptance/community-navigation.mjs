import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {createServer, request} from 'node:http';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';

test('boards retain profile/management views and ten previously visited channels', {timeout: 180000}, async t => {
  const dataRoot = await testDirectory(t, 'community-navigation-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort: 58813, signal: t.signal});
  let browser, proxy;
  const eventGate = Promise.withResolvers();
  onCleanup(t, async attempt => {
    eventGate.resolve();
    await attempt(() => browser?.close());
    await attempt(() => proxy?.closeAllConnections());
    if (proxy?.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge.stop());
    await attempt(() => bridge.server.closeAllConnections());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  proxy = createServer((incoming, outgoing) => {
    const upstream = request({hostname: '127.0.0.1',
      port: incoming.url.startsWith('/api/') ? bridge.server.address().port : Number(process.env.PULCHRA_FRONTEND_PORT ?? 4200),
      path: incoming.url, method: incoming.method,
      headers: {...incoming.headers, host: '127.0.0.1:4200', origin: 'http://127.0.0.1:4200'},
    }, response => { outgoing.writeHead(response.statusCode, response.headers); response.pipe(outgoing); });
    upstream.on('error', () => { if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end(); });
    outgoing.on('close', () => upstream.destroy());
    incoming.pipe(upstream);
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`http://127.0.0.1:${proxy.address().port}`);
  await page.getByLabel('Username', {exact: true}).fill('NavigationAcceptance');
  const password = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByLabel('Repeat password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Create Account', exact: true}).click();
  await page.getByRole('heading', {name: 'My Communities', exact: true}).waitFor();
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  await page.getByLabel('Community name', {exact: true}).fill('Navigation community');
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  const composer = page.getByRole('textbox', {name: 'New message text', exact: true});
  const picking = page.waitForEvent('filechooser');
  await page.getByRole('button', {name: 'Add files', exact: true}).click();
  await (await picking).setFiles('acceptance/fixtures/emoji.png');
  await page.getByRole('button', {name: 'Remove emoji.png', exact: true}).waitFor();
  await composer.fill('Retained community message');
  await page.getByRole('button', {name: 'Send message', exact: true}).click();
  const message = page.locator('user-message').getByText('Retained community message', {exact: false});
  await message.waitFor().catch(async error => { t.diagnostic((await page.locator('body').innerText()).slice(-5000)); throw error; });
  const media = page.locator('user-message').filter({hasText: 'Retained community message'}).locator('media-display img');
  await media.waitFor();
  await page.waitForFunction(() => {
    const img = document.querySelector('user-message media-display img');
    return img?.complete && img.naturalWidth > 0;
  });
  await media.evaluate(img => { window.navigationImage = img; });
  const host = await bridge.open();
  const session = await host.connectCommunity();
  const catalog = await session.client.message.query({contract: 'app-api/0.5', message: {kind: 'query_request', args: {value: {
    query: {kind: 'channels', args: {page: {cursor: null, limit: 100}}}}}}});
  const channelID = catalog.message.args.value.args.value.rows.find(row => !row.internal).channel_id;
  for (let n = 0; n < 30; n++) {
    const posted = await session.client.message.command({contract: 'app-api/0.5', message: {kind: 'command_request', args: {value: {
      command: {kind: 'create_post', args: {operation_id: 'op05_' + randomBytes(32).toString('hex'),
        post_id: 'post05_' + randomBytes(32).toString('hex'), channel_id: channelID, reply_to_post_id: null,
        body: `Scroll fixture message ${n}`, content_warning: null, attachments: [], mention_profile_ids: []}}}}}});
    assert.equal(posted.message.kind, 'command_outcome');
  }
  await page.locator('user-message').getByText('Scroll fixture message 29', {exact: true}).waitFor();
  const viewport = page.getByRole('region', {name: 'Channel messages', exact: true});
  await viewport.evaluate(area => { area.scrollTop = 150; area.dispatchEvent(new Event('scroll')); });
  const scrollTop = await viewport.evaluate(area => area.scrollTop);
  assert.ok(scrollTop >= 100, 'Fixture must have a nonzero history scroll position');
  await page.getByRole('button', {name: 'Community menu', exact: true}).click();
  await page.getByRole('menuitem', {name: 'Manage community', exact: true}).click();
  const back = page.getByRole('link', {name: 'Back to channels', exact: true});
  await back.waitFor();
  const reloads = [];
  // Hold redundant startup reads: returning should render the retained board
  // without needing a handshake or another catalog/history response.
  await page.route('**/api/invoke', async route => {
    const call = route.request().postDataJSON();
    const queryKind = call?.request?.message?.args?.value?.query?.kind;
    if (['message.handshake', 'community.realtimeSnapshot'].includes(call?.command)
      || call?.command === 'message.query' && ['channels', 'channel_groups', 'posts'].includes(queryKind)) {
      reloads.push(call.command);
      await route.abort();
    } else await route.continue();
  });
  await back.click();
  await page.waitForURL('**/message-boards');
  await message.waitFor();
  await composer.waitFor();
  assert.equal(await page.evaluate(() => {
    const img = document.querySelector('user-message media-display img');
    return img === window.navigationImage && img.complete && img.naturalWidth > 0;
  }), true, 'Return must retain the already-decoded attachment element immediately');
  assert.ok(Math.abs(await viewport.evaluate(area => area.scrollTop) - scrollTop) <= 1,
    'Returning from management must preserve the channel scroll position');
  assert.deepEqual(reloads, [], 'Returning must reuse the current community session');
  await page.getByRole('button', {name: 'Open account menu', exact: true}).click();
  await page.getByRole('link', {name: 'View profile', exact: true}).click();
  await page.waitForURL('**/profile');
  await page.goBack();
  await message.waitFor();
  assert.equal(await media.evaluate(img => img === window.navigationImage), true,
    'Profile round trip must retain the decoded community view');
  assert.ok(Math.abs(await viewport.evaluate(area => area.scrollTop) - scrollTop) <= 1);
  assert.deepEqual(reloads, [], 'Profile return must not reload community history/catalog');
  await page.unroute('**/api/invoke');

  const channelIDs = [];
  for (let n = 0; n < 11; n++) {
    const id = 'channel05_' + randomBytes(32).toString('hex');
    channelIDs.push(id);
    const command = async value => session.client.message.command({contract: 'app-api/0.5',
      message: {kind: 'command_request', args: {value: {command: value}}}});
    const created = await command({kind:'create_channel', args:{operation_id:'op05_'+randomBytes(32).toString('hex'),
      channel_id:id, name:`Cache channel ${n}`, description:'', channel_group_id:null, nsfw:false, minimum_role:'member'}});
    assert.equal(created.message.kind, 'command_outcome');
    await command({kind:'create_post',args:{operation_id:'op05_'+randomBytes(32).toString('hex'),
      post_id:'post05_'+randomBytes(32).toString('hex'),channel_id:id,reply_to_post_id:null,
      body:`Cached channel message ${n}`,content_warning:null,attachments:[],mention_profile_ids:[]}});
  }
  const openChannel = async n => {
    await page.locator('channel-list').getByRole('button', {name:`Cache channel ${n}`,exact:true}).click();
    await page.locator('user-message').getByText(`Cached channel message ${n}`,{exact:true}).waitFor();
  };
  const historyReads = [];
  let recordHistory = false;
  // Isolate navigation reads from native replication-receipt refreshes. Keep
  // real event responses pending during the warm-cache checkpoint.
  await page.route('**/api/invoke', async route => {
    const call = route.request().postDataJSON();
    const query = call?.request?.message?.args?.value?.query;
    if (call?.command === 'message.events') await eventGate.promise;
    if (recordHistory && call?.command === 'message.query' && query?.kind === 'posts') historyReads.push(query.args.channel_id);
    await route.continue();
  });
  // Load the completed fixture with a fresh catalog before holding live events.
  await page.reload();
  for (let n = 0; n < 11; n++) await openChannel(n);
  recordHistory = true;
  // The active channel plus all ten previous visits are warm.
  for (let n = 0; n < 11; n++) await openChannel(n);
  assert.deepEqual(historyReads, [], 'Warm navigation must not reread message pages');
  eventGate.resolve();
});
