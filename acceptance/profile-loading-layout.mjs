import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('own profile shows shared skeletons while loading at desktop and phone widths', {timeout:60000}, async t=>{
  const root=await testDirectory(t,'profile-loading-'), service='pulchra-account-acceptance-'+randomUUID();
  let host, bridge, browser, release;
  onCleanup(t,async attempt=>{
    release?.();
    await attempt(()=>browser?.close()); await attempt(()=>bridge?.stop());
    if(bridge){bridge.server.closeAllConnections();if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));}
    await attempt(()=>host?.stop());await attempt(()=>cleanupCredentials(service));
  });
  host=await startAccountHost({consent:true},{dataRoot:path.join(root,'account'),credentialService:service,listenerPort:58952,signal:t.signal});
  await host.request('account.enroll',{username:'SkeletonTest',passphrase:'Acceptance!7'+randomUUID(),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'Skeleton acceptance'});await host.request('network.start');
  bridge=createBridge({origin:null,frontendRoot:path.resolve('.package-work/ui/browser'),launch:async()=>host,signal:t.signal});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const gate=new Promise(resolve=>release=resolve);
  await page.route('**/api/invoke',async route=>{
    const request=route.request().postDataJSON();
    if(request.command==='social.request' && request.request?.method==='GET' && request.request?.path==='/users/me') await gate;
    await route.continue();
  });
  await page.goto(`http://127.0.0.1:${bridge.server.address().port}/profile?tab=posts`);
  await page.locator('own-profile profile-skeleton .posts').waitFor();
  assert.ok(await page.locator('own-profile app-skeleton[data-slot=skeleton]').count()>15);
  await page.screenshot({path:'test-results/profile-skeleton-desktop.png'});
  const desktop=await page.locator('.skeleton-panel').boundingBox();assert.ok(desktop.x>100 && desktop.width<1100);
  const tile=await page.locator('.posts app-skeleton').first().boundingBox();assert.ok(Math.abs(tile.height/tile.width-4/3)<.01);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'test-results/profile-skeleton-phone.png'});
  const phone=await page.locator('.skeleton-panel').boundingBox();assert.ok(phone.width>=388 && phone.width<=390);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  release();
  await page.waitForURL('**/a/u/**?tab=posts');
  await page.getByRole('button',{name:'Create a new post',exact:true}).waitFor();
  await page.locator('profile-skeleton').waitFor({state:'hidden'});
});
