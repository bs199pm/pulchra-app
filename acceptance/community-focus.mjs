import assert from 'node:assert/strict';
import {createServer,request} from 'node:http';
import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('refocus retains a live session and native events still recover or revoke it', {timeout:120000}, async t=>{
  const dataRoot=await testDirectory(t,'metadata-events-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;
  const eventConnections=new Set();
  let host,bridge,proxy,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());
    await attempt(()=>proxy?.closeAllConnections());
    if(proxy?.listening)await attempt(()=>new Promise(resolve=>proxy.close(resolve)));
    await attempt(()=>host?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    await attempt(()=>bridge?.stop());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  console.log('[focus acceptance] Creating disposable host',credentialService);
  host=await startAccountHost({consent:true},{dataRoot,credentialService,listenerPort:58927,
    binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal,timeout:30000,log:()=>{}});
  await host.request('account.prepare');
  await host.request('account.enroll',{username:'MetadataAcceptance',passphrase,
    enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('account.security_update',{passphrase,mfa_code:null,change:{kind:'focus_lock',enabled:false}});
  await host.request('community.create',{display_name:'Metadata events',description:'',visibility:'private'});
  console.log('[focus acceptance] Community created; opening UI');
  bridge=createBridge({launch:async()=>host,signal:t.signal});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  proxy=createServer((incoming,outgoing)=>{
    if(incoming.url==='/api/events') {eventConnections.add(outgoing);outgoing.on('close',()=>eventConnections.delete(outgoing));}
    const upstream=request({hostname:'127.0.0.1',port:incoming.url.startsWith('/api/')?bridge.server.address().port:4200,
      path:incoming.url,method:incoming.method,headers:{...incoming.headers,host:'127.0.0.1:4200',origin:'http://127.0.0.1:4200'}},response=>{
      outgoing.writeHead(response.statusCode,response.headers);response.pipe(outgoing);
    });
    upstream.on('error',error=>outgoing.destroy(error));outgoing.on('close',()=>upstream.destroy());incoming.pipe(upstream);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  page.setDefaultTimeout(10000);
  const broad=['core.handshake','core.query','profile.state','network.status','network.diagnostics','setup.poll','setup.requests'];
  const counts=Object.fromEntries(['community.list','community.realtimeSnapshot',...broad].map(command=>[command,0]));
  page.on('request',req=>{if(req.url().endsWith('/api/invoke')) {const command=req.postDataJSON()?.command;if(command in counts)counts[command]++;}});
  page.on('pageerror',error=>console.log('[focus acceptance] browser error',error.message));
  await page.goto(`http://127.0.0.1:${proxy.address().port}`);
  await page.getByRole('region',{name:'Selected message board'}).waitFor({timeout:20000});
  await delay(6500);
  await page.evaluate(()=>{
    const app=window.ng.getComponent(document.querySelector('app-root'));
    app.focusShieldEnabled=true; // Exercise the production setting, not the dev-mode bypass.
    if(app.security.lockOnBlur())throw new Error('Disposable account must have focus locking disabled');
  });
  assert.ok(counts['community.list']>0 && counts['community.realtimeSnapshot']>0,JSON.stringify(counts));
  console.log('[focus acceptance] Checking normal refocus without a broad reload');
  await page.getByRole('region',{name:'Selected message board'}).click();
  await delay(1500);
  // Headless tab activation does not reliably deliver native window focus.
  // Exercise the same production handlers used by the desktop focus callback.
  await page.evaluate(()=>window.ng.getComponent(document.querySelector('app-root')).shieldWhenWindowLosesFocus());
  await delay(1500);
  const unfocused={...counts};
  await page.evaluate(()=>window.ng.getComponent(document.querySelector('app-root')).restoreWhenWindowRegainsFocus());
  await delay(2000);
  for(const command of broad)assert.equal(counts[command],unfocused[command],`${command} must not repeat merely on focus`);
  for(const command of ['community.list','community.realtimeSnapshot'])
    assert.ok(counts[command]-unfocused[command]<=1,`${command} must refresh at most once for the presence transition`);
  console.log('[focus acceptance] Checking repeated community sidebar opens');
  for(let attempt=0;attempt<2;attempt++) {
    const before={...counts};
    await page.getByRole('button',{name:'Open communities',exact:true}).click();
    await page.locator('.community-sheet-entry').filter({hasText:'Metadata events'}).waitFor();
    await delay(1000);
    assert.equal(counts['community.list'],before['community.list'],'Opening the sidebar must reuse the live catalog');
    assert.ok(counts['community.realtimeSnapshot']-before['community.realtimeSnapshot']<=1,'Opening the sidebar must not cause a realtime burst');
    if(attempt===0) {await page.keyboard.press('Escape');await page.locator('.community-sheet').waitFor({state:'hidden'});await delay(1000);}
  }
  const session=await host.connectCommunity();
  const responseFor=command=>page.waitForResponse(response=>response.url().endsWith('/api/invoke')
    && response.request().postDataJSON()?.command===command,{timeout:10000});
  const realtime=responseFor('community.realtimeSnapshot'),catalog=responseFor('community.list');
  console.log('[focus acceptance] Changing presence');
  await session.client.community.updatePresence({presence:'busy'});
  const [profiles,communities]=await Promise.all([realtime.then(r=>r.json()),catalog.then(r=>r.json())]);
  assert.ok(profiles.value.some(row=>row.presence==='busy'),'Realtime view receives the actual status change');
  assert.ok(communities.value.some(row=>row.presence_counts?.busy===1),'Catalog receives changed presence counts');
  console.log('[focus acceptance] Checking event-stream recovery');
  const recoveredRealtime=responseFor('community.realtimeSnapshot'),recoveredCatalog=responseFor('community.list');
  assert.ok(eventConnections.size,'The native event stream must be connected');
  for(const connection of eventConnections)connection.destroy();
  await Promise.all([recoveredRealtime,recoveredCatalog]);
  console.log('[focus acceptance] Checking native revocation while unfocused');
  await page.evaluate(()=>window.ng.getComponent(document.querySelector('app-root')).shieldWhenWindowLosesFocus());
  await host.request('account.lock');
  await page.waitForURL('**/login',{timeout:10000});
  await page.getByRole('region',{name:'Selected message board'}).waitFor({state:'hidden'});
  console.log('[focus acceptance] PASS: refocus stayed quiet; presence, reconnect, and revocation worked');
});
