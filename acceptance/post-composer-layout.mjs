import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('New post uses the shared composer and an edge-to-edge footer', {timeout:90000}, async t => {
 const root = await testDirectory(t,'post-composer-');
 const service = 'pulchra-account-acceptance-' + randomUUID();
 let host,bridge,browser;
 onCleanup(t,async attempt => {
  await attempt(()=>browser?.close());
  await attempt(()=>bridge?.stop());
  if(bridge) {bridge.server.closeAllConnections(); if(bridge.server.listening) await attempt(()=>new Promise(r=>bridge.server.close(r)));}
  await attempt(()=>host?.stop());
  await attempt(()=>cleanupCredentials(service));
 });
 host = await startAccountHost({consent:true},{dataRoot:path.join(root,'account'),credentialService:service,listenerPort:58946,signal:t.signal});
 await host.request('account.enroll',{username:'ComposerTest',passphrase:'Acceptance!7'+randomUUID(),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
 await host.request('community.create',{display_name:'Composer acceptance'});
 await host.request('network.start');
 bridge = createBridge({origin:null,frontendRoot:path.resolve('.package-work/ui/browser'),launch:async()=>host,signal:t.signal});
 await new Promise(r=>bridge.server.listen(0,'127.0.0.1',r));
 browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const page = await browser.newPage({viewport:{width:1280,height:800}});
 page.setDefaultTimeout(15000);
 await page.goto(`http://127.0.0.1:${bridge.server.address().port}/profile`);
 await page.addStyleTag({content:'*, *::before, *::after { transition: none !important; animation: none !important; }'});
 try { await page.getByRole('button',{name:'Create a new post',exact:true}).click(); } catch(error) { t.diagnostic(page.url() + '\n' + await page.locator('body').innerText()); throw error; }
 const dialog = page.locator('.post-composer-dialog');
 await dialog.waitFor();
 const editor = dialog.getByRole('textbox',{name:'Description',exact:true});
 await editor.fill('First line');
 await editor.press('End');
 await editor.press('Enter');
 await editor.pressSequentially('Second line');
 assert.match(await editor.innerText(),/First line\nSecond line/);
 assert.equal(await dialog.locator('textarea').count(),0);
 assert.equal(await dialog.getByRole('button',{name:'Send message',exact:true}).count(),0);
 for(const [name,width,height] of [['desktop',1280,800],['mobile',390,844]]) {
  await page.setViewportSize({width,height});
  await page.waitForFunction(()=>document.querySelector('.post-composer-dialog').getBoundingClientRect().width<=innerWidth);
  const metrics = await dialog.evaluate(d=>{
   const box=d.getBoundingClientRect(),footer=d.querySelector('.post-composer__footer').getBoundingClientRect();
   const body=d.querySelector('.post-composer__body'),media=d.querySelector('.composer-media');
   return {width:box.width,viewport:innerWidth,scrollWidth:d.scrollWidth,left:footer.left-box.left,right:box.right-footer.right,bottom:box.bottom-footer.bottom,bodyOverflow:body.scrollHeight-body.clientHeight,mediaOverflow:media.scrollHeight-media.clientHeight};
  });
  assert.ok(metrics.width<=width && metrics.scrollWidth<=width,JSON.stringify(metrics));
  assert.ok(metrics.left<=2 && metrics.right<=2 && metrics.bottom<=2,JSON.stringify(metrics));
  assert.ok(metrics.bodyOverflow<=1 && metrics.mediaOverflow<=1,JSON.stringify(metrics));
  await page.screenshot({path:`test-results/post-composer-${name}.png`});
  t.diagnostic(JSON.stringify({name,...metrics}));
 }
 await editor.fill('x'.repeat(501));
 assert.equal(await editor.getAttribute('aria-invalid'),'true');
 assert.ok(await dialog.getByRole('button',{name:'Share post',exact:true}).isDisabled());
 await editor.fill('Photo description');
 const png = Buffer.from(await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;const ctx=canvas.getContext('2d');ctx.fillStyle='#8833cc';ctx.fillRect(0,0,32,32);return canvas.toDataURL('image/png').split(',')[1];}),'base64');
 await page.setViewportSize({width:1280,height:800});
 for (const count of [7,20]) {
 await dialog.locator('input[type=file]').setInputFiles(Array.from({length:count===7?7:13},(_,i)=>({name:`photo-${i}.png`,mimeType:'image/png',buffer:png})));
 await page.waitForFunction(count=>document.querySelectorAll('.composer-media figure').length===count,count);
 for(const [name,width,height] of [['desktop',1280,800],['mobile',390,844]]) {
 await page.setViewportSize({width,height});
 await page.waitForFunction(()=>document.querySelector('.post-composer-dialog').getBoundingClientRect().width<=innerWidth);
 const overflow = await dialog.evaluate(d=>{
  const body=d.querySelector('.post-composer__body'),footer=d.querySelector('.post-composer__footer').getBoundingClientRect();
  const media=d.querySelector('.composer-media').getBoundingClientRect(),description=d.querySelector('.composer-description').getBoundingClientRect();
  const tiles=Array.from(d.querySelectorAll('.composer-media > *')).map(tile=>tile.getBoundingClientRect().bottom);
  return {mediaBottom:media.bottom,lastTileBottom:Math.max(...tiles),descriptionTop:description.top,body:body.scrollHeight>body.clientHeight,bottom:footer.bottom,height:innerHeight,dialogBottom:d.getBoundingClientRect().bottom};
 });
 assert.ok(overflow.lastTileBottom<=overflow.descriptionTop && overflow.lastTileBottom<=overflow.mediaBottom+1,JSON.stringify(overflow));
 assert.ok((count < 20 || overflow.body) && overflow.bottom<=overflow.height && Math.abs(overflow.bottom-overflow.dialogBottom)<=2,JSON.stringify(overflow));
 await page.screenshot({path:`test-results/post-composer-filled-${count}-${name}.png`});
 await dialog.locator('.post-composer__body').evaluate(body=>body.scrollTop=body.scrollHeight);
 const visibleFields=await dialog.evaluate(d=>{const description=d.querySelector('.composer-description').getBoundingClientRect(),audience=d.querySelector('.audience-choice').getBoundingClientRect(),body=d.querySelector('.post-composer__body').getBoundingClientRect(),footer=d.querySelector('.post-composer__footer').getBoundingClientRect();return description.top>=body.top && audience.bottom<=footer.top;});
 assert.ok(visibleFields,'Description and audience remain reachable above the fixed footer');
 await page.screenshot({path:`test-results/post-composer-fields-${count}-${name}.png`});
 }
 }
 await page.waitForFunction(()=>!document.querySelector('.post-composer__footer button[type=submit]').disabled,{},{timeout:60000});
 await dialog.getByRole('button',{name:'Discard draft',exact:true}).click();
});
