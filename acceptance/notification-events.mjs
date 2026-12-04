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

test('notification reads are event driven and recover after disconnection', {timeout:120000}, async t=>{
  const dataRoot=await testDirectory(t,'notification-events-');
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
  console.log('[notification acceptance] Creating disposable host',credentialService);
  host=await startAccountHost({consent:true},{dataRoot,credentialService,listenerPort:58927,
    binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal,timeout:30000,log:()=>{}});
  await host.request('account.prepare');
  await host.request('account.enroll',{username:'MetadataAcceptance',passphrase,
    enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('account.security_update',{passphrase,mfa_code:null,change:{kind:'focus_lock',enabled:false}});
  await host.request('community.create',{display_name:'Metadata events',description:'',visibility:'private'});
  console.log('[notification acceptance] Community created; opening UI');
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
  page.on('pageerror',error=>console.log('[notification acceptance] browser error',error.message));
  let inboxReads=0;
  page.on('request',req=>{if(req.url().endsWith('/api/invoke')) {
    const body=req.postDataJSON();
    if(body?.command==='social.request' && body.request?.method==='GET' && body.request.path==='/users/me/notifications')inboxReads++;
  }});
  await page.goto(`http://127.0.0.1:${proxy.address().port}/notifications`);
  await page.locator('app-notifications').waitFor();
  await delay(5000);
  assert.ok(inboxReads>0,'Initial notification load');
  for(let attempt=0;attempt<3;attempt++) {
    const beforeOpen=inboxReads;
    await page.getByRole('button',{name:'Open account menu',exact:true}).click();
    await page.getByRole('navigation',{name:'Account navigation'}).waitFor();
    await delay(700);
    assert.equal(inboxReads,beforeOpen,'Opening the account menu must reuse the event-maintained notification count');
    await page.keyboard.press('Escape');
    await page.locator('.account-sheet').waitFor({state:'hidden'});
  }
  const before=inboxReads;
  console.log('[notification acceptance] Watching 35 idle seconds');
  await delay(35000);
  assert.equal(inboxReads,before,'Notifications must not be polled while idle');
  const notificationResponse=()=>page.waitForResponse(r=>{
    if(!r.url().endsWith('/api/invoke'))return false;
    const body=r.request().postDataJSON();
    return body?.command==='social.request' && body.request?.method==='GET' && body.request.path==='/users/me/notifications';
  },{timeout:10000});
  for(const method of ['PATCH','DELETE']) {
    const refreshed=notificationResponse();
    const result=await host.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),
      method,path:'/users/me/notifications',query:{},body:method==='PATCH'?{read:true}:null});
    assert.equal(result.status,200);
    await refreshed;
  }
  const recovered=notificationResponse();
  assert.ok(eventConnections.size);
  for(const connection of eventConnections)connection.destroy();
  await recovered;
  console.log('[notification acceptance] PASS: idle reads stopped; mutations and reconnect refreshed notifications');
});
