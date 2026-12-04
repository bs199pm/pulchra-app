import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('composer displays a pending local message before native submission completes', {timeout:90000}, async t => {
  const dataRoot = await testDirectory(t, 'local-message-preview-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  const bridge = createBridge({origin:null, dataRoot, credentialService, listenerPort:58983, binary:process.env.PULCHRA_TEST_HOST,
    frontendRoot:path.resolve(process.env.PULCHRA_MEDIA_UI ?? '.package-work/ui/browser'), signal:t.signal, launch:async (...args) => {
      const host = await startAccountHost(...args);
      await host.request('account.prepare');
      await host.request('account.enroll',{username:'LocalSend',passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
      await host.request('community.create',{display_name:'Local send acceptance',description:'',visibility:'private'});
      return host;
    }});
  let browser, page, release;
  onCleanup(t, async attempt => {
    release?.();
    await attempt(async () => {await mkdir('test-results',{recursive:true}); await writeFile('test-results/local-message-preview-body.txt',await page.locator('body').innerText());});
    await attempt(() => browser?.close());
    await attempt(() => bridge.stop());
    t.diagnostic('Host stopped');
    await attempt(() => bridge.server.closeAllConnections());
    if (bridge.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve => bridge.server.listen(0,'127.0.0.1',resolve));
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:false});
  page = await browser.newPage();
  const presentation = page.waitForResponse(response => response.url().endsWith('/api/verified-posts'), {timeout:30000});
  presentation.catch(() => {});
  page.on('pageerror',error => t.diagnostic(error.message));
  page.setDefaultTimeout(20000);
  await page.goto(`http://127.0.0.1:${bridge.server.address().port}`);
  const composer = page.getByRole('textbox',{name:'New message text',exact:true});
  await composer.waitFor();
  const presentationResponse = await presentation;
  t.diagnostic(`Verified presentation response: ${presentationResponse.status()} ${presentationResponse.request().postData()}`);
  assert.equal(presentationResponse.status(),200,'The rendered board must subscribe to verified incoming messages');
  const held = new Promise(resolve => {release=resolve;});
  let intercepted = false;
  await page.route('**/api/**',async route => {
    if (route.request().postData()?.includes('create_post')) {intercepted=true; await held;}
    await route.continue();
  });
  const body = `Immediate local ${randomUUID()}`;
  await composer.fill(body);
  await page.getByRole('button',{name:'Send message',exact:true}).waitFor();
  await page.waitForFunction(() => !document.querySelector('[aria-label="Send message"]')?.disabled);
  await page.evaluate(body => {
    window.localSendStart = 0;
    window.localSendPaint = 0;
    document.addEventListener('keydown',event => {
      if (event.key === 'Enter') window.localSendStart=performance.now();
    },{capture:true});
    const observer = new MutationObserver(() => {
      if ([...document.querySelectorAll('.message-text')].some(node => node.textContent.includes(body))) {
        observer.disconnect(); requestAnimationFrame(() => {window.localSendPaint=performance.now();});
      }
    });
    observer.observe(document.body,{childList:true,subtree:true});
  },body);
  await composer.press('Enter');
  await page.waitForFunction(() => window.localSendPaint > 0,{},{timeout:1500}).catch(async error => {
    t.diagnostic(JSON.stringify({intercepted, ...await page.evaluate(() => ({
      start:window.localSendStart, paint:window.localSendPaint,
      editor:document.querySelector('[aria-label="New message text"]')?.textContent,
      visible:!document.hidden,
    }))}));
    await page.screenshot({path:'test-results/local-message-preview-failure.png'});
    throw error;
  });
  const elapsed = await page.evaluate(() => window.localSendPaint-window.localSendStart);
  assert(elapsed < 150, `Local preview took ${elapsed}ms`);
  assert(intercepted,'The real native submission must still be held');
  assert.equal(await composer.evaluate(editor => editor.value ?? editor.textContent),'','Enter clears the composer before local save');
  assert.equal(await page.locator('.awaiting-replication').filter({hasText:body}).count(),1,'Local preview must be grayed out');
  t.diagnostic(`Enter to pending message paint: ${elapsed.toFixed(1)}ms`);
  release();
  await page.waitForFunction(() => {
    const editor = document.querySelector('[aria-label="New message text"]');
    return editor && (editor.value ?? editor.textContent).trim() === '';
  });
  await page.waitForTimeout(1000);
  assert.equal(await page.locator('.message-text').filter({hasText:body}).count(),1,'Native reconciliation must not duplicate the preview');
  await page.reload();
  await page.locator('.message-text').filter({hasText:body}).waitFor();
  assert.equal(await page.locator('.message-text').filter({hasText:body}).count(),1,'The message must survive a reload');
  let rejectSend;
  const rejected = new Promise(resolve => {rejectSend=resolve;});
  await page.route('**/api/**',async route => {
    if (route.request().postData()?.includes('create_post')) {await route.abort('failed');rejectSend();}
    else await route.fallback();
  });
  const failedBody = `Retry this message ${randomUUID()}`;
  await composer.fill(failedBody);
  await composer.press('Enter');
  await rejected;
  const failed = page.locator('user-message').filter({hasText:failedBody});
  await failed.getByRole('button',{name:'Retry',exact:true}).waitFor();
  assert.equal(await composer.evaluate(editor => editor.value ?? editor.textContent),'','Failure stays on the message');
  await page.screenshot({path:'test-results/local-message-failed.png'});
  await composer.fill('Next draft');
  await page.unroute('**/api/**');
  await failed.getByRole('button',{name:'Retry',exact:true}).click();
  await failed.getByRole('button',{name:'Retry',exact:true}).waitFor({state:'hidden'});
  assert.equal(await composer.evaluate(editor => editor.value ?? editor.textContent),'Next draft','Retry preserves the next draft');
  await page.reload();
  await page.locator('.message-text').filter({hasText:failedBody}).waitFor();
  assert.equal(await page.locator('.message-text').filter({hasText:failedBody}).count(),1,'Retry commits exactly one message');
  await page.screenshot({path:'test-results/local-message-retry.png'});
});
