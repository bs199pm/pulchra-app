import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdir, writeFile} from 'node:fs/promises';
import {startHost} from '@pulchra/standard-library';
import {pathToFileURL} from 'node:url';
import {permissionMask, slashCommands} from '../../morsbot/node_modules/@pulchra/standard-library/src/command.mjs';
import {CommunityBuilderModule} from '../../morsbot/.build/modules/community-builder.js';
import {runClient} from '../node_modules/@pulchra/standard-library/src/event.mjs';
import {randomBytes, randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Real /community command, native viewer state, and the production Angular renderer.
test('community sync paints stable intermediate percentages in the private card', {timeout: 300000}, async t => {
  const dataRoot = await testDirectory(t, 'community-progress-');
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
  const diagnostics = [], gates = new Map(['First','Second','Third'].map(name => [name,{started:Promise.withResolvers(),release:Promise.withResolvers()}]));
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
    for (const gate of gates.values()) gate.release.resolve();
    await attempt(() => joining?.catch(() => {}));
    await attempt(() => running);
    await attempt(() => bot?.stop());
    await attempt(() => mkdir('test-results',{recursive:true}));
    await attempt(() => writeFile('test-results/community-progress.json',JSON.stringify({diagnostics},null,2)));
    await attempt(() => page?.screenshot({path:'test-results/community-progress.png',fullPage:true}));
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
  const account = await bridge.open();
  await account.request('account.enroll',{username:'ProgressOwner',passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await account.request('community.create',{display_name:'Community progress acceptance'});
  let owner = await account.connectCommunity();
  await account.request('network.start');
  const before = await owner.client.community.invites({kind:'list'});
  const invites = await owner.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'});
  const invite = invites.items.find(row => !before.items.some(old => old.invite_id === row.invite_id));
  assert.ok(invite);
  const pending = Promise.withResolvers();
  joining = startHost({authentication:{kind:'bot',username:'progress-bot',passphrase:`Test!9${randomBytes(24).toString('hex')}`},
    consent:true,community_access:true,invite_uri:invite.invite_uri,requested_permissions:permissionMask(['viewChannels','sendMessages','shareMedia','viewRoles','manageRoles'])},
    {dataRoot:path.join(dataRoot,'bot'),credentialService:botService,listenerPort:59163,signal:stop.signal,onPending:pending.resolve,
      log:text=>diagnostics.push(text)});
  joining.catch(pending.reject);
  await pending.promise;
  const requests = await until(() => owner.client.community.joins({kind:'list'}), p => p.rows.length > 0, 'bot admission');
  const row = requests.rows.find(row => row.username === 'progress-bot');
  try {
    await owner.client.community.joins({kind:'review',host_device:row.host_device,request_id:row.request_id,
      identity_id:row.identity_id,device_id:row.device_id,approve:true});
  } catch (error) {
    if (error.status !== 401 && error.status !== 503) throw error;
  }
  bot = await joining;
  owner = await account.connectCommunity();
  const file=pathToFileURL(path.join(dataRoot,'setup.json'));
  await writeFile(file,JSON.stringify({roles:['First','Second','Third'].map(name=>({name}))}));
  const module=new CommunityBuilderModule(file,new URL('./uploads/',file));
  const admin=bot.client.permission.admin;
  bot.client.permission.admin=async request=>{
    if(request.kind==='create_role' && gates.has(request.role.name)) {
      const gate=gates.get(request.role.name);gate.started.resolve();await gate.release.promise;
    }
    return admin(request);
  };
  const ready=Promise.withResolvers();
  running=runClient(bot.client,{commands:slashCommands(module),interactions:{'community.sync':context=>module.sync(context)},onReady:ready.resolve},
    {signal:stop.signal,log:text=>diagnostics.push(text)});
  running.catch(ready.reject);await ready.promise;
  await until(()=>owner.client.command.request({kind:'catalog',channel_id:row.bot_channel}),
    p=>p.rows.some(row=>row.action?.commands?.some(c=>c.name==='community')),'community catalog');
  await page.goto(`http://127.0.0.1:${proxy.address().port}/message-boards?selectedChannelID=channel05_${row.bot_channel}`);
  const editor=page.getByRole('textbox',{name:'New message text',exact:true});
  await editor.waitFor();
  await editor.fill('/community');
  await page.getByRole('option',{name:'/community: Sync community settings, roles, channels, emojis, soundbites and moderation from setup.json',exact:true}).click();
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  const card=page.locator('bot-embed').filter({has:page.getByRole('heading',{name:'Community builder',exact:true})});
  await card.getByRole('button',{name:'Sync roles',exact:true}).click();
  const inspect=()=>card.evaluate(host=>{
    const root=host.shadowRoot;
    const row=[...root.querySelectorAll('.community-row')].find(row=>row.querySelector('h3')?.textContent.startsWith('Roles'));
    const live=row.querySelector('.community-live'), track=live?.querySelector('.community-live-track');
    const label=live?.querySelector('.live-percent');
    return {live:!!live,percent:label?getComputedStyle(label,'::after').content:null,
      width:track?[...track.querySelectorAll('.community-live-fill')].reduce((n,fill)=>n+fill.getBoundingClientRect().width,0)/track.getBoundingClientRect().width*100:0};
  });
  for(const [name,expected] of [['First',0],['Second',33],['Third',66]]) {
    await gates.get(name).started.promise;
    const rendered=await until(inspect,value=>value.live&&Math.abs(value.width-expected)<0.5,`rendered ${expected}%`);
    assert.equal(rendered.percent,`"${expected}% synced"`,'The active percentage must remain visible');
    assert.equal(rendered.live,true);
    if(expected===0) await card.evaluate(host=>{
      window.communityProgressFrames=[];
      const sample=()=>{
        const row=[...host.shadowRoot.querySelectorAll('.community-row')].find(row=>row.querySelector('h3')?.textContent.startsWith('Roles'));
        const live=row?.querySelector('.community-live'), label=live?.querySelector('.live-percent');
        window.communityProgressFrames.push({live:!!live,percent:label?getComputedStyle(label,'::after').content:null});
        window.communityProgressFrame=requestAnimationFrame(sample);
      };sample();
    });
    await delay(350);
    if(expected===66) {
      const frames=await page.evaluate(()=>{cancelAnimationFrame(window.communityProgressFrame);return window.communityProgressFrames;});
      await writeFile('test-results/community-progress-frames.json',JSON.stringify(frames));
      assert.ok(frames.length>=20);
      assert.ok(frames.every(frame=>frame.live&&frame.percent!==null),'Live progress must stay painted throughout the native commits');
    }
    t.diagnostic(`Rendered ${expected}% in the real private card.`);
    gates.get(name).release.resolve();
  }
  await card.getByText('100% synced',{exact:true}).last().waitFor();
});
