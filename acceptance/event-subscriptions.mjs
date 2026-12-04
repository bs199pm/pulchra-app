import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {startAccountHost} from '@pulchra/standard-library';

test('management views stay idle and refresh after native changes',{timeout:90000},async t=>{
  const root=await testDirectory(t, 'subscriptions-');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  const hints=[];
  const bridge=createBridge({origin:null,dataRoot:root,credentialService:service,listenerPort:58895,
    launch:async(...args)=>{const host=await startAccountHost(...args);return {...host,async *changes(options){for await(const value of host.changes(options)){hints.push(value.topics);yield value;}}};},
    signal:t.signal,binary:process.env.PULCHRA_TEST_HOST,frontendRoot:path.resolve('.package-work/ui/browser')});
  let browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());await attempt(() => bridge.stop());await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening)await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(service));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();page.setDefaultTimeout(15000);
  const requests=[];
  page.on('request',request=>{if(request.url().endsWith('/api/invoke'))requests.push(request.postDataJSON());});
  await page.goto(`http://127.0.0.1:${bridge.server.address().port}`);
  const secret=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username',{exact:true}).fill('SubscriptionAcceptance');
  await page.getByLabel('Password',{exact:true}).fill(secret);await page.getByLabel('Repeat password',{exact:true}).fill(secret);
  await page.getByRole('button',{name:'Continue',exact:true}).click();await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
  await page.getByRole('button',{name:'Create community',exact:true}).click();await page.getByLabel('Community name',{exact:true}).fill('Subscriptions');
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
  await page.getByRole('button',{name:'Community menu',exact:true}).click();
  await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
  await page.getByRole('link',{name:'Invite Management',exact:true}).click();
  const defaults=page.getByLabel('Default lifetime (hours)',{exact:true});await defaults.waitFor();
  const count=()=>requests.filter(row=>row.request?.message?.value?.operation?.kind==='read_invite_policy').length;
  await page.waitForTimeout(1000);const before=count();assert(before>0,'Observed the initial policy query');
  await page.waitForTimeout(5500);const idle=count()-before;
  t.diagnostic(`Invite-policy reads during 5.5 seconds idle: ${idle}`);
  assert.equal(idle,0,'Idle management page must not poll invite policy');
  const hours=await page.evaluate(async()=>{
    const community_id=location.pathname.split('/')[2];
    const invoke=async operation=>{
      const response=await fetch('/api/invoke',{method:'POST',headers:{'Content-Type':'application/json','X-Pulchra-UI':'1'},
        body:JSON.stringify({command:'permission.administration',request:{contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id,operation}}}})});
      const result=await response.json();if(!response.ok)throw new Error('Native write failed');return result.value.message.value;
    };
    const current=await invoke({kind:'read_invite_policy'});
    const value={...current.value,default_duration_ms:current.value.default_duration_ms===3600000?7200000:3600000};
    const result=await invoke({kind:'set_invite_policy',operation_id:Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join(''),
      expected_policy_revision:current.policy_revision,value,make_private:false});
    if(result.kind!=='saved')throw new Error(`Policy write: ${result.kind}`);
    return String(value.default_duration_ms/3600000);
  });
  await page.waitForFunction(value=>document.querySelector('#invite-default-hours')?.value===value,hours,{timeout:3000}).catch(async error=>{
    t.diagnostic(JSON.stringify({hints,reads:count(),hours,form:await defaults.inputValue(),visible:(await page.locator('app-community-invite-policy').innerText()).slice(0,1500)}));throw error;
  });
  t.diagnostic('Native policy change reached the mounted editor through the event subscription.');
  await page.getByRole('link',{name:'Storage & Networking',exact:true}).click();
  const copies=page.getByLabel('Device copies',{exact:true});await copies.waitFor();
  const storageReads=()=>requests.filter(row=>['read_replication_policy','read_cleanup'].includes(row.request?.message?.value?.operation?.kind)).length;
  await page.waitForTimeout(1000);const storageBefore=storageReads();assert(storageBefore>=2);
  await page.waitForTimeout(5500);
  assert.equal(storageReads()-storageBefore,0,'Idle replication and cleanup editors must not poll');
  t.diagnostic('Replication and cleanup reads during 5.5 seconds idle: 0');
  const desired=await page.evaluate(async()=>{
    const invoke=async operation=>{
      const response=await fetch('/api/invoke',{method:'POST',headers:{'Content-Type':'application/json','X-Pulchra-UI':'1'},
        body:JSON.stringify({command:'permission.administration',request:{contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:location.pathname.split('/')[2],operation}}}})});
      if(!response.ok)throw new Error('Native replication operation failed');return (await response.json()).value.message.value;
    };
    const current=await invoke({kind:'read_replication_policy'});
    if(current.kind!=='replication_policy')throw new Error(`Replication read: ${current.kind}`);
    const state=current.value,value={...state.value,desired_copies:state.value.desired_copies===1?2:1};
    const saved=await invoke({kind:'save_replication_policy',operation_id:Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join(''),
      expected_policy_revision:state.policy_revision,expected_revision:state.revision,value});
    if(saved.kind!=='replication_policy_saved')throw new Error(`Replication write: ${saved.kind}`);
    return String(value.desired_copies);
  });
  await page.waitForFunction(value=>document.querySelector('#replication-copies')?.value===value,desired,{timeout:3000});
  t.diagnostic('Native replication change reached the mounted editor through the event subscription.');

});
