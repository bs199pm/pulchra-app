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

test('community theme colors animate subtly and respect reduced motion', {timeout:180000}, async t => {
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
  owner = await open('ThemeOwner', 58986, '');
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
  await page.emulateMedia({reducedMotion:'no-preference'});
  await picker.fill('#ea3434');
  const transitions=await page.evaluate(()=>document.documentElement.getAnimations().map(animation=>({
    property:animation.transitionProperty,duration:animation.effect.getTiming().duration
  })));
  assert.ok(transitions.some(animation=>animation.property==='--color-bg-gradient-end' && animation.duration===220),'background colors should transition for 220ms');
  assert.ok(transitions.some(animation=>animation.property==='--primary'),'accent should transition too');
  await until(()=>page.evaluate(()=>document.documentElement.getAnimations().length),count=>count===0,'theme transition did not finish');
  const red=await page.locator('.background-container').first().evaluate(element=>getComputedStyle(element).backgroundImage);
  await picker.fill('#2255ee');
  const during=await page.locator('.background-container').first().evaluate(element=>getComputedStyle(element).backgroundImage);
  await until(()=>page.evaluate(()=>document.documentElement.getAnimations().length),count=>count===0,'theme transition did not finish');
  const blue=await page.locator('.background-container').first().evaluate(element=>getComputedStyle(element).backgroundImage);
  assert.notEqual(red,blue);assert.notEqual(during,blue,'gradient should interpolate instead of snapping');
  await page.emulateMedia({reducedMotion:'reduce'});
  await picker.fill('#22aa55');
  assert.equal(await page.evaluate(()=>document.documentElement.getAnimations().length),0);

});
