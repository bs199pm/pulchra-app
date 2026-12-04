import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('Marked posts retain warnings and conceal media until explicitly revealed', {timeout:120000}, async t => {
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
 host = await startAccountHost({consent:true},{dataRoot:path.join(root,'account'),credentialService:service,listenerPort:58947,signal:t.signal});
 await host.request('account.enroll',{username:'ComposerTest',passphrase:'Acceptance!7'+randomUUID(),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
 await host.request('community.create',{display_name:'Composer acceptance'});
 await host.request('network.start');
 bridge = createBridge({origin:null,frontendRoot:path.resolve('.package-work/ui/browser'),launch:async()=>host,signal:t.signal});
 await new Promise(r=>bridge.server.listen(0,'127.0.0.1',r));
 browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const page = await browser.newPage({viewport:{width:1280,height:800}});
 page.setDefaultTimeout(15000);
 await page.goto(`http://127.0.0.1:${bridge.server.address().port}/profile`);
 try { await page.getByRole('button',{name:'Create a new post',exact:true}).click(); } catch(error) { t.diagnostic(page.url() + '\n' + await page.locator('body').innerText()); throw error; }
 const dialog = page.locator('.post-composer-dialog');
 await dialog.waitFor();

 const nsfw=dialog.getByRole('switch',{name:'NSFW',exact:true});
 const spoiler=dialog.getByRole('switch',{name:'Spoiler',exact:true});
 for (const width of [1280,390]) {
  await page.setViewportSize({width,height:800});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await page.waitForFunction(()=>document.querySelector('.post-composer-dialog').getBoundingClientRect().right<=innerWidth + 1);
  await page.screenshot({path:`test-results/post-warning-controls-${width}.png`});
  const layout=await dialog.locator('.composer-options').evaluate(el=>{
   const audience=el.querySelector('.audience-choice').getBoundingClientRect();
   const warnings=el.querySelector('.composer-warnings').getBoundingClientRect();
   return {overflow:el.scrollWidth>el.clientWidth, audienceBottom:audience.bottom, warningsBottom:warnings.bottom};
  });
  assert.equal(layout.overflow,false,'Composer options fit the viewport');
  if(width===1280) assert.ok(Math.abs(layout.audienceBottom-layout.warningsBottom)<2,'Warnings share the audience row');
 }
 await page.setViewportSize({width:1280,height:800});
 await nsfw.click();
 await spoiler.click();
 await dialog.getByRole('textbox',{name:'Description',exact:true}).fill('Hidden description');
 const bytes=await readFile('acceptance/fixtures/example.heic');
 await dialog.locator('input[type=file]').setInputFiles([{name:'WARNING.HEIC',mimeType:'image/heic',buffer:bytes}]);
 await page.waitForFunction(()=>document.querySelector('.composer-media img')?.naturalWidth>0);
 await dialog.getByRole('button',{name:'Share post',exact:true}).click();
 await dialog.waitFor({state:'hidden',timeout:60000});
 await page.locator('.post-tile').waitFor();
 assert.match(await page.locator('.post-tile').innerText(),/NSFW.*Spoiler/);
 assert.equal(await page.locator('.post-tile media-display').count(),0,'Grid does not mount concealed media');
 await page.reload();
 await page.locator('.post-tile').waitFor();
 assert.match(await page.locator('.post-tile').innerText(),/NSFW.*Spoiler/,'Warnings survive reload');
 await page.locator('.post-tile').click();
 const viewer=page.locator('.post-viewer-dialog');
 await viewer.waitFor();
 assert.equal(await viewer.locator('media-display').count(),0,'Viewer does not mount concealed media');
 assert.equal(await viewer.getByText('Hidden description',{exact:true}).count(),0,'Description is concealed too');
 await page.screenshot({path:'test-results/post-warning-hidden.png'});
 await viewer.getByRole('button',{name:'Reveal NSFW / Spoiler',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.post-viewer-dialog img')?.naturalWidth>0);
 await viewer.getByText('Hidden description',{exact:true}).waitFor();
 await page.screenshot({path:'test-results/post-warning-revealed.png'});
});
