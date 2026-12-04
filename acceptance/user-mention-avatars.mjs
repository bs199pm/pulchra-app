import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
// Run while the Angular browser server is available at http://127.0.0.1:4200.
import assert from 'node:assert/strict';
import {createServer, request} from 'node:http';
import {mkdir} from 'node:fs/promises';

import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

for (const photo of [false, true]) test(`user mention ${photo ? 'photos' : 'initials'} in picker, composer and sent messages`, {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t, 'browser-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({dataRoot,credentialService,listenerPort:58806,signal:t.signal});
  const proxy = createServer((req, res) => {
    const upstream = request({hostname: '127.0.0.1', port: req.url.startsWith('/api/') ? bridge.server.address().port : 4200,
      path: req.url, method: req.method,
      headers: {...req.headers, host: '127.0.0.1:4200', origin: 'http://127.0.0.1:4200'}}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('error', () => res.destroy()); res.on('close', () => upstream.destroy()); req.pipe(upstream);
  });
  let browser;
  onCleanup(t, async attempt => {
    await attempt(() => proxy.closeAllConnections());
    if (proxy.listening) await attempt(() => new Promise(resolve => proxy.close(resolve)));
    await attempt(() => browser?.close()); await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  page.setDefaultTimeout(15000);
  const failures=[];
  const assertStableHover = async (mention, context) => {
    await mention.hover();
    await page.waitForTimeout(200);
    const samples = await mention.evaluate(async element => {
      const selector = element.classList.contains('editor-mention') ? '.editor-mention' : '.markdown-mention[data-user-id]';
      const box = element.getBoundingClientRect();
      const colors = new Set();
      let replacements = 0;
      const end = performance.now() + 5000;
      while (performance.now() < end) {
        const current = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest(selector);
        if (current !== element) replacements++;
        colors.add(current ? getComputedStyle(current).backgroundColor : 'missing');
        await new Promise(requestAnimationFrame);
      }
      return {colors: [...colors], replacements};
    });
    t.diagnostic(`${context} hover: ${JSON.stringify(samples)}`);
    assert.deepEqual(samples.colors, ['rgba(160, 160, 160, 0.24)'], `${context} hover color must remain bright and stable`);
  };
  const assertAvatarAlignment = async (avatar, context) => {
    const position = await avatar.evaluate(element => {
      const picture = element.querySelector('.pfp').getBoundingClientRect();
      const mention = element.parentElement;
      const text = document.createRange();
      text.selectNodeContents(mention.lastChild);
      const label = text.getBoundingClientRect();
      return {offset:picture.top + picture.height / 2 - label.top - label.height / 2,
        pictureHeight:picture.height, labelHeight:label.height};
    });
    assert.ok(Math.abs(position.offset) <= 2, `${context} avatar is vertically displaced: ${JSON.stringify(position)}`);
    t.diagnostic(`${context} avatar center offset: ${position.offset}px`);
  };
  page.on('pageerror',error=>failures.push(error.message));
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${proxy.address().port}`;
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
    await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
    const editor=page.getByRole('textbox',{name:'New message text',exact:true});
    await editor.fill('@Browser');
    const userOption = page.getByRole('option',{name:'@BrowserAcceptance',exact:true});
    await userOption.locator('.avatar-initials').waitFor();
    assert.equal(await userOption.locator('.pfp').evaluate(node => node.getBoundingClientRect().width),24);
    assert.equal(await userOption.locator('.markdown-mention').count(),0);
    await userOption.click();
    await editor.locator('.inline-user-mention-avatar .avatar-initials').waitFor();
    await assertAvatarAlignment(editor.locator('.inline-user-mention-avatar'), 'Composer initials');
    await editor.fill('');
    if (photo) {
      await page.goto(origin + '/a/u/settings');
      await page.getByLabel('Choose profile picture',{exact:true}).setInputFiles('acceptance/fixtures/emoji.png');
      await page.getByRole('button', {name: 'Use picture', exact: true}).click();
      await page.getByAltText('Selected profile picture',{exact:true}).waitFor();
      const savedAvatar = page.waitForResponse(response => response.url().endsWith('/api/invoke') &&
        response.request().postDataJSON()?.request?.method === 'PATCH' && response.request().postDataJSON()?.request?.path === '/users/me');
      await page.getByRole('button',{name:'Save changes',exact:true}).click();
      assert.equal((await (await savedAvatar).json()).value.status,200);
      await page.goto(origin + '/message-boards');
    }
    await editor.fill('Hello @Browser');
    await userOption.locator(photo ? 'img' : '.avatar-initials').waitFor();
    assert.equal(await userOption.locator('.pfp').evaluate(node => node.getBoundingClientRect().width),24);
    await userOption.click();
    await editor.locator(`.inline-user-mention-avatar ${photo ? 'img' : '.avatar-initials'}`).waitFor();
    await assertAvatarAlignment(editor.locator('.inline-user-mention-avatar'), 'Composer');
    assert.equal(await editor.locator('.editor-mention').evaluate(node => node.lastChild.textContent), username);
    assert.equal((await editor.locator('.editor-mention').innerText()).includes('@'), false);
    await assertStableHover(editor.locator('.editor-mention'), 'Composer');
    const avatarNode = await editor.locator('.inline-user-mention-avatar').elementHandle();
    await editor.press('End');
    await editor.pressSequentially('!');
    assert.equal(await avatarNode.evaluate(node => node.isConnected),true);
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    await page.locator(`user-message .markdown-mention[data-user-id] .inline-user-mention-avatar ${photo ? 'img' : '.avatar-initials'}`).waitFor();
    await page.reload();
    const sentAvatar = page.locator('user-message .markdown-mention[data-user-id] .inline-user-mention-avatar');
    await sentAvatar.locator(photo ? 'img' : '.avatar-initials').waitFor();
    await assertAvatarAlignment(sentAvatar, 'Sent message');
    const sentMention = page.locator('user-message .markdown-mention[data-user-id]');
    assert.equal(await sentMention.evaluate(node => node.lastChild.textContent), username);
    assert.equal((await sentMention.innerText()).includes('@'), false);
    await assertStableHover(sentMention, 'Sent message');
    assert.equal(await sentAvatar.locator('.pfp').evaluate(node => node.getBoundingClientRect().width),14);
    await mkdir('test-results', {recursive:true});
    await page.screenshot({path:`test-results/user-mention-${photo ? 'photo' : 'initials'}.png`});
    assert.deepEqual(failures,[]);
    t.diagnostic(`Verified original user picker layout, aligned 14px draft and sent ${photo ? 'photos' : 'initials'}, retained avatar while typing, and persistence after reload.`);
  } catch(error) {
    await mkdir('test-results', {recursive:true});
    await page.screenshot({path:'test-results/user-mention-avatar-failure.png'});
    console.log('Browser errors:', failures);
    console.log('Visible UI at failure:',(await page.locator('body').innerText()).slice(0,4500));
    throw error;
  }
});
