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

test('role mentions through the production composer and bridge', {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t, 'browser-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({dataRoot,credentialService,listenerPort:58804,signal:t.signal});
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
    await page.locator('#role-name').fill('Test Role');
    await page.locator('#role-color').fill('#ffae00');
    await page.locator('#role-icon').setInputFiles('acceptance/fixtures/emoji.png');
    await page.getByAltText('Role icon preview').waitFor();
    await page.getByRole('button',{name:'Create role',exact:true}).click();
    await page.waitForURL('**/roles');
    await page.getByRole('button',{name:'Edit Test Role',exact:true}).waitFor();
    await page.getByRole('link',{name:'Back to channels',exact:true}).click();
    await page.reload();
    const editor=page.getByRole('textbox',{name:'New message text',exact:true});
    // Observe every rendered transition during several background polling cycles,
    // rather than only checking the label at the moment a request has completed.
    const assertStable = async (selector, expected) => {
      const changes = await page.evaluate(({selector,expected}) => new Promise(resolve => {
        const failures=[];
        const check=()=> {
          const actual=[...document.querySelectorAll(selector)].map(node=>node.textContent.trim());
          if(JSON.stringify(actual)!==JSON.stringify(expected)) failures.push(actual);
        };
        const observer=new MutationObserver(check);
        observer.observe(document.body,{subtree:true,childList:true,characterData:true});
        check();
        setTimeout(()=>{observer.disconnect();resolve(failures.slice(0,5));},4000);
      }),{selector,expected});
      assert.deepEqual(changes,[],`${selector} must stay stable without typing`);
    };
    await editor.fill('@');
    await page.getByRole('option',{name:'@Test Role',exact:true}).waitFor();
    const options='.mention-suggestions [role="option"]';
    await assertStable(options,await page.locator(options).allTextContents().then(rows=>rows.map(text=>text.trim())));
    const users=page.getByRole('group',{name:'Users',exact:true});
    const roles=page.getByRole('group',{name:'Roles',exact:true});
    assert.ok(await users.getByRole('option').count()>0);
    assert.equal(await roles.getByRole('option').count(),3);
    assert.equal(await roles.getByRole('option',{name:'@Test Role',exact:true}).count(),1);
    assert.equal(await users.getByRole('option',{name:'@Test Role',exact:true}).count(),0);
    const customRole = roles.getByRole('option',{name:'@Test Role',exact:true});
    const pickerPalette = await customRole.locator('.mention-role-badge').evaluate(badge => ({
      color: getComputedStyle(badge).color, background: getComputedStyle(badge).backgroundColor,
    }));
    assert.equal(pickerPalette.color, 'rgb(255, 174, 0)');
    assert.notEqual(pickerPalette.background, 'rgba(0, 0, 0, 0)');
    assert.equal((await customRole.innerText()).replace(/\s+/g,' ').trim(),'@ Test Role');
    assert.equal(await customRole.locator('google-icon').count(),0);
    assert.equal(await customRole.locator('img').evaluate(image => image.complete && image.naturalWidth === 32),true);
    const ownerRole = roles.getByRole('option',{name:'@owner',exact:true});
    assert.equal((await ownerRole.innerText()).replace(/\s+/g,' ').trim(),'@ owner');
    assert.equal(await ownerRole.locator('img, google-icon').count(),0);
    await mkdir('test-results',{recursive:true});
    await page.screenshot({path:'test-results/role-mention-sections.png'});
    for (const [query, name] of [['Test', 'Test Role'], ['owner', 'owner'], ['everyone', 'everyone']]) {
      await editor.fill(`Hi @${query}`);
      await page.getByRole('option',{name:`@${name}`,exact:true}).waitFor({timeout:5000});
      await page.keyboard.press('Enter');
      await editor.locator('.editor-mention').waitFor();
      assert.equal(await editor.locator('.editor-mention').innerText(),`@${name}`);
      if (name === 'Test Role') {
        const icon = editor.locator('.editor-mention .editor-role-icon');
        assert.equal(await icon.evaluate(image => image.complete && image.naturalWidth === 32), true);
        assert.equal(await icon.evaluate(image => image.getBoundingClientRect().width), 14);
        assert.equal(await editor.locator('.editor-mention').evaluate(chip => getComputedStyle(chip).color), 'rgb(255, 174, 0)');
        await page.waitForFunction(background => {
          const chip = document.querySelector('[aria-label="New message text"] .editor-mention');
          return chip && getComputedStyle(chip).backgroundColor === background;
        }, pickerPalette.background);
      }
      await assertStable('[aria-label="New message text"] .editor-mention',[`@${name}`]);
      await page.getByRole('button',{name:'Send message',exact:true}).click();
      await page.waitForFunction(() => document.querySelector('[aria-label="New message text"]')?.textContent === '');
      await page.locator('user-message .markdown-role-mention').filter({hasText:`@${name}`}).waitFor();
    }
    const sent=page.locator('user-message .markdown-role-mention');
    assert.equal(await sent.count(),3);
    await assertStable('user-message .markdown-role-mention',await sent.allTextContents().then(rows=>rows.map(text=>text.trim())));
    for (const mention of await sent.all()) assert.match(await mention.getAttribute('data-role-id'),/^[0-9a-f]{64}$/);
    await page.reload();
    for (const name of ['Test Role','owner','everyone']) await sent.filter({hasText:`@${name}`}).waitFor();
    const sentRole = sent.filter({hasText:'@Test Role'});
    assert.equal(await sentRole.locator('img').evaluate(image => image.complete && image.naturalWidth === 32), true);
    assert.equal(await sentRole.locator('img').evaluate(image => image.getBoundingClientRect().width), 14);
    assert.deepEqual(await sentRole.evaluate(chip => ({color: getComputedStyle(chip).color, background: getComputedStyle(chip).backgroundColor})), pickerPalette);
    await editor.fill('@member');
    assert.equal(await page.getByRole('option',{name:'@member',exact:true}).count(),0);
    await editor.fill('');
    await page.getByRole('tab',{name:'Channel Settings',exact:true}).click();
    const settings = page.locator('channel-settings-tab');
    const chooser = page.waitForEvent('filechooser');
    await settings.getByRole('button',{name:'Upload image',exact:true}).click();
    await (await chooser).setFiles('acceptance/fixtures/emoji.png');
    await settings.locator('.channel-icon-preview img').waitFor();
    await page.locator('#channel-settings-mention-color').fill('#ffae00');
    await settings.getByRole('button',{name:'Save changes',exact:true}).click();
    await settings.getByRole('button',{name:'Save changes',exact:true}).waitFor({state:'visible'});
    await page.getByRole('tab',{name:'Channel Messages',exact:true}).click();
    await editor.fill('Visit #gen');
    const channelOption = page.getByRole('option',{name:'#general',exact:true});
    await channelOption.locator('media-display img').waitFor();
    await channelOption.click();
    const channelChip = editor.locator('.editor-mention');
    await channelChip.locator('media-display img').waitFor();
    assert.equal(await channelChip.textContent(), '#general');
    const inputIcon = await channelChip.locator('media-display').elementHandle();
    await editor.press('End');
    await editor.pressSequentially('!');
    assert.equal(await inputIcon.evaluate(node => node.isConnected), true, 'typing retains the loaded channel icon');
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    await page.locator('user-message .markdown-channel-mention media-display img').waitFor();
    await page.reload();
    const sentChannel = page.locator('user-message .markdown-channel-mention').filter({hasText:'#general'});
    await sentChannel.locator('media-display img').waitFor();
    assert.equal(await sentChannel.locator('media-display').evaluate(node => node.getBoundingClientRect().width),14);
    assert.equal(await sentChannel.evaluate(node => getComputedStyle(node).color),'rgb(255, 174, 0)');
    assert.deepEqual(failures,[]);
    t.diagnostic('Owner mentioned a default custom role, owner and everyone, sent all three and verified labels after reload; no nonexistent member role was invented.');
  } catch(error) {
    console.log('Browser errors:', failures);
    console.log('Visible UI at failure:',(await page.locator('body').innerText()).slice(0,4500));
    throw error;
  }
});
