import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {request} from 'node:http';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('member dates render through the production standard-library bridge', {timeout:120000}, async t => {
  const origin = process.env.PULCHRA_TEST_URL ?? 'http://127.0.0.1:4200';
  const dataRoot=await testDirectory(t, 'browser-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin,dataRoot,credentialService,listenerPort:58800,signal:t.signal});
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
    for (const index of [0,1]) {
      const selecting=page.waitForEvent('filechooser');
      await page.locator('.image-option').nth(index).getByRole('button',{name:'Choose',exact:true}).click();
      await (await selecting).setFiles('acceptance/fixtures/emoji.png');
      await page.locator('.image-option').nth(index).getByRole('button',{name:'Change',exact:true}).waitFor();
    }
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.waitForURL('**/message-boards',{timeout:15000});
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
    await page.getByRole('link',{name:'User Management',exact:true}).click();
    const table=page.getByRole('table',{name:/Members/});
    await table.locator('tbody tr button').first().waitFor();
    assert.equal(await table.getByRole('columnheader',{name:/Community joined/}).count(),1);
    const row=table.locator('tbody tr').first();
    // The creator has no admission record in the current host response.
    assert.equal(await row.locator('td').nth(4).innerText(),'Unknown');
    assert.equal(await row.locator('time').count(),1);
    assert.equal(await row.locator('.date-elapsed').count(),1);
    for(const label of await row.locator('.date-elapsed').allTextContents()) assert.match(label,/^(just now|.*ago)$/);
    for (const heading of ['Last active', 'Community joined']) {
      await table.getByRole('button', {name:`Sort ${heading} ascending`,exact:true}).click();
      await table.getByRole('button', {name:`Sort ${heading} descending`,exact:true}).waitFor();
      await page.getByText('Updating members...', {exact:true}).waitFor({state:'hidden'});
      assert.equal(await table.getByRole('columnheader', {name:new RegExp(heading)}).getAttribute('aria-sort'),'ascending');
      await table.getByRole('button', {name:`Sort ${heading} descending`,exact:true}).click();
      await page.getByText('Updating members...', {exact:true}).waitFor({state:'hidden'});
      assert.equal(await table.getByRole('columnheader', {name:new RegExp(heading)}).getAttribute('aria-sort'),'descending');
      assert.equal(await row.locator('td').nth(4).innerText(),'Unknown');
    }
    await page.screenshot({path:'test-results/member-dates.png'});
    assert.deepEqual(failures,[]);
  } catch (error) {
    console.log(await page.locator('body').innerText());
    console.log(failures);
    throw error;
  } finally { await browser?.close(); }
});

