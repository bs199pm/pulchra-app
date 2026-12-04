import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {request} from 'node:http';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('rendered community resumes with one request, survives reload, and requires sign-in after logout', {timeout:120000}, async t => {
  const dataRoot = await testDirectory(t, 'resume-browser-');
  const credentialService = 'pulchra-account-acceptance-' + randomUUID();
  const origin = process.env.PULCHRA_RESUME_UI ?? 'http://127.0.0.1:4202';
  let host, bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close()); await attempt(() => bridge?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => host?.stop()); await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent:true}, {dataRoot, credentialService, listenerPort:58949,
    binary:process.env.PULCHRA_ACCEPTANCE_HOST, signal:t.signal});
  await host.request('account.enroll', {username:'ResumeBrowser', passphrase:'Resume browser password 7!',
    enable_mfa:false, enable_windows_hello:false, focus_pin:'739281'});
  await host.request('community.create', {display_name:'Resume browser community'});
  bridge = createBridge({origin, launch:async () => host});
  await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
  const page = await browser.newPage(); page.setDefaultTimeout(20000);
  const calls = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    if (new URL(incoming.url()).pathname === '/api/invoke') calls.push(incoming.postDataJSON());
    const response = await new Promise((resolve,reject) => {
      const req = request({hostname:'127.0.0.1', port:bridge.server.address().port,
        path:new URL(incoming.url()).pathname, method:incoming.method(),
        headers:{...incoming.headers(), host:new URL(origin).host}}, res => {
        const chunks=[]; res.on('data',chunk=>chunks.push(chunk));
        res.on('end',()=>resolve({status:res.statusCode, headers:res.headers, body:Buffer.concat(chunks)}));
      }); req.on('error',reject); req.end(incoming.postDataBuffer());
    }).catch(() => ({status:502, headers:{'content-type':'application/json'},
      body:Buffer.from(JSON.stringify({code:'acceptance_proxy_connection_closed'}))}));
    await route.fulfill(response);
  });
  try {
    await page.goto(origin + '/message-boards');
    const unlock = async () => {
      await page.getByLabel('Pulchra PIN', {exact:true}).fill('739281');
      const start = calls.length, started = performance.now();
      await page.getByRole('button', {name:'Unlock', exact:true}).click();
      await page.locator('focus-lock-screen').waitFor({state:'detached'});
      const resumeCalls = calls.slice(start);
      assert.equal(resumeCalls.filter(call=>call.command==='session.resume').length,1);
      assert.equal(resumeCalls.some(call=>call.command==='core.command' && call.request.command.kind==='begin_unlock'),false);
      assert.equal(resumeCalls.some(call=>call.command==='core.query' && call.request.query.kind==='operation_status'),false);
      t.diagnostic(`PIN submission to shield removal: ${Math.round(performance.now()-started)} ms`);
    };
    await unlock();
    await page.getByRole('textbox', {name:'New message text', exact:true}).waitFor();
    if (process.env.PULCHRA_RESUME_FOCUS === '1') {
      const other = await browser.newPage();
      await other.goto('about:blank');
      await other.bringToFront();
      await page.locator('focus-lock-screen').waitFor();
      await page.bringToFront();
      await unlock();
      await page.getByRole('textbox', {name:'New message text', exact:true}).waitFor();
      await other.close();
    }
    await page.reload();
    await unlock();
    await page.getByRole('textbox', {name:'New message text', exact:true}).waitFor();
    await host.request('account.lock');
    await page.reload();
    await page.getByRole('heading', {name:'Sign in', exact:true}).waitFor();
    assert.equal(await page.locator('focus-lock-screen').count(),0);
    assert.deepEqual(errors,[]);
  } catch (error) {
    t.diagnostic((await page.locator('body').innerText()).slice(0,4000));
    t.diagnostic(JSON.stringify(calls.map(call=>call.command)));
    throw error;
  }
});
