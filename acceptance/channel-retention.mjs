import {startAccountHost} from '@pulchra/standard-library';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {request} from 'node:http';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('channel retention saves, reloads, and disables through the real host', {timeout:180000}, async t => {
  const dataRoot=await testDirectory(t, 'channel-retention-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const origin = process.env.PULCHRA_TEST_ORIGIN ?? 'http://127.0.0.1:4200';
  let host;
  let lastPolicy;
  let readUnavailableUntil = 0, interruptedSave = false, savedOperation;
  const bridge=createBridge({launch: async (...args) => host = await startAccountHost(...args),origin,dataRoot,credentialService,listenerPort:58827,signal:t.signal,binary:process.env.PULCHRA_TEST_HOST});
  let browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close()); await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  page.setDefaultTimeout(15000);
  const failures=[];
  t.diagnostic('Disposable credential namespace: '+credentialService);
  page.on('pageerror',error=>{failures.push(error.message);t.diagnostic(error.message);});
  // Isolate test identity while exercising the unchanged browser code and bridge.
  // Angular's real proxy is checked separately by the startup smoke test.
  const routeBrowser = async (targetPage,targetBridge) => targetPage.route('**/api/**',async route=> {
    const incoming=route.request();
    const response=await new Promise((resolve,reject)=> {
      const req=request({hostname:'127.0.0.1',port:targetBridge.server.address().port,path:new URL(incoming.url()).pathname,
        method:incoming.method(),headers:{...incoming.headers(),host:new URL(origin).host}},res=> {
        const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });req.on('error',reject); req.end(incoming.postDataBuffer());
    });
    const op = incoming.postDataJSON()?.request?.message?.value?.operation;
    if (op?.kind === 'read_channel_retention' && !readUnavailableUntil) readUnavailableUntil = Date.now() + 500;
    if (op?.kind === 'read_channel_retention' && Date.now() < readUnavailableUntil) {
      await route.fulfill({status:503,body:'Temporarily unavailable'}); return;
    }
    if (op?.recurring && !interruptedSave) {
      interruptedSave = true; savedOperation = op.operation_id;
      // The host committed, but its response was lost. Recovery must replay the same request.
      await route.fulfill({status:503,body:'Temporarily unavailable'}); return;
    }
    if (op?.recurring && savedOperation) {
      assert.equal(op.operation_id, savedOperation);
      savedOperation = undefined;
    }
    if (op?.kind === 'read_channel_retention') lastPolicy = JSON.parse(response.body.toString()).value?.message?.value;
    if (op?.kind === 'read_channel_retention' || op?.recurring) t.diagnostic(JSON.stringify({operation:op.kind,status:response.status,response:response.body.toString()}));
    await route.fulfill(response);
  });
  await routeBrowser(page,bridge);
  try {
    await page.goto(origin);
    await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor({timeout:20000});
    const username = 'BrowserAcceptance';
    const passphrase = `Acceptance!7${randomBytes(24).toString('hex')}`;
    await page.getByLabel('Username',{exact:true}).fill(username);
    await page.getByLabel('Password',{exact:true}).fill(passphrase);
    await page.getByLabel('Repeat password',{exact:true}).fill(passphrase);
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Create Account',exact:true}).click();
    await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor({timeout:15000});
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.getByLabel('Community name',{exact:true}).fill('Browser Community');
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.waitForURL('**/message-boards',{timeout:15000});
    await page.getByRole('region',{name:'Selected message board'}).waitFor();
    await page.getByRole('heading',{name:'Loading message boards',exact:true}).waitFor({state:'hidden',timeout:15000});
    await page.getByRole('heading',{name:'Loading messages',exact:true}).waitFor({state:'hidden',timeout:15000});
    await page.getByRole('tab', {name: 'Channel Settings', exact: true}).click();
    await page.locator('summary').filter({hasText: /^Advanced$/}).click();
    const retention = page.getByRole('region', {name: 'Data retention'});
    assert.equal(await retention.evaluate(element => Boolean(element.compareDocumentPosition(document.querySelector('.settings-actions')) & Node.DOCUMENT_POSITION_FOLLOWING)), true, 'Retention belongs above the settings save bar');
    const enabled = retention.getByLabel('Automatically delete old content', {exact: true});
    await retention.scrollIntoViewIfNeeded();
    await enabled.waitFor();
    assert.equal(await retention.getByRole('button', {name: /Retry/i}).count(), 0);
    assert.equal(await enabled.isChecked(), false);
    assert.equal(await retention.getByRole('button',{name:/Save|Discard/}).count(),0);
    await enabled.click();
    await retention.getByLabel('Delete content older than (days)').fill('9');
    await page.getByRole('button',{name:'Discard changes',exact:true}).click();
    await page.waitForFunction(()=>!document.querySelector('#channel-retention-days'));
    assert.equal(await enabled.isChecked(),false);
    await enabled.click();
    await retention.getByLabel('Delete content older than (days)').fill('7');
    await page.getByLabel('Name',{exact:true}).fill('Retained channel');
    await page.getByRole('button', {name: 'Save changes', exact: true}).click();
    await retention.getByText('Retention policy saved.', {exact: true}).waitFor();
    const channel = lastPolicy.channels[0].id;
    assert.equal(lastPolicy.retention_days[channel], 7);
    await page.reload();
    await page.getByRole('tab', {name: 'Channel Settings', exact: true}).click();
    await page.locator('summary').filter({hasText: /^Advanced$/}).click();
    await enabled.waitFor();
    assert.equal(await enabled.isChecked(), true);
    assert.equal(await retention.getByLabel('Delete content older than (days)').inputValue(), '7');
    await enabled.click();
    await retention.getByLabel('Delete content older than (days)').waitFor({state: 'hidden'});
    await page.getByRole('button', {name: 'Save changes', exact: true}).click();
    await retention.getByText('Retention policy saved.', {exact: true}).waitFor();
    assert.equal(lastPolicy.retention_days[channel], null);
    await mkdir('test-results', {recursive:true});
    await page.screenshot({path:'test-results/channel-retention.png',fullPage:true});
    assert.deepEqual(failures, []);
  } catch(error) {
    await mkdir('test-results', {recursive:true});
    await writeFile('test-results/channel-retention-dom.txt', await page.locator('body').innerText());
    await page.screenshot({path:'test-results/channel-retention-failure.png',fullPage:true}).catch(()=>{});
    throw error;
  }
});
