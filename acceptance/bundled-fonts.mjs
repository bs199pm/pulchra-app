import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {readFile, readdir, mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {compile} from 'sass';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {chromium} from 'playwright-core';
import {onCleanup} from './test-workspace.mjs';
import {serveFrontend} from './fixtures/legacy-http/static.mjs';

test('bundled font assets match their manifest and include licenses', async () => {
  const manifest = JSON.parse(await readFile('public/fonts/noto/manifest.json', 'utf8'));
  const license = (await readFile('public/fonts/noto/OFL.txt', 'utf8')).replaceAll('\r\n', '\n');
  assert.match(license, /SIL OPEN FONT LICENSE/);
  assert.equal(license.match(/SIL OPEN FONT LICENSE Version 1\.1/g)?.length, 1);
  assert.equal((await readdir('public/fonts/noto')).filter(name => name.endsWith('.OFL.txt')).length, 0);
  for (const font of manifest.fonts) {
    const bytes = await readFile(path.join('public/fonts/noto', font.file));
    assert.equal(bytes.toString('ascii', 0, 4), 'wOF2', font.file);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), font.sha256, font.file);
    assert.ok(license.includes(`=== ${font.family} ===\nCopyright`), font.family);
  }
});

test('user text uses bundled fonts without external font services', {timeout: 90000}, async t => {
  // Compile the actual production global stylesheet; no duplicate test font stack.
  const compiled = compile('src/styles.scss', {loadPaths: ['node_modules']}).css;
  const {css} = await postcss([tailwind()]).process(compiled, {from: path.resolve('src/styles.scss')});
  const samples = ['༺₱µᥣׁׅ֪₵𝔥𝓇ą 𖠀 ϻð𝓇ཧ༻', 'Hello Ελληνικά Кириллица',
    'العربية', 'עברית', 'हिन्दी', 'বাংলা', 'ไทย', '中文 日本語 한국어', '𓀀 𒀀 𐎀', '😀',
    'code: ༺₱µᥣׁׅ֪₵𝔥𝓇ą 𖠀 ϻð𝓇ཧ༻'];
  let browser, server;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(() => server && new Promise(resolve => server.close(resolve)));
  });
  server = createServer(async (req, res) => {
    try {
      if (req.url === '/') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<style>${css}</style><main>${samples.map((s, i) => `<p id="sample-${i}" class="${i === samples.length - 1 ? 'markdown-code' : 'markdown-mention'}">${s}</p>`).join('')}</main>`);
      } else if (req.url.startsWith('/fonts/')) {
        await serveFrontend(path.resolve('public'), req, res);
      } else { res.statusCode = 404; res.end(); }
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({channel: 'msedge', headless: true});
  const page = await browser.newPage();
  const external = [], failures = [];
  page.on('request', request => {if (!request.url().startsWith('http://127.0.0.1:')) external.push(request.url());});
  page.on('requestfailed', request => failures.push(request.url()));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate(() => document.fonts.ready);
  const client = await page.context().newCDPSession(page);
  await client.send('DOM.enable'); await client.send('CSS.enable');
  const {root} = await client.send('DOM.getDocument');
  const report = [];
  for (let i = 0; i < samples.length; i++) {
    const {nodeId} = await client.send('DOM.querySelector', {nodeId: root.nodeId, selector: `#sample-${i}`});
    const {fonts} = await client.send('CSS.getPlatformFontsForNode', {nodeId});
    report.push({text: samples[i], fonts});
  }
  await mkdir('test-results', {recursive: true});
  await writeFile('test-results/bundled-fonts.json', JSON.stringify(report, null, 2));
  await page.screenshot({path: 'test-results/bundled-fonts.png'});
  assert.deepEqual(external, []);
  assert.deepEqual(failures, []);
  for (const {text, fonts} of report) {
    assert.ok(fonts.length && fonts.every(font => font.isCustomFont), `System font used for ${text}: ${JSON.stringify(fonts)}`);
    if (text === 'العربية') assert.ok(fonts.every(font => font.familyName.startsWith('Noto Sans Arabic')),
      'Arabic words must not be split across math/symbol fonts');
  }
});
