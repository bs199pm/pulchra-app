import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {mkdir, writeFile} from 'node:fs/promises';

import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('a new member sees native community downloads in the sidebar banner', {timeout:240000}, async t => {
  const root=await testDirectory(t, 'downloads-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`, bridges=[];
  const pages=[];
  const snapshots=[];
  let browser;
  onCleanup(t, async attempt => {
    if (t.signal.aborted || !snapshots.length) {
      for (const [index,page] of pages.entries()) {
        await attempt(async () => console.log(`Account ${index} at cleanup:`, (await page.locator('body').innerText()).slice(0,5000)));
      }
    }
    await attempt(() => browser?.close());
    for(const [index,bridge] of bridges.entries()) {
      await attempt(() => bridge.server.closeAllConnections()); await attempt(() => bridge.stop());
      if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
      await attempt(() => cleanupCredentials(`${credentialService}${index === 1 ? '-peer' : ''}`));
    }
  });
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  async function account(index,name) {
    const bridge=createBridge({dataRoot:path.join(root,String(index)),credentialService:`${credentialService}${index === 1 ? '-peer' : ''}`,listenerPort:59000+index*100,signal:t.signal});
    bridges.push(bridge); await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
    const page=await browser.newPage({viewport:{width:1200,height:820}});page.setDefaultTimeout(20000); pages.push(page);
    await page.route('**/api/**',async route=>{
      const incoming=route.request();
      const response=await new Promise((resolve,reject)=>{
        const req=request({hostname:'127.0.0.1',port:bridge.server.address().port,path:new URL(incoming.url()).pathname,
          method:incoming.method(),headers:{...incoming.headers(),host:'127.0.0.1:4200'}},res=>{
          const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
        });req.on('error',reject);req.end(incoming.postDataBuffer());
      });
      if(index===1 && incoming.postDataJSON()?.command==='network.downloads') {
        assert.equal(response.status,200,'Download snapshot must use the real SDK host');
        snapshots.push(JSON.parse(response.body).value);
      }
      await route.fulfill(response);
    });
    await page.goto('http://127.0.0.1:4200');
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
  const owner=await account(0,'DownloadOwner');
  await owner.getByRole('button',{name:'Create community',exact:true}).click();
  await owner.getByLabel('Community name',{exact:true}).fill('Download acceptance');
  await owner.getByRole('button',{name:'Create community',exact:true}).click();
  await owner.waitForURL('**/message-boards');
  await owner.getByRole('button',{name:'Community menu',exact:true}).click();
  await owner.getByRole('menuitem',{name:'Manage community',exact:true}).click();
  await owner.locator('hlm-checkbox[formcontrolname=automatic] brn-checkbox').click();
  await owner.getByRole('button',{name:'Save invite settings',exact:true}).click();
  await owner.getByText('Invite settings saved.',{exact:true}).waitFor();
  await owner.getByRole('link',{name:'Back to channels',exact:true}).click();
  for(let i=0;i<12;i++) {
    const body=`Community history ${i+1}`;
    await owner.getByRole('textbox',{name:'New message text',exact:true}).fill(body);
    await owner.getByRole('button',{name:'Send message',exact:true}).click();
    await owner.locator('user-message').getByText(body,{exact:true}).waitFor();
  }
  await owner.getByRole('button',{name:'Community menu',exact:true}).click();
  await owner.getByRole('menuitem',{name:'Share community',exact:true}).click();
  await owner.locator('#community-invite-mode').click();
  await owner.getByRole('option',{name:'Auto-join',exact:true}).click();
  await owner.getByRole('button',{name:'Create invite link',exact:true}).click();
  const invite=await owner.getByLabel('Invite link',{exact:true}).inputValue();
  await owner.getByRole('button',{name:'Close',exact:true}).click();
  const peer=await account(1,'DownloadPeer');
  await peer.getByRole('textbox',{name:'Search public communities or use an invite link',exact:true}).fill(invite);
  await peer.getByRole('button',{name:'Use invite link',exact:true}).click();
  await peer.getByRole('button',{name:'Join community',exact:true}).click();
  const indicator=peer.locator('.community-banner community-downloads button');
  try {
    await indicator.waitFor({timeout:45000});
    await indicator.click();
    await peer.getByRole('region',{name:'Community downloads'}).waitFor();
    assert.match(await peer.getByRole('region',{name:'Community downloads'}).innerText(),/\d+(?: of \d+)? (?:files? downloaded|records? synced)/);
    await mkdir('test-results',{recursive:true});
    await peer.screenshot({path:'test-results/community-downloads.png'});
    await peer.keyboard.press('Escape');
    const open=peer.getByRole('button',{name:'Open Download acceptance',exact:true});
    if(await open.count()) await open.click();
    await peer.locator('user-message').getByText('Community history 12',{exact:true}).waitFor({timeout:45000});
    assert.ok(snapshots.flat().some(row=>['discovering','downloading','waiting'].includes(row.records.phase)), 'Real join exposes work before completion');
    await peer.waitForFunction(()=>!document.querySelector('community-downloads button'),{},{timeout:45000});
    assert.ok(snapshots.flat().some(row=>row.records.phase==='complete'),'Native sync completed');
    t.diagnostic('New member saw the sidebar banner indicator and details, downloaded existing history, and the indicator cleared.');
  } finally {
    await mkdir('test-results',{recursive:true});
    await writeFile('test-results/community-downloads-snapshots.json',JSON.stringify(snapshots,null,2));
  }
});
