import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomUUID, randomBytes} from 'node:crypto';
import {createServer, request} from 'node:http';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('message reactions appear before saving and disappear on rejection', {timeout:180000}, async t => {
  const root = await testDirectory(t, 'local-reaction-preview-');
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
  await message.hover();
  const held = new Promise(resolve => {release = resolve;});
  let intercepted = false;
  const submission = page.waitForRequest(request => request.postData()?.includes('set_reaction'));
  await page.route('**/api/**', async route => {
    if (route.request().postData()?.includes('set_reaction')) {intercepted = true; await held;}
    await route.continue();
  });
  await message.getByRole('button',{name:'Add reaction',exact:true}).first().click();
  await page.getByLabel('Search emoji',{exact:true}).fill('heart');
  await page.locator('emoji-panel .grid-cell').first().click();
  const reaction = message.locator('[messageReaction]');
  await reaction.waitFor({timeout:1500});
  await submission;
  assert.ok(intercepted, 'Native submission is held while the reaction is visible');
  assert.equal(await reaction.getAttribute('aria-pressed'), 'true');
  assert.equal(await reaction.locator('.reaction-count').innerText(), '1');
  const committed = page.waitForResponse(response => response.request().postData()?.includes('set_reaction') && response.ok());
  release();
  await committed;
  await page.unrouteAll({behavior:'wait'});
  t.diagnostic('Reaction appeared while native saving was held, then committed.');
  await page.reload();
  await reaction.waitFor();
  assert.equal(await reaction.locator('.reaction-count').innerText(), '1', 'Commit does not duplicate the preview');
  let reject;
  const rejection = new Promise(resolve => {reject = resolve;});
  await page.route('**/api/**', async route => {
    if (route.request().postData()?.includes('set_reaction')) {await rejection; await route.abort('failed');}
    else await route.continue();
  });
  release = reject;
  await reaction.click();
  await reaction.waitFor({state:'hidden', timeout:1500});
  reject();
  await reaction.waitFor();
  await page.unrouteAll({behavior:'wait'});
  const removed = page.waitForResponse(response => response.request().postData()?.includes('set_reaction') && response.ok());
  await reaction.click();
  await reaction.waitFor({state:'hidden'});
  await removed;
  await page.reload();
  await message.waitFor();
  assert.equal(await reaction.count(), 0, 'Successful removal is durable');
  const failed = new Promise(resolve => {release = resolve;});
  await page.route('**/api/**', async route => {
    if (route.request().postData()?.includes('set_reaction')) {await failed; await route.abort('failed');}
    else await route.continue();
  });
  await message.hover();
  await message.getByRole('button',{name:'Add reaction',exact:true}).first().click();
  await page.getByLabel('Search emoji',{exact:true}).fill('heart');
  await page.locator('emoji-panel .grid-cell').first().click();
  await reaction.waitFor({timeout:1500});
  release();
  await reaction.waitFor({state:'hidden'});
  t.diagnostic('Local additions/removals precede native saving; rejected additions disappear and rejected removals restore the saved reaction.');
});
