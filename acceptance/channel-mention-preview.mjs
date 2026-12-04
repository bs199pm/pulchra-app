import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
// Run while the Angular browser server is available at http://127.0.0.1:4200.
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {mkdir} from 'node:fs/promises';

import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('channel mention settings preview follows draft icon and name', {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t, 'browser-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({dataRoot,credentialService,listenerPort:58807,signal:t.signal});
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
  page.on('pageerror',error=>failures.push(error.message));
  // Isolate test identity while exercising the unchanged browser code and bridge.
  // Angular's real proxy is checked separately by the startup smoke test.
  const routeBrowser = async (targetPage,targetBridge) => targetPage.route('**/api/**',async route=> {
    const incoming=route.request();
    const response=await new Promise((resolve,reject)=> {
      const req=request({hostname:'127.0.0.1',port:targetBridge.server.address().port,path:new URL(incoming.url()).pathname,
        method:incoming.method(),headers:{...incoming.headers(),host:'127.0.0.1:4200'}},res=> {
        const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });req.on('error',reject); req.end(incoming.postDataBuffer());
    });
    await route.fulfill(response);
  });
  await routeBrowser(page,bridge);
  try {
    await page.goto('http://127.0.0.1:4200');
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
    await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
    await page.getByRole('tab',{name:'Channel Settings',exact:true}).click();
    const settings=page.locator('channel-settings-tab');
    const preview=settings.locator('.mention-color-preview');
    assert.equal((await preview.innerText()).replace(/\s/g,''),'#general');
    assert.equal(await preview.locator('media-display').count(),0);
    const chooser=page.waitForEvent('filechooser');
    await settings.getByRole('button',{name:'Upload image',exact:true}).click();
    await (await chooser).setFiles('acceptance/fixtures/emoji.png');
    await preview.locator('img').waitFor();
    assert.equal(await preview.locator('media-display').evaluate(node=>node.getBoundingClientRect().width),14);
    await page.locator('#channel-settings-name').fill('Preview channel');
    await page.locator('#channel-settings-mention-color').fill('#ffae00');
    assert.equal(await preview.locator('span').last().innerText(),'Preview channel');
    assert.equal(await preview.evaluate(node=>getComputedStyle(node).color),'rgb(255, 174, 0)');
    await settings.getByRole('button',{name:'Remove image',exact:true}).click();
    assert.equal(await preview.locator('media-display').count(),0);
    const gap=await preview.locator('span').evaluateAll(nodes=>nodes[1].getBoundingClientRect().left-nodes[0].getBoundingClientRect().right);
    assert.ok(Math.abs(gap)<1,'No space after # without an icon');
    await settings.getByRole('button',{name:'Discard changes',exact:true}).click();
    assert.equal((await preview.innerText()).replace(/\s/g,''),'#general');
    assert.deepEqual(failures,[]);
  } catch(error) {
    console.log('Visible UI at failure:',(await page.locator('body').innerText()).slice(0,4500));
    throw error;
  }
});
