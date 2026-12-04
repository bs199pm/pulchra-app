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

test('role appearance layout and default color preview', {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t, 'browser-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({dataRoot,credentialService,listenerPort:58808,signal:t.signal});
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
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
    await page.getByRole('link',{name:'Roles & Access',exact:true}).click();
    await page.getByRole('button',{name:'Create role',exact:true}).click();
    await page.locator('#role-name').fill('Preview role');
    assert.equal(await page.locator('#role-description').getAttribute('placeholder'),'What is this role for?');
    const preview=page.locator('.role-mention-preview');
    const defaultColor=await preview.evaluate(node=>getComputedStyle(node).color);
    await page.locator('#role-color').fill('#ffae00');
    assert.equal(await preview.evaluate(node=>getComputedStyle(node).color),'rgb(255, 174, 0)');
    await page.locator('#role-icon').setInputFiles('acceptance/fixtures/emoji.png');
    await preview.locator('img').waitFor();
    assert.equal(await preview.locator('img').evaluate(node=>node.getBoundingClientRect().width),14);
    const icon=await page.locator('.role-icon-field').boundingBox();
    const text=await page.locator('.role-text-fields').boundingBox();
    const color=await page.locator('.role-color').boundingBox();
    assert.ok(icon.x+icon.width<=text.x,'Icon is left of name and description');
    assert.ok(color.y>=text.y+text.height,'Color row sits below name and description');
    await mkdir('test-results',{recursive:true});
    await page.screenshot({path:'test-results/role-appearance-layout.png'});
    await page.getByRole('button',{name:'Use default',exact:true}).click();
    assert.equal(await page.locator('#role-color').inputValue(),'');
    assert.equal(await preview.evaluate(node=>getComputedStyle(node).color),defaultColor);
    await page.getByRole('button',{name:'Remove icon',exact:true}).click();
    assert.equal(await preview.locator('img').count(),0);
    await page.setViewportSize({width:600,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.getByRole('button',{name:'Create role',exact:true}).click();
    await page.getByRole('button',{name:'Edit Preview role',exact:true}).click();
    assert.equal(await page.locator('#role-color').inputValue(),'');
    assert.deepEqual(failures,[]);
  } catch(error) {
    console.log('Visible UI at failure:',(await page.locator('body').innerText()).slice(0,4500));
    throw error;
  }
});
