import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {request} from 'node:http';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('personal channel menu pins, reorders, mutes and reads channels', {timeout:180000}, async t => {
  const dataRoot=await testDirectory(t, 'channel-menu-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const origin = process.env.PULCHRA_TEST_ORIGIN ?? 'http://127.0.0.1:4200';
  let host, peer;
  const bridge=createBridge({launch: async (...args) => host = await startAccountHost(...args),origin,dataRoot,credentialService,listenerPort:58817,signal:t.signal,binary:process.env.PULCHRA_TEST_HOST});
  let browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close()); await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => peer?.stop());
    await attempt(() => cleanupCredentials(credentialService));
    await attempt(() => cleanupCredentials(credentialService+'-peer'));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  page.setDefaultTimeout(15000);
  const failures=[];
  t.diagnostic('Disposable credential namespace: '+credentialService);
  page.on('pageerror',error=>{failures.push(error.message);t.diagnostic(error.message);});
  // Isolate test identity while exercising the unchanged browser code and bridge.
  // Angular's real proxy is checked separately by the startup smoke test.
  const routeBrowser = async (targetPage,targetBridge) => targetPage.route('**/api/**',async route=> {
    const incoming=route.request();
    const response=await new Promise((resolve,reject)=> {
      const req=request({hostname:'127.0.0.1',port:targetBridge.server.address().port,path:new URL(incoming.url()).pathname,
        method:incoming.method(),headers:{...incoming.headers(),host:new URL(origin).host}},res=> {
        const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });req.on('error',reject); req.end(incoming.postDataBuffer());
    });
    await route.fulfill(response);
  });
  await routeBrowser(page,bridge);
  try {
    await page.goto(origin);
    await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor({timeout:20000});
    const username = 'BrowserAcceptance';
    const passphrase = `Acceptance!7${randomBytes(24).toString('hex')}`;
    await page.getByLabel('Username',{exact:true}).fill(username);
    await page.getByLabel('Password',{exact:true}).fill(passphrase);
    await page.getByLabel('Repeat password',{exact:true}).fill(passphrase);
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Create Account',exact:true}).click();
    await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor({timeout:15000});
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.getByLabel('Community name',{exact:true}).fill('Browser Community');
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.waitForURL('**/message-boards',{timeout:15000});
    await page.getByRole('region',{name:'Selected message board'}).waitFor();
    await page.getByRole('heading',{name:'Loading message boards',exact:true}).waitFor({state:'hidden',timeout:15000});
    await page.getByRole('heading',{name:'Loading messages',exact:true}).waitFor({state:'hidden',timeout:15000});
    const channels = page.locator('channel-list .channel-button');
    const firstName = await channels.first().innerText();
    // A denied microphone must surface through Sonner without changing sidebar layout.
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Permission denied', 'NotAllowedError'); };
    });
    const channelBoundsBefore = await channels.first().boundingBox();
    await channels.first().click({button:'right'});
    const joinVoice = page.getByRole('menuitem',{name:'Join voice chat',exact:true});
    await page.waitForFunction(() => Array.from(document.querySelectorAll('[role="menuitem"]')).some(item => item.textContent.includes('Join voice chat') && !item.hasAttribute('disabled') && item.getAttribute('aria-disabled') !== 'true'));
    await joinVoice.click();
    const voiceError = 'Could not join voice chat. Please try again.';
    await page.locator('[data-sonner-toast]').filter({hasText:voiceError}).waitFor();
    assert.equal(await page.locator('channel-list').getByText(voiceError,{exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Retry settings',exact:true}).count(),0);
    assert.deepEqual(await channels.first().boundingBox(),channelBoundsBefore);
    await mkdir('test-results',{recursive:true});
    await page.screenshot({path:'test-results/channel-menu-voice-error-toast.png'});
    await channels.first().click({button:'right'});
    assert.equal(await page.getByRole('menuitem',{name:'Read all',exact:true}).isDisabled(),true);
    await page.getByRole('menuitem',{name:'Pin channel',exact:true}).click();
    const pinned = page.getByRole('list',{name:'Pinned channels',exact:true});
    await pinned.locator('.channel-button').waitFor();
    assert.equal(await pinned.locator('.channel-button').innerText(), firstName);
    await page.getByRole('button',{name:/Create (uncategorized message board|message board in)/}).first().click();
    await page.locator('#create-channel-name').fill('Second pinned board');
    await page.getByRole('button',{name:'Create message board',exact:true}).click();
    await page.getByRole('heading',{name:'Create a message board',exact:true}).waitFor({state:'hidden'});
    await channels.filter({hasText:'Second pinned board'}).click({button:'right'});
    await page.getByRole('menuitem',{name:'Pin channel',exact:true}).click();
    await pinned.locator('.channel-button').nth(1).waitFor();
    await pinned.locator('.channel-button').first().click({button:'right'});
    assert.equal(await page.getByRole('menuitem',{name:'Reorganize pinned channels',exact:true}).count(),0);
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'Edit Pinned channels',exact:true}).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('heading',{name:'Edit Pinned channels',exact:true}).waitFor();
    const rows = dialog.locator('.organization-row');
    const from = await rows.nth(1).boundingBox(), to = await rows.nth(0).boundingBox();
    await page.mouse.move(from.x+20,from.y+from.height/2);
    await page.mouse.down();
    await page.mouse.move(from.x+20,from.y+from.height/2-8,{steps:3});
    await page.mouse.move(to.x+20,to.y+to.height/2-5,{steps:15});
    await page.mouse.up();
    await page.locator('.cdk-drag-preview').waitFor({state:'hidden'});
    await rows.first().filter({hasText:'Second pinned board'}).waitFor();
    assert.match(await rows.first().innerText(),/Second pinned board/);
    await dialog.getByRole('button',{name:'Save changes',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
    assert.match(await pinned.locator('.channel-button').first().innerText(),/Second pinned board/);
    await page.reload();
    await pinned.locator('.channel-button').nth(1).waitFor();
    assert.match(await pinned.locator('.channel-button').first().innerText(),/Second pinned board/);
    await pinned.locator('.channel-button').first().click({button:'right'});
    await page.getByRole('menuitem',{name:'Mute channel',exact:true}).hover();
    const muteSaved = page.waitForResponse(response => {
      const body = response.request().postDataJSON();
      return body?.command === 'social.request' && body.request?.method === 'PUT' && body.request?.path === '/users/me/preferences/channel-notifications';
    });
    muteSaved.catch(() => {});
    await page.getByRole('menuitem',{name:'For 1 hour',exact:true}).click();
    assert.equal((await muteSaved).status(),200);
    await page.reload();
    await pinned.locator('.channel-button').nth(1).waitFor();
    await pinned.locator('.channel-button').first().click({button:'right'});
    await page.getByRole('menuitem',{name:'Change channel mute',exact:true}).waitFor();
    await page.getByRole('menuitem',{name:'Change channel mute',exact:true}).hover();
    await page.getByRole('menuitem',{name:'Unmute channel',exact:true}).click();
    // Post to the unselected channel through the real SDK. Read all must clear
    // its native unread count without navigating away from the selected channel.
    let session = await host.connectCommunity();
    const query = async value => (await session.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:value}}}})).message.args.value.args.value;
    const directory = await query({kind:'channels',args:{page:{cursor:null,limit:100}}});
    const firstID = directory.rows.find(row => row.name === firstName.trim()).channel_id;
    await host.request('network.start');
    const invite = (await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
    peer = await startAccountHost({consent:true},{dataRoot:path.join(dataRoot,'peer'),credentialService:credentialService+'-peer',listenerPort:58819,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});
    await peer.request('account.enroll',{username:'ChannelMenuPeer',passphrase:'Channel menu peer 7!',enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
    const poll=async(read,ready,label)=>{let value;for(let n=0;n<100;n++){value=await read();if(ready(value))return value;await delay(200);}assert.fail(label+': '+JSON.stringify(value));};
    const pending=(await poll(()=>session.client.community.joins({kind:'list'}),value=>value.rows.some(row=>row.username==='ChannelMenuPeer'),'Join request')).rows.find(row=>row.username==='ChannelMenuPeer');
    await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
    await poll(()=>peer.request('setup.poll'),value=>value.phase==='complete','Join completion');await peer.request('network.start');
    const peerPins=await peer.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method:'GET',path:'/users/me/preferences/pinned-channels',query:{},body:null});
    assert.deepEqual(peerPins.body,{channelIDs:[]},'Another community member does not inherit personal pins');
    session = await host.connectCommunity();
    const sender = await peer.connectCommunity();
    const postID = 'post05_'+randomBytes(32).toString('hex');
    const sent = await sender.client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'create_post',args:{
      operation_id:'op05_'+randomBytes(32).toString('hex'),post_id:postID,channel_id:firstID,reply_to_post_id:null,
      body:'Read all acceptance',content_warning:null,attachments:[],mention_profile_ids:[],
    }}}}}});
    assert.equal(sent.message.kind,'command_outcome',JSON.stringify(sent));
    const unread = async () => Number((await query({kind:'unread_state',args:{channel_id:firstID}})).unread_count);
    await poll(unread,count=>count>0,'Unselected channel receives a real unread message');
    // Admission changes the native authorization session. Start the UI read-all
    // checkpoint with a fresh session and the real persisted unread state.
    await page.reload();
    await pinned.locator('.channel-button').nth(1).locator('.unread-count').waitFor();
    session = await host.connectCommunity();
    const selectedURL = page.url();
    await pinned.locator('.channel-button').nth(1).click({button:'right'});
    assert.equal(await page.getByRole('menuitem',{name:'Read all',exact:true}).isEnabled(),true);
    await page.getByRole('menuitem',{name:'Read all',exact:true}).click();
    for (let n=0;n<40 && await unread();n++) await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(await unread(),0);
    await pinned.locator('.channel-button').nth(1).locator('.unread-count').waitFor({state:'hidden'});
    assert.equal(page.url(),selectedURL);
    await pinned.locator('.channel-button').nth(1).click({button:'right'});
    assert.equal(await page.getByRole('menuitem',{name:'Read all',exact:true}).isDisabled(),true);
    await page.keyboard.press('Escape');
    await pinned.locator('.channel-button').first().click({button:'right'});
    await page.getByRole('menuitem',{name:'Unpin channel',exact:true}).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Pinned channels"]')?.querySelectorAll('.channel-button').length === 1);
    await page.reload();
    await pinned.locator('.channel-button').waitFor();
    assert.equal(await pinned.locator('.channel-button').count(),1);
    assert.equal(await pinned.locator('.channel-button').innerText(),firstName);
    assert.deepEqual(failures,[]);
    await mkdir('test-results',{recursive:true});
    await page.screenshot({path:'test-results/channel-menu.png'});
  } catch(error) {
    t.diagnostic(String(error));
    await mkdir('test-results',{recursive:true});
    await page.screenshot({path:'test-results/channel-menu-failure.png'});
    throw error;
  }
});

