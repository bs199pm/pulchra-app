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

test('message reactions celebrate local additions without replaying history', {timeout:180000}, async t => {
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
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(10000);
  await page.addInitScript(()=>{
    window.reactionAnimations=[];
    const animate=Element.prototype.animate;
    Element.prototype.animate=function(frames,options){
      if(this.closest('[messageReaction]')) window.reactionAnimations.push({className:this.className,frames,options});
      return animate.call(this,frames,options);
    };
  });
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto(origin+'/message-boards');
  await page.getByRole('textbox',{name:'New message text',exact:true}).fill('Try a little reaction magic');
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  const message=page.locator('user-message').filter({hasText:'Try a little reaction magic'});
  await message.waitFor();
  await message.hover();
  await message.getByRole('button',{name:'Add reaction',exact:true}).first().click();
  await page.getByLabel('Search emoji',{exact:true}).fill('heart');
  await page.locator('emoji-panel .grid-cell').first().click();
  const reaction=message.locator('[messageReaction]');
  await reaction.waitFor();
  await until(()=>page.evaluate(()=>window.reactionAnimations),rows=>rows.some(row=>row.className==='reaction-emoji' && row.frames[0].transform==='translateY(-28px)'),'new emoji should drop in');
  await page.reload();
  await reaction.waitFor();
  assert.equal(await page.evaluate(()=>window.reactionAnimations.length),0,'history should stay still');
  await reaction.click();
  await reaction.waitFor({state:'detached'});
  await page.emulateMedia({reducedMotion:'reduce'});
  await message.hover();
  await message.getByRole('button',{name:'Add reaction',exact:true}).first().click();
  await page.getByLabel('Search emoji',{exact:true}).fill('heart');
  await page.locator('emoji-panel .grid-cell').first().click();
  await reaction.waitFor();
  assert.equal(await page.evaluate(()=>window.reactionAnimations.length),0,'reduced motion should stay still');
});
