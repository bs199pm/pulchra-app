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

test('action controls follow real member permissions', {timeout:240000}, async t => {
  const root=await testDirectory(t, 'permissions-');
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
    await attempt(() => writeFile('test-results/permissions-diagnostics.json',JSON.stringify({requests,snapshots},null,2)));
    for(const [index,bridge] of bridges.entries()) {
      await attempt(() => bridge.server.closeAllConnections()); await attempt(() => bridge.stop());
      if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
      await attempt(() => cleanupCredentials(`${credentialService}${index === 1 ? '-peer' : ''}`));
    }
    for(const log of logs) await attempt(()=>log.close());
  });
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  async function account(index,name) {
    const log=createDebugLog(`test-results/permissions-account-${index}.log`);logs.push(log);
    const bridge=createBridge({dataRoot:path.join(root,String(index)),credentialService:`${credentialService}${index === 1 ? '-peer' : ''}`,listenerPort:59400+index*100,signal:t.signal,log});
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
  const owner=await account(0,'PermissionOwner');
  await owner.getByRole('button',{name:'Create community',exact:true}).click();
  await owner.getByLabel('Community name',{exact:true}).fill('Permission acceptance');
  await owner.getByRole('button',{name:'Create community',exact:true}).click();
  await owner.waitForURL('**/message-boards');
  await owner.getByRole('button',{name:'Community menu',exact:true}).click();
  await owner.getByRole('menuitem',{name:'Share community',exact:true}).click();
  // Native invite creation can conflict with concurrent initial policy publication.
  // Retry only this explicit setup conflict, never the permission assertions.
  for(let attempt=0;attempt<3;attempt++) {
    const result=owner.waitForResponse(response=>response.url().endsWith('/api/invoke') &&
      response.request().postDataJSON()?.command==='community.invites' &&
      response.request().postDataJSON()?.request?.kind==='create');
    await owner.getByRole('button',{name:'Create invite link',exact:true}).click();
    const response=await result;
    if(response.ok()) break;
    assert.equal(response.status(),409,await response.text());
    await owner.getByRole('button',{name:'Create invite link',exact:true}).waitFor();
  }
  const invite=await owner.getByLabel('Invite link',{exact:true}).inputValue();
  await owner.getByRole('button',{name:'Close',exact:true}).click();
  const peer=await account(1,'PermissionPeer');
  await peer.getByRole('textbox',{name:'Search public communities or use an invite link',exact:true}).fill(invite);
  await peer.getByRole('button',{name:'Use invite link',exact:true}).click();
  await peer.getByRole('button',{name:'Request to join',exact:true}).click();
  await owner.getByRole('button',{name:'Community menu',exact:true}).click();
  await owner.getByRole('menuitem',{name:'Manage community',exact:true}).click();
  await owner.getByRole('button',{name:'Approve PermissionPeer',exact:true}).click();
  await owner.getByRole('button',{name:'Confirm decision',exact:true}).click();
  await owner.getByRole('link',{name:'Back to channels',exact:true}).click();
  const open=peer.getByRole('button',{name:'Open Permission acceptance',exact:true});
  await open.waitFor({timeout:45000});
  await open.click();
  await peer.getByRole('textbox',{name:'New message text',exact:true}).waitFor({timeout:45000});
  assert.equal(await owner.getByRole('tab',{name:'Channel Settings',exact:true}).count(),1);
  assert.equal(await peer.getByRole('tab',{name:'Channel Settings',exact:true}).count(),0,
    'Ordinary members get direct notification controls instead of channel settings');
  const notificationBell=peer.getByRole('button',{name:'Channel notifications',exact:true});
  const chooseMute=async label=>{
    const saved=peer.waitForResponse(response=>{
      if (!response.url().endsWith('/api/invoke')) return false;
      const body=response.request().postDataJSON();
      return body?.command==='social.request' && body.request.method==='PUT'
        && body.request.path==='/users/me/preferences/channel-notifications';
    });
    await peer.getByRole('menuitem',{name:label,exact:true}).click();
    assert.equal((await saved).status(),200);
  };
  await notificationBell.click();
  await chooseMute('For 1 hour');
  await notificationBell.click();
  await peer.getByRole('status').filter({hasText:'Muted until'}).waitFor();
  await peer.keyboard.press('Escape');
  await peer.reload();
  await notificationBell.click();
  await peer.getByRole('status').filter({hasText:'Muted until'}).waitFor();
  await chooseMute('Until I turn it back on');
  await peer.setViewportSize({width:390,height:820});
  await notificationBell.click();
  await peer.getByRole('status').filter({hasText:'Muted indefinitely.'}).waitFor();
  await peer.screenshot({path:'test-results/channel-notifications-mobile.png'});
  await chooseMute('Turn notifications on');
  await notificationBell.click();
  await peer.getByRole('status').filter({hasText:'On, unless muted by community settings.'}).waitFor();
  await peer.keyboard.press('Escape');
  await peer.setViewportSize({width:1200,height:820});
  t.diagnostic('Member bell directly mutes and unmutes on desktop and mobile; timed mute survives reload; owner retains settings.');
  const body = 'Permission acceptance message';
  await peer.getByRole('textbox',{name:'New message text',exact:true}).fill(body);
  await peer.getByRole('button',{name:'Send message',exact:true}).click();
  const message=peer.locator('user-message').filter({hasText:body}).first();
  await message.waitFor();
  await peer.getByRole('button',{name:'Community menu',exact:true}).click();
  assert.equal(await peer.getByRole('menuitem',{name:'Manage community',exact:true}).count(),0,
    'An everyone-only member must not be offered community management');
  await peer.keyboard.press('Escape');
  const memberCommunityID=requests.find(row=>row.index===1 && row.command==='permission.administration')
    .request.request.message.value.community_id;
  for (const section of ['roles','roles/channels','roles/categories','members','reports','reports/types','storage']) {
    await peer.goto(new URL(`/community-management/${memberCommunityID}/${section}`,peer.url()).href);
    await peer.waitForURL('**/message-boards');
    assert.equal(await peer.locator('app-community-management').count(),0,
      `An everyone-only member must not open ${section} directly`);
  }
  await message.waitFor();
  t.diagnostic('Everyone-only membership cannot see Manage community or open staff pages by direct URL.');
  await message.getByRole('button',{name:'More message actions',exact:true}).focus();
  await peer.keyboard.press('Enter');
  assert.equal(await peer.getByRole('menuitem',{name:'Pin message',exact:true}).count(),0,
    'An ordinary member must not be offered Pin message');
  await peer.keyboard.press('Escape');
  assert.equal(await peer.getByRole('button',{name:/Create (uncategorized message board|message board in)/}).count(),0,
    'An ordinary member must not be offered channel creation');
  assert.equal(await message.getByRole('button',{name:'Reply',exact:true}).count(),1);
  assert.equal(await message.getByRole('button',{name:'Edit message',exact:true}).count(),1);
  assert.equal(await message.getByRole('button',{name:'Add reaction',exact:true}).count(),0);
  const ownerMessage=owner.locator('user-message').filter({hasText:body}).first();
  await ownerMessage.waitFor();
  await ownerMessage.getByRole('button',{name:'More message actions',exact:true}).focus();
  await owner.keyboard.press('Enter');
  await owner.getByRole('menuitem',{name:'Pin message',exact:true}).click();
  await owner.keyboard.press('Escape');
  t.diagnostic('Member retains posting, editing and replies; owner can pin while member cannot.');

  // Change actual native policy through the same SDK bridge; no fabricated permissions.
  const communityID=requests.find(row=>row.index===0 && row.command==='permission.administration')
    .request.request.message.value.community_id;
  async function admin(operation) {
    return owner.evaluate(async ({communityID,operation}) => {
      const response=await fetch('/api/invoke',{method:'POST',headers:{'Content-Type':'application/json','X-Pulchra-UI':'1'},
        body:JSON.stringify({command:'permission.administration',request:{contract:'app-api/0.5',
          message:{kind:'administration_request',value:{community_id:communityID,operation}}}})});
      if(!response.ok) throw new Error(`Administration HTTP ${response.status}`);
      return (await response.json()).value.message.value;
    },{communityID,operation});
  }
  const catalog=await admin({kind:'list_roles'});
  assert.equal(catalog.kind,'roles');
  const everyone=catalog.rows.find(role=>role.kind==='everyone');
  assert.ok(everyone);
  const scopes=await admin({kind:'list_scopes',scope_kind:'channel',cursor:null,limit:100});
  assert.equal(scopes.kind,'scopes');
  const channelID=scopes.rows.find(row=>row.name==='general').id;
  async function setPermissions(allow,deny=0n) {
    const page=await admin({kind:'read_overwrites',scope:{kind:'channel',id:channelID},target:null,cursor:null,limit:100});
    assert.equal(page.kind,'overwrites');
    const existing=page.rows.find(row=>row.target.kind==='role' && row.target.id===everyone.id);
    const result=await admin({kind:'set_overwrite',operation_id:randomBytes(32).toString('hex'),
      expected_policy_revision:page.policy_revision,scope_id:channelID,
      expected_scope_revision:page.scope_revision,expected_category_revision:page.synced ? page.category?.revision ?? null : null,
      target:{kind:'role',id:everyone.id,revision:everyone.revision},expected_overwrite_revision:existing?.revision ?? null,
      value:{allow:String(allow),deny:String(deny)}});
    assert.equal(result.kind,'saved',JSON.stringify(result));
  }
  await setPermissions(4n | 8n | 64n | 128n);
  await message.getByRole('button',{name:'Add reaction',exact:true}).waitFor({state:'attached'});
  await message.getByRole('button',{name:'More message actions',exact:true}).focus();
  await peer.keyboard.press('Enter');
  await peer.getByRole('menuitem',{name:'Unpin message',exact:true}).waitFor({timeout:20000});
  await peer.getByRole('menuitem',{name:'Unpin message',exact:true}).click();
  await peer.keyboard.press('Escape');
  t.diagnostic('Granting Manage pins enables unpinning on the already-open member page.');
  await setPermissions(0n, 2n | 4n | 8n | 64n | 128n);
  await message.getByRole('button',{name:'Reply',exact:true}).waitFor({state:'detached',timeout:20000});
  assert.equal(await message.getByRole('button',{name:'Edit message',exact:true}).count(),0);
  assert.equal(await message.getByRole('button',{name:'Add reaction',exact:true}).count(),0);
  await message.getByRole('button',{name:'More message actions',exact:true}).focus();
  await peer.keyboard.press('Enter');
  assert.equal(await peer.getByRole('menuitem',{name:'Pin message',exact:true}).count(),0);
  assert.equal(await peer.getByRole('menuitem',{name:'Report message',exact:true}).count(),0);
  assert.equal(await peer.getByRole('menuitem',{name:'Delete message',exact:true}).count(),1,
    'Read-only authors retain their native right to delete their own messages');
  await peer.keyboard.press('Escape');
  t.diagnostic('Revoking permissions removes pin, reaction, edit and reply actions without a reload.');
  passed=true;
});
