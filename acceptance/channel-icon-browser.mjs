import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {request} from 'node:http';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('channel still icon remains visible while animation is delayed', {timeout:120000}, async t => {
  const dataRoot=await testDirectory(t, 'channel-icon-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({dataRoot,credentialService,listenerPort:58812,signal:t.signal,binary:process.env.PULCHRA_TEST_HOST});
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
  let animatedIcon, releaseAnimation;
  const animationGate = new Promise(resolve => { releaseAnimation = resolve; });
  let delayed = 0, holdStill = false;
  onCleanup(t, async () => releaseAnimation());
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
    const command=incoming.method()==='POST' ? incoming.postDataJSON()?.command : undefined;
    if(command==='asset.channelIconImages' && response.status===200) animatedIcon=JSON.parse(response.body).value;
    if (command === 'message.query' && animatedIcon
        && JSON.stringify(incoming.postDataJSON()).includes('attachment05_' + animatedIcon.attachment_id)) {
      delayed++;
      await animationGate;
    }
    if (holdStill && command === 'message.query' && animatedIcon?.still
        && JSON.stringify(incoming.postDataJSON()).includes('attachment05_' + animatedIcon.still.attachment_id)) await animationGate;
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
    await page.waitForURL('**/message-boards',{timeout:15000});
    await page.getByRole('region',{name:'Selected message board'}).waitFor();
    await page.getByRole('heading',{name:'Loading message boards',exact:true}).waitFor({state:'hidden',timeout:15000});
    await page.getByRole('heading',{name:'Loading messages',exact:true}).waitFor({state:'hidden',timeout:15000});
    await page.getByRole('button',{name:/Create (uncategorized message board|message board in)/}).first().click();
    await page.locator('#create-channel-name').fill('Icon board');
    const iconPicker=page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'Choose image',exact:true}).click();
    // Synthetic three-frame APNG: transparent, opaque red, opaque red.
    await (await iconPicker).setFiles('acceptance/fixtures/transparent-opening.png');
    await page.getByRole('heading',{name:'Crop channel icon'}).waitFor();
    await page.getByRole('button',{name:'Use picture',exact:true}).click();
    await page.getByRole('button',{name:'Change image',exact:true}).waitFor();
    await page.getByRole('button',{name:'Create message board',exact:true}).click();
    await page.getByRole('heading',{name:'Create a message board',exact:true}).waitFor({state:'hidden',timeout:15000});
    assert.equal(animatedIcon.media_type,'image/apng');
    assert.equal(animatedIcon.still.media_type,'image/webp');

    const channel = page.locator('.channel-button').filter({hasText: 'Icon board'});
    const still = channel.locator('.channel-icon-still img');
    await still.waitFor();
    await still.evaluate(img => img.decode());
    assert(delayed > 0, 'Animation request was delayed');
    const bounds = await still.evaluate(img => {
      const rect = img.getBoundingClientRect();
      const frame = img.closest('.channel-icon').getBoundingClientRect();
      return {width: rect.width, height: rect.height, frameWidth: frame.width,
        visible: getComputedStyle(img).visibility, position: getComputedStyle(img.parentElement.nextElementSibling).position};
    });
    const visiblePixels = await still.evaluate(img => {
      const canvas = document.createElement('canvas'); canvas.width=img.naturalWidth; canvas.height=img.naturalHeight;
      const context=canvas.getContext('2d'); context.drawImage(img,0,0);
      return context.getImageData(0,0,canvas.width,canvas.height).data.some((value,index) => index % 4 === 3 && value > 0);
    });
    assert(visiblePixels, 'The loaded static channel icon must contain visible pixels');
    assert.equal(bounds.visible, 'visible');
    assert.equal(bounds.width, bounds.frameWidth, JSON.stringify(bounds));
    assert.equal(bounds.position, 'absolute', JSON.stringify(bounds));
    const centralStill = page.locator('.channel-empty-icon .channel-icon-still img');
    await centralStill.waitFor({state:'visible', timeout:5000});
    await centralStill.evaluate(img => img.decode());
    assert.equal(await centralStill.evaluate(img => getComputedStyle(img).visibility), 'visible');
    assert.deepEqual(await centralStill.evaluate(img => {
      const image = img.getBoundingClientRect(), frame = img.closest('.channel-empty-icon').getBoundingClientRect();
      return [image.width, image.height, image.x - frame.x, image.y - frame.y];
    }), [56, 56, 0, 0]);
    await mkdir('test-results', {recursive:true});
    await page.screenshot({path:'test-results/channel-icon-waiting.png'});
    const otherChannel = page.locator('.channel-button').filter({hasNotText: 'Icon board'}).first();
    await otherChannel.click();
    holdStill = true;
    await channel.click();
    const headerStill = page.locator('channel-header .channel-icon-still img');
    await headerStill.waitFor({state:'visible', timeout:2500});
    await headerStill.evaluate(img => img.decode());
    assert.equal(await headerStill.evaluate(img => getComputedStyle(img).visibility), 'visible');
    assert.equal(await headerStill.getAttribute('src'), await still.getAttribute('src'), 'Header reuses the mounted sidebar image URL');
    await page.screenshot({path:'test-results/channel-icon-header-waiting.png'});
    releaseAnimation();
    await page.locator('channel-header .channel-icon-animated:not(.channel-icon-hidden) img').waitFor();
    assert.equal(await headerStill.evaluate(img => getComputedStyle(img).visibility), 'hidden');
    await page.locator('.channel-empty-icon .channel-icon-animated:not(.channel-icon-hidden) img').waitFor();
    assert.equal(await centralStill.evaluate(img => getComputedStyle(img).visibility), 'hidden');
    await channel.locator('.channel-icon-animated:not(.channel-icon-hidden) img').waitFor();
    assert.equal(await still.evaluate(img => getComputedStyle(img).visibility), 'hidden');
    const other = page.locator('.channel-button').filter({hasNotText: 'Icon board'}).first();
    await other.click();
    await still.waitFor({state:'visible'});
    assert.equal(await channel.locator('.channel-icon-animated').count(), 0);
    assert.deepEqual(failures, []);
    t.diagnostic('Reopened header reuses the visible sidebar still while duplicate reads are blocked; animation takes over after loading.');
  } catch (error) {
    await mkdir('test-results', {recursive:true});
    await page.screenshot({path:'test-results/channel-icon-browser.png'});
    console.log('Channel UI:', await page.locator('.channel-button').allTextContents());
    console.log('Page errors:', failures);
    throw error;
  } finally { releaseAnimation(); }
});
