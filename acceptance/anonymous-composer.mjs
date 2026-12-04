import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {request} from 'node:http';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('named and anonymous channels use the same message composer', {timeout:180000}, async t => {
  const dataRoot=await testDirectory(t, 'anonymous-composer-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const origin = process.env.PULCHRA_TEST_ORIGIN ?? 'http://127.0.0.1:4200';
  const bridge=createBridge({origin,dataRoot,credentialService,listenerPort:58827,signal:t.signal,binary:process.env.PULCHRA_TEST_HOST});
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
    const channels = page.locator('channel-list .channel-button');
    const general = channels.first();
    const generalName = await general.innerText();
    const composer = page.locator('message-composer');
    await composer.getByRole('textbox', {name:'New message text',exact:true}).waitFor();
    const measure = () => composer.locator('.send-message-container').evaluate(element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {x: rect.x, width: rect.width, height: rect.height, radius: style.borderRadius};
    });
    const namedLayout = await measure();
    const warningText = 'Anon messages cannot be guaranteed in communities under 3 people. Use at your own risk.';
    assert.equal(await page.getByRole('button', {name:warningText,exact:true}).count(), 0);
    const hiddenForAnonymous = ['Voice Chat', 'Pinned Messages', 'Channel Users'];
    for (const label of hiddenForAnonymous) assert.equal(await page.getByRole('tab', {name:label,exact:true}).count(), 1);
    await page.getByRole('button',{name:/Create (uncategorized message board|message board in)/}).first().click();
    await page.locator('#create-channel-name').fill('Anon Vent');
    await page.locator('#create-channel-anonymous').click();
    await page.getByRole('button',{name:'Create message board',exact:true}).click();
    await page.getByRole('heading',{name:'Create a message board',exact:true}).waitFor({state:'hidden'});
    await channels.filter({hasText:'Anon Vent'}).locator('.anonymous-tag').waitFor();
    await channels.filter({hasText:'Anon Vent'}).click();
    await page.locator('anonymous-messages').waitFor();
    await page.locator('anonymous-messages .send-message-area').waitFor();
    const warning = page.getByRole('button', {name:warningText,exact:true});
    await warning.waitFor();
    assert.equal(await page.locator('channel-header .anonymous-tag').count(), 1);
    const badgeColors = () => page.locator('.anonymous-tag').evaluateAll(tags => tags.map(tag => {
      const style = getComputedStyle(tag);
      return {color: style.color, background: style.backgroundColor, border: style.borderColor};
    }));
    const purpleBadges = await badgeColors();
    assert.ok(purpleBadges.length >= 2);
    assert.ok(purpleBadges.every(badge => badge.color === 'rgb(147, 51, 234)'));
    await page.evaluate(() => document.documentElement.style.setProperty('--primary', '#00cc55'));
    assert.deepEqual(await badgeColors(), purpleBadges, 'ANON stays purple when the theme accent changes');
    await page.evaluate(() => document.documentElement.style.removeProperty('--primary'));
    await warning.hover();
    await page.getByRole('tooltip').filter({hasText:warningText}).waitFor();
    await page.mouse.move(0, 0);

    for (const label of hiddenForAnonymous) assert.equal(await page.getByRole('tab', {name:label,exact:true}).count(), 0, label + ' must be hidden on anonymous boards');
    assert.equal(await page.locator('anonymous-messages message-composer').count(), 1,
      'Anonymous channels must use the same MessageComposer as named channels');
    await composer.getByRole('textbox', {name:'New message text',exact:true}).waitFor();
    assert.deepEqual(await measure(), namedLayout);
    await composer.getByRole('button', {name:'Insert emoji',exact:true}).waitFor();
    await composer.getByRole('button', {name:'Show formatting toolbar',exact:true}).click();
    await composer.getByRole('toolbar', {name:'Format selected text'}).waitFor();
    await composer.getByRole('button', {name:'Hide formatting toolbar',exact:true}).click();
    const editor = composer.getByRole('textbox', {name:'New message text',exact:true});
    await editor.fill('Anonymous draft');
    await editor.press('Shift+Enter');
    await editor.press('x');
    assert.match(await editor.innerText(), /Anonymous draft\nx/);
    const sendButton = composer.getByRole('button',{name:'Send message',exact:true});
    await page.waitForFunction(() => !document.querySelector('anonymous-messages [aria-label="Send message"]')?.disabled);
    const sentAfter = Date.now();
    await sendButton.click();
    await page.locator('anonymous-messages .post-text').filter({hasText:'Anonymous draft'}).waitFor();
    await page.waitForFunction(() => !document.querySelector('anonymous-messages .anonymous-posts')?.textContent.includes('Awaiting delivery'));
    assert.equal((await editor.innerText()).trim(), '');
    const ownRow = page.locator('anonymous-messages .anonymous-posts [messageRow]').first();
    await ownRow.locator('.content-top-row user-display').waitFor();
    const sentAt = Date.parse(await ownRow.locator('time').getAttribute('datetime'));
    assert.ok(sentAt >= sentAfter && sentAt <= Date.now(), 'Message must show its actual sender send time');
    await page.reload();
    await ownRow.locator('time').waitFor();
    assert.equal(Date.parse(await ownRow.locator('time').getAttribute('datetime')), sentAt, 'Send time must survive reopening the board');
    assert.match(await ownRow.locator('.content-top-row').innerText(), /BrowserAcceptance/);
    assert.equal(await ownRow.locator('.user-pfp user-display').count(), 1);
    assert.equal(await ownRow.locator('.message-self-label').count(), 0);
    assert.equal(await ownRow.locator('.message-identity-label').count(), 0);
    assert.equal(await ownRow.locator('.user-pfp').evaluate(el => el.getBoundingClientRect().width), 40);

    await mkdir('test-results',{recursive:true});
    const firstPost = page.locator('anonymous-messages .anonymous-posts > li').first();
    await firstPost.hover();
    const actions = firstPost.locator('message-actions');
    await actions.getByRole('button', {name:'Reply',exact:true}).waitFor();
    const actionsBox = await actions.boundingBox();
    const viewportBox = await page.locator('anonymous-messages .channel-message-area').boundingBox();
    assert.ok(actionsBox.y >= viewportBox.y, 'First message actions must stay below the viewport top');
    await actions.getByRole('button', {name:'Reply',exact:true}).click();
    await composer.locator('.reply-to-area').waitFor();
    await page.screenshot({path:'test-results/anonymous-composer.png'});
    await channels.filter({hasText:generalName.trim()}).first().click();
    await page.locator('channel-messages-tab message-composer').waitFor();
    assert.equal(await page.getByRole('button', {name:warningText,exact:true}).count(), 0);
    assert.deepEqual(await measure(), namedLayout);
    for (const label of hiddenForAnonymous) assert.equal(await page.getByRole('tab', {name:label,exact:true}).count(), 1);
    await page.getByRole('tab', {name:'Pinned Messages',exact:true}).click();
    await channels.filter({hasText:'Anon Vent'}).click();
    await page.locator('anonymous-messages message-composer').getByRole('textbox', {name:'New message text',exact:true}).waitFor();
    assert.equal(await page.getByRole('tab', {name:'Channel Messages',exact:true}).getAttribute('aria-selected'), 'true');
    await page.getByRole('tab', {name:'Channel Settings',exact:true}).click();
    const settings = page.locator('channel-settings-tab');
    await settings.locator('.advanced-settings summary').click();
    await settings.getByRole('status', {name:'Anonymous posting enabled',exact:true}).waitFor();
    assert.equal(await settings.locator('#channel-settings-calling').count(), 0);
    assert.equal(await settings.getByText('New messages use anonymous posting.', {exact:true}).count(), 0);
    assert.equal(await settings.getByText('Anonymous posting needs at least three eligible writers.', {exact:false}).count(), 0);
    await settings.locator('.anonymous-setting').screenshot({path:'test-results/anonymous-enabled-setting.png'});
    await channels.filter({hasText:generalName.trim()}).first().click();
    await page.getByRole('tab', {name:'Channel Settings',exact:true}).click();
    await settings.locator('#channel-settings-calling').waitFor();
    assert.equal(await settings.getByRole('status', {name:'Anonymous posting enabled',exact:true}).count(), 0);
    assert.deepEqual(failures,[]);
  } catch(error) {
    t.diagnostic(String(error));
    await mkdir('test-results',{recursive:true});
    await page.screenshot({path:'test-results/anonymous-composer-failure.png'});
    throw error;
  }
});
