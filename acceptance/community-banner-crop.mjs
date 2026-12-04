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

test('community banner crop and stored 600x200 output', {timeout:90000}, async t => {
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
  const originalPath=process.env.BANNER_TEST_IMAGE;
  const fixture=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1200;
    const ctx=canvas.getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,1200,1200);
    ctx.fillStyle='lime';ctx.fillRect(0,400,1200,400);return canvas.toDataURL();
  });
  const original=originalPath ? await readFile(originalPath) : Buffer.from(fixture.split(',')[1],'base64');
  const input=originalPath ?? {name:'banner.png',mimeType:'image/png',buffer:original};
  const pick=async()=>{
    const chooser=page.waitForEvent('filechooser');
    await page.locator('.image-option').nth(1).getByRole('button').first().click();
    await (await chooser).setFiles(input);
    await page.getByRole('heading',{name:'Crop community banner'}).waitFor();
  };
  await pick();
  const crop=page.getByRole('group',{name:'Banner crop position'});
  const ratio=await crop.evaluate(el=>el.getBoundingClientRect().width/el.getBoundingClientRect().height);
  assert(Math.abs(ratio-3)<0.01);
  await page.screenshot({path:'test-results/banner-crop-dialog.png'});
  await page.getByRole('button',{name:'Use picture',exact:true}).click();
  const preview=page.locator('.image-placeholder--banner img');
  await preview.waitFor();
  const selected=await preview.getAttribute('src');
  await preview.evaluate(img=>img.decode());
  assert.deepEqual(await preview.evaluate(img=>[img.naturalWidth,img.naturalHeight]),[600,200]);
  if(!originalPath) assert.deepEqual(await preview.evaluate(img=>{
    const canvas=document.createElement('canvas');canvas.width=600;canvas.height=200;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
    return [...ctx.getImageData(300,100,1,1).data];
  }),[0,255,0,255]);
  await pick();
  await page.getByRole('button',{name:'Zoom in',exact:true}).click();
  await page.locator('.zoom-controls output').filter({hasText:'125%'}).waitFor();
  await crop.press('End');
  assert(Math.abs(await crop.evaluate(el=>el.getBoundingClientRect().width/el.getBoundingClientRect().height)-3)<0.01);
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await preview.getAttribute('src'),selected);
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.waitForURL('**/message-boards',{timeout:30000});
  const session=await host.connectCommunity();
  const asset=await session.client.asset.get({kind:'read',asset:{kind:'community_banner'}});
  const stored=Buffer.from(asset.content_base64,'base64');
  await writeFile('test-results/community-banner-cropped-upload.webp',stored);
  const dimensions=await page.evaluate(async base64=>{
    const img=new Image();img.src='data:image/webp;base64,'+base64;await img.decode();
    return [img.naturalWidth,img.naturalHeight];
  },asset.content_base64);
  assert.deepEqual(dimensions,[600,200]);
  const result={original_bytes:original.length,stored_bytes:stored.length,dimensions,media_type:asset.media_type};
  await writeFile('test-results/community-banner-measurement.json',JSON.stringify(result,null,2));
  t.diagnostic(JSON.stringify(result));
});
