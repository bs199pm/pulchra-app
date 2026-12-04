import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {randomBytes, randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('join preview fetches current images and member count after invitation creation', {timeout:120000}, async t => {
  const root=await testDirectory(t,'community-preview-');
  const services=new Map(['Owner','Member','Viewer'].map(name=>[name,'pulchra-account-acceptance-'+randomUUID()]));
  const hosts=[]; let bridge,browser,page;
  onCleanup(t,async attempt=>{
    if(!t.passed && page) await attempt(async()=>{t.diagnostic(`Browser URL: ${page.url()}\n${(await page.locator('body').innerText()).slice(0,4000)}`);
      await page.screenshot({path:'test-results/community-preview-failure.png'});});
    await attempt(()=>browser?.close()); await attempt(()=>bridge?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    for(const host of hosts.reverse())await attempt(()=>host.stop());
    for(const service of services.values())await attempt(()=>cleanupCredentials(service));
  });
  const open=async(name,port)=>{
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:services.get(name),
      listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal,log:()=>{}});
    hosts.push(host);
    await host.request('account.enroll',{username:'Preview'+name,passphrase:'Acceptance!7'+randomBytes(24).toString('hex'),
      enable_mfa:false,enable_windows_hello:false,focus_pin:null});
    return host;
  };
  const poll=async(read,ready)=>{
    for(let i=0;i<100;i++){const value=await read();if(ready(value))return value;await delay(100);}
    assert.fail('Timed out waiting for admission');
  };
  const owner=await open('Owner',58954);
  await owner.request('community.create',{display_name:'Preview before edits'});
  await owner.request('network.start');
  let session=await owner.connectCommunity();
  const invite=(await session.client.community.invites({kind:'create',use_limit:10,approval_mode:'approval_required'})).items.at(-1);
  const member=await open('Member',58955);
  await member.request('setup.inspect',{invite_uri:invite.invite_uri}); await member.request('setup.confirm');
  const pending=(await poll(()=>session.client.community.joins({kind:'list'}),v=>v.rows.length)).rows[0];
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
    identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  await poll(()=>member.request('setup.poll'),v=>v.phase==='complete');
  session=await owner.connectCommunity();
  const current=await session.client.community.branding({kind:'get'});
  const bytes=(await readFile('acceptance/fixtures/emoji.png')).toString('base64');
  await session.client.community.branding({kind:'update',expected_revision:current.revision,name:'Current preview',description:'Changed after the invitation',
    icon:{kind:'replace',content_base64:bytes},banner:{kind:'replace',content_base64:bytes}});
  const viewer=await open('Viewer',58956);
  const preview=(await viewer.request('setup.inspect',{invite_uri:invite.invite_uri})).preview;
  assert.equal(preview.community_name,'Current preview');
  assert.equal(preview.description,'Changed after the invitation');
  assert.equal(preview.approximate_member_count,2);
  assert.match(preview.avatar_data_url??'',/^data:image\/webp;base64,/);
  assert.match(preview.banner_data_url??'',/^data:image\/webp;base64,/);
  t.diagnostic('Unjoined viewer fetched both current images and the live count of 2 using an older invitation.');
  if(process.env.PULCHRA_PREVIEW_UI){
    await viewer.request('setup.cancel');
    const origin=process.env.PULCHRA_PREVIEW_UI;
    bridge=createBridge({origin,launch:async()=>viewer,signal:t.signal});
    await new Promise(resolve=>bridge.server.listen(4318,'127.0.0.1',resolve));
    browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
    page=await browser.newPage();page.setDefaultTimeout(15000);
    page.on('response',async response=>{
      if(response.url().endsWith('/api/invoke')&&!response.ok()) t.diagnostic(`Failed ${response.request().postDataJSON()?.command}: ${response.status()} ${await response.text()}`);
    });
    await page.goto(origin);
    const search=page.getByRole('textbox',{name:'Search public communities or use an invite link'});
    await search.fill(invite.invite_uri);await search.press('Enter');
    await page.getByRole('heading',{name:'Current preview',exact:true}).waitFor();
    await page.waitForFunction(()=>{
      const images=[...document.querySelectorAll('.invite-preview-page community-card img')];
      return images.length===2&&images.every(image=>image.complete&&image.naturalWidth>0);
    });
    assert.match(await page.locator('.invite-preview-page community-card').innerText(),/2 members/);
    assert(await page.getByRole('button',{name:'Request to join',exact:true}).isEnabled());
    await page.screenshot({path:'test-results/community-preview.png'});
    t.diagnostic('Browser rendered both images and 2 members before Request to join.');
  }
});
