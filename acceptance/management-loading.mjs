import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {request} from 'node:http';
import {randomBytes, randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('community management uses skeleton layouts while real responses are pending', {timeout:180000}, async t => {
  const root = await testDirectory(t, 'management-loading-');
  const service = `pulchra-account-acceptance-${randomUUID()}`;
  const origin = process.env.PULCHRA_FRONTEND_URL ?? 'http://127.0.0.1:4200';
  let host, bridge, browser, page, gate;
  onCleanup(t, async attempt => {
    gate?.resolve();
    if (!t.passed && page) await attempt(async () => {
      t.diagnostic((await page.locator('body').innerText()).slice(-4000));
      await page.screenshot({path:'test-results/management-loading-failure.png',fullPage:true});
    });
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(service));
  });
  host = await startAccountHost({consent:true}, {dataRoot:path.join(root,'account'),credentialService:service,
    listenerPort:58962,signal:t.signal});
  await host.request('account.enroll',{username:'LoadingOwner',passphrase:'Acceptance!7'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'Loading acceptance'});
  const community=(await host.request('community.list')).find(c=>c.active);
  bridge=createBridge({origin,launch:async()=>host,signal:t.signal});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  page=await browser.newPage({viewport:{width:1400,height:1000}});
  page.setDefaultTimeout(10000);
  await page.route('**/api/**', async route => {
    const incoming=route.request(), pending=gate;
    const response=await new Promise((resolve,reject)=> {
      const req=request({hostname:'127.0.0.1',port:bridge.server.address().port,path:new URL(incoming.url()).pathname,
        method:incoming.method(),headers:{...incoming.headers(),host:new URL(origin).host}},res=> {
        const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });req.on('error',reject);req.end(incoming.postDataBuffer());
    });
    if (pending) await pending.promise;
    await route.fulfill(response);
  });
  await page.goto(`${origin}/community-management/${community.community_id}/insights`);
  await page.getByRole('heading',{name:'Channel activity',exact:true}).waitFor();
  const nav=page.getByRole('navigation',{name:'Community management',exact:true});
  for (const name of ['Roles and access submenu','Reports and punishments submenu']) {
    const toggle=nav.getByRole('button',{name,exact:true});
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  }
  const content=page.locator('#management-content');
  for (const route of ['invites','audit','emojis','roles','roles/channels','roles/categories','members',
    'reports','reports/definitions','reports/types','reports/punishments']) {
    gate=Promise.withResolvers();
    await nav.locator(`a[href$="/${route}"]`).click();
    const skeleton=content.locator('app-skeleton-layout').first();
    await skeleton.waitFor();
    assert.ok(await skeleton.locator('app-skeleton').count() > 1, `${route}: shared skeleton primitives`);
    assert.doesNotMatch(await content.innerText(), /\b(?:Loading|Searching users|Checking community access|Waiting for invite links)\b/);
    if (route === 'rules' || route === 'invites') await page.screenshot({path:`test-results/management-loading-${route}.png`,fullPage:true});
    gate.resolve();gate=null;
    await skeleton.waitFor({state:'hidden'});
    t.diagnostic(`${route}: skeleton shown, then replaced by real response`);
  }
});
