import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Run while Angular is served on 4200, with its proxy port 4318 available.
test('native session loss replaces the rendered focus shield without user interaction', {timeout:60000}, async t=>{
  const dataRoot=await testDirectory(t,'lock-session-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  let host,bridge,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());
    await attempt(()=>bridge?.stop());
    await attempt(()=>host?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  host=await startAccountHost({consent:true},{dataRoot,credentialService,listenerPort:58860,signal:t.signal});
  const username='LockAcceptance',passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await host.request('account.enroll',{username,passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:'2468'});
  await host.request('community.create',{display_name:'Lock acceptance',description:'',visibility:'private'});
  await host.request('core.handshake',SDK_BINDING);
  bridge=createBridge({launch:async()=>host});
  await new Promise((resolve,reject)=>{bridge.server.once('error',reject);bridge.server.listen(4318,'127.0.0.1',resolve);});
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:4200');
  await page.locator('focus-lock-screen').waitFor({timeout:20000});
  // Core lock clears the real native session, the same authoritative state
  // queried after expiry, without manufacturing a renderer invalidation event.
  await host.request('core.command',{correlation_id:'correlation_lock-test-lock',idempotency_key:'idempotency_lock-test-lock',command:{kind:'lock'}});
  await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor({timeout:8000});
  assert.equal(await page.locator('focus-lock-screen').count(),0);
  assert.equal(await page.getByText('That action was not approved.',{exact:true}).count(),0);
  await page.getByLabel('Username',{exact:true}).fill(username);
  await page.getByLabel('Password',{exact:true}).fill(passphrase);
  await page.evaluate(() => {
    const login = document.querySelector('app-login');
    window.loginFrames = [];
    const sample = () => {
      const ready = !!document.querySelector('[aria-label="Selected message board"]');
      const currentLogin = document.querySelector('app-login');
      const main = document.querySelector('#main-content');
      const skeleton = main?.querySelector('app-skeleton-layout')?.getBoundingClientRect();
      window.loginFrames.push({ready, sameLogin: currentLogin === login, login: !!currentLogin,
        skeleton: !!skeleton && skeleton.width > 0 && skeleton.height > 0,
        content: main?.textContent?.trim().slice(0, 120), elements: [...(main?.children ?? [])].map(node => node.tagName)});
      if (!ready) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.getByRole('button',{name:'Login',exact:true}).click();
  await page.waitForURL('**/message-boards',{timeout:15000});
  await page.getByRole('region', {name:'Selected message board'}).waitFor();
  const frames = await page.evaluate(() => window.loginFrames);
  t.diagnostic(JSON.stringify([...new Set(frames.map(frame => JSON.stringify(frame)))]));
  assert.equal(frames.filter(frame => frame.login && !frame.sameLogin).length, 0,
    'Login must not be destroyed and recreated during sign-in');
  assert.equal(frames.filter(frame => !frame.login && !frame.ready && !frame.content && !frame.skeleton).length, 0,
    'Sign-in must not show a blank page before the destination');
  t.diagnostic('Real Core session loss replaced the shield with login without focus/click; signing in again succeeded. Natural timeout duration was not accelerated.');
});
