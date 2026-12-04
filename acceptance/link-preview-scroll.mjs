import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

test('link preview preserves bottom position during initial board load', {timeout:180000}, async t=>{
  const dataRoot=await testDirectory(t,'link-preview-scroll-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin:'http://127.0.0.1:4201',dataRoot,credentialService,binary:process.env.PULCHRA_TEST_HOST,listenerPort:58991,signal:t.signal});
  let browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge.stop());await attempt(()=>bridge.server.closeAllConnections());
    if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1920,height:748},reducedMotion:'no-preference'});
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

  for (let i = 0; i < 20; i++) await send(`History ${i}: ${'Earlier discussion. '.repeat(30)}`);
  const url = 'https://github.com/nodejs/node';
  await page.getByRole('textbox',{name:'New message text',exact:true}).fill(url);
  await page.locator('.composer-link-preview img').waitFor({timeout:30000});
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  await page.waitForFunction(() => document.querySelector('[aria-label="New message text"]')?.textContent === '');
  await page.locator('user-message link-preview-card img').waitFor();
  await send('Latest message below the preview');
  await page.addInitScript(() => {
    window.previewSamples = [];
    const sample = () => {
      const area = document.querySelector('.channel-message-area');
      const card = area?.querySelector('link-preview-card');
      if (card) window.previewSamples.push({time:performance.now(),height:card.getBoundingClientRect().height,
        bottom:area.scrollHeight-area.clientHeight-area.scrollTop,scrollHeight:area.scrollHeight,clientHeight:area.clientHeight,
        imageReady:!!card.querySelector('img')?.naturalWidth});
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  measuring = true;
  const results=[];
  for (const width of [1920, 1000]) {
    await page.setViewportSize({width,height:748});
    await page.reload();
    await page.waitForFunction(() => window.previewSamples?.some(s=>s.imageReady), null, {timeout:30000});
    await delay(500);
    const result = await page.evaluate(() => {
      const samples=window.previewSamples;
      return {first:samples[0],last:samples.at(-1),samples,
        heightChange:Math.max(...samples.map(s=>s.height))-Math.min(...samples.map(s=>s.height))};
    });
    results.push({width,...result});
    await mkdir('test-results',{recursive:true});
    await writeFile('test-results/link-preview-scroll.json',JSON.stringify(results,null,2));
    await page.screenshot({path:`test-results/link-preview-scroll-${width}.png`});
    t.diagnostic(JSON.stringify({width,first:result.first,last:result.last,heightChange:result.heightChange}));
    assert.ok(result.samples.some(s=>!s.imageReady),'Must observe the preview before image loading');
    assert.ok(result.last.scrollHeight>result.last.clientHeight,'History must overflow the viewport');
    assert.ok(result.heightChange<=2,`Preview resized by ${result.heightChange}px`);
    assert.ok(result.last.bottom<=2,`Board stopped ${result.last.bottom}px above latest`);
  }
});


