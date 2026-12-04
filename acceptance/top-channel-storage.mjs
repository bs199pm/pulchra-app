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

test('community storage ranks channels and renders at most five actual rows', {timeout:180000}, async t => {
  const dataRoot=await testDirectory(t, 'top-channel-storage-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const origin = process.env.PULCHRA_TEST_ORIGIN ?? 'http://127.0.0.1:4200';
  let host;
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
    await page.getByRole('textbox',{name:'New message text',exact:true}).fill('Storage acceptance message');
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    await page.getByText('Storage acceptance message',{exact:true}).waitFor();
    const createChannel=async name=>{
      await page.getByRole('button',{name:/Create (uncategorized message board|message board in)/}).first().click();
      await page.locator('#create-channel-name').fill(name);
      if(name==='Second channel') {
        const picker=page.waitForEvent('filechooser');
        await page.getByRole('button',{name:'Choose image',exact:true}).click();
        await (await picker).setFiles('acceptance/fixtures/emoji.png');
        await page.getByRole('button',{name:'Change image',exact:true}).waitFor();
      }
      await page.getByRole('button',{name:'Create message board',exact:true}).click();
      await page.getByRole('heading',{name:'Create a message board',exact:true}).waitFor({state:'hidden'});
    };
    const openStorage=async()=>{
      await page.getByRole('button',{name:'Community menu',exact:true}).click();
      await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
      await page.getByRole('link',{name:'Storage & Networking',exact:true}).click();
    };
    await createChannel('Second channel');
    await openStorage();
    const ranking=page.getByRole('region',{name:'Top channels by storage',exact:true});
    await ranking.scrollIntoViewIfNeeded();
    await ranking.locator('li').nth(1).waitFor();
    assert.equal(await ranking.locator('li').count(),2);
    assert.ok((await ranking.locator('.channel-name').allInnerTexts()).includes('general'));
    assert.notEqual(await ranking.locator('.usage').first().innerText(),'26 B');
    assert.ok((await ranking.locator('.usage').allInnerTexts()).every(value=>value!=='0 B'));
    assert.equal(await ranking.locator('li').filter({hasText:'general'}).locator('ng-icon[name="lucideHash"]').count(),1);
    const customIcon=ranking.locator('li').filter({hasText:'Second channel'}).locator('img');
    await customIcon.waitFor();
    await customIcon.evaluate(image=>image.decode());
    assert.ok(await customIcon.evaluate(image=>image.naturalWidth>0));
    assert.ok((await customIcon.boundingBox()).height<=24);
    await page.screenshot({path:'test-results/top-channel-storage-icons.png',fullPage:true});
    await page.goto(origin+'/message-boards');
    await page.getByRole('region',{name:'Selected message board'}).waitFor();
    for(let i=0;i<5;i++) await createChannel('Extra channel '+i);
    await openStorage();
    await ranking.scrollIntoViewIfNeeded();
    await ranking.locator('li').nth(4).waitFor();
    assert.equal(await ranking.locator('li').count(),5);
    assert.ok((await ranking.locator('.channel-name').allInnerTexts()).includes('general'));
    await mkdir('test-results', {recursive:true});
    await page.screenshot({path:'test-results/top-channel-storage.png',fullPage:true});
    assert.deepEqual(failures, []);
  } catch(error) {
    await mkdir('test-results', {recursive:true});
    await writeFile('test-results/top-channel-storage-dom.txt', await page.locator('body').innerText());
    await page.screenshot({path:'test-results/top-channel-storage-failure.png',fullPage:true}).catch(()=>{});
    throw error;
  }
});
