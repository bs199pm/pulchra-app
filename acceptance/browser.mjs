import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {mkdir, readFile} from 'node:fs/promises';

import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {verifyHeaderTooltips} from './header-tooltips.mjs';
import {verifyPresenceSettings} from './presence-settings.mjs';
import {verifyCommunityEmojis} from './community-emojis.mjs';
import {verifyRevokedInviteDeletion} from './invite-deletion.mjs';

test('browser account and messaging flow uses the production standard-library bridge', {timeout:120000}, async t => {
  const dataRoot=await testDirectory(t, 'browser-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({dataRoot,credentialService,listenerPort:58800,signal:t.signal});
  let browser, peerBridge, peerDataRoot, peer;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close()); await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));

    if(peerBridge) {
      await attempt(() => peerBridge.stop()); await attempt(() => peerBridge.server.closeAllConnections());
      if(peerBridge.server.listening) await attempt(() => new Promise(resolve=>peerBridge.server.close(resolve)));
      await attempt(() => cleanupCredentials(credentialService+'-peer'));

    }
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  page.setDefaultTimeout(15000);
  const failures=[];
  const unavailable=new Set();
  const realtimeReplies=new Map();
  let animatedIcon;
  page.on('pageerror',error=>failures.push(error.message));
  // Isolate test identity while exercising the unchanged browser code and bridge.
  // Angular's real proxy is checked separately by the startup smoke test.
  const routeBrowser = async (targetPage,targetBridge) => targetPage.route('**/api/**',async route=> {
    const incoming=route.request();
    const response=await new Promise((resolve,reject)=> {
      const req=request({hostname:'127.0.0.1',port:targetBridge.server.address().port,path:new URL(incoming.url()).pathname,
        method:incoming.method(),headers:{...incoming.headers(),host:'127.0.0.1:4200'}},res=> {
        const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });req.on('error',reject); req.end(incoming.postDataBuffer());
    });
    if(response.status===501) unavailable.add(incoming.postDataJSON()?.command);
    const command=incoming.method()==='POST' ? incoming.postDataJSON()?.command : undefined;
    if(command==='asset.channelIconImages' && response.status===200) animatedIcon=JSON.parse(response.body).value;
    if (command==='community.updatePresence' || command==='community.realtimeSnapshot') {
      if(response.status===200) realtimeReplies.set(command,response.status);
    }
    await route.fulfill(response);
  });
  await routeBrowser(page,bridge);
  try {
    await page.goto('http://127.0.0.1:4200');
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
    await verifyHeaderTooltips(page);
    t.diagnostic('Both header sheets restore focus without stuck tooltips; fresh hover and keyboard focus still show labels.');
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.getByLabel('Community name',{exact:true}).fill('Browser Community');
    for (const index of [0,1]) {
      const selecting=page.waitForEvent('filechooser');
      await page.locator('.image-option').nth(index).getByRole('button',{name:'Choose',exact:true}).click();
      await (await selecting).setFiles('acceptance/fixtures/emoji.png');
      await page.locator('.image-option').nth(index).getByRole('button',{name:'Change',exact:true}).waitFor();
    }
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.waitForURL('**/message-boards',{timeout:15000});
    await page.getByRole('region',{name:'Selected message board'}).waitFor();
    await page.getByRole('heading',{name:'Loading message boards',exact:true}).waitFor({state:'hidden',timeout:15000});
    await page.getByRole('heading',{name:'Loading messages',exact:true}).waitFor({state:'hidden',timeout:15000});
    assert.equal(await page.getByText('Community created, but its images could not be saved. Open Community settings to add them.',{exact:true}).count(),0);
    await page.waitForFunction(() => {
      const images=[...document.querySelectorAll('.community-banner community-card img')];
      return images.length===2 && images.every(image=>image.complete && image.naturalWidth>0 && image.src.startsWith('data:image/webp;'));
    });
    const body = 'Hello from the migrated frontend';
    await page.getByRole('textbox',{name:'New message text',exact:true}).fill(body);
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="New message text"]')?.textContent === '',{},{timeout:15000});
    await page.locator('user-message').getByText(body,{exact:true}).waitFor({timeout:15000});
    await verifyCommunityEmojis(page);
    t.diagnostic('Management emoji upload appears in picker; picker upload appears in management; removal/cancel and reload persistence passed.');
    await verifyPresenceSettings(page);
    t.diagnostic('Presence is controlled from Privacy settings, absent from the sidebar, and persists off/on across reloads.');
    await page.getByRole('button',{name:'Open account menu',exact:true}).click();
    await page.getByRole('button',{name:'Log out',exact:true}).click();
    await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor({timeout:15000});
    await page.getByLabel('Username',{exact:true}).fill(username);
    await page.getByLabel('Password',{exact:true}).fill(passphrase);
    await page.getByRole('button',{name:'Login',exact:true}).click();
    await page.waitForURL('**/message-boards',{timeout:15000});
    await page.locator('user-message').getByText(body,{exact:true}).waitFor({timeout:15000});
    t.diagnostic('Browser verified account creation, community creation, channel load, message send, logout, login, and saved history.');
    await page.getByRole('button',{name:/Create (uncategorized message board|message board in)/}).first().click();
    await page.locator('#create-channel-name').fill('Icon board');
    const iconPicker=page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'Choose image',exact:true}).click();
    await (await iconPicker).setFiles('acceptance/fixtures/animated.png');
    await page.getByRole('heading',{name:'Crop channel icon'}).waitFor();
    await page.getByRole('button',{name:'Use picture',exact:true}).click();
    await page.getByRole('button',{name:'Change image',exact:true}).waitFor();
    await page.getByRole('button',{name:'Create message board',exact:true}).click();
    await page.getByRole('heading',{name:'Create a message board',exact:true}).waitFor({state:'hidden',timeout:15000});
    assert.equal(animatedIcon.media_type,'image/apng');
    assert.equal(animatedIcon.still.media_type,'image/webp');
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Share community',exact:true}).click();
    await page.getByRole('button',{name:'Create invite link',exact:true}).click();
    await page.getByLabel('Invite link',{exact:true}).waitFor({timeout:15000});
    const invite=await page.getByLabel('Invite link',{exact:true}).inputValue();
    assert.match(invite,/^https:\/\/pulchra\.mors\/join\//);
    const downloading=page.waitForEvent('download');
    await page.getByRole('button',{name:'Save invitation file',exact:true}).click();
    const download=await downloading;
    await download.saveAs(path.join(dataRoot,'invitation.txt'));
    assert.equal((await readFile(path.join(dataRoot,'invitation.txt'),'utf8')).trim(),invite);
    t.diagnostic('Browser verified selected community images, channel icon creation, and invitation-file download.');
    await page.getByRole('button',{name:'Close',exact:true}).click();
    const boardHeader=await page.locator('.community-banner community-card').evaluate(element=>({
      height:element.getBoundingClientRect().height,
      images:[...element.querySelectorAll('img')].map(image=>image.src),
      title:element.querySelector('h2')?.textContent,
    }));
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
    await page.getByRole('link',{name:'Display & Accessibility',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'Refresh access',exact:true}).count(),0);
    const managementHeader=page.locator('.community-banner community-card');
    assert.deepEqual(await managementHeader.evaluate(element=>({
      height:element.getBoundingClientRect().height,
      images:[...element.querySelectorAll('img')].map(image=>image.src),
      title:element.querySelector('h2')?.textContent,
    })),boardHeader);
    await mkdir('test-results',{recursive:true});
    await page.screenshot({path:'test-results/management-sidebar.png'});
    // Leave management open without clicking anything: the production page
    // must recheck native access on its own, including on a quiet community.
    const accessRefresh=await page.waitForResponse(response=>{
      const incoming=response.request();
      if(incoming.method()!=='POST'||!incoming.url().endsWith('/api/invoke'))return false;
      const body=incoming.postDataJSON();
      return body.command==='permission.administration' && body.request?.message?.value?.operation?.kind==='capabilities';
    },{timeout:35000});
    assert.equal(accessRefresh.status(),200);
    assert.equal((await accessRefresh.json()).value.message.value.kind,'capabilities');
    assert.equal(await page.getByRole('button',{name:'Refresh access',exact:true}).count(),0);
    t.diagnostic('Management header matches the board card and access rechecks automatically without interaction.');
    const replacement=page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'Change profile picture',exact:true}).click();
    await (await replacement).setFiles('acceptance/fixtures/emoji.png');
    await page.getByRole('button',{name:'Remove banner',exact:true}).click();
    await page.getByRole('button',{name:'Save changes',exact:true}).click();
    await page.getByText('Community profile saved.',{exact:true}).waitFor();
    await page.getByRole('link',{name:'Back to channels',exact:true}).click();
    await page.waitForFunction(() => {
      const images=[...document.querySelectorAll('.community-banner community-card img')];
      return images.length===1 && images[0].complete && images[0].naturalWidth>0;
    });
    assert.equal(await page.locator('.community-banner').evaluate(element => element.getBoundingClientRect().height), boardHeader.height,
      'Removing the banner preserves the community sidebar header height');
    t.diagnostic('Community settings saved a browser-selected replacement avatar and removed the banner.');
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
    await verifyRevokedInviteDeletion(page);
    t.diagnostic('Created and revoked an invite, cancelled deletion, confirmed deletion, and verified absence after reload; active invites retain Revoke only.');
    await page.getByRole('link',{name:'Back to channels',exact:true}).click();
    peerDataRoot=await testDirectory(t, 'browser-peer-');
    peerBridge=createBridge({dataRoot:peerDataRoot,credentialService:credentialService+'-peer',listenerPort:58801,signal:t.signal});
    await new Promise(resolve=>peerBridge.server.listen(0,'127.0.0.1',resolve));
    peer=await browser.newPage(); peer.setDefaultTimeout(15000);
    peer.on('pageerror',error=>failures.push(error.message));
    await routeBrowser(peer,peerBridge);
    await peer.goto('http://127.0.0.1:4200');
    await peer.getByLabel('Username',{exact:true}).fill('InvitationPeer');
    await peer.getByLabel('Password',{exact:true}).fill(passphrase);
    await peer.getByLabel('Repeat password',{exact:true}).fill(passphrase);
    await peer.getByRole('button',{name:'Continue',exact:true}).click();
    await peer.getByRole('button',{name:'Continue',exact:true}).click();
    await peer.getByRole('button',{name:'Create Account',exact:true}).click();
    await peer.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
    await peer.getByRole('textbox',{name:'Search public communities or use an invite link',exact:true}).fill(invite);
    await peer.getByRole('button',{name:'Use invite link',exact:true}).click();
    try {
      await peer.waitForURL('**/join/*');
      await peer.getByRole('heading',{name:'Browser Community',exact:true}).waitFor();
    } catch(error) { console.log('Invitation peer UI:',await peer.locator('body').innerText()); throw error; }
    t.diagnostic('A second real account pasted an invite link and displayed the native join preview.');
    await peer.getByRole('button',{name:'Request to join',exact:true}).click();
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
    await page.getByRole('button',{name:'Approve InvitationPeer',exact:true}).waitFor({timeout:25000});
    await page.getByRole('button',{name:'Approve InvitationPeer',exact:true}).click();
    await page.getByRole('button',{name:'Confirm decision',exact:true}).click();
    await peer.getByRole('button',{name:'Open Browser Community',exact:true}).waitFor({timeout:30000});
    await peer.getByRole('button',{name:'Open Browser Community',exact:true}).click();
    await peer.waitForURL('**/message-boards',{timeout:30000});
    await peer.getByRole('region',{name:'Selected message board'}).waitFor({timeout:30000});
    await peer.getByRole('heading',{name:'Loading message boards',exact:true}).waitFor({state:'hidden',timeout:30000});
    t.diagnostic('Native pending-request review admitted the second account through the migrated UI.');
    assert.deepEqual([...unavailable],[], 'main browser flow has no unsupported SDK calls');
    assert.equal(realtimeReplies.get('community.updatePresence'),200);
    assert.equal(realtimeReplies.get('community.realtimeSnapshot'),200);
    assert.equal(await page.getByText('This feature is unavailable in this version of Pulchra.',{exact:true}).count(),0);
    t.diagnostic('Presence and realtime snapshots succeeded; no unsupported calls or missing-feature alert.');
    assert.deepEqual(failures,[]);
  } catch(error) {
    if(peer) console.log('Peer UI at failure:',(await peer.locator('body').innerText()).slice(0,4500));
    console.log('Visible UI at failure:',(await page.locator('body').innerText()).slice(0,4500));
    console.log('Browser errors:',failures);
    throw error;
  }
});
