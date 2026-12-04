import {createInterface} from 'node:readline';
import {randomBytes, randomUUID} from 'node:crypto';
import path from 'node:path';
import {createServer} from 'node:net';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

let cleanup, bridge, browser, page, host, session, stopped=false, sdkChannel, sdkArrival;
const t = {after: callback => {cleanup = callback;}};
const service = `pulchra-account-acceptance-${randomUUID()}`;
const root = await testDirectory(t, 'lan-message-');
process.env.PULCHRA_PROFILE_DIR = path.resolve('test-results/native-profile');
onCleanup(t, async attempt => {
  await attempt(() => browser?.close());
  await attempt(() => bridge?.stop());
  if (bridge) {
    await attempt(() => bridge.server.closeAllConnections());
    await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
  }
  await attempt(() => cleanupCredentials(service));
});
const until = async (read, accept) => {
  const end = performance.now() + 60000;
  for (;;) {
    const value = await read();
    if (accept(value)) return value;
    if (performance.now() > end) throw new Error(`Readiness timeout: ${JSON.stringify(value)}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
};
async function run(op, args = {}) {
  switch (op) {
    case 'diagnostics':
      return Object.fromEntries(await Promise.all(['network.status','network.diagnostics'].map(async command =>
        [command,await host.request(command).catch(error=>({error:error.message}))])));
    case 'open': {
      bridge = createBridge({origin:null, dataRoot:root, credentialService:service,
        listenerPort:args.port, binary:process.env.PULCHRA_TEST_HOST,
        frontendRoot:path.resolve('ui'), log:(line, metadata) => process.stderr.write(`${JSON.stringify({at:Date.now(),text:line,...metadata})}\n`),
        launch:async (...values) => {host = await startAccountHost(...values); return host;}});
      await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
      browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:false});
      page = await browser.newPage(); page.setDefaultTimeout(30000);
      page.on('pageerror', error => process.stderr.write(`UI: ${error.message}\n`));
      await page.goto(`http://127.0.0.1:${bridge.server.address().port}`);
      const secret = `Acceptance!7${randomBytes(24).toString('hex')}`;
      await page.getByLabel('Username', {exact:true}).fill(args.name);
      await page.getByLabel('Password', {exact:true}).fill(secret);
      await page.getByLabel('Repeat password', {exact:true}).fill(secret);
      await page.getByRole('button', {name:'Continue', exact:true}).click();
      await page.getByRole('button', {name:'Continue', exact:true}).click();
      await page.getByRole('button', {name:'Create Account', exact:true}).click();
      await page.getByRole('heading', {name:'My Communities', exact:true}).waitFor();
      return {root};
    }
    case 'create': {
      await page.getByRole('button', {name:'Create community', exact:true}).click();
      await page.getByLabel('Community name', {exact:true}).fill('LAN latency acceptance');
      await page.getByRole('button', {name:'Create community', exact:true}).click();
      await page.getByRole('textbox', {name:'New message text', exact:true}).waitFor();
      await host.request('network.start');
      session = await host.connectCommunity();
      return (await session.client.community.invites({kind:'create', use_limit:1, approval_mode:'approval_required'})).items.at(-1).invite_uri;
    }
    case 'join':
      await host.request('setup.inspect', {invite_uri:args.invite});
      await host.request('setup.confirm'); return true;
    case 'approve': {
      const pending = await until(async () => (await session.client.community.joins({kind:'list'})).rows.find(row => row.username === args.name), Boolean);
      return session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
        identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
    }
    case 'ready':
      await until(() => host.request('setup.poll'), value => value.phase === 'complete');
      await host.request('network.start');
      try {
        await until(() => host.request('community.list'), rows => rows.some(row => row.active && row.admission_state === 'active'));
      } catch (error) {
        for (const op of ['network.status','network.diagnostics']) {
          process.stderr.write(JSON.stringify({op,value:await host.request(op).catch(error=>({error:error.message}))})+'\n');
        }
        throw error;
      }
      await page.reload();
      await page.getByRole('button', {name:'Open LAN latency acceptance',exact:true}).click();
      await page.getByRole('textbox', {name:'New message text',exact:true}).waitFor();
      return true;
    case 'watch':
      await page.evaluate(body => {
        window.lanArrival = new Promise((resolve,reject) => {
          const observer = new MutationObserver(() => {
            if (!document.hidden && [...document.querySelectorAll('.message-text')].some(el => {
              const rect = el.getBoundingClientRect();
              return el.textContent.includes(body) && rect.height > 0 && rect.top < innerHeight && rect.bottom > 0;
            })) {
              observer.disconnect(); clearTimeout(timer);
              requestAnimationFrame(() => requestAnimationFrame(() => resolve(Date.now())));
            }
          });
          const timer = setTimeout(() => {observer.disconnect();reject(new Error('Message did not render within 30 seconds'));},30000);
          observer.observe(document.body,{subtree:true,childList:true,characterData:true});
        });
      }, args.body); return true;
    case 'received': return page.evaluate(() => window.lanArrival);
    case 'send':
      await page.getByRole('textbox', {name:'New message text',exact:true}).fill(args.body);
      await page.getByRole('textbox', {name:'New message text',exact:true}).evaluate(editor => {
        editor.addEventListener('keydown', event => {if(event.key === 'Enter') window.lanSent = Date.now();}, {once:true,capture:true});
      });
      await page.getByRole('textbox', {name:'New message text',exact:true}).press('Enter');
      return page.evaluate(() => window.lanSent);
    case 'clock': return Date.now();
    case 'quiet':
      await page.goto('about:blank');
      session = await host.connectCommunity();
      sdkChannel=(await session.client.channel.list()).channels[0].id;
      return true;
    case 'watchSdk':
      sdkArrival=until(async()=> (await session.client.message.list({channelId:sdkChannel})).messages,
        rows=>rows.some(row=>JSON.stringify(row).includes(args.body))).then(()=>Date.now());
      return true;
    case 'sendSdk': {
      const sent=Date.now();await session.client.message.send({text:args.body},{channelId:sdkChannel});return sent;
    }
    case 'receivedSdk': return sdkArrival;
    case 'stop':
      if(page) await page.screenshot({path:'test-results/lan-visible.png'});
      stopped=true; await cleanup(); return true;
    default: throw new Error(`Unknown operation ${op}`);
  }
}
let socketServer;
const transport = process.argv.includes('--socket') ? await new Promise(resolve => {
  socketServer = createServer(socket => resolve(socket));
  socketServer.listen(58984,'127.0.0.1');
}) : null;
const input = createInterface({input:transport ?? process.stdin});
transport?.on('error', () => input.close());
const output = transport ?? process.stdout;
try { for await (const line of input) {
  const {id,op,args} = JSON.parse(line);
  try {output.write(JSON.stringify({id,value:await run(op,args)})+'\n');}
  catch (error) {
    if (page) process.stderr.write(`Failure UI: ${await page.locator('body').innerText().catch(()=> 'unavailable')}\n`);
    output.write(JSON.stringify({id,error:error.stack})+'\n');
  }
  if (op === 'stop') {input.close();break;}
} } finally {
  try {if(!stopped)await cleanup();}
  finally {transport?.end();socketServer?.close();}
}
