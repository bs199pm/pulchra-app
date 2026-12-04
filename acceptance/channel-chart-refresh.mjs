import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID, randomBytes} from 'node:crypto';
import {createServer, request} from 'node:http';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('channel settings charts retain data and canvases across live refreshes', {timeout:180000}, async t => {
  const root = await testDirectory(t, 'channel-chart-refresh-');
  const namespace = 'pulchra-account-acceptance-' + randomUUID();
  const lifetime = new AbortController();
  const signal = AbortSignal.any([t.signal, lifetime.signal]);
  let owner, browser, bridge, gateway, release, page;
  onCleanup(t, async attempt => {
    release?.();
    await attempt(() => page?.unrouteAll({behavior:'ignoreErrors'}));
    await attempt(() => browser?.close());
    lifetime.abort();
    await attempt(() => owner?.stop());
    await attempt(() => bridge?.stop());
    gateway?.closeAllConnections();
    if (gateway?.listening) await attempt(() => new Promise(resolve => gateway.close(resolve)));
    await attempt(() => cleanupCredentials(namespace));
  });
  const open = async (name, port, suffix) => {
    const host = await startAccountHost({consent:true}, {dataRoot:path.join(root,name), credentialService:namespace+suffix,
      listenerPort:port, binary:process.env.PULCHRA_TEST_HOST, signal});
    await host.request('account.enroll', {username:name,passphrase:'Theme!9'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  };
  owner = await open('ThemeOwner', 58987, '');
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
  page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(10000);
  await page.goto(origin+'/message-boards');
  await page.getByRole('textbox',{name:'New message text',exact:true}).fill('Try a little reaction magic');
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  const message=page.locator('user-message').filter({hasText:'Try a little reaction magic'});
  await message.waitFor();
  await page.getByRole('tab',{name:'Channel Settings',exact:true}).click();
  const stats=page.getByRole('region',{name:'Usage Stats',exact:true});
  await stats.scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>{
    const el=document.querySelector('app-channel-usage');
    return el && window.ng.getComponent(el).data()?.at(-1)?.messages===1;
  });
  assert.equal(await stats.locator('canvas').count(),4);
  assert.equal(await page.locator('app-channel-storage').count(),0);
  await page.evaluate(()=>{
    window.chartCanvases=[...document.querySelectorAll('app-channel-usage canvas')];
    window.blankFrames=0;window.watchCharts=true;
    const sample=()=>{
      if(!window.watchCharts)return;
      const component=window.ng.getComponent(document.querySelector('app-channel-usage'));
      if(!component.data() || !component.data().some(row=>row.messages!==null)) window.blankFrames++;
      requestAnimationFrame(sample);
    };sample();
  });
  let reads=0;
  await page.route('**/v1/channels/*/usage',async route=>{
    reads++;
    await new Promise(resolve=>setTimeout(resolve,500));
    await route.continue();
  });
  await page.waitForTimeout(22000);
  assert.ok(reads>=2,'Observed at least two live usage refreshes');
  const result=await page.evaluate(()=>{
    window.watchCharts=false;
    return {blankFrames:window.blankFrames,sameCanvases:window.chartCanvases.every((canvas,index)=>canvas===document.querySelectorAll('app-channel-usage canvas')[index])};
  });
  assert.equal(result.blankFrames,0,'History remains visible while refresh responses are delayed');
  assert.equal(result.sameCanvases,true);
  await mkdir('test-results',{recursive:true});
  await page.screenshot({path:'test-results/channel-chart-refresh.png'});
  const toggle=stats.getByRole('button',{name:'Usage Stats',exact:true});
  await toggle.click();await toggle.click();
  await page.setViewportSize({width:600,height:900});
  await stats.scrollIntoViewIfNeeded();
  assert.equal(await stats.evaluate(el=>el.scrollWidth<=el.clientWidth),true,'Usage cards fit narrow settings');
});
