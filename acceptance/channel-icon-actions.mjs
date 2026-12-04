import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';

test('channel icon actions stay in one row and upload errors use Sonner', {timeout:120000}, async t=>{
  const dataRoot=await testDirectory(t,'channel-return-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin:'http://127.0.0.1:4201',dataRoot,credentialService,binary:process.env.PULCHRA_TEST_HOST,listenerPort:58988,signal:t.signal});
  let browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge.stop());await attempt(()=>bridge.server.closeAllConnections());
    if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'no-preference'});
  let failUpload = false;
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    if (failUpload && incoming.postData()?.includes('media.begin')) { await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Upload unavailable'})}); return; }
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(), headers: {...incoming.headers(), host: '127.0.0.1:4201'}}, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      }); req.on('error', reject); req.end(incoming.postDataBuffer());
    }); if(response.status >= 400) t.diagnostic(`${incoming.postDataJSON()?.command ?? new URL(incoming.url()).pathname}: ${response.status} ${response.body}`); await route.fulfill(response);
  });
  page.on('pageerror', error => t.diagnostic(error.message));
  await page.goto('http://127.0.0.1:4201');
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
  await page.getByRole('tab',{name:'Channel Settings',exact:true}).click();
  const settings=page.locator('channel-settings-tab');
  const upload=settings.getByRole('button',{name:'Upload image',exact:true});
  const remove=settings.getByRole('button',{name:'Remove image',exact:true});
  assert.equal(await upload.innerText(),'');
  assert.equal(await settings.getByText('Up to 8 MB after processing.',{exact:true}).count(),0);
  const choose=async()=>{
    const chooser=page.waitForEvent('filechooser');
    await upload.click();
    await (await chooser).setFiles('acceptance/fixtures/emoji.png');
    await page.getByRole('heading',{name:'Crop channel icon'}).waitFor();
    await page.getByRole('button',{name:'Use picture',exact:true}).click();
  };
  await choose();
  await settings.locator('.channel-icon-preview img').waitFor();
  await remove.waitFor();
  assert.equal(await remove.innerText(),'');
  assert.equal(await remove.getAttribute('variant'),'destructive');
  for (const viewport of [{width:1280,height:900},{width:390,height:844}]) {
    await page.setViewportSize(viewport);
    const boxes=await Promise.all([settings.locator('.channel-icon-preview'),upload,remove].map(el=>el.boundingBox()));
    assert.ok(boxes.every(box=>Math.abs(box.y+box.height/2-(boxes[0].y+boxes[0].height/2))<2),'Icon and actions share a row');
    assert.ok(boxes[2].x+boxes[2].width<=viewport.width,'Actions fit viewport');
    const footer=settings.locator('.settings-actions');
    assert.equal(await footer.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
    for (const expanded of [false,true]) {
      await settings.locator('details').evaluateAll((elements,open)=>elements.forEach(el=>el.open=open),expanded);
      await settings.locator('.settings-scroll').evaluate(el=>el.scrollTop=el.scrollHeight);
      const footerBounds=await footer.boundingBox();
      assert.ok(Math.abs(footerBounds.y+footerBounds.height-viewport.height)<=2,'Footer remains at the viewport bottom with sections expanded or collapsed');
    }
    await settings.locator('.settings-scroll').evaluate(el=>el.scrollTop=0);
  }
  await page.screenshot({path:'test-results/channel-icon-actions-mobile.png'});
  failUpload=true;
  await choose();
  await page.locator('[data-sonner-toast][data-type="error"]').getByText('The image picker is unavailable.',{exact:true}).waitFor();
  assert.equal(await settings.getByText('The image picker is unavailable.',{exact:true}).count(),0);
  await remove.click();
  await settings.getByLabel('Default channel icon').waitFor();
  await page.unrouteAll({behavior:'ignoreErrors'});
});
