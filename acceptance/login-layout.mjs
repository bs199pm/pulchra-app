import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {extractAll} from '@electron/asar';
import {currentBuild} from '../scripts/release-files.mjs';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('login layout stays fixed while account status and version load',{timeout:90000},async t=>{
  const root=await testDirectory(t,'login-layout-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const password=`Sidebar!7${randomUUID()}`;
  const options={dataRoot:path.join(root,'account'),credentialService,listenerPort:58988,signal:t.signal};
  let host,bridge,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>host?.stop());await attempt(()=>cleanupCredentials(credentialService));
  });
  host=await startAccountHost({consent:true},options);
  await host.request('account.enroll',{username:'LayoutAcceptance',passphrase:password,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.stop();host=undefined;
  let frontendRoot=path.resolve('.package-work/ui/browser');
  if(process.env.PULCHRA_TEST_RELEASED_UI){
    const build=await currentBuild(process.cwd());assert.ok(build);
    extractAll(path.join(build.directory,'win-unpacked/resources/app.asar'),path.join(root,'app'));
    frontendRoot=path.join(root,'app/ui');
  }
  bridge=createBridge({...options,origin:null,frontendRoot});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
    const page=await browser.newPage({viewport});page.setDefaultTimeout(15000);
    const status=Promise.withResolvers(),version=Promise.withResolvers();
    await page.route('**/api/invoke',async route=>{
      if(route.request().postDataJSON()?.command==='account.status')await status.promise;
      await route.continue();
    });
    await page.route('**/api/update-state',async route=>{await version.promise;await route.continue();});
    try {
      await page.goto(`http://127.0.0.1:${bridge.server.address().port}/login`);
      await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
      await page.evaluate(()=>document.fonts.ready);
      const bounds=()=>page.evaluate(()=>Object.fromEntries(['.account-logo','#account-title','input[autocomplete="username"]','input[autocomplete="current-password"]','button[type="submit"]','app-about-pulchra'].map(selector=>{
        const {x,y,width,height}=document.querySelector(selector).getBoundingClientRect();return [selector,{x,y,width,height}];
      })));
      const before=await bounds();
      status.resolve();
      await page.locator('.account-version').waitFor();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const checked=await bounds();
      version.resolve();
      await page.waitForFunction(()=>!document.querySelector('.account-version')?.textContent.includes('unavailable'));
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const loaded=await bounds();
      for(const [phase,actual] of [['account status',checked],['version',loaded]])for(const selector of Object.keys(before))for(const key of ['x','y','width','height']){
        assert.ok(Math.abs(actual[selector][key]-before[selector][key])<0.5,`${viewport.width}px: ${selector} ${key} shifted during ${phase}: ${before[selector][key]} -> ${actual[selector][key]}`);
      }
      t.diagnostic(`${viewport.width}px: logo, form, and About section stayed fixed through account and version loading`);
    } finally {status.resolve();version.resolve();await page.close();}
  }
});
