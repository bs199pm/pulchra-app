import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('owner is online on the hub without an open community profile', {timeout:180000}, async t=>{
  try {
  console.log('Starting hub account presence acceptance');
  const root=await testDirectory(t,'sidebar-presence-');
  const hosts=[],services=[];let bridge,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());
    if(bridge){bridge.server.closeAllConnections();await attempt(()=>bridge.stop());if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));}
    for(const host of hosts)await attempt(()=>host.stop());
    for(const service of services)await attempt(()=>cleanupCredentials(service));
  });
  async function account(name,port){
    console.log('Creating disposable account',name);
    const credentialService='pulchra-account-acceptance-'+randomUUID();services.push(credentialService);
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService,listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,timeout:30000,log:(text,record)=>{if(record?.level==='error')console.log(text,JSON.stringify(record))}});
    hosts.push(host);
    await host.request('account.enroll',{username:name,passphrase:'Acceptance!7'+randomUUID(),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  }
  async function until(read,accept,label){
    const end=Date.now()+30000;let last;
    while(Date.now()<end){const value=await read();last=value;if(accept(value))return value;await delay(250);}
    throw new Error('Timed out: '+label+'; last result: '+JSON.stringify(last));
  }
  const owner=await account('PresenceOwner',59540);
  await owner.request('community.create',{display_name:'Shared community'});
  await owner.request('community.add');
  bridge=createBridge({launch:async()=>owner,signal:t.signal});
  await new Promise(resolve=>bridge.server.listen(4318,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  page.on('response',async r=>{if(r.url().endsWith('/api/community-presence'))console.log('Presence publication',r.status(),r.request().postDataJSON().presence);});
  page.on('pageerror',error=>console.error('Browser error:',error.message));
  await page.goto('http://127.0.0.1:4200/community-hub');
  await page.getByRole('button',{name:'Open communities',exact:true}).click();
  const diagnostics=()=>page.evaluate(()=>{
    const boards=window.ng.getComponent(document.querySelector('site-header')).boards;
    const p=boards.presence;
    return {status:p.localStatus(),scope:p.scope(),authenticated:p.login.authenticated(),visible:p.visibility.visible(),
      client:p.client(),focus:document.hasFocus(),hidden:document.hidden,profile:boards.prototype.profile()?.state};
  });
  await page.getByRole('button',{name:'Open Shared community',exact:true}).locator('[data-status="online"]').waitFor();
  await page.getByRole('button',{name:'Open Shared community',exact:true}).click();
  await page.waitForURL('**/message-boards**');
  await owner.request('community.add');
  await page.goto('http://127.0.0.1:4200/community-hub');
  await page.getByRole('button',{name:'Open communities',exact:true}).click();
  console.log('UI activity',await diagnostics());
  console.log('Native counts', (await owner.request('community.list')).map(row=>({name:row.community_name,counts:row.presence_counts})));
  await until(()=>owner.request('community.list'),rows=>rows[0]?.presence_counts?.online===1,'owner online on hub');
  await page.getByRole('button',{name:'Open Shared community',exact:true}).locator('[data-status="online"]').waitFor({timeout:5000});
  } catch(error) {console.error(error);throw error;}
});
