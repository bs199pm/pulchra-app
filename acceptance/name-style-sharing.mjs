import {encodeNameStyleCode,decodeNameStyleCode} from '../src/core/utils/name-style-code.ts';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';

test('name styles copy, import, validate and persist without changing identity', {timeout:120000}, async t=>{
  const origin=`http://127.0.0.1:${process.env.PULCHRA_UI_PORT ?? 4200}`;
  const dataRoot=await testDirectory(t,'forward-picker-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin,dataRoot,credentialService,binary:process.env.PULCHRA_TEST_HOST,listenerPort:58994,signal:t.signal});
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
  await browser.contexts()[0].grantPermissions(['clipboard-read','clipboard-write']);
  await page.goto(origin+'/a/u/settings?tab=name-style');
  const copy=page.getByRole('button',{name:'Copy style',exact:true});
  await copy.waitFor();
  const preview=page.locator('.name-style-preview .name-style-preview__fill');
  const ownName=await preview.innerText();
  const readCopy=async()=>{
    await copy.click();
    await page.getByText('Style copied.',{exact:true}).waitFor();
    return page.evaluate(()=>navigator.clipboard.readText());
  };
  const externalFontRequests=[];
  page.on('request', request=>{ if (/fonts\.(googleapis|gstatic)\.com/.test(request.url())) externalFontRequests.push(request.url()); });
  for (const [id, label, family] of [
    ['permanent-marker','Scribble','Pulchra Permanent Marker'],
    ['unifrakturcook','Gothic','Pulchra UnifrakturCook'],
    ['press-start-2p','Arcade','Pulchra Press Start 2P'],
  ]) {
    await page.locator('.name-font-tile').getByText(label,{exact:true}).click();
    assert.equal(await page.getByRole('radio',{name:label,exact:true}).isChecked(),true);
    assert.ok((await preview.evaluate(el=>getComputedStyle(el).fontFamily)).includes(family));
    assert.ok(await page.evaluate(async family=>{
      const loaded=await document.fonts.load(`24px "${family}"`, 'Alice');
      return loaded.length > 0 && loaded.every(font=>font.status==='loaded');
    },family),'Self-hosted font actually loads');
    assert.equal((await decodeNameStyleCode(await readCopy())).font,id);
    await page.getByRole('button',{name:'Save changes',exact:true}).click();
    await page.getByText('Settings saved',{exact:true}).waitFor();
    await page.reload();
    await copy.waitFor();
    assert.equal((await decodeNameStyleCode(await readCopy())).font,id,'Font survives host persistence');
    await page.screenshot({path:`test-results/name-font-${id}.png`});
  }
  assert.deepEqual(externalFontRequests,[]);
  await page.locator('.name-font-tile').getByText('Default',{exact:true}).click();
  const defaultCode=await readCopy();
  assert.equal(await copy.evaluate(el=>el.classList.contains('copied')),true);
  const previewBox = await page.locator('.name-style-preview').boundingBox();
  await page.waitForFunction(()=>!document.querySelector('[aria-label="Copy style"]').classList.contains('copied'));
  assert.deepEqual(await page.locator('.name-style-preview').boundingBox(),previewBox,'Copy feedback does not move the preview');
  assert.equal(await decodeNameStyleCode(defaultCode),null);
  const layer={type:'linear',angle:120,repeating:false,size:0,x:0,y:0,animationSpeed:4,blendMode:'normal',stops:[{color:'#eeaeca',position:0},{color:'#94bbe9',position:100}]};
  const style={font:'press-start-2p',effect:'gradient',type:'horizontal',layers:[layer,{...layer,type:'radial',animationSpeed:0,blendMode:'screen'}],animated:true,animationSpeed:4,colorStop1:'#eeaeca',colorStop2:'#94bbe9',glowOffsetX:-4,glowOffsetY:5,outlineOffsetX:3,outlineOffsetY:4,glowColor:'#a78bfa',glowRadius:8,glowIntensity:50,outlineColor:'#111827',outlineWidth:2,letterSpacing:1};
  const encodeStyle=encodeNameStyleCode;
  const code=await encodeStyle(style);
  const uncompressedLength=Buffer.from(JSON.stringify(style)).toString('base64').length;
  const importCode=async (value,valid=true)=>{
    const before=await preview.getAttribute('style');
    await page.getByRole('button',{name:'Import style',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Import name style',exact:true});
    await dialog.waitFor();
    assert.ok((await dialog.boundingBox()).width >= 700,'Import dialog is wider');
    assert.equal(await dialog.getByRole('button',{name:'Apply style',exact:true}).isDisabled(),true);
    await page.getByLabel('Style code',{exact:true}).fill(value);
    assert.equal(await preview.getAttribute('style'),before,'Pasting never changes the current draft');
    const apply=dialog.getByRole('button',{name:'Apply style',exact:true});
    if (valid) {
      await dialog.locator('.name-style-preview__fill').waitFor();
      assert.equal(await dialog.locator('.name-style-preview__fill').innerText(),ownName);
      await page.screenshot({path:'test-results/name-style-import-dialog.png'});
      await apply.click();
    }
  };
  await page.getByRole('button',{name:'Import style',exact:true}).click();
  await page.getByLabel('Style code',{exact:true}).fill(code);
  const importPreview=page.locator('.name-style-import-preview .name-style-preview__fill');
  await importPreview.waitFor();
  assert.notEqual(await importPreview.evaluate(el=>getComputedStyle(el).animationName),'none');
  assert.equal(await preview.evaluate(el=>getComputedStyle(el).animationName),'none');
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await readCopy(),defaultCode,'Cancel leaves the current draft intact');
  await importCode(code);
  await page.getByLabel('Style code',{exact:true}).waitFor({state:'hidden'});
  assert.equal(await preview.innerText(),ownName);
  assert.notEqual(await preview.evaluate(el=>getComputedStyle(el).animationName),'none');
  const outline=page.locator('.name-style-preview .name-style-preview__outline');
  assert.ok((await outline.getAttribute('style')).includes('translate(0.1875em, 0.25em)'));
  for (const [id,value] of [['glow-offset-x',-4],['glow-offset-y',5],['outline-offset-x',3],['outline-offset-y',4]]) {
    const slider=page.locator(`#${id} [role="slider"]`);
    assert.equal(await slider.getAttribute('aria-valuenow'),String(value));
    await slider.focus();
    await slider.press('ArrowRight');
    assert.equal((await decodeNameStyleCode(await readCopy()))[id.replace(/-([a-z])/g,(_,c)=>c.toUpperCase()).replace(/([xy])$/,c=>c.toUpperCase())],value+1);
    await slider.focus();
    await slider.press('ArrowLeft');
  }
  const copied=await readCopy();
  assert.ok(copied.length < uncompressedLength * .6,'Compressed code is substantially shorter');
  t.diagnostic(`Style code shortened from ${uncompressedLength} to ${copied.length} characters`);
  await importCode(copied);
  const box=await page.locator('.name-style-preview').boundingBox();
  assert.ok(box.width > 0);
  assert.deepEqual(await decodeNameStyleCode(copied),style);
  await importCode(await encodeStyle({...style,layers:[{...layer,animationSpeed:999}]}),false);
  await page.getByText('That style code is invalid or unsupported. Your current style has not changed.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await readCopy(),copied);
  await page.getByRole('button',{name:'Save changes',exact:true}).click();
  await page.getByText('Settings saved',{exact:true}).waitFor();
  await page.reload();
  await copy.waitFor();
  assert.equal(await readCopy(),copied);
  await importCode(defaultCode);
  assert.equal(await preview.evaluate(el=>getComputedStyle(el).animationName),'none');
  await page.reload();
  await copy.waitFor();
  assert.equal(await readCopy(),copied,'Unsaved imports do not replace the saved style');
  await page.screenshot({path:'test-results/name-style-sharing.png'});
  await page.goto(origin+'/message-boards');
  await page.getByRole('textbox',{name:'New message text',exact:true}).fill('@');
  const mentionName=page.getByRole('group',{name:'Users',exact:true}).locator('.display-name-fill').first();
  await mentionName.waitFor();
  assert.notEqual(await mentionName.evaluate(el=>getComputedStyle(el).animationName),'none','Mention picker animates the saved name style without hovering');
  assert.ok(await mentionName.evaluate(async el=>{
    const animation=el.getAnimations()[0];
    const before=animation?.currentTime;
    await new Promise(resolve=>setTimeout(resolve,100));
    return animation?.playState==='running' && animation.currentTime > before;
  }),'Mention name animation advances');
  const composer=page.getByRole('textbox',{name:'New message text',exact:true});
  await composer.fill('Animated parent');
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  const parent=page.locator('user-message').filter({hasText:'Animated parent'}).first();
  await parent.hover();
  await parent.getByRole('button',{name:'Reply',exact:true}).click();
  await composer.fill('Animated reply');
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  const reply=page.locator('user-message').filter({hasText:'Animated reply'});
  await reply.hover();
  const replyAuthor=reply.locator('.reply-user-display .display-name-fill');
  const author=reply.locator('.content-top-row .display-name-fill');
  await replyAuthor.waitFor();
  assert.notEqual(await author.evaluate(el=>getComputedStyle(el).animationName),'none');
  assert.notEqual(await replyAuthor.evaluate(el=>getComputedStyle(el).animationName),'none','Reply target animates while its message is hovered');
  await composer.hover();
  await page.waitForFunction(()=>[...document.querySelectorAll('user-message .reply-user-display .display-name-fill')].every(el=>getComputedStyle(el).animationName==='none'));
  assert.equal(await author.evaluate(el=>getComputedStyle(el).animationName),'none');
  await page.unrouteAll({behavior:'ignoreErrors'});
});
