import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';

import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('failed board startup recovers from a real native change without navigation', {timeout:240000}, async t => {
  const root=await testDirectory(t, 'startup-recovery-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`, bridges=[];
  const pages=[], eventStreams=new Set();
  let browser;
  onCleanup(t, async attempt => {
    if (t.signal.aborted) {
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
    bridge.server.on('request',(request,response)=>{if(request.url==='/api/events'){eventStreams.add(response);response.once('close',()=>eventStreams.delete(response));}});
    bridges.push(bridge); await new Promise((resolve,reject)=>{bridge.server.once('error',reject);bridge.server.listen(4318,'127.0.0.1',resolve);});
    const page=await browser.newPage({viewport:{width:1200,height:820}});page.setDefaultTimeout(20000); pages.push(page);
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
  const owner=await account(0,'RecoveryOwner');
  await owner.getByRole('button',{name:'Create community',exact:true}).click();
  await owner.getByLabel('Community name',{exact:true}).fill('Recovery acceptance');
  await owner.getByRole('button',{name:'Create community',exact:true}).click();
  await owner.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
  const viewer=await browser.newPage({viewport:{width:1200,height:820}});pages.push(viewer);
  viewer.setDefaultTimeout(20000);
  let unavailable=true,handshakes=0;
  await viewer.route('**/api/invoke',async route=>{
    if(route.request().postDataJSON()?.command==='message.handshake') {
      handshakes++;
      // Inject the observed startup failure only. All successful reads, messages
      // and the recovery notification use the installed SDK and real host.
      if(unavailable) return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({
        code:'host_control_error',error:{code:'internal',display_code:'resource_unavailable',retry:'never'},
      })});
    }
    await route.fallback();
  });
  await viewer.goto('http://127.0.0.1:4200/message-boards');
  await viewer.getByRole('status').filter({hasText:'Waiting for the channel list'}).waitFor();
  const failedUrl=viewer.url();
  // Check that elapsed time alone causes no extra startup reads.
  const failedCount=handshakes;
  await new Promise(resolve=>setTimeout(resolve,3000));
  assert.equal(handshakes,failedCount,'No timer-driven startup retry');
  unavailable=false;
  await owner.getByRole('textbox',{name:'New message text',exact:true}).fill('Recovered without reopening');
  await owner.getByRole('button',{name:'Send message',exact:true}).click();
  await owner.locator('user-message').getByText('Recovered without reopening',{exact:true}).waitFor();
  await new Promise(resolve=>setTimeout(resolve,500));
  assert.equal(handshakes,failedCount,'Message commits cannot repeatedly retry failed startup');
  // Reconnecting the real stream produces the SDK's initial readiness snapshot.
  // The separate native policy test covers policy-unavailable -> ready wakes.
  for(const stream of eventStreams) stream.end();
  await viewer.locator('user-message').getByText('Recovered without reopening',{exact:true}).waitFor();
  assert.equal(viewer.url(),failedUrl);
  assert.equal(await viewer.getByRole('status').filter({hasText:'Waiting for the channel list'}).count(),0);
  const readyCount=handshakes;
  await new Promise(resolve=>setTimeout(resolve,3000));
  assert.equal(handshakes,readyCount,'No startup retries after recovery');
  await mkdir('test-results',{recursive:true});
  await viewer.screenshot({path:'test-results/startup-recovery.png'});
  t.diagnostic(`Rendered board recovered on stream readiness without navigation; ${readyCount-failedCount} recovery handshake(s). Initial failure injected; live two-computer recovery remains a separate acceptance check.`);
});
