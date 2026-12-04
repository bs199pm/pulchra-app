import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';

test('channels animate on creation, deletion and unpinning the last pinned channel', {timeout:120000}, async t=>{
  const origin=`http://127.0.0.1:${process.env.PULCHRA_UI_PORT ?? 4200}`;
  const dataRoot=await testDirectory(t,'channel-animation-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin,dataRoot,credentialService,binary:process.env.PULCHRA_TEST_HOST,listenerPort:58990,signal:t.signal});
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
  await page.locator('channel-display channel-messages-tab').waitFor();
  await page.evaluate(() => {
    window.tabAnimations = [];
    document.addEventListener('animationstart', event => {
      if(event.target.matches('.channel-tab-panel')) window.tabAnimations.push(event.animationName);
    });
  });
  await page.getByRole('tab',{name:'Channel Settings',exact:true}).click();
  await page.waitForFunction(()=>window.tabAnimations.includes('channel-tab-from-right'), undefined, {timeout:3000});
  await page.getByRole('tab',{name:'Channel Messages',exact:true}).click();
  await page.waitForFunction(()=>window.tabAnimations.includes('channel-tab-from-left'), undefined, {timeout:3000});
  await page.locator('.channel-tab-panel:not([hidden])').evaluate(async el=>{await Promise.all(el.getAnimations().map(a=>a.finished));});
  const category = page.locator('channel-list .channel-section').filter({has:page.getByRole('button',{name:'Uncategorized',exact:true})});
  const heading = category.getByRole('button',{name:'Uncategorized',exact:true});
  const content = category.locator('[hlmCollapsibleContent]');
  await category.locator('.channel-button').first().waitFor();
  await content.evaluate(async el => { await Promise.all(el.getAnimations().map(a=>a.finished)); });
  const expandedHeight = await content.evaluate(el => el.getBoundingClientRect().height);
  assert.ok(expandedHeight > 0);
  await content.evaluate(el => {
    window.categoryTransitions = [];
    el.addEventListener('transitionrun', event => {
      if(event.target === el) window.categoryTransitions.push(event.propertyName);
    });
  });
  await heading.click();
  assert.equal(await content.evaluate(el => el.hasAttribute('inert')),true);
  await page.waitForFunction(() => window.categoryTransitions.includes('grid-template-rows'));
  await content.evaluate(async el => { await Promise.all(el.getAnimations().map(a=>a.finished)); });
  assert.equal(await content.evaluate(el => el.getBoundingClientRect().height),0);
  await page.evaluate(() => { window.categoryTransitions = []; });
  await heading.click();
  await page.waitForFunction(() => window.categoryTransitions.includes('grid-template-rows'));
  await content.evaluate(async el => { await Promise.all(el.getAnimations().map(a=>a.finished)); });
  assert.equal(await content.evaluate(el => el.getBoundingClientRect().height),expandedHeight);
  await page.evaluate(() => {
    window.rowAnimations = [];
    document.addEventListener('animationstart', event => {
      if (event.target.matches('channel-list li, channel-list section')) window.rowAnimations.push({name: event.animationName, text: event.target.textContent});
    });
  });
  await page.getByRole('button',{name:'Create uncategorized message board',exact:true}).click();
  await page.locator('#create-channel-name').fill('animated-channel');
  await page.getByRole('button',{name:'Create message board',exact:true}).click();
  const row = page.locator('channel-list .channel-button').filter({hasText:'animated-channel'});
  await row.waitFor();
  await page.waitForFunction(() => window.rowAnimations.some(event => event.name.endsWith('channel-row-in') && event.text.includes('animated-channel')), undefined, {timeout:3000});
  await row.click({button:'right'});
  await page.getByRole('menuitem',{name:'Pin channel',exact:true}).click();
  const pinned = page.getByRole('list',{name:'Pinned channels',exact:true});
  await pinned.getByRole('button').filter({hasText:'animated-channel'}).waitFor();
  await page.evaluate(() => { window.rowAnimations = []; });
  await pinned.getByRole('button').filter({hasText:'animated-channel'}).click({button:'right'});
  await page.getByRole('menuitem',{name:'Unpin channel',exact:true}).click();
  await page.waitForFunction(() => window.rowAnimations.some(event => event.name.endsWith('channel-row-out') && event.text.includes('animated-channel')));
  await pinned.waitFor({state:'detached'});
  await page.evaluate(() => { window.rowAnimations = []; });
  await row.click();
  await page.getByRole('tab',{name:'Channel Settings',exact:true}).click();
  const settings=page.locator('channel-settings-tab');
  await settings.locator('summary').filter({hasText:'Advanced'}).click();
  await settings.getByRole('button',{name:'Delete message board',exact:true}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'Delete message board',exact:true}).click();
  await page.waitForFunction(() => window.rowAnimations.some(event => event.name.endsWith('channel-row-out') && event.text.includes('animated-channel')));
  await row.waitFor({state:'detached'});
  t.diagnostic(JSON.stringify(await page.evaluate(() => window.rowAnimations)));
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.getByRole('tab',{name:'Channel Settings',exact:true}).click();
  await page.locator('channel-settings-tab').waitFor();
  assert.equal(await page.locator('.channel-tab-panel:not([hidden])').evaluate(el=>el.getAnimations().length),0);
  await page.getByRole('tab',{name:'Channel Messages',exact:true}).click();
  await page.locator('channel-messages-tab').waitFor();
  assert.equal(await page.locator('.channel-tab-panel:not([hidden])').evaluate(el=>el.getAnimations().length),0);
  await heading.click();
  await content.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await content.evaluate(el => el.getBoundingClientRect().height),0);
  assert.equal(await content.evaluate(el => el.getAnimations().length),0);
  await heading.click();
  await content.evaluate(() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.ok(await content.evaluate(el => el.getBoundingClientRect().height) > 0);
  assert.equal(await content.evaluate(el => el.getAnimations().length),0);
  await page.evaluate(() => { window.rowAnimations = []; });
  await page.getByRole('button',{name:'Create uncategorized message board',exact:true}).click();
  await page.locator('#create-channel-name').fill('reduced-motion-channel');
  await page.getByRole('button',{name:'Create message board',exact:true}).click();
  const reducedRow=page.locator('channel-list .channel-button').filter({hasText:'reduced-motion-channel'});
  await reducedRow.waitFor();
  await reducedRow.click();
  assert.equal(await page.evaluate(() => window.rowAnimations.filter(event=>event.text.includes('reduced-motion-channel')).length),0);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.getByRole('button',{name:'Show community members',exact:true}).click();
  const memberGroup=page.locator('.community-members-sidebar section[hlmCollapsible]').first();
  const memberHeading=memberGroup.locator('.member-group-label');
  const memberContent=memberGroup.locator('[hlmCollapsibleContent]');
  await memberGroup.locator('.community-member-row').first().waitFor();
  await memberContent.evaluate(el=>{
    window.memberTransitions=[];
    el.addEventListener('transitionrun',event=>{
      if(event.target===el) window.memberTransitions.push(event.propertyName);
    });
  });
  for (const expanded of [false,true]) {
    await page.evaluate(()=>{window.memberTransitions=[];});
    await memberHeading.click();
    await page.waitForFunction(()=>window.memberTransitions.includes('grid-template-rows'),undefined,{timeout:3000});
    await memberContent.evaluate(async el=>{await Promise.all(el.getAnimations().map(a=>a.finished));});
    assert.equal(await memberContent.evaluate(el=>el.getBoundingClientRect().height>0),expanded);
    assert.equal(await memberContent.evaluate(el=>el.hasAttribute('inert')),!expanded);
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  for (const expanded of [false,true]) {
    await memberHeading.click();
    await memberContent.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await memberContent.evaluate(el=>el.getAnimations().length),0);
    assert.equal(await memberContent.evaluate(el=>el.getBoundingClientRect().height>0),expanded);
  }
  await page.unrouteAll({behavior:'ignoreErrors'});
});



