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

test('login and community switching keep requests in their original scope', {timeout:120000}, async t=>{
  const dataRoot=await testDirectory(t,'community-request-scope-');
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
  await host.request('community.create',{display_name:'Scope Alpha'});
  await host.request('community.add');
  await host.request('community.create',{display_name:'Scope Beta'});
  await host.request('account.lock');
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
  const failures=[];
  page.on('response',response=>{
    if(response.url().endsWith('/api/invoke') && response.status()>=400)
      failures.push({status:response.status(),...response.request().postDataJSON()});
  });
  await page.goto(`http://127.0.0.1:${proxy.address().port}/login`);
  await page.getByLabel('Username',{exact:true}).fill('MetadataAcceptance');
  await page.getByLabel('Password',{exact:true}).fill(passphrase);
  await page.getByRole('button',{name:'Login',exact:true}).click();
  await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
  for(const name of ['Scope Alpha','Scope Beta','Scope Alpha']) {
    await page.getByRole('button',{name:'Open communities',exact:true}).click();
    await page.locator('.community-sheet button').filter({hasText:name}).click();
    await page.locator('.community-banner community-card').getByRole('heading',{name,exact:true}).waitFor();
    await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
    await page.locator('.community-sheet').waitFor({state:'hidden'});
    await delay(5500);
  }
  assert.deepEqual(failures,[],'Login and community switches must not issue failing requests');
});
