import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdir, writeFile} from 'node:fs/promises';
import {startHost} from '@pulchra/standard-library';
import {createLogRecord} from '@pulchra/standard-library/logging';
import {runClient} from '../node_modules/@pulchra/standard-library/src/event.mjs';
import {Controller} from '../../morsbot/desktop/controller.mjs';
import {randomBytes, randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Real owner browser, admitted bot peer, signed display receipt and Morsbot telemetry.
test('command latency ends at a focused displayed result and reaches Morsbot once', {timeout: 300000}, async t => {
  const dataRoot = await testDirectory(t, 'command-display-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({dataRoot, credentialService, listenerPort: 58963, signal: t.signal});
  const proxy = createServer((req, res) => {
    const upstream = request({hostname: '127.0.0.1',
      port: req.url.startsWith('/api/') ? bridge.server.address().port : 4200,
      path: req.url, method: req.method,
      headers: {...req.headers, host: '127.0.0.1:4200', origin: 'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  let browser, page, bot, running, joining;
  const botService = `${credentialService}-peer`, stop = new AbortController();
  const controller = new Controller({directory:path.join(dataRoot,'metrics'), runtime:path.resolve('../morsbot')});
  await controller.init();
  const receipts = [], diagnostics = [], gates = new Map();
  const until = async (read, accept, label) => {
    const deadline = Date.now() + 45000;
    for (;;) {
      const result = await read();
      if (accept(result)) return result;
      assert.ok(Date.now() < deadline, `${label}: ${JSON.stringify(result)} ${diagnostics.slice(-8).join('\n')}`);
      await delay(100);
    }
  };
  onCleanup(t, async attempt => {
    stop.abort();
    for (const gate of gates.values()) gate.resolve();
    await attempt(() => joining?.catch(() => {}));
    await attempt(() => running);
    await attempt(() => bot?.stop());
    await attempt(() => controller.history.flush());
    await attempt(() => mkdir('test-results',{recursive:true}));
    await attempt(() => writeFile('test-results/command-display.json',JSON.stringify({receipts,metrics:controller.state().metrics,diagnostics},null,2)));
    await attempt(() => cleanupCredentials(botService));
    await attempt(async () => { if (page) t.diagnostic((await page.locator('body').innerText()).slice(0, 2000)); });
    await attempt(() => browser?.close());
    await attempt(() => proxy.closeAllConnections());
    if (proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => bridge.stop());
    await attempt(() => bridge.server.closeAllConnections());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  page = await browser.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(`http://127.0.0.1:${proxy.address().port}`);
  const password = `Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username', {exact: true}).fill('SlashLatency');
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByLabel('Repeat password', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.getByRole('button', {name: 'Create Account', exact: true}).click();
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  await page.getByLabel('Community name', {exact: true}).fill('Slash acceptance');
  await page.getByRole('button', {name: 'Create community', exact: true}).click();
  const editor = page.getByRole('textbox', {name: 'New message text', exact: true});
  await editor.waitFor();
  const account = await bridge.open();
  let owner = await account.connectCommunity();
  const before = await owner.client.community.invites({kind:'list'});
  const invites = await owner.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'});
  const invite = invites.items.find(row => !before.items.some(old => old.invite_id === row.invite_id));
  assert.ok(invite);
  const pending = Promise.withResolvers();
  joining = startHost({authentication:{kind:'bot',username:'display-bot',passphrase:`Test!9${randomBytes(24).toString('hex')}`},
    consent:true,community_access:true,invite_uri:invite.invite_uri,requested_permissions:'131'},
    {dataRoot:path.join(dataRoot,'bot'),credentialService:botService,listenerPort:59163,signal:stop.signal,onPending:pending.resolve,
      log:text=>diagnostics.push(text)});
  joining.catch(pending.reject);
  await pending.promise;
  const requests = await until(() => owner.client.community.joins({kind:'list'}), p => p.rows.length > 0, 'bot admission');
  const row = requests.rows.find(row => row.username === 'display-bot');
  try {
    await owner.client.community.joins({kind:'review',host_device:row.host_device,request_id:row.request_id,
      identity_id:row.identity_id,device_id:row.device_id,approve:true});
  } catch (error) {
    if (error.status !== 401 && error.status !== 503) throw error;
  }
  bot = await joining;
  owner = await account.connectCommunity();
  const commands = ['public','private'].map(kind => ({name:`display_${kind}`,description:`Display ${kind} result`,
    execute:async context => {
      const gate = Promise.withResolvers(); gates.set(kind,{...gate,id:context.id});
      await gate.promise;
      await (kind === 'private' ? context.replyPrivate(`Visible ${kind} result`) : context.reply(`Visible ${kind} result`));
    }}));
  const ready = Promise.withResolvers();
  running = runClient(bot.client,{commands,onReady:ready.resolve},{signal:stop.signal,log:(text,options)=>{
    const record = createLogRecord(text,options); controller.acceptLog(record);
    if(record.source === 'sdk.command_display') receipts.push(record);
  }});
  running.catch(ready.reject); await ready.promise;
  await until(() => owner.client.command.request({kind:'catalog',channel_id:row.bot_channel}),
    p => p.rows.some(row => row.action?.commands?.some(c => c.name === 'display_public')), 'catalog');
  await page.goto(`http://127.0.0.1:${proxy.address().port}/message-boards?selectedChannelID=channel05_${row.bot_channel}`);
  await editor.waitFor();
  for (const kind of ['public','private']) {
    await page.bringToFront();
    await editor.fill(`/display_${kind}`);
    await page.getByRole('option',{name:`/display_${kind}: Display ${kind} result`,exact:true}).click();
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    const gate = await until(async () => gates.get(kind), Boolean, 'invocation dispatched');
    assert.equal(receipts.length, kind === 'public' ? 0 : 1, 'Thinking must not acknowledge display');
    const background = await browser.newPage(); await background.goto('about:blank'); await background.bringToFront();
    gate.resolve();
    await page.getByText(`Visible ${kind} result`,{exact:true}).waitFor();
    await delay(500);
    assert.equal(receipts.length,kind === 'public' ? 0 : 1,'A background result must not be acknowledged');
    await page.bringToFront();
    await until(async () => receipts, rows => rows.some(r=>r.invocationId===gate.id), 'signed display receipt');
    await background.close();
    const receipt = receipts.find(r=>r.invocationId===gate.id);
    assert(receipt.fields.elapsedMs >= 500,'Includes the time before the caller sees the result');
  }
  const metrics = controller.state().metrics;
  assert.equal(metrics.displaySamples,2);
  assert.equal(metrics.displayTotalMs,receipts.reduce((sum,r)=>sum+r.fields.elapsedMs,0));
  controller.acceptLog(receipts[0]);
  assert.equal(controller.state().metrics.displaySamples,2,'Replay must not inflate latency samples');
});
