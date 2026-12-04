import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomUUID, randomBytes} from 'node:crypto';
import {createServer, request} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('focus lock uses the default theme and restores community colors on return', {timeout:180000}, async t => {
  const root = await testDirectory(t, 'community-theme-');
  const namespace = 'pulchra-account-acceptance-' + randomUUID();
  const lifetime = new AbortController();
  const signal = AbortSignal.any([t.signal, lifetime.signal]);
  let owner, browser, bridge, gateway;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    lifetime.abort();
    await attempt(() => owner?.stop());
    await attempt(() => bridge?.stop());
    gateway?.closeAllConnections();
    if (gateway?.listening) await attempt(() => new Promise(resolve => gateway.close(resolve)));
    await attempt(() => cleanupCredentials(namespace));
  });
  const until = async (read, accept, label) => {
    for (let n=0; n<100; n++) {const value=await read();if(accept(value))return value;await delay(250,undefined,{signal});}
    throw new Error(label);
  };
  const open = async (name, port, suffix) => {
    const host = await startAccountHost({consent:true}, {dataRoot:path.join(root,name), credentialService:namespace+suffix,
      listenerPort:port, binary:process.env.PULCHRA_TEST_HOST, signal});
    await host.request('account.enroll', {username:name,passphrase:'Theme!9'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  };
  owner = await open('ThemeOwner', 58985, '');
  await owner.request('community.create', {display_name:'Theme acceptance'});
  gateway=createServer((incoming,response)=>{
    if(incoming.url.startsWith('/api/')) {bridge.server.emit('request',incoming,response);return;}
    const upstream=request({hostname:'127.0.0.1',port:4200,path:incoming.url,method:incoming.method,headers:{...incoming.headers,host:'127.0.0.1:4200'}},remote=>{response.writeHead(remote.statusCode,remote.headers);remote.pipe(response);});
    upstream.on('error',error=>{response.writeHead(502);response.end(error.message);});incoming.pipe(upstream);
  });
  await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+gateway.address().port;
  bridge=createBridge({origin,launch:async()=>owner,signal});
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(10000);
  const communities=await owner.request('community.list');const id=communities.find(row=>row.active).community_id;
  await page.goto(origin+'/community-management/'+id+'/display');
  const picker=page.getByLabel('Choose theme color');await picker.waitFor();
  const save=page.getByRole('button',{name:'Save changes',exact:true});
  await picker.fill('#ea3434');
  await save.click();
  await page.getByText('Community profile saved.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--primary')),'#ea3434');
  await page.goto(origin+'/message-boards');
  await page.locator('channel-list .channel-button').first().waitFor();
  // Enable the production focus-shield path; development normally suppresses it.
  await page.evaluate(()=>{
    window.ng.getComponent(document.querySelector('app-root')).focusShieldEnabled=true;
    window.ng.getComponent(document.querySelector('app-root')).shieldWhenWindowLosesFocus();
  });
  await page.locator('focus-lock-screen').waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue('--primary')),'');
  await page.screenshot({path:'test-results/community-theme-lock.png'});
  // Hold the presentation in its transient unlocking phase to measure the layout.
  await page.evaluate(()=>window.ng.getComponent(document.querySelector('app-root')).focusLockPhase.set('unlocking'));
  const spinner=page.locator('hlm-spinner[aria-label="Unlocking"]');
  await spinner.waitFor();
  const descriptionBounds=await page.locator('#focus-lock-description').boundingBox();
  assert.equal(await page.locator('#focus-lock-title hlm-spinner').count(),0);
  const spinnerBounds=await spinner.boundingBox();
  assert.ok(spinnerBounds.y >= descriptionBounds.y && spinnerBounds.y + spinnerBounds.height <= descriptionBounds.y + descriptionBounds.height,
    'unlocking spinner stays within the subheader line');
  await page.screenshot({path:'test-results/focus-lock-unlocking.png'});

  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.locator('focus-lock-screen').waitFor({state:'hidden'});
  await until(()=>page.evaluate(()=>document.documentElement.style.getPropertyValue('--primary')),v=>v==='#ea3434','community theme restored');
});

