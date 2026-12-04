import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

test('channel return preserves scroll and image bytes', {timeout:120000}, async t=>{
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
  let reads = 0;
  let delayPostingMode = false;
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    if (delayPostingMode && incoming.postData()?.includes('channel.anonymousBoard')) await delay(1000);
    if (new URL(incoming.url()).pathname === '/api/media') reads++;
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
  const send=async text=>{
    await page.getByRole('textbox',{name:'New message text',exact:true}).fill(text);
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="New message text"]')?.textContent === '');
    await page.locator('user-message').filter({hasText: text.split('\n')[0]}).waitFor();
  };
  const channels = page.locator('channel-list .channel-button');
  await channels.first().waitFor();
  const original = (await channels.first().innerText()).trim();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', {name: 'Add files', exact: true}).click();
  await (await chooser).setFiles('acceptance/fixtures/emoji.png');
  await page.getByRole('button', {name: 'Remove emoji.png', exact: true}).waitFor();
  await send('Image retained across channel visits');
  for (let i = 0; i < 15; i++) await send(`History row ${i}: ${"Scrolling history text. ".repeat(12)}`);
  await page.locator('channel-list button[aria-label^="Create"]').first().click();
  const iconPreview=page.locator('.create-channel-icon-preview');
  await iconPreview.getByLabel('Default channel icon').waitFor();
  for (const viewport of [{width:1280,height:900},{width:390,height:844}]) {
    await page.setViewportSize(viewport);
    await page.locator('.create-channel-display').evaluate(async el=>{
      await Promise.all(el.closest('[role="dialog"]').getAnimations({subtree:true}).map(animation=>animation.finished));
      await new Promise(requestAnimationFrame);
    });
    const layout=await page.locator('.create-channel-display').evaluate(el=>{
      const icon=el.querySelector('.create-channel-icon-preview').getBoundingClientRect();
      const name=el.querySelector('#create-channel-name').getBoundingClientRect();
      const description=el.querySelector('#create-channel-description').getBoundingClientRect();
      return {iconRight:icon.right,iconBottom:icon.bottom,nameLeft:name.left,nameTop:name.top,
        descriptionLeft:description.left,descriptionRight:description.right,
        overflowing:el.scrollWidth>el.clientWidth};
    });
    if(viewport.width>640) assert.ok(layout.nameLeft>layout.iconRight,'Name and description sit to the right of the icon');
    else assert.ok(layout.nameTop>layout.iconBottom,'Small screens stack fields below the icon');
    assert.equal(layout.nameLeft,layout.descriptionLeft);
    assert.ok(!layout.overflowing && layout.descriptionRight<=viewport.width,`Fields fit the viewport: ${JSON.stringify({viewport,layout})}`);
    assert.equal(await page.getByText('GIF and APNG animation is supported.',{exact:false}).count(),0);
    await page.screenshot({path:`test-results/create-channel-layout-${viewport.width}.png`});
  }
  await page.setViewportSize({width:1280,height:900});
  const previewBounds=await iconPreview.evaluate(el=>({width:el.offsetWidth,height:el.offsetHeight}));
  const iconChooser=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Choose image',exact:true}).click();
  await (await iconChooser).setFiles('acceptance/fixtures/emoji.png');
  await iconPreview.getByAltText('Selected channel icon').waitFor();
  await iconPreview.locator('img').evaluate(img=>img.decode());
  const selectedBounds=await iconPreview.evaluate(el=>({width:el.offsetWidth,height:el.offsetHeight}));
  assert.equal(selectedBounds.width,previewBounds.width);
  assert.equal(selectedBounds.height,previewBounds.height);
  await page.getByRole('button',{name:'Remove',exact:true}).click();
  await iconPreview.getByLabel('Default channel icon').waitFor();
  assert.equal(await iconPreview.locator('img').count(),0);
  await page.locator('#create-channel-name').fill('other');
  await page.getByRole('button', {name: 'Create message board', exact: true}).click();
  await channels.filter({hasText: 'other'}).waitFor();
  const firstChannel = channels.filter({hasText: original});
  await firstChannel.click();
  const area = page.locator('.channel-message-area');
  const ready = async () => {
    await page.locator('user-message').getByText('Image retained across channel visits', {exact: true}).waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('user-message .message-attachments img')].some(img => img.complete && img.naturalWidth));
  };
  await ready();
  await area.evaluate(el => {el.scrollTop = 250; el.dispatchEvent(new Event('scroll'));});
  const before = await area.evaluate(el => el.scrollTop), beforeReads = reads;
  assert.ok(before > 0 && beforeReads > 0, 'The scenario must scroll and load real image bytes');
  await channels.filter({hasText: 'other'}).click();
  delayPostingMode = true;
  const frames = await firstChannel.evaluate(async button => {
    button.click();
    const samples = [];
    for (let i = 0; i < 10; i++) {
      await new Promise(requestAnimationFrame);
      samples.push({loading: !!document.querySelector('.channel-opening, channel-messages-tab app-skeleton-layout'),
        messages: document.querySelectorAll('user-message').length});
    }
    return samples;
  });
  assert.ok(frames.every(frame => !frame.loading && frame.messages > 0), `Cached channel must render immediately: ${JSON.stringify(frames)}`);
  await ready();
  const after = await area.evaluate(el => el.scrollTop);
  t.diagnostic(JSON.stringify({before, after, beforeReads, reads}));
  assert.ok(Math.abs(after - before) <= 2, 'Return must preserve the reading position');
  assert.equal(reads, beforeReads, 'Return must reuse image bytes');
  delayPostingMode = false;
  // Assertions are complete; dispose delayed background routes before host shutdown.
  await page.unrouteAll({behavior:'ignoreErrors'});
});


