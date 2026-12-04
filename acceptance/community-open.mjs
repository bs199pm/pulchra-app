import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {createServer, request} from 'node:http';
import {mkdir, writeFile} from 'node:fs/promises';

import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {createDebugLog} from '../desktop/debug-log.mjs';

let receivingMemberTested=false;
let fixtureFailed=false;
const ownerOffline=process.env.PULCHRA_ACCEPTANCE_OWNER_OFFLINE==='1';
for (let trial=0;trial<8;trial++) {
  test(`existing member reopens with ${ownerOffline?'all other members offline':'an offline member'} within five seconds (fixture ${trial+1})`, {timeout:240000}, async t => {
    if (receivingMemberTested) {t.skip('Receiving-member fixture already exercised');return;}
    if (fixtureFailed) {t.skip('An earlier fixture failed; preserve its diagnostics');return;}
    try { await verifyReopening(t); } catch (error) { fixtureFailed=true; console.error(error); throw error; }
  });
}
test('exercised the requested existing-member scenario', () => assert.ok(receivingMemberTested));

async function verifyReopening(t) {
  const root=await testDirectory(t, 'community-open-');
  await mkdir('test-results',{recursive:true});
  const bridges=[];
  const pages=[], proxies=[], requests=[], logs=[], hostOptions=[], passwords=[];
  const timings={offlineMs:ownerOffline?0:60000,ownerOffline};
  let browser, passed=false;
  onCleanup(t, async attempt => {
    if (!passed) {
      for (const [index,page] of pages.entries()) {
        await attempt(async () => console.log(`Account ${index} at cleanup:`, (await page.locator('body').innerText()).slice(0,5000)));
      }
    }
    await attempt(() => browser?.close());
    for (const proxy of proxies) {
      await attempt(() => proxy.closeAllConnections());
      await attempt(() => new Promise(resolve => proxy.close(resolve)));
    }
    await attempt(() => writeFile('test-results/community-open-diagnostics.json',JSON.stringify({passed,timings,requests},null,2)));
    for(const [index,bridge] of bridges.entries()) {
      await attempt(() => bridge.server.closeAllConnections()); await attempt(() => bridge.stop());
      if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
      await attempt(() => cleanupCredentials(hostOptions[index].credentialService));
    }
    for(const log of logs) await attempt(()=>log.close());
  });
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  async function account(index,name) {
    const log=createDebugLog(`test-results/community-open-account-${index}.log`);logs.push(log);
    hostOptions[index]={dataRoot:path.join(root,String(index)),credentialService:`pulchra-account-acceptance-${randomUUID()}`,listenerPort:59200+index*100,binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal,log};
    const bridge=createBridge(hostOptions[index]);
    bridges.push(bridge); await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
    const page=await browser.newPage({viewport:{width:1200,height:820}});page.setDefaultTimeout(20000); pages.push(page);
    await page.addInitScript(() => {
      window.rulesScreenShown=false;
      new MutationObserver(() => {
        if ([...document.querySelectorAll('h1')].some(heading=>heading.textContent==='Community rules & terms'))
          window.rulesScreenShown=true;
      }).observe(document,{subtree:true,childList:true,characterData:true});
    });
    page.on('response', async response => {
      const incoming=response.request();
      if (!incoming.url().endsWith('/api/invoke')) return;
      const command=incoming.postDataJSON()?.command;
      if (!['profile.state','community.updatePresence','community.realtimeSnapshot','community.invites','permission.administration'].includes(command)) return;
      try {
        const body=await response.json();
        requests.push({index,at:Date.now(),command,request:incoming.postDataJSON(),status:response.status(),body});
      } catch {}
    });
    // Stream each real host's event responses unchanged; buffering them would hide realtime wakes.
    const proxy=createServer((req,res)=>{
      const upstream=request({hostname:'127.0.0.1',port:req.url.startsWith('/api/')?bridges[index].server.address().port:4200,
        path:req.url,method:req.method,headers:{...req.headers,host:'127.0.0.1:4200',origin:'http://127.0.0.1:4200'}},reply=>{
        res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);
      });
      upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});
      res.on('close',()=>upstream.destroy());req.pipe(upstream);
    });
    proxies.push(proxy);await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
    await page.goto(`http://127.0.0.1:${proxy.address().port}`);
    await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor();
    const passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;
    passwords[index]=passphrase;
    await page.getByLabel('Username',{exact:true}).fill(name);
    await page.getByLabel('Password',{exact:true}).fill(passphrase);
    await page.getByLabel('Repeat password',{exact:true}).fill(passphrase);
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Create Account',exact:true}).click();
    await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
    return page;
  }
  const owner=await account(0,'OpenOwner');
  await owner.getByRole('button',{name:'Create community',exact:true}).click();
  await owner.getByLabel('Community name',{exact:true}).fill('Open acceptance');
  for (const index of [0,1]) {
    const selecting=owner.waitForEvent('filechooser');
    await owner.locator('.image-option').nth(index).getByRole('button',{name:'Choose',exact:true}).click();
    await (await selecting).setFiles('acceptance/fixtures/emoji.png');
    await owner.locator('.image-option').nth(index).getByRole('button',{name:'Change',exact:true}).waitFor();
  }
  await owner.getByRole('button',{name:'Create community',exact:true}).click();
  await owner.waitForURL('**/message-boards',{timeout:45000});
  await owner.getByRole('button',{name:'Community menu',exact:true}).click();
  await owner.getByRole('menuitem',{name:'Manage community',exact:true}).click();
  await owner.locator('hlm-checkbox[formcontrolname=automatic] brn-checkbox').click();
  const saved=owner.waitForResponse(response=>response.url().endsWith('/api/invoke') &&
    response.request().postDataJSON()?.command==='permission.administration' &&
    response.request().postData().includes('set_invite_policy'));
  await owner.getByRole('button',{name:'Save invite settings',exact:true}).click();
  const saveResponse=await saved;
  assert.equal(saveResponse.status(),200,await saveResponse.text());
  await owner.getByText('Invite settings saved.',{exact:true}).waitFor();
  await owner.getByRole('link',{name:'Back to channels',exact:true}).click();
  await owner.getByRole('button',{name:'Community menu',exact:true}).click();
  await owner.getByRole('menuitem',{name:'Share community',exact:true}).click();
  await owner.locator('#community-invite-mode').click();
  await owner.getByRole('option',{name:'Auto-join',exact:true}).click();
  await owner.getByLabel('Maximum joins',{exact:true}).fill('2');
  await owner.getByRole('button',{name:'Create invite link',exact:true}).click();
  const invite=await owner.getByLabel('Invite link',{exact:true}).inputValue();
  await owner.getByRole('button',{name:'Close',exact:true}).click();
  const peer=await account(1,'OpenPeer');
  await peer.getByRole('textbox',{name:'Search public communities or use an invite link',exact:true}).fill(invite);
  await peer.getByRole('button',{name:'Use invite link',exact:true}).click();
  await peer.getByRole('button',{name:'Join community',exact:true}).click();
  const open=peer.getByRole('button',{name:'Open Open acceptance',exact:true});
  await open.waitFor({timeout:45000});
  const openedAt=Date.now();
  await open.click();
  await peer.getByRole('textbox',{name:'New message text',exact:true}).waitFor({timeout:45000});
  const openedIn=Date.now()-openedAt;
  timings.firstOpenMs=openedIn;
  t.diagnostic(`Member opened community in ${openedIn} ms.`);
  const ruleReads=requests.filter(row=>row.index===1 && row.command==='permission.administration' && row.request?.request?.message?.value?.operation?.kind==='read_rules');
  assert.ok(ruleReads.some(row=>row.body?.value?.message?.value?.enabled===false),'Real host confirms that no rules are enabled');
  assert.equal(await peer.getByRole('heading',{name:'Community rules & terms',exact:true}).count(),0);
  assert.equal(await peer.evaluate(()=>window.rulesScreenShown),false,'No rules screen is shown while connecting to a community without rules');
  const profile=index=>requests.find(row=>row.index===index && row.command==='profile.state' && row.body?.value?.state==='ready')?.body.value;
  assert.ok(profile(0)?.identity_id && profile(1)?.identity_id);
  if (!ownerOffline && profile(0).identity_id>profile(1).identity_id) {
    passed=true;
    t.skip('Generated member is the dialer; select a receiving-member fixture');
    return;
  }
  if (ownerOffline) {
    // Ensure the real member has received the branding before removing every
    // peer. Restarting its host then proves access uses persisted local state.
    await peer.waitForFunction(()=>{
      const images=[...document.querySelectorAll('.community-banner community-card img')];
      return images.length===2 && images.every(image=>image.complete && image.naturalWidth>0);
    },null,{timeout:15000});
    await owner.goto('about:blank');
    await bridges[0].stop();
    bridges[0].server.closeAllConnections();
    await new Promise(resolve=>bridges[0].server.close(resolve));
  } else {
    // Existing communities include offline members/bots. Their failed dials
    // must not stop the owner from accepting and serving the returning member.
    const offline=await account(2,'OfflinePeer');
    await offline.getByRole('textbox',{name:'Search public communities or use an invite link',exact:true}).fill(invite);
    await offline.getByRole('button',{name:'Use invite link',exact:true}).click();
    await offline.getByRole('button',{name:'Join community',exact:true}).click();
    await offline.getByRole('button',{name:'Open Open acceptance',exact:true}).click();
    await offline.getByRole('textbox',{name:'New message text',exact:true}).waitFor({timeout:45000});
    if(profile(0).identity_id>profile(2).identity_id) {
      passed=true;
      t.skip('Select a fixture where the owner also dials the offline member');
      return;
    }
    const projected=()=>[0,1].every(index=>requests.some(row=>row.index===index &&
      row.command==='community.realtimeSnapshot' && row.body?.value?.some(profile=>profile.username==='OfflinePeer')));
    const projectionDeadline=Date.now()+20000;
    while(!projected() && Date.now()<projectionDeadline) await new Promise(resolve=>setTimeout(resolve,100));
    assert.ok(projected(),'Both online hosts know the third member before it goes offline');
    await offline.goto('about:blank');
    await bridges[2].stop();
    bridges[2].server.closeAllConnections();
    await new Promise(resolve=>bridges[2].server.close(resolve));
  }
  receivingMemberTested=true;
  // Also exercise an existing member after its native process is fully stopped.
  await peer.goto('about:blank');
  await bridges[1].stop();
  bridges[1].server.closeAllConnections();
  await new Promise(resolve=>bridges[1].server.close(resolve));
  // Let the other computer observe the member going offline and enter retry.
  await new Promise(resolve=>setTimeout(resolve,timings.offlineMs));
  bridges[1]=createBridge(hostOptions[1]);
  await new Promise(resolve=>bridges[1].server.listen(0,'127.0.0.1',resolve));
  await peer.goto(`http://127.0.0.1:${proxies[1].address().port}`);
  await peer.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
  await peer.getByLabel('Username',{exact:true}).fill('OpenPeer');
  await peer.getByLabel('Password',{exact:true}).fill(passwords[1]);
  const reopenedAt=Date.now();
  await peer.getByRole('button',{name:'Login',exact:true}).click();
  await peer.getByRole('textbox',{name:'New message text',exact:true}).waitFor({timeout:15000});
  timings.messageReadyMs=Date.now()-reopenedAt;
  t.diagnostic(`Existing member message view reopened in ${timings.messageReadyMs} ms.`);
  await peer.waitForFunction(()=>{
    const images=[...document.querySelectorAll('.community-banner community-card img')];
    return images.length===2 && images.every(image=>image.complete && image.naturalWidth>0);
  },null,{timeout:5000});
  const reopenedIn=Date.now()-reopenedAt;
  timings.existingReopenMs=reopenedIn;
  t.diagnostic(`Existing member reopened after host restart in ${reopenedIn} ms.`);
  assert.ok(reopenedIn<5000,`Existing membership must reopen within 5 seconds, took ${reopenedIn} ms`);
  assert.equal(await peer.evaluate(()=>window.rulesScreenShown),false);
  if (ownerOffline) {
    await peer.getByRole('textbox',{name:'New message text',exact:true}).fill('Message created while every peer is offline');
    await peer.getByRole('button',{name:'Send message',exact:true}).click();
    await peer.locator('user-message').filter({hasText:'Message created while every peer is offline'}).waitFor({timeout:5000});
    t.diagnostic('Member read cached branding and created a message with the creator stopped.');
  }
  passed=true;
}
