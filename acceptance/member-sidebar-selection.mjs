import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('member sidebar stays open through native updates until the user switches back',{timeout:90000},async t=>{
  const root=await testDirectory(t,'member-sidebar-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const password=`Sidebar!7${randomUUID()}`;
  const options={dataRoot:path.join(root,'account'),credentialService,listenerPort:58986,signal:t.signal};
  let host,bridge,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>host?.stop());await attempt(()=>cleanupCredentials(credentialService));
  });
  host=await startAccountHost({consent:true},options);
  await host.request('account.enroll',{username:'SidebarAcceptance',passphrase:password,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'Sidebar acceptance'});
  await host.stop();host=undefined;
  bridge=createBridge({...options,origin:null,frontendRoot:path.resolve('.package-work/ui/browser')});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage();page.setDefaultTimeout(15000);
  await page.goto(`http://127.0.0.1:${bridge.server.address().port}/login`);
  await page.getByLabel('Username',{exact:true}).fill('SidebarAcceptance');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Login',exact:true}).click();
  await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
  await page.getByRole('button',{name:'Show community members',exact:true}).click();
  const members=page.getByRole('region',{name:'Community member sidebar',exact:true});
  await members.waitFor();
  await page.evaluate(()=>{
    window.memberSidebarClosed=false;
    window.memberSidebarObserver=new MutationObserver(()=>{
      const panel=document.querySelector('.community-members-sidebar');
      if(!panel?.getClientRects().length)window.memberSidebarClosed=true;
    });
    window.memberSidebarObserver.observe(document.body,{subtree:true,childList:true,attributes:true});
  });
  const refreshed=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/invoke'
    && response.request().postDataJSON()?.command==='community.list');
  const message=`Sidebar update ${randomUUID()}`;
  await page.getByRole('textbox',{name:'New message text',exact:true}).fill(message);
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  await page.locator('.message-text').filter({hasText:message}).waitFor();
  await refreshed;
  // Cover the periodic native presence refresh as well as the message commit.
  await page.waitForTimeout(6500);
  assert.equal(await page.evaluate(()=>window.memberSidebarClosed),false,'Background updates closed the member sidebar');
  await page.evaluate(()=>window.memberSidebarObserver.disconnect());
  await page.locator('.community-card__channel-count').click();
  await members.waitFor({state:'hidden'});
  assert.equal(await page.locator('channel-list .channel-button').first().isVisible(),true);
});
