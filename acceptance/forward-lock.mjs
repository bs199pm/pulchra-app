import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';

test('forward dialog survives focus lock with its selected destination', {timeout:120000}, async t=>{
  const origin=`http://127.0.0.1:${process.env.PULCHRA_UI_PORT ?? 4200}`;
  const dataRoot=await testDirectory(t,'forward-picker-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin,dataRoot,credentialService,binary:process.env.PULCHRA_TEST_HOST,listenerPort:58993,signal:t.signal});
  let browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge.stop());await attempt(()=>bridge.server.closeAllConnections());
    if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'no-preference'});
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(), headers: {...incoming.headers(), host: new URL(origin).host}}, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      }); req.on('error', reject); req.end(incoming.postDataBuffer());
    }); if(response.status >= 400) t.diagnostic(`${incoming.postDataJSON()?.command ?? new URL(incoming.url()).pathname}: ${response.status} ${response.body}`); await route.fulfill(response);
  });
  page.on('pageerror', error => t.diagnostic(error.message));
  await page.goto(origin);
  await page.getByLabel('Username', {exact:true}).waitFor({timeout:10000}).catch(async error => {t.diagnostic(await page.locator('body').innerText()); throw error;});
  const password=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username',{exact:true}).fill('ChannelReturn');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByLabel('Repeat password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.getByLabel('Community name',{exact:true}).fill('Channel Return');
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  page.setDefaultTimeout(10000);
  const composer=page.getByRole('textbox',{name:'New message text',exact:true});
  await composer.fill('Forward lock acceptance');
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  const message=page.locator('user-message').filter({hasText:'Forward lock acceptance'}).first();
  await message.waitFor();
  await message.hover();
  await message.getByRole('button',{name:'Forward message',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Forward message',exact:true});
  const trigger=dialog.locator('.destination-trigger');
  await trigger.click();
  await page.getByRole('combobox',{name:'Search destinations',exact:true}).fill('general');
  await page.getByRole('option').filter({hasText:'general'}).first().click();
  await page.evaluate(() => {
    window.ng.getComponent(document.querySelector('app-root')).focusShieldEnabled = true;
    Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});
    window.dispatchEvent(new Event('blur'));
  });
  await page.locator('focus-lock-screen').waitFor();
  assert.equal(await dialog.isVisible(),false,'Forward dialog is concealed while locked');
  await page.locator('focus-lock-screen').click();
  await page.evaluate(() => {
    Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});
    window.dispatchEvent(new Event('focus'));
  });
  await page.locator('focus-lock-screen').waitFor({state:'hidden'});
  await dialog.waitFor();
  assert.match(await trigger.innerText(),/general/,'Forward destination survives lock/unlock');
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  await page.unrouteAll({behavior:'ignoreErrors'});
});
