import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';

test('mixed attachment history stays stable while media loads', {timeout:180000}, async t=>{
  const dataRoot=await testDirectory(t,'media-layout-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin:'http://127.0.0.1:4201',dataRoot,credentialService,binary:process.env.PULCHRA_TEST_HOST,listenerPort:58989,signal:t.signal});
  let browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge.stop());await attempt(()=>bridge.server.closeAllConnections());
    if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1920,height:1024},reducedMotion:'no-preference'});
  let reads = 0, measuring = false, presentationCount = 0;
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    if (new URL(incoming.url()).pathname === '/api/media') reads++;
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(), headers: {...incoming.headers(), host: '127.0.0.1:4201'}}, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      }); req.on('error', reject); req.end(incoming.postDataBuffer());
    });
    if (measuring && incoming.postData()?.includes('media_presentation')) await delay(600 + (++presentationCount % 5) * 180);
    if (measuring && (new URL(incoming.url()).pathname === '/api/media' || incoming.postData()?.includes('media.preview'))) await delay(900);
    if(response.status >= 400) t.diagnostic(`${incoming.postDataJSON()?.command ?? new URL(incoming.url()).pathname}: ${response.status} ${response.body}`); await route.fulfill(response);
  });
  page.on('pageerror', error => t.diagnostic(error.message));
  await page.goto('http://127.0.0.1:4201');
  await page.getByLabel('Username', {exact:true}).waitFor({timeout:10000}).catch(async error => {t.diagnostic(await page.locator('body').innerText()); throw error;});
  const password=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username',{exact:true}).fill('LayoutTest');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByLabel('Repeat password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.getByLabel('Community name',{exact:true}).fill('Layout Test');
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  const send=async text=>{
    await page.getByRole('textbox',{name:'New message text',exact:true}).fill(text);
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="New message text"]')?.textContent === '');
    await page.locator('user-message').filter({hasText: text.split('**')[0].trim()}).waitFor();
  };
  const ffmpeg = path.resolve('node_modules/@pulchra/standard-library/bin/media-tools/ffmpeg.exe');
  const run = promisify(execFile);
  const video = path.join(dataRoot, 'planet.mp4'), audio = path.join(dataRoot, 'voice.wav'), pdf = path.join(dataRoot, 'document.pdf');
  await run(ffmpeg, ['-nostdin','-f','lavfi','-i','testsrc2=s=640x480:r=10','-t','1','-c:v','libx264','-pix_fmt','yuv420p',video], {windowsHide:true});
  await run(ffmpeg, ['-nostdin','-f','lavfi','-i','sine=frequency=440:duration=2',audio], {windowsHide:true});
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] >>'];
  let document = '%PDF-1.4\n', offsets = [0];
  objects.forEach((body, i) => {offsets.push(Buffer.byteLength(document)); document += `${i+1} 0 obj\n${body}\nendobj\n`;});
  const xref = Buffer.byteLength(document);
  document += `xref\n0 4\n0000000000 65535 f \n${offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  await writeFile(pdf, document);
  const images = [];
  for (let i = 0; i < 5; i++) {
    const file = path.join(dataRoot, `landscape-${i}.png`);
    await run(ffmpeg, ['-nostdin','-f','lavfi','-i',`testsrc2=s=${i === 0 ? '400x600' : '600x400'}`,'-frames:v','1',file], {windowsHide:true});
    images.push(file);
  }
  const attach = async (files, text) => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', {name:'Add files',exact:true}).click();
    await (await chooser).setFiles(files);
    for (const file of files) await page.getByRole('button',{name:`Remove ${path.basename(file)}`,exact:true}).waitFor();
    await send(text);
  };
  await attach([video], 'Video preview');
  await attach([pdf], 'Document');
  await attach([audio], 'Audio message');
  await send('A formatted message with **bold**, *italic*, and four emoji: \u{1f600} \u{1f600} \u{1f600} \u{1f600}');
  await attach(images, 'Five image gallery');
  await attach([images[0]], 'Sample message with an attachment');
  await send('Reading anchor');
  await page.waitForFunction(() => [...document.querySelectorAll('user-message media-display img')].length === 7 && [...document.querySelectorAll('user-message media-display img')].every(img => img.complete && img.naturalWidth));
  await page.addInitScript(() => {
    window.layoutSamples = []; window.layoutShifts = [];
    new PerformanceObserver(list => { for (const entry of list.getEntries()) window.layoutShifts.push({time:entry.startTime, value:entry.value, recentInput:entry.hadRecentInput}); }).observe({type:'layout-shift', buffered:true});
    const sample = () => {
      const area = document.querySelector('.channel-message-area');
      const rows = [...document.querySelectorAll('user-message')];
      if (area && rows.length === 7) {
        window.layoutSamples.push({time:performance.now(), scrollTop:area.scrollTop, height:area.scrollHeight,
          rows:rows.map(row => ({top:row.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop, height:row.getBoundingClientRect().height})),
          attachments:[...document.querySelectorAll('.message-attachments')].map(el => ({height:el.getBoundingClientRect().height, width:el.getBoundingClientRect().width}))});
      }
      requestAnimationFrame(sample);
    }; requestAnimationFrame(sample);
  });
  measuring = true;
  await page.reload();
  const messageSkeleton = page.locator('channel-messages-tab app-skeleton-layout[aria-label="Loading messages"]');
  await messageSkeleton.waitFor({state:'visible'});
  assert.equal(await messageSkeleton.innerText(), '', 'Channel loading must show skeletons without visible loading text');
  assert.ok(await messageSkeleton.locator('app-skeleton').count() > 0);
  assert.equal(await page.getByText('Reading the verified local projection.', {exact:true}).count(), 0);
  await page.waitForFunction(() => window.layoutSamples.length > 0);
  const label = process.env.LAYOUT_LABEL ?? 'current';
  await mkdir('test-results', {recursive:true});
  await page.screenshot({path:`test-results/media-layout-${label}-loading.png`});
  await page.waitForFunction(() => [...document.querySelectorAll('user-message media-display img')].length === 7 && [...document.querySelectorAll('user-message media-display img')].every(img => img.complete && img.naturalWidth));
  await page.locator('user-message .audio-player').waitFor();
  await delay(400);
  const result = await page.evaluate(() => {
    const samples = window.layoutSamples;
    const first = samples[0], last = samples.at(-1);
    return {samples:samples.length, first,last,
      maxRowMovement:Math.max(...first.rows.map((_,i) => Math.max(...samples.map(s => s.rows[i].top)) - Math.min(...samples.map(s => s.rows[i].top)))),
      maxAttachmentResize:Math.max(...first.attachments.map((_,i) => Math.max(...samples.map(s => s.attachments[i]?.height ?? 0)) - Math.min(...samples.map(s => s.attachments[i]?.height ?? 0)))),
      layoutShiftScore:window.layoutShifts.filter(s => s.time >= first.time && !s.recentInput).reduce((sum,s) => sum+s.value,0),
      allLayoutShiftScore:window.layoutShifts.filter(s => s.time >= first.time).reduce((sum,s) => sum+s.value,0)};
  });
  await page.screenshot({path:`test-results/media-layout-${label}-loaded.png`});
  await writeFile(`test-results/media-layout-${label}.json`, JSON.stringify(result,null,2));
  t.diagnostic(JSON.stringify(result));
  assert.ok(result.maxRowMovement <= 2, `Messages moved ${result.maxRowMovement}px during media loading`);
  assert.ok(result.maxAttachmentResize <= 2, `Attachment frames resized ${result.maxAttachmentResize}px`);
  // Returning to a retained history must also keep its reading anchor while bytes remount.
  const channels = page.locator('channel-list .channel-button');
  const original = (await channels.first().innerText()).trim();
  await page.locator('channel-list button[aria-label^="Create"]').first().click();
  await page.locator('#create-channel-name').fill('other');
  await page.getByRole('button', {name:'Create message board',exact:true}).click();
  await channels.filter({hasText:'other'}).waitFor();
  await channels.filter({hasText:original}).click();
  await page.locator('user-message').filter({hasText:'Reading anchor'}).waitFor();
  const area = page.locator('.channel-message-area');
  await area.evaluate(el => {el.dispatchEvent(new Event('wheel')); el.scrollTop = 200; el.dispatchEvent(new Event('scroll'));});
  const position = await area.evaluate(el => el.scrollTop);
  await channels.filter({hasText:'other'}).click();
  await page.waitForFunction(() => document.querySelectorAll('user-message').length === 0);
  await page.evaluate(() => {window.layoutSamples = []; window.layoutShifts = [];});
  await channels.filter({hasText:original}).click();
  await page.waitForFunction(() => [...document.querySelectorAll('user-message media-display img')].length === 7 && [...document.querySelectorAll('user-message media-display img')].every(img => img.complete && img.naturalWidth));
  await delay(200);
  const returned = await page.evaluate(() => {
    const samples = window.layoutSamples;
    return {scrollTop:document.querySelector('.channel-message-area').scrollTop,
      maxRowMovement:Math.max(...samples[0].rows.map((_,i) => Math.max(...samples.map(s => s.rows[i].top)) - Math.min(...samples.map(s => s.rows[i].top))))};
  });
  await writeFile(`test-results/media-layout-${label}-return.json`, JSON.stringify(returned,null,2));
  t.diagnostic('Channel return: ' + JSON.stringify(returned));
  assert.ok(Math.abs(returned.scrollTop - position) <= 2, 'Return must preserve the reading position');
  assert.ok(returned.maxRowMovement <= 2, 'Returning media must not move message rows');

});
