// Run against the frontend development server on port 4201; its proxy uses port 4318.
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {writeFile,readFile} from 'node:fs/promises';
import {startAccountHost} from '@pulchra/standard-library';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('community avatar crop selection, cancellation and stored size', {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t, 'creation-transition-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  let host;
  const bridge=createBridge({launch:async (...args) => host=await startAccountHost(...args),origin:'http://127.0.0.1:4201',binary:process.env.PULCHRA_TEST_HOST,dataRoot,credentialService,listenerPort:58800,signal:t.signal,
    log:(line,meta) => {if (meta?.stream === 'stderr') t.diagnostic(line);}});
  let browser, page;
  onCleanup(t, async attempt => {
    await attempt(() => page?.unrouteAll({behavior:'ignoreErrors'}));
    await attempt(() => browser?.close()); await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  // Use the development proxy directly so native session events stay streamed.
  await new Promise((resolve,reject) => {
    bridge.server.once('error',reject);
    bridge.server.listen(4318,'127.0.0.1',resolve);
  });
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  page=await browser.newPage();
  page.setDefaultTimeout(15000);
  await page.goto('http://127.0.0.1:4201');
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
  await page.getByLabel('Community name',{exact:true}).fill('Crop acceptance');
  const originalPath=process.env.AVATAR_TEST_IMAGE;
  const fixture=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=128;canvas.height=256;
    const ctx=canvas.getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,128,128);
    ctx.fillStyle='blue';ctx.fillRect(0,128,128,128);
    ctx.fillStyle='lime';ctx.fillRect(0,0,64,64);return canvas.toDataURL();
  });
  const original=originalPath ? await readFile(originalPath) : Buffer.from(fixture.split(',')[1],'base64');
  const input=originalPath ?? {name:'portrait.png',mimeType:'image/png',buffer:original};
  const pick=async path=>{
    const chooser=page.waitForEvent('filechooser');
    await page.locator('.image-option').first().getByRole('button').first().click();
    await (await chooser).setFiles(path);
  };
  await pick(input);
  await page.getByRole('heading',{name:'Crop community picture'}).waitFor();
  const originalCropWidth=await page.locator('.crop-window').evaluate(element=>element.offsetWidth);
  const preview=await page.locator('.crop-window').boundingBox();
  await page.mouse.move(preview.x+preview.width/2,preview.y+preview.height/2);
  await page.mouse.down();
  assert(Math.abs(preview.width-preview.height)<1, 'Crop frame must be square');
  await page.mouse.move(preview.x+preview.width/2,preview.y+preview.height/2+20);
  await page.mouse.up();
  assert((await page.locator('.crop-window').boundingBox()).y>preview.y,'Dragging must change crop position');
  for(let i=0;i<4;i++) await page.getByRole('button',{name:'Zoom in',exact:true}).click();
  await page.locator('.zoom-controls output').filter({hasText:'200%'}).waitFor();
  const zoomed=await page.locator('.crop-window').boundingBox();
  assert(Math.abs(await page.locator('.crop-window').evaluate(element=>element.offsetWidth)-originalCropWidth/2)<=1,'200% zoom must halve the selected area width');
  assert(Math.abs(zoomed.width-zoomed.height)<1,'Zoomed crop must remain square');
  await page.getByRole('button',{name:'Zoom out',exact:true}).click();
  await page.locator('.zoom-controls output').filter({hasText:'175%'}).waitFor();
  assert((await page.locator('.crop-window').boundingBox()).width>zoomed.width);
  await page.getByRole('button',{name:'Zoom in',exact:true}).click();
  const imageBox=await page.locator('.crop-preview').boundingBox();
  await page.mouse.move(imageBox.x+imageBox.width/2,imageBox.y+10);
  await page.mouse.wheel(0,100);
  await page.locator('.zoom-controls output').filter({hasText:'175%'}).waitFor();
  await page.mouse.wheel(0,-100);
  await page.locator('.zoom-controls output').filter({hasText:'200%'}).waitFor();
  const controls=await page.locator('.zoom-controls').boundingBox();
  assert(controls.y>=imageBox.y && controls.y+controls.height<=imageBox.y+imageBox.height,'Zoom controls must overlay image');
  assert.notEqual(await page.locator('.crop-window').evaluate(el=>getComputedStyle(el).borderRadius),'0px');
  assert.match(await page.locator('.crop-background').evaluate(el=>getComputedStyle(el).filter),/blur/);
  await page.getByRole('group',{name:'Square crop position'}).press('Home');
  await page.screenshot({path:'test-results/avatar-crop-dialog.png'});
  await page.getByRole('button',{name:'Use picture',exact:true}).click();
  const avatar=page.locator('.image-option community-avatar img');
  await avatar.waitFor();
  const selected=await avatar.getAttribute('src');
  assert.deepEqual(await avatar.evaluate(img=>[img.naturalWidth,img.naturalHeight]),[128,128]);
  if (!originalPath) {
    assert.deepEqual(await avatar.evaluate(img=>{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=128;
      const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
      return [...ctx.getImageData(64,64,1,1).data];
    }),[0,255,0,255],'Zoomed top-left crop must contain the green quarter');
  }
  await pick(input);
  await page.getByRole('heading',{name:'Crop community picture'}).waitFor();
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await avatar.getAttribute('src'),selected,'Cancel must retain prior picture');
  // Square images can also be zoomed; accepting the default preserves the selection.
  const square=Buffer.from(selected.split(',')[1],'base64');
  await pick({name:'square.png',mimeType:'image/png',buffer:square});
  await page.getByRole('heading',{name:'Crop community picture'}).waitFor();
  await page.getByRole('button',{name:'Use picture',exact:true}).click();
  await page.locator('.image-option').first().getByRole('button',{name:'Change',exact:true}).waitFor();
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.waitForURL('**/message-boards',{timeout:30000});
  const session=await host.connectCommunity();
  const asset=await session.client.asset.get({kind:'read',asset:{kind:'community_icon'}});
  const stored=Buffer.from(asset.content_base64,'base64');
  await writeFile('test-results/community-avatar-cropped-upload.webp',stored);
  const dimensions=await page.evaluate(async base64=>{
    const image=new Image();image.src='data:image/webp;base64,'+base64;await image.decode();
    return [image.naturalWidth,image.naturalHeight];
  },asset.content_base64);
  assert.deepEqual(dimensions,[128,128]);
  t.diagnostic(JSON.stringify({original_bytes:original.length,stored_bytes:stored.length,dimensions,media_type:asset.media_type}));
});
