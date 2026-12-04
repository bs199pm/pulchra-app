import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {onCleanup} from './test-workspace.mjs';

// Opt-in: use the already-running, unlocked desktop bridge. Never starts,
// restarts, authenticates, or stops the user's host, and never submits a command.
test('live community cold composer shows slash commands within one second', {
  timeout: 90000, skip: !process.env.PULCHRA_LIVE_ORIGIN,
}, async t => {
  const live = new URL(process.env.PULCHRA_LIVE_ORIGIN);
  assert.equal(live.hostname, '127.0.0.1');
  assert.equal(live.protocol, 'http:');
  const ui = new URL(process.env.PULCHRA_UI_ORIGIN ?? 'http://127.0.0.1:4200');
  const proxy = createServer((req, res) => {
    const target = req.url.startsWith('/api/') ? live : ui;
    const upstream = request({hostname: target.hostname, port: target.port, path: req.url,
      method: req.method, headers: {...req.headers, host: target.host, origin: target.origin}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy());
    res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  let browser, page;
  const report = {coldScope: 'Fresh browser context and composer; existing live host remains running', samples: []};
  onCleanup(t, async attempt => {
    if (page) await attempt(async () => {
      report.requests = await page.evaluate(() => window.slashTiming.requests);
      report.visibleCommands = await page.locator('.command-suggestions [role="option"]').count();
    });
    await attempt(() => browser?.close());
    await attempt(() => proxy.closeAllConnections());
    if (proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => mkdir('test-results', {recursive: true}));
    await attempt(() => writeFile(`test-results/slash-commands-live${process.env.PULCHRA_LIVE_CHANNEL ? '-selected' : ''}.json`, JSON.stringify(report, null, 2)));
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  page = await browser.newPage();
  page.setDefaultTimeout(30000);
  await page.addInitScript(() => {
    window.slashTiming = {requests: [], inputAt: null, paintedAt: null};
    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
      let body;
      try {body = JSON.parse(args[1]?.body);} catch {}
      if (body?.command !== 'command.request' || !['catalog', 'usage'].includes(body.request.kind)) return originalFetch(...args);
      const entry = {kind: body.request.kind, after: body.request.after, startMs: performance.now()};
      window.slashTiming.requests.push(entry);
      try {
        const response = await originalFetch(...args);
        entry.headersMs = performance.now();
        const payload = await response.clone().json();
        entry.endMs = performance.now(); entry.status = response.status;
        entry.rows = payload.value?.rows?.length; entry.next = payload.value?.next;
        entry.commands = payload.value?.rows?.reduce((sum, row) => sum + (row.action?.commands?.length ?? 0), 0);
        return response;
      } catch (error) {entry.failed = true; throw error;}
    };
    document.addEventListener('input', event => {
      if (event.target.getAttribute?.('aria-label') === 'New message text') {
        window.slashTiming.inputAt = performance.now(); window.slashTiming.paintedAt = null;
      }
    }, true);
    const observe = () => {
      if (window.slashTiming.inputAt !== null && window.slashTiming.paintedAt === null &&
          document.querySelector('.command-suggestions [role="option"]')) {
        const start = window.slashTiming.inputAt;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (window.slashTiming.inputAt === start && document.querySelector('.command-suggestions [role="option"]')) {
            window.slashTiming.paintedAt ??= performance.now();
          }
        }));
      }
    };
    new MutationObserver(observe).observe(document, {childList: true, subtree: true, characterData: true});
  });
  const destination = new URL(`http://127.0.0.1:${proxy.address().port}/message-boards`);
  if (process.env.PULCHRA_LIVE_CHANNEL) destination.searchParams.set('selectedChannelID', process.env.PULCHRA_LIVE_CHANNEL);
  await page.goto(destination.href);
  const editor = page.getByRole('textbox', {name: 'New message text', exact: true});
  await editor.waitFor();
  report.composerReadyMs = await page.evaluate(() => performance.now());
  for (const kind of ['cold', 'warm']) {
    await editor.fill('/');
    await page.waitForFunction(() => window.slashTiming.paintedAt !== null);
    const sample = await page.evaluate(() => ({inputMs: window.slashTiming.inputAt,
      paintedMs: window.slashTiming.paintedAt, elapsedMs: window.slashTiming.paintedAt - window.slashTiming.inputAt}));
    report.samples.push({kind, ...sample});
    t.diagnostic(`${kind}: ${sample.elapsedMs.toFixed(1)} ms from slash input to painted commands`);
    if (kind === 'cold') await editor.fill('');
  }
  report.catalog = await page.evaluate(() => window.slashTiming.requests.filter(row => row.kind === 'catalog'));
  t.diagnostic(`Catalog: ${JSON.stringify(report.catalog)}`);
  await page.waitForFunction(() => window.slashTiming.requests.some(row => row.kind === 'usage' && row.endMs && row.after === row.next));
  report.usage = await page.evaluate(() => {
    const rows = window.slashTiming.requests.filter(row => row.kind === 'usage');
    const complete = rows.find(row => row.endMs && row.after === row.next);
    return {pages: rows.indexOf(complete) + 1, elapsedMs: complete.endMs - rows[0].startMs};
  });
  t.diagnostic(`Usage history: ${JSON.stringify(report.usage)}`);
  assert(report.samples.every(row => row.elapsedMs < 1000), 'Live slash picker exceeded one second');
});
