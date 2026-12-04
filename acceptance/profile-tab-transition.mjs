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

test('Profile tabs slide in opposite directions and respect reduced motion', {timeout:120000}, async t => {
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
 host = await startAccountHost({consent:true},{dataRoot:path.join(root,'account'),credentialService:service,listenerPort:58949,signal:t.signal});
 await host.request('account.enroll',{username:'ComposerTest',passphrase:'Acceptance!7'+randomUUID(),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
 await host.request('community.create',{display_name:'Composer acceptance'});
 await host.request('network.start');
 bridge = createBridge({origin:null,frontendRoot:path.resolve('.package-work/ui/browser'),launch:async()=>host,signal:t.signal});
 await new Promise(r=>bridge.server.listen(0,'127.0.0.1',r));
 browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const page = await browser.newPage({viewport:{width:1280,height:800}});
 page.setDefaultTimeout(15000);
 await page.goto(`http://127.0.0.1:${bridge.server.address().port}/profile`);
 await page.getByRole('tab',{name:'Posts',exact:true}).waitFor();
 const underlineOffsets = await page.locator('.profile-tabs-list [role=tab]').evaluateAll(tabs =>
  tabs.map(tab => getComputedStyle(tab, '::after').bottom));
 assert.equal(underlineOffsets[0], underlineOffsets[1], 'Both underlines stay on the separator during the active/inactive fade');
 const posts=page.locator('.posts-tab-panel');
 const chat=page.locator('.chat-tab-panel');
 assert.equal(await posts.evaluate(el=>el.getAnimations().length),0);
 async function switchTo(name,panel,sign) {
  await page.getByRole('tab',{name,exact:true}).click();
  const frames=await panel.evaluate(el=>{
   const animation=el.getAnimations().find(a=>a.animationName?.includes('profile-tab-slide'));
   if(!animation) return null;
   animation.pause(); animation.currentTime=0;
   return {x:new DOMMatrix(getComputedStyle(el).transform).m41, duration:animation.effect.getTiming().duration};
  });
  assert.ok(frames,'Tab slide is running');
  assert.equal(Math.sign(frames.x),sign);
  assert.equal(frames.duration,220);
  await panel.evaluate(el=>el.getAnimations().forEach(a=>a.finish()));
  assert.equal(await panel.evaluate(el=>getComputedStyle(el).transform),'none');
 }
 await switchTo('Chat',chat,-1);
 await switchTo('Posts',posts,1);
 await switchTo('Chat',chat,-1);
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.getByRole('tab',{name:'Posts',exact:true}).click();
 assert.equal(await posts.evaluate(el=>el.getAnimations().length),0);
 assert.equal(await chat.getAttribute('hidden'),'');
});
