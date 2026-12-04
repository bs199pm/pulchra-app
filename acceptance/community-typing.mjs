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

test('typing reaches another member through the channel-presence realtime path', {timeout:240000}, async t => {
  const root=await testDirectory(t, 'typing-');
  await mkdir('test-results',{recursive:true});
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`, bridges=[];
  const pages=[], proxies=[], requests=[], logs=[];
  const snapshots=[];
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
    await attempt(() => writeFile('test-results/typing-diagnostics.json',JSON.stringify({requests,snapshots},null,2)));
    for(const [index,bridge] of bridges.entries()) {
      await attempt(() => bridge.server.closeAllConnections()); await attempt(() => bridge.stop());
      if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
      await attempt(() => cleanupCredentials(`${credentialService}${index === 1 ? '-peer' : ''}`));
    }
    for(const log of logs) await attempt(()=>log.close());
  });
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  async function account(index,name) {
    const log=createDebugLog(`test-results/typing-account-${index}.log`);logs.push(log);
    const bridge=createBridge({dataRoot:path.join(root,String(index)),credentialService:`${credentialService}${index === 1 ? '-peer' : ''}`,listenerPort:59000+index*100,signal:t.signal,log});
    bridges.push(bridge); await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
    const page=await browser.newPage({viewport:{width:1200,height:820}});page.setDefaultTimeout(20000); pages.push(page);
    page.on('response', async response => {
      const incoming=response.request();
      if (!incoming.url().endsWith('/api/invoke')) return;
      const command=incoming.postDataJSON()?.command;
      if (!['message.setTyping','community.updatePresence','community.realtimeSnapshot','community.invites','permission.administration'].includes(command)) return;
      try {
        const body=await response.json();
        requests.push({index,at:Date.now(),command,request:incoming.postDataJSON(),status:response.status(),body});
        if(command==='community.realtimeSnapshot') snapshots.push({index,at:Date.now(),rows:body.value});
      } catch {}
    });
    // Stream each real host's event responses unchanged; buffering them would hide realtime wakes.
    const proxy=createServer((req,res)=>{
      const upstream=request({hostname:'127.0.0.1',port:req.url.startsWith('/api/')?bridge.server.address().port:4200,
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
    await page.getByLabel('Username',{exact:true}).fill(name);
    await page.getByLabel('Password',{exact:true}).fill(passphrase);
    await page.getByLabel('Repeat password',{exact:true}).fill(passphrase);
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Create Account',exact:true}).click();
    await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
    return page;
  }
  const owner=await account(0,'TypingOwner');
  await owner.getByRole('button',{name:'Create community',exact:true}).click();
  await owner.getByLabel('Community name',{exact:true}).fill('Typing acceptance');
  await owner.getByRole('button',{name:'Create community',exact:true}).click();
  await owner.waitForURL('**/message-boards');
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
  await owner.getByRole('button',{name:'Create invite link',exact:true}).click();
  const invite=await owner.getByLabel('Invite link',{exact:true}).inputValue();
  await owner.getByRole('button',{name:'Close',exact:true}).click();
  const peer=await account(1,'TypingPeer');
  await peer.getByRole('textbox',{name:'Search public communities or use an invite link',exact:true}).fill(invite);
  await peer.getByRole('button',{name:'Use invite link',exact:true}).click();
  await peer.getByRole('button',{name:'Join community',exact:true}).click();
  const open=peer.getByRole('button',{name:'Open Typing acceptance',exact:true});
  await open.waitFor({timeout:45000});
  await open.click();
  await peer.getByRole('textbox',{name:'New message text',exact:true}).waitFor({timeout:45000});
  // Presence is the control: the owner must learn the new member's selected channel first.
  const deadline=Date.now()+20000;
  const presenceReceived=()=>snapshots.some(s=>s.index===0 &&
    s.rows?.some(row=>row.username==='TypingPeer' && row.viewing_channel_id));
  while(Date.now()<deadline && !presenceReceived()) {
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.ok(presenceReceived(),'Channel presence reaches the other computer before testing typing');
  for(const [sender,receiver,name] of [[peer,owner,'TypingPeer'],[owner,peer,'TypingOwner']]) {
    const editor=sender.getByRole('textbox',{name:'New message text',exact:true});
    const before=Date.now();
    const sent=sender.waitForResponse(response=>response.url().endsWith('/api/invoke') &&
      response.request().postDataJSON()?.command==='message.setTyping');
    await editor.fill('An unsent draft');
    const response=await sent;
    assert.equal(response.status(),200,await response.text());
    await receiver.locator('users-typing').filter({hasText:name}).waitFor({timeout:2500});
    assert.equal(await receiver.locator('users-typing .typing-avatar').count(), 1,
      'The remote typist has a half-circle profile picture above the composer');
    t.diagnostic(`${name} typing appeared remotely in ${Date.now()-before} ms.`);
    await editor.fill('');
    await receiver.locator('users-typing').waitFor({state:'hidden',timeout:2500});
    await editor.fill('Idle draft');
    await receiver.locator('users-typing').filter({hasText:name}).waitFor({timeout:2500});
    await receiver.locator('users-typing').waitFor({state:'hidden',timeout:6000});
  }
  passed=true;
});
