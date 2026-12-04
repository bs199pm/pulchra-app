import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {createServer, request} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Run against npm start, or set PULCHRA_AVATAR_UI to a dedicated Angular server.
test('typing indicator setting persists and reaches another community member', {timeout: 120000}, async t => {
  const root = await testDirectory(t, 'avatar-propagation-');
  const service = 'pulchra-account-acceptance-' + randomUUID();
  const hosts = [], bridges = [], proxies = [];
  let browser;
  const origin = process.env.PULCHRA_AVATAR_UI ?? 'http://127.0.0.1:4200';
  onCleanup(t, async attempt => {
    if (!t.passed && browser) for (const page of browser.contexts().flatMap(context => context.pages())) {
      t.diagnostic((await page.locator('body').innerText().catch(() => '')).slice(0, 5000));
    }
    await attempt(() => browser?.close());
    for (const proxy of proxies) {
      await attempt(() => proxy.closeAllConnections());
      await attempt(() => new Promise(resolve => proxy.close(resolve)));
    }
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
      credentialService: service + suffix, listenerPort, binary: process.env.PULCHRA_TEST_HOST, signal: t.signal});
    hosts.push(host);
    await host.request('account.enroll', {username: name, passphrase: 'Acceptance!7' + randomBytes(24).toString('hex'),
      enable_mfa: false, enable_windows_hello: false, focus_pin: null});
    return host;
  };
  const poll = async (read, ready, label) => {
    for (let n = 0; n < 100; n++) { const value = await read(); if (ready(value)) return value; await delay(150); }
    assert.fail(label);
  };
  const owner = await enroll('AvatarOwner', '', 58944);
  const peer = await enroll('AvatarObserver', '-peer', 58945);
  await owner.request('community.create', {display_name: 'Avatar acceptance'});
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
      body: 'Avatar propagation acceptance', content_warning: null, attachments: [], mention_profile_ids: []}}}}}});
  assert.equal(posted.message.kind, 'command_outcome', JSON.stringify(posted));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  const pages = [];
  const calls = [], events = [];
  for (const host of [owner, peer]) {
    const bridge = createBridge({origin, launch: async () => host, signal: t.signal}); bridges.push(bridge);
    await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
    const page = await browser.newPage(); pages.push(page); page.setDefaultTimeout(15000);
    page.on('response', async response => {
      if (!response.url().endsWith('/api/invoke')) return;
      try { calls.push({at: Date.now(), peer: host === peer, request: response.request().postDataJSON(), response: await response.json()}); } catch {}
    });
    const proxy = createServer((req, res) => {
      const upstream = request({hostname: '127.0.0.1',
        port: req.url.startsWith('/api/') ? bridge.server.address().port : Number(new URL(origin).port),
        path: req.url, method: req.method, headers: {...req.headers, host: new URL(origin).host, origin}}, reply => {
        if (req.url === '/api/events') {
          let pending = '';
          reply.on('data', chunk => {
            pending += chunk.toString();
            let newline;
            while ((newline = pending.indexOf('\n')) >= 0) {
              events.push({at: Date.now(), peer: host === peer, frame: JSON.parse(pending.slice(0, newline))});
              pending = pending.slice(newline + 1);
            }
          });
        }
        res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
      });
      upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); req.pipe(upstream);
    });
    proxies.push(proxy); await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  }
  const [editor, observer] = pages;
  const joined = (await peer.request('community.list')).find(row => row.active) ?? (await peer.request('community.list'))[0];
  assert.ok(joined?.community_id, 'Observer joined the community');
  await observer.goto(`http://127.0.0.1:${proxies[1].address().port}/a/c/${joined.community_id}`);
  await observer.getByRole('button', {name:'Open Avatar acceptance',exact:true}).click();
  await observer.getByRole('textbox', {name:'New message text',exact:true}).waitFor();
  t.diagnostic('Observer community opened.');
  await editor.goto(`http://127.0.0.1:${proxies[0].address().port}/a/u/settings`);
  const field = editor.getByRole('textbox', {name:'Typing indicator', exact:true});
  assert.equal(await field.inputValue(), 'typing');
  const saveButton = editor.getByRole('button', {name:'Save changes',exact:true});
  for (const invalid of ['two words', 'Venting', 'word1', '']) {
    await field.fill(invalid); await field.blur();
    await saveButton.click();
    await editor.getByText('Use 1-20 lowercase letters with no spaces.', {exact:true}).waitFor();
    assert.match(await field.getAttribute('class'), /ng-invalid/);
  }
  assert.equal(await field.getAttribute('maxlength'), '20');
  await field.fill('venting');
  const saved = editor.waitForResponse(response => response.url().endsWith('/api/invoke') && response.request().postDataJSON()?.request?.method === 'PATCH' && response.request().postDataJSON()?.request?.path === '/users/me');
  await saveButton.click();
  assert.equal((await (await saved).json()).value.status, 200);
  await editor.reload();
  assert.equal(await field.inputValue(), 'venting');
  t.diagnostic('Custom typing word saved and survived reload.');
  const social = (method, body) => owner.request('social.request', {contract:'pulchra-social/1',operation_id:randomUUID(),method,path:'/users/me',query:{},body});
  for (const word of ['two words','Venting','abcdefghijklmnopqrstu']) {
    const response = await social('PATCH', {typingIndicator:word});
    assert.ok(response.status >= 400, 'Native profile validator rejects invalid words');
  }
  const publishTyping = async () => (await owner.connectCommunity()).client.message.setTyping(true, {channelId:channel.replace(/^channel05_/, '')});
  const typing = setInterval(() => void publishTyping().catch(()=>{}), 1500);
  try {
    await publishTyping();
    await observer.locator('users-typing').getByText('AvatarOwner is venting\u2026', {exact:true}).waitFor({timeout:30000});
    await observer.screenshot({path:'test-results/custom-typing.png'});
    await field.fill('typing'); await saveButton.click();
    await observer.locator('users-typing').getByText('AvatarOwner is typing\u2026', {exact:true}).waitFor({timeout:30000});
  } finally {clearInterval(typing);}
});
