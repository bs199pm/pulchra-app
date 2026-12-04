import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Run against Angular serve in production mode (focus shielding is disabled in dev mode).
test('focus lock retains sidebar, channel scroll, media and user profiles', {timeout:120000}, async t => {
  const dataRoot = await testDirectory(t, 'focus-state-');
  const credentialService = `pulchra-account-acceptance-${randomUUID()}`;
  let host, bridge, browser;
  onCleanup(t, async attempt => {
    if (!t.passed && browser) for (const page of browser.contexts().flatMap(context => context.pages()))
      t.diagnostic((await page.locator('body').innerText().catch(() => '')).slice(0,4000));
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(credentialService));
  });
  host = await startAccountHost({consent:true}, {dataRoot, credentialService, listenerPort:58954, signal:t.signal});
  await host.request('account.enroll', {username:'FocusState', passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false, enable_windows_hello:false, focus_pin:null});
  await host.request('community.create', {display_name:'Focus retention'});
  const session = await host.connectCommunity();
  const id = prefix => `${prefix}_${randomBytes(32).toString('hex')}`;
  const call = async (method, value) => (await session.client.message[method]({contract:'app-api/0.5',
    message:{kind:`${method}_request`, args:{value}}})).message.args.value;
  const command = async command => assert.equal((await call('command', {command})).kind, 'committed');
  const channel = (await call('query', {query:{kind:'channels', args:{page:{cursor:null,limit:100}}}})).args.value.rows[0].channel_id;
  for (let n=0;n<35;n++) await command({kind:'create_channel',args:{operation_id:id('op05'),channel_id:id('channel05'),
    channel_group_id:null,name:`Board ${n}`,description:'',nsfw:false,minimum_role:'member'}});
  for (let n=0;n<45;n++) await command({kind:'create_post',args:{operation_id:id('op05'),post_id:id('post05'),channel_id:channel,
    reply_to_post_id:null,body:`Retained message ${n}`,content_warning:null,attachments:[],mention_profile_ids:[]}});
  bridge = createBridge({launch:async()=>host});
  await new Promise(resolve => bridge.server.listen(4318,'127.0.0.1',resolve));
  browser = await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page = await browser.newPage({viewport:{width:1280,height:720}});
  await page.addInitScript(() => Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false}));
  await page.goto('http://127.0.0.1:4200/a/u/settings');
  await page.locator('focus-lock-screen').waitFor();
  await page.evaluate(() => {Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});window.dispatchEvent(new Event('focus'));});
  await page.getByLabel('Display name',{exact:true}).fill('Retained Display Name');
  await page.getByLabel('Choose profile picture',{exact:true}).setInputFiles('acceptance/fixtures/emoji.png');
  await page.getByRole('button', {name: 'Use picture', exact: true}).click();
  await page.getByAltText('Selected profile picture',{exact:true}).waitFor();
  const saved=page.waitForResponse(response=>response.url().endsWith('/api/invoke') &&
    response.request().postDataJSON()?.request?.method==='PATCH' && response.request().postDataJSON()?.request?.path==='/users/me');
  await page.getByRole('button',{name:'Save changes',exact:true}).click();
  assert.equal((await (await saved).json()).value.status,200);
  await page.goto('http://127.0.0.1:4200/message-boards');
  await page.locator('focus-lock-screen').waitFor();
  await page.evaluate(() => {Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});window.dispatchEvent(new Event('focus'));});
  await page.getByText('Retained message 44',{exact:true}).waitFor();
  const avatar=page.locator('user-message img[alt="Retained Display Name profile picture"]').first();
  await avatar.waitFor();
  await avatar.evaluate(img=>img.decode());
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Add files',exact:true}).click();
  await (await chooser).setFiles('acceptance/fixtures/transparent-opening.png');
  await page.getByRole('button',{name:'Remove transparent-opening.png',exact:true}).waitFor();
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  const img = page.locator('user-message .message-attachments media-display img').first();
  await img.waitFor();
  await img.evaluate(img => img.decode());
  const before = await page.evaluate(() => {
    const message = document.querySelector('.channel-message-area');
    const sidebar = [...document.querySelectorAll('*')].find(el => el.contains(document.querySelector('channel-list')) &&
      el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY));
    if (!sidebar) throw new Error('Sidebar scroll container missing');
    sidebar.scrollTop=200; message.scrollTop=300;
    // Deliver the same scroll event as a user scroll before triggering blur.
    message.dispatchEvent(new Event('scroll'));
    const img=document.querySelector('user-message .message-attachments media-display img');
    window.retainedFocusState={sidebar,message,img,src:img.currentSrc,loads:0};
    img.addEventListener('load',()=>window.retainedFocusState.loads++);
    const avatar=document.querySelector('user-message img[alt="Retained Display Name profile picture"]');
    const name=document.querySelector('user-message .display-name-fill');
    if(name?.textContent!=='Retained Display Name') throw new Error('Custom display name was not rendered before locking');
    window.retainedProfile={avatar,name,src:avatar.currentSrc,loads:0,nameChanges:0};
    avatar.addEventListener('load',()=>window.retainedProfile.loads++);
    new MutationObserver(()=>window.retainedProfile.nameChanges++).observe(name,{subtree:true,childList:true,characterData:true});
    return {sidebar:sidebar.scrollTop,message:message.scrollTop};
  });
  assert(before.sidebar > 0 && before.message > 0);
  const profileReads=[];
  page.on('request',request=>{
    if(!request.url().endsWith('/api/invoke')) return;
    const payload=request.postDataJSON();
    if(payload?.command==='social.request' && /^\/users(?:\/[^/]+)?$/.test(payload.request?.path)) profileReads.push(payload.request.path);
  });
  for (let cycle=0;cycle<2;cycle++) {
    await page.evaluate(() => {Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});window.dispatchEvent(new Event('blur'));});
    await page.locator('focus-lock-screen').waitFor();
    assert.equal(await page.evaluate(()=>window.retainedProfile.avatar.isConnected),true,'Focus shield must retain the loaded avatar');
    assert.equal(await page.getByRole('region',{name:'Channel messages',exact:true}).count(),0);
    await page.evaluate(() => {Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});window.dispatchEvent(new Event('focus'));});
    await page.locator('focus-lock-screen').waitFor({state:'hidden'});
    const after = await page.evaluate(() => {
      const {sidebar,message,img,src,loads}=window.retainedFocusState;
      return {sidebar:sidebar.scrollTop,message:message.scrollTop,connected:sidebar.isConnected && message.isConnected && img.isConnected,
        loaded:img.complete && img.naturalWidth>0,unchangedSource:img.currentSrc===src,loads};
    });
    assert.equal(after.connected,true,'Existing page and loaded image must survive focus lock');
    assert.equal(after.loaded,true);
    assert.equal(after.unchangedSource,true);
    assert.equal(after.loads,0,'Unlock must not reload the decoded image');
    assert.equal(after.sidebar,before.sidebar);
    assert.equal(after.message,before.message);
    assert.deepEqual(await page.evaluate(()=>{
      const {avatar,name,src,loads,nameChanges}=window.retainedProfile;
      return {connected:avatar.isConnected,loaded:avatar.complete && avatar.naturalWidth>0,unchangedSource:avatar.currentSrc===src,loads,
        name:name.isConnected && name.textContent==='Retained Display Name',nameChanges};
    }),{connected:true,loaded:true,unchangedSource:true,loads:0,name:true,nameChanges:0});
    assert.deepEqual(profileReads,[],'Focus unlock must not refetch cached profiles');
  }
  // Real account/Core loss must still discard the retained page.
  await host.request('core.command',{correlation_id:'correlation_focus-state-lock',idempotency_key:'idempotency_focus-state-lock',command:{kind:'lock'}});
  await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.retainedFocusState.message.isConnected),false);
});
