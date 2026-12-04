import assert from 'node:assert/strict';
import {request} from 'node:http';
import {randomBytes, randomUUID} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';

const switchCount = Number(process.env.PULCHRA_SWITCH_COUNT ?? 4);
const frontendURL = process.env.PULCHRA_FRONTEND_URL ?? 'http://127.0.0.1:4200';
assert.ok(Number.isInteger(switchCount) && switchCount > 0 && switchCount <= 1000);

test('two owned communities retain channels, history and owner controls when switched repeatedly', {timeout: Math.max(150000, switchCount * 20000)}, async t => {
  const dataRoot = await testDirectory(t, 'community-switch-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({origin: frontendURL, dataRoot, credentialService, listenerPort: 58820, signal: t.signal});
  let browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => bridge.stop());
    await attempt(() => bridge.server.closeAllConnections());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const failures = [];
  const requests = [];
  const samples = [];
  let releaseReads = () => {};
  let heldReads = null;
  let heldSelection = null;
  let releaseSelection = () => {};
  page.on('pageerror', error => failures.push(error.message));
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    const body = incoming.method() === 'POST' ? incoming.postDataJSON() : null;
    if (heldSelection && body?.command === 'community.select') await heldSelection;
    if (heldReads && (body?.command === 'message.handshake' || body?.command === 'message.query' &&
      ['channels', 'channel_groups', 'posts'].includes(body.request?.message?.args?.value?.query?.kind))) await heldReads;
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname: '127.0.0.1', port: bridge.server.address().port, path: new URL(incoming.url()).pathname,
        method: incoming.method(), headers: {...incoming.headers(), host: new URL(frontendURL).host}}, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      });
      req.on('error', reject); req.end(incoming.postDataBuffer());
    });
    if (typeof body?.command === 'string' && !body.command.startsWith('account.')) requests.push({command: body.command, request: body.request, context: body.context, status: response.status});
    await route.fulfill(response);
  });
  async function ready(name) {
    await page.locator('.community-banner community-card').getByRole('heading', {name, exact: true}).waitFor();
    await page.getByRole('textbox', {name: 'New message text', exact: true}).waitFor();
    await page.getByRole('button', {name: /Create (uncategorized message board|message board in)/}).first().waitFor();
    assert.equal(await page.getByText('No message boards available', {exact: true}).count(), 0);
  }
  try {
    await page.goto(frontendURL);
    const password = `Acceptance!${randomUUID()}`;
    await page.getByLabel('Username', {exact: true}).fill('SwitchAcceptance');
    await page.getByLabel('Password', {exact: true}).fill(password);
    await page.getByLabel('Repeat password', {exact: true}).fill(password);
    await page.getByRole('button', {name: 'Continue', exact: true}).click();
    await page.getByRole('button', {name: 'Continue', exact: true}).click();
    await page.getByRole('button', {name: 'Create Account', exact: true}).click();
    await page.getByRole('heading', {name: 'My Communities', exact: true}).waitFor();
    // Creation is fixture setup; the acceptance checkpoint is navigation
    // between two existing communities, with the production SDK and real UI.
    const host = await bridge.open();
    await host.request('community.create', {display_name: 'Switch Alpha'});
    await host.request('community.add');
    await host.request('community.create', {display_name: 'Switch Beta'});
    await page.reload();
    for (const name of ['Switch Alpha', 'Switch Beta']) {
      await page.getByRole('button', {name: 'Open communities', exact: true}).click();
      await page.locator(`.community-sheet button[aria-label="Open ${name}"]`).click();
      await ready(name);
      await page.getByRole('textbox', {name: 'New message text', exact: true}).fill(`History for ${name}`);
      await page.getByRole('button', {name: 'Send message', exact: true}).click();
      await page.locator('user-message').getByText(`History for ${name}`, {exact: true}).waitFor();
      await page.getByRole('textbox', {name: 'New message text', exact: true}).fill(
        `Scroll fixture for ${name}\n${Array.from({length: 45}, (_, line) => `History line ${line}`).join('\n')}`);
      await page.getByRole('button', {name: 'Send message', exact: true}).click();
      const savedHistory = page.locator('user-message').filter({hasText: `Scroll fixture for ${name}`});
      await savedHistory.waitFor();
      await savedHistory.locator('.message-state').waitFor({state: 'hidden'});
      await page.getByRole('region', {name: 'Channel messages', exact: true}).evaluate(area => {
        area.scrollTop = 250; area.dispatchEvent(new Event('scroll'));
      });
      await page.waitForFunction(() => Math.abs(document.querySelector('[aria-label="Channel messages"]').scrollTop - 250) < 8);
      t.diagnostic(`Created ${name}, loaded channels and owner controls, and saved a message.`);
    }
    const alpha = (await host.request('community.list')).find(row => row.community_name === 'Switch Alpha');
    const inactive = await host.connectCommunity(alpha.community_id);
    const catalog = await inactive.client.message.query({contract: 'app-api/0.5', message: {kind: 'query_request', args: {value: {
      query: {kind: 'channels', args: {page: {cursor: null, limit: 100}}}}}}});
    const channelID = catalog.message.args.value.args.value.rows.find(row => !row.internal).channel_id;
    await inactive.client.message.command({contract: 'app-api/0.5', message: {kind: 'command_request', args: {value: {
      command: {kind: 'create_post', args: {operation_id: 'op05_' + randomBytes(32).toString('hex'),
        post_id: 'post05_' + randomBytes(32).toString('hex'), channel_id: channelID, reply_to_post_id: null,
        body: 'Arrived while Alpha was inactive', content_warning: null, attachments: [], mention_profile_ids: []}}}}}});
    for (let index = 0; index < switchCount; index++) {
      const name = index % 2 === 0 ? 'Switch Alpha' : 'Switch Beta';
      await page.getByRole('button', {name: 'Open communities', exact: true}).click();
      const requestStart = requests.length;
      const outgoingName = await page.locator('.community-banner community-card h2').innerText();
      await page.evaluate(() => { window.switchHeader = document.querySelector('site-header'); });
      heldReads = new Promise(resolve => { releaseReads = resolve; });
      heldSelection = new Promise(resolve => { releaseSelection = resolve; });
      await page.evaluate(name => {
        window.switchTiming = null;
        window.switchBlankFrames = 0;
        window.switchBlankSamples = [];
        const clicked = event => {
          if (event.target.closest('button')?.getAttribute('aria-label') !== `Open ${name}`) return;
          document.removeEventListener('click', clicked, true);
          const start = performance.now();
          const visible = element => element && element.getClientRects().length > 0;
          const check = () => {
            const heading = document.querySelector('.community-banner community-card h2');
            const composer = document.querySelector('[aria-label="New message text"]');
            const ownerControl = [...document.querySelectorAll('button')].find(button =>
              /^Create (uncategorized message board|message board in)/.test(button.getAttribute('aria-label') ?? ''));
            const messages = [...document.querySelectorAll('user-message')];
            if (!visible(heading) || !messages.some(message => visible(message))) {
              window.switchBlankFrames++;
              const component = window.ng?.getComponent(document.querySelector('app-message-boards'));
              const sample = {heading: heading?.textContent?.trim(), messages: messages.length,
                text: document.querySelector('main')?.innerText?.slice(0, 350),
                channels: component?.boards.channelLoadState(), history: component?.boards.messageLoadState(),
                changing: component?.boards.ui.changingCommunity(), unlocked: component?.boards.ui.unlocked()};
              if (window.switchBlankSamples.length < 6 && JSON.stringify(sample) !== JSON.stringify(window.switchBlankSamples.at(-1))) window.switchBlankSamples.push(sample);
            }
            const other = name === 'Switch Alpha' ? 'Switch Beta' : 'Switch Alpha';
            if (visible(heading) && heading.textContent.trim() === name && visible(composer) &&
                visible(ownerControl) && !ownerControl.disabled &&
                messages.some(message => visible(message) && message.textContent.includes(`History for ${name}`)) &&
                !messages.some(message => message.textContent.includes(`History for ${other}`))) {
              window.switchTiming = performance.now() - start;
            } else if (performance.now() - start < 15000) requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        };
        document.addEventListener('click', clicked, true);
      }, name);
      await page.locator(`.community-sheet button[aria-label="Open ${name}"]`).click();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.locator('.community-banner community-card h2').evaluate((heading, name) =>
        heading.getClientRects().length > 0 && heading.textContent.trim() === name, outgoingName), true,
        'The current community remains visible while selection is pending');
      heldSelection = null; releaseSelection();
      try {
        await page.waitForFunction(() => typeof window.switchTiming === 'number');
      } catch (error) {
        if (!process.env.PULCHRA_SWITCH_COUNT) throw error;
        heldReads = null; releaseReads();
        const text = await page.locator('body').innerText();
        samples.push({switch: index + 1, community: name, milliseconds: null, timeoutMilliseconds: 15000, error: text});
        process.stdout.write(`Switch ${index + 1}/${switchCount} timed out; recovering outside measurement.\n`);
        await mkdir('test-results', {recursive: true});
        await page.screenshot({path: `test-results/community-switch-timeout-${index + 1}.png`});
        await page.reload();
        await ready(name);
        continue;
      }
      samples.push({switch: index + 1, community: name, milliseconds: await page.evaluate(() => window.switchTiming)});
      await ready(name);
      assert.equal(await page.evaluate(() => window.switchBlankFrames), 0,
        `Switching never paints an empty community view: ${JSON.stringify(await page.evaluate(() => window.switchBlankSamples))}`);
      assert.equal(await page.evaluate(() => window.switchHeader === document.querySelector('site-header')), true,
        'Community navigation keeps the signed-in header mounted');
      assert.deepEqual(requests.slice(requestStart).filter(row => row.command === 'session.resume' ||
        row.command === 'core.command' && ['lock', 'begin_unlock'].includes(row.request?.command?.kind)), [],
        'Community navigation does not lock or resume the account session');
      const scrollTop = await page.getByRole('region', {name: 'Channel messages', exact: true}).evaluate(area => area.scrollTop);
      assert.ok(Math.abs(scrollTop - 250) < 8, `Cached reading position is restored: ${scrollTop}`);
      heldReads = null; releaseReads();
      if (index === 0) await page.locator('user-message').getByText('Arrived while Alpha was inactive', {exact: true}).waitFor();
      await page.locator('user-message').getByText(`History for ${name}`, {exact: true}).waitFor();
      assert.equal(await page.locator('user-message').getByText(`History for ${name === 'Switch Alpha' ? 'Switch Beta' : 'Switch Alpha'}`, {exact: true}).count(), 0);
      if ((index + 1) % 10 === 0) process.stdout.write(`Completed ${index + 1}/${switchCount} switches.\n`);
    }
    assert.deepEqual(failures, []);
    const sorted = samples.filter(sample => sample.milliseconds !== null).map(sample => sample.milliseconds).sort((a, b) => a - b);
    const percentile = p => sorted[Math.ceil(p * sorted.length) - 1];
    const summary = {attempts: samples.length, completed: sorted.length, timeouts: samples.length - sorted.length,
      mean: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
      median: (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2,
      p95: percentile(.95), p99: percentile(.99), min: sorted[0], max: sorted.at(-1)};
    await mkdir('test-results', {recursive: true});
    await writeFile('test-results/community-switch-timings.json', JSON.stringify({
      measuredAt: new Date().toISOString(), units: 'milliseconds',
      method: 'Browser click capture to animation frame with selected community heading, visible composer, enabled channel-creation control, and correct cached history. Fresh message handshakes and channel/history responses held until cached rendering and reading-position checks pass. Nearest-rank percentiles. Setup, menu opening and timeout recovery excluded. Latency summary covers completed switches; timeouts recorded separately at 15000 ms.',
      environment: 'Headless Edge, Angular development server, local production SDK bridge, two disposable owned communities with one saved message each.',
      summary, samples}, null, 2));
    process.stdout.write(`Switch timings (ms): ${JSON.stringify(summary)}\n`);
  } catch (error) {
    heldSelection = null; releaseSelection();
    heldReads = null; releaseReads();
    await mkdir('test-results', {recursive: true});
    await page.screenshot({path: 'test-results/community-switch.png'});
    await writeFile('test-results/community-switch.json', JSON.stringify({url: page.url(), text: await page.locator('body').innerText(), failures, requests, samples}, null, 2));
    throw error;
  }
});
