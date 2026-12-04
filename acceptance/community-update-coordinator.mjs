import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer, request} from 'node:http';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startHost} from '@pulchra/standard-library';
import {permissionMask} from '@pulchra/standard-library/commands';
import {slashCommands} from '../../morsbot/node_modules/@pulchra/standard-library/src/command.mjs';
import {runClient} from '../node_modules/@pulchra/standard-library/src/event.mjs';
import {CommunityBuilderModule} from '../../morsbot/.build/modules/community-builder.js';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('bot sync and human role editing work through the real UI', {timeout: 300000}, async t => {
  const root = await testDirectory(t, 'community-updates-');
  const service = `pulchra-account-acceptance-${randomUUID()}`;
  const stop = new AbortController(), peers = [], services = [service], diagnostics = [], timings = [], recentLogs = [];
  const checkpoint = name => { console.log(`[community-updates] ${name}`); timings.push({checkpoint: name, at: Date.now()}); };
  const log = peer => (text, options) => {
    recentLogs.push({at: Date.now(), peer, text, fields: options?.fields});
    if (recentLogs.length > 5000) recentLogs.shift();
    if (['warn', 'error'].includes(options?.level)) diagnostics.push({at: Date.now(), peer, text, fields: options.fields});
  };
  let bridge, proxy, browser, page, running, owner, account, botCheckpoint, checkedDiagnostics;
  onCleanup(t, async attempt => {
    await attempt(() => mkdir('test-results', {recursive: true}));
    await attempt(() => page?.screenshot({path: 'test-results/community-updates.png', fullPage: true}));
    let finalRoles;
    await attempt(async () => { if (owner) finalRoles = await (await account.connectCommunity()).client.permission.admin({kind: 'list_roles'}, {timeout: 5000}); });
    await attempt(() => writeFile('test-results/community-updates.json', JSON.stringify({host: process.env.PULCHRA_TEST_HOST ?? 'installed', timings, diagnostics: checkedDiagnostics ?? diagnostics, recentLogs, botCheckpoint, finalRoles}, null, 2)));
    stop.abort();
    await attempt(() => running);
    await attempt(() => browser?.close());
    for (const peer of peers) await attempt(() => peer.stop());
    await attempt(() => bridge?.stop());
    await attempt(() => proxy?.closeAllConnections());
    if (proxy?.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    for (const name of services) await attempt(() => cleanupCredentials(name));
  });
  const until = async (read, accept, label, timeout = 30000) => {
    const end = Date.now() + timeout;
    for (;;) { const value = await read(); if (accept(value)) return value;
      assert.ok(Date.now() < end, label); await delay(100); }
  };
  bridge = createBridge({dataRoot: path.join(root, 'owner'), credentialService: service,
    listenerPort: 58973, signal: t.signal, binary: process.env.PULCHRA_TEST_HOST, log: log('owner')});
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  proxy = createServer((req, res) => {
    const upstream = request({hostname: '127.0.0.1', port: req.url.startsWith('/api/') ? bridge.server.address().port : 4200,
      path: req.url, method: req.method, headers: {...req.headers, host: '127.0.0.1:4200', origin: 'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  account = await bridge.open();
  checkpoint('owner enrollment');
  await account.request('account.enroll', {username: 'Role acceptance owner', passphrase: `Acceptance!7${randomUUID()}`,
    enable_mfa: false, enable_windows_hello: false, focus_pin: null});
  await account.request('community.create', {display_name: 'Role update acceptance', visibility: 'private'});
  await account.request('network.start');
  owner = await account.connectCommunity();
  const source = new URL('../../morsbot/modules/community-builder/setup.json', import.meta.url);
  let {roles} = JSON.parse(await readFile(source, 'utf8'));
  if (process.env.PULCHRA_ROLE_LIMIT) roles = roles.slice(0, Number(process.env.PULCHRA_ROLE_LIMIT));
  // Keep every supplied role setting and resolve icons against the original file.
  for (const role of roles) if (role.imageURL) role.imageURL = fileURLToPath(new URL(role.imageURL, source));
  const file = pathToFileURL(path.join(root, 'setup.json'));
  await writeFile(file, JSON.stringify({roles}));
  const grants = permissionMask([...new Set(['viewChannels', 'sendMessages', 'shareMedia', 'viewRoles', 'manageRoles', ...roles.flatMap(role => role.permissions ?? [])])]);
  const join = async (name, kind, port) => {
    const before = await owner.client.community.invites({kind: 'list'});
    const page = await owner.client.community.invites({kind: 'create', use_limit: 1, approval_mode: 'approval_required'});
    const invite = page.items.find(row => !before.items.some(old => old.invite_id === row.invite_id));
    const namespace = `${service}-peer`; services.push(namespace);
    const pending = Promise.withResolvers();
    const joining = startHost({authentication: {kind, username: name, passphrase: `Acceptance!7${randomUUID()}`},
      consent: true, community_access: true, invite_uri: invite.invite_uri, ...(kind === 'bot' ? {requested_permissions: grants} : {})},
    {dataRoot: path.join(root, name), credentialService: namespace, listenerPort: port, signal: stop.signal,
      binary: process.env.PULCHRA_TEST_HOST, onPending: pending.resolve, log: log(name)});
    joining.catch(pending.reject); await pending.promise;
    const row = await until(async () => (await owner.client.community.joins({kind: 'list'})).rows.find(row => row.username === name), Boolean, 'admission request');
    try { await owner.client.community.joins({kind: 'review', host_device: row.host_device, request_id: row.request_id,
      identity_id: row.identity_id, device_id: row.device_id, approve: true}); }
    catch (error) { if (![401, 503].includes(error.status)) throw error; }
    const peer = await joining; peers.push(peer); owner = await account.connectCommunity();
    return {peer, row};
  };
  const {peer: bot, row} = await join('role-bot', 'bot', 59173);
  checkpoint('bot admitted');
  const module = new CommunityBuilderModule(file, pathToFileURL(path.join(root, 'uploads') + path.sep));
  const commands = slashCommands(module);
  assert.equal(commands.length, 1, 'Use Morsbot’s decorator registry, not the frontend SDK copy');
  const ready = Promise.withResolvers();
  running = runClient(bot.client, {commands, interactions: {'community.sync': context => module.sync(context)},
    onReady: ready.resolve}, {signal: stop.signal, log: log('bot-sdk')});
  running.catch(ready.reject); await ready.promise;
  await until(() => owner.client.command.request({kind: 'catalog', channel_id: row.bot_channel}),
    page => page.rows.some(row => row.action?.commands?.some(command => command.name === 'community')), 'community command');
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  page = await browser.newPage(); page.setDefaultTimeout(30000);
  page.on('pageerror', error => diagnostics.push({peer: 'browser', text: error.message}));
  const origin = `http://127.0.0.1:${proxy.address().port}`;
  await page.goto(`${origin}/message-boards?selectedChannelID=channel05_${row.bot_channel}`);
  const composer = page.getByRole('textbox', {name: 'New message text', exact: true});
  await composer.fill('/community');
  await page.getByRole('option', {name: /^\/community:/}).click();
  await page.getByRole('button', {name: 'Send message', exact: true}).click();
  const sync = page.getByRole('button', {name: 'Sync roles', exact: true});
  await sync.waitFor();
  checkpoint('community card visible');
  diagnostics.length = 0;
  let botComplete = false;
  await t.test('bot syncs all configured roles through the card', async () => {
  const started = Date.now();
  await sync.click();
  const progress = page.getByRole('progressbar', {name: 'Roles baseline match', exact: true});
  try {
    await until(() => progress.evaluateAll(nodes => nodes[0]?.getAttribute('aria-valuenow') ?? null),
      value => value === '100', 'roles UI reaches 100%', 90000);
  } finally {
    botCheckpoint = {text: await page.locator('bot-embed').evaluateAll(nodes => nodes.map(node => node.shadowRoot?.textContent).join('\n')), peers: {}};
    for (const [name, client] of [['owner', (await account.connectCommunity()).client], ['bot', bot.client]]) {
      try { botCheckpoint.peers[name] = await client.permission.admin({kind: 'list_roles'}, {timeout: 5000}); }
      catch (error) { botCheckpoint.peers[name] = {error: error.message}; }
    }
  }
  timings.push({step: `bot sync ${roles.length} configured roles`, ms: Date.now() - started});
  checkpoint('bot roles complete');
  await mkdir('test-results', {recursive: true});
  await page.screenshot({path: 'test-results/community-updates-bot.png', fullPage: true});
  assert.equal(await page.getByText(/Stopped\./).count(), 0);
  const received = await until(async () => (await account.connectCommunity()).client.permission.admin({kind: 'list_roles'}, {timeout: 5000}),
    page => roles.every(role => page.rows?.some(row => row.name === role.name)), 'observer receives all roles');
  for (const expected of roles) {
    const actual = received.rows.find(role => role.name === expected.name);
    if (expected.description) assert.equal(actual.description, expected.description);
    if (expected.color) assert.equal(actual.color, expected.color.toLowerCase());
    if (expected.imageURL) assert.ok(actual.icon_image, `${expected.name}: icon replicated`);
    assert.equal(actual.permissions, permissionMask(expected.permissions ?? []));
  }
  botComplete = true;
  });
  assert.ok(botComplete, 'Finish bot synchronization before starting the human editor');
  await t.test('human creates and edits a role through the editor', async () => {
  await page.getByRole('button', {name: 'Community menu', exact: true}).click();
  await page.getByRole('menuitem', {name: 'Manage community', exact: true}).click();
  await page.locator('a[href$="/roles"]').first().click();
  await page.getByRole('button', {name: 'Create role', exact: true}).click();
  await page.locator('#role-name').fill('Human acceptance role');
  await page.locator('#role-description').fill('Created through the real role editor');
  const createdAt = Date.now();
  await page.getByRole('button', {name: 'Create role', exact: true}).click();
  await page.waitForURL('**/roles');
  timings.push({step: 'human create', ms: Date.now() - createdAt});
  checkpoint('human role created');
  owner = await account.connectCommunity();
  const catalogue = await owner.client.permission.admin({kind: 'list_roles'});
  const human = catalogue.rows.find(role => role.name === 'Human acceptance role'); assert.ok(human);
  await page.getByRole('searchbox', {name: 'Search roles', exact: true}).fill('Human acceptance role');
  await page.getByRole('button', {name: 'Edit Human acceptance role', exact: true}).click();
  await page.locator('#role-description').fill('Edited through the real role editor');
  await page.screenshot({path: 'test-results/community-updates-human.png', fullPage: true});
  const editedAt = Date.now();
  await page.getByRole('button', {name: 'Save role', exact: true}).click();
  await page.waitForURL('**/roles');
  timings.push({step: 'human edit', ms: Date.now() - editedAt});
  checkpoint('human role edited');
  await until(async () => (await account.connectCommunity()).client.permission.admin({kind: 'list_roles'}, {timeout: 5000}),
    page => page.rows?.some(role => role.id === human.id && role.description === 'Edited through the real role editor'), 'observer receives human edit');
  await until(() => bot.client.permission.admin({kind: 'list_roles'}, {timeout: 5000}),
    page => page.rows?.some(role => role.id === human.id && role.description === 'Edited through the real role editor'), 'bot receives human edit');
  assert.ok(timings.filter(sample => sample.step?.startsWith('human')).every(sample => sample.ms < 5000), JSON.stringify(timings));
  });
  checkedDiagnostics = diagnostics.slice();
  assert.equal(checkedDiagnostics.length, 0, `Warnings/errors: see test-results/community-updates.json (${checkedDiagnostics.length})`);
});
