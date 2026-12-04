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

test('logout goes directly to sign-in without returning to the community hub',{timeout:90000},async t=>{
  const root=await testDirectory(t,'logout-navigation-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const password=`Sidebar!7${randomUUID()}`;
  const options={dataRoot:path.join(root,'account'),credentialService,listenerPort:58987,signal:t.signal};
  let host,bridge,browser,releaseFocus;
  onCleanup(t,async attempt=>{
    releaseFocus?.();
    await attempt(()=>browser?.close());await attempt(()=>bridge?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>host?.stop());await attempt(()=>cleanupCredentials(credentialService));
  });
  host=await startAccountHost({consent:true},options);
  await host.request('account.enroll',{username:'LogoutAcceptance',passphrase:password,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'Logout acceptance'});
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
  const page=await browser.newPage();page.setDefaultTimeout(15000);
  await page.goto(`http://127.0.0.1:${bridge.server.address().port}/login`);
  await page.getByLabel('Username',{exact:true}).fill('LogoutAcceptance');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Login',exact:true}).click();
  await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
  await page.getByRole('button',{name:'Open account menu',exact:true}).click();
  await page.evaluate(()=>{
    window.logoutTrace={paths:[],loginSeen:false,hubAfterLogin:false};
    for(const name of ['pushState','replaceState']){
      const original=history[name].bind(history);
      history[name]=(...args)=>{const result=original(...args);window.logoutTrace.paths.push(location.pathname);return result;};
    }
    const observe=()=>{
      const headings=[...document.querySelectorAll('h1,h2')].filter(node=>node.getClientRects().length).map(node=>node.textContent.trim());
      if(headings.includes('Sign in'))window.logoutTrace.loginSeen=true;
      if(window.logoutTrace.loginSeen && headings.includes('My Communities'))window.logoutTrace.hubAfterLogin=true;
    };
    new MutationObserver(observe).observe(document.body,{subtree:true,childList:true,attributes:true});
  });
  // A real unlocked focus-refresh response can already be in flight when
  // logout starts. Deliver that response after native logout completes.
  let focusCaptured;
  const captured=new Promise(resolve=>focusCaptured=resolve);
  const gate=new Promise(resolve=>releaseFocus=resolve);
  let held=false;
  await page.route('**/api/invoke',async route=>{
    const request=route.request().postDataJSON();
    if(!held && request?.command==='core.query' && request.request?.query?.kind==='node_status'){
      held=true;
      const response=await route.fetch();focusCaptured();
      await gate;await route.fulfill({response});return;
    }
    if(request?.command==='account.lock')await new Promise(resolve=>setTimeout(resolve,400));
    await route.continue();
  });
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await Promise.race([captured,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Focus snapshot was not requested')),10000))]);
  const locked=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/invoke'
    && response.request().postDataJSON()?.command==='account.lock');
  await page.getByRole('button',{name:'Log out',exact:true}).click();
  await locked;
  await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
  releaseFocus();
  await page.waitForTimeout(1500);
  const trace=await page.evaluate(()=>window.logoutTrace);
  t.diagnostic(JSON.stringify(trace));
  assert.equal(trace.hubAfterLogin,false,'Community hub appeared after the sign-in screen');
  assert.ok(trace.paths.every(path=>path==='/login'),'Logout returned to an authenticated route: '+JSON.stringify(trace.paths));
  assert.equal(new URL(page.url()).pathname,'/login');
});
