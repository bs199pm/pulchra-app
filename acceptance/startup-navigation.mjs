import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {createServer,request} from 'node:http';
import {randomBytes, randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('sign-in navigation responds while startup reads are pending',{timeout:90000},async t=>{
 const root=await testDirectory(t,'startup-navigation-');
 const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
 const frontend=process.env.PULCHRA_FRONTEND_URL??'http://127.0.0.1:4201';
 let host,bridge,proxy,browser,page,gate; const held=[];
 onCleanup(t,async attempt=>{
  gate?.resolve();
  if(!t.passed&&page) await attempt(async()=>{t.diagnostic((await page.locator('body').innerText()).slice(-3000));t.diagnostic(JSON.stringify(held));});
  await attempt(()=>browser?.close());
  await attempt(()=>proxy?.closeAllConnections());
  if(proxy?.listening) await attempt(()=>new Promise(r=>proxy.close(r)));
  await attempt(()=>bridge?.stop());await attempt(()=>bridge?.server.closeAllConnections());
  if(bridge?.server.listening)await attempt(()=>new Promise(r=>bridge.server.close(r)));
  await attempt(()=>host?.stop());await attempt(()=>cleanupCredentials(credentialService));
 });
 host=await startAccountHost({consent:true},{dataRoot:path.join(root,'account'),credentialService,listenerPort:58993,signal:t.signal});
 const password='Acceptance!7'+randomBytes(24).toString('hex');
 await host.request('account.enroll',{username:'LoadingOwner',passphrase:password,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
 await host.request('community.create',{display_name:'Loading acceptance'});
 await host.request('account.lock',{});
 bridge=createBridge({origin:frontend,launch:async()=>host,signal:t.signal});
 await new Promise(r=>bridge.server.listen(0,'127.0.0.1',r));
 // A real HTTP proxy preserves browser connection limits, unlike page.route.
 proxy=createServer(async(incoming,outgoing)=>{
  const chunks=[];for await(const chunk of incoming)chunks.push(chunk);const body=Buffer.concat(chunks);
  const call=incoming.url==='/api/invoke'?JSON.parse(body.toString()):null;
  const pending=gate;

  const upstream=request({hostname:'127.0.0.1',port:incoming.url.startsWith('/api/')?bridge.server.address().port:new URL(frontend).port,
   path:incoming.url,method:incoming.method,headers:{...incoming.headers,host:new URL(frontend).host,origin:frontend}},async response=>{
    if(pending&&call && (call.command==='message.query'&&call.request?.message?.args?.value?.query?.kind==='posts'||['network.status','network.diagnostics','community.realtimeSnapshot'].includes(call.command))){held.push(call.command);await pending.promise;}
    if(outgoing.destroyed){response.destroy();return;}outgoing.writeHead(response.statusCode,response.headers);response.pipe(outgoing);
   });
  upstream.on('error',()=>{if(!outgoing.headersSent)outgoing.writeHead(502);outgoing.end();});outgoing.on('close',()=>upstream.destroy());upstream.end(body);
 });
 await new Promise(r=>proxy.listen(0,'127.0.0.1',r));
 browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage();page.setDefaultTimeout(10000);
 await page.goto(`http://127.0.0.1:${proxy.address().port}/message-boards`);
 await page.getByLabel('Username',{exact:true}).fill('LoadingOwner');await page.getByLabel('Password',{exact:true}).fill(password);
 gate=Promise.withResolvers();
 await page.getByRole('button',{name:'Login',exact:true}).click();
 await page.getByRole('button',{name:'Open account menu',exact:true}).waitFor();
 await page.waitForTimeout(2000);
 await page.getByRole('button',{name:'Open account menu',exact:true}).click();
 await page.getByRole('link',{name:'View profile',exact:true}).click();
 await page.waitForURL(/\/(profile|a\/u\/)/,{timeout:5000});
 t.diagnostic(`Profile navigated with ${held.length} startup reads held`);
 gate.resolve();gate=null;
 assert.ok(held.length);
});

