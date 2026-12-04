import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {createServer, request} from 'node:http';
import {randomUUID, randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('live community history inserts rows without removing the existing table rows', {timeout:120000}, async t => {
  const dataRoot=await testDirectory(t,'history-live-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({dataRoot,credentialService,listenerPort:59730,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});
  const proxy=createServer((req,res)=>{
    const upstream=request({hostname:'127.0.0.1',port:req.url.startsWith('/api/')?bridge.server.address().port:4200,
      path:req.url,method:req.method,headers:{...req.headers,host:'127.0.0.1:4200',origin:'http://127.0.0.1:4200'}},reply=>{
      res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);
    });
    upstream.on('error',()=>res.destroy());res.on('close',()=>upstream.destroy());req.pipe(upstream);
  });
  let browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());
    await attempt(()=>proxy.closeAllConnections());
    if(proxy.listening)await attempt(()=>new Promise(resolve=>proxy.close(resolve)));
    await attempt(()=>bridge.stop());
    await attempt(()=>bridge.server.closeAllConnections());
    if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const account=await bridge.open();
  await account.request('account.enroll',{username:'HistoryLiveOwner',passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await account.request('community.create',{display_name:'Live history acceptance'});
  const createRole=async name=>{
    const session=await account.connectCommunity();
    const roles=await session.client.permission.admin({kind:'list_roles'});
    const result=await session.client.permission.admin({kind:'create_role',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:roles.policy_revision,
      role:{id:randomBytes(32).toString('hex'),kind:'custom',name,description:'',color:null,permissions:'1',mentionable:false,display_separately:false,revision:'1'}});
    assert.equal(result.kind,'saved',JSON.stringify(result));
  };
  await createRole('Existing history row');
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage();page.setDefaultTimeout(20000);
  const community=(await account.request('community.list')).find(row=>row.active);
  await page.goto(`http://127.0.0.1:${proxy.address().port}/community-management/${community.community_id}/audit`);
  await page.locator('tbody tr').filter({hasText:'Existing history row'}).waitFor();
  await page.evaluate(()=>{
    const region=document.querySelector('[aria-label="History records"]');
    const row=[...region.querySelectorAll('tbody tr')].find(row=>row.textContent.includes('Existing history row'));
    window.historyObservation={row,removed:false,empty:false,scrollTop:region.scrollTop};
    new MutationObserver(records=>{
      const state=window.historyObservation;
      for(const record of records)for(const node of record.removedNodes)
        if(node===state.row || node.contains?.(state.row))state.removed=true;
      if(!region.querySelector('tbody a'))state.empty=true;
    }).observe(region,{childList:true,subtree:true});
  });
  // Delay only the browser's audit response to expose clearing during a refresh.
  await page.route('**/api/invoke',async route=>{
    if(JSON.stringify(route.request().postDataJSON()).includes('"audit"'))await delay(300);
    await route.continue();
  });
  for(const name of ['New history row 1','New history row 2']){
    await createRole(name);
    await page.locator('tbody tr').filter({hasText:name}).waitFor();
  }
  const observed=await page.evaluate(()=>{
    const state=window.historyObservation;
    return {removed:state.removed,empty:state.empty,connected:state.row.isConnected,
      scrollTop:document.querySelector('[aria-label="History records"]').scrollTop};
  });
  assert.deepEqual(observed,{removed:false,empty:false,connected:true,scrollTop:0});
  t.diagnostic('Two real policy events inserted visible history rows while retaining the original row DOM node.');
});
