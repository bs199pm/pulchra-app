import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomBytes, randomUUID} from 'node:crypto';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('switching case submissions preserves the report page', {timeout:180000}, async t => {
  const root = await testDirectory(t, 'report-selection-');
  const service = `pulchra-account-acceptance-${randomUUID()}`;
  let host, bridge, browser, page;
  onCleanup(t, async attempt => {
    if (!t.passed && page) await attempt(async () => {
      t.diagnostic((await page.locator('body').innerText()).slice(0,5000));
      await page.screenshot({path:'test-results/report-selection-failure.png',fullPage:true});
    });
    await attempt(() => browser?.close());
    await attempt(() => bridge?.stop());
    await attempt(() => bridge?.server.closeAllConnections());
    if (bridge?.server.listening) await attempt(() => new Promise(resolve => bridge.server.close(resolve)));
    await attempt(() => host?.stop());
    await attempt(() => cleanupCredentials(service));
  });
  host = await startAccountHost({consent:true}, {dataRoot:path.join(root,'account'),credentialService:service,
    listenerPort:58951,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});
  await host.request('account.enroll',{username:'ReportOwner',passphrase:'Acceptance!7'+randomBytes(24).toString('hex'),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'Report content acceptance'});
  const community=(await host.request('community.list')).find(c=>c.active);
  let session=await host.connectCommunity();
  const query=async query=>(await (await host.connectCommunity()).client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query}}}})).message.args.value.args.value;
  const command=async command=>(await (await host.connectCommunity()).client.message.command({contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command}}}}));
  const channel=(await query({kind:'channels',args:{page:{cursor:null,limit:100}}})).rows.find(c=>!c.internal).channel_id;
  const marker='Report media acceptance';
  await command({kind:'create_post',args:{operation_id:'op05_'+randomBytes(32).toString('hex'),post_id:'post05_'+randomBytes(32).toString('hex'),channel_id:channel,reply_to_post_id:null,body:marker,content_warning:null,attachments:[],mention_profile_ids:[]}});
  bridge=createBridge({origin:null,frontendRoot:path.resolve('.package-work/ui/browser'),launch:async()=>host,signal:t.signal});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${bridge.server.address().port}`;
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  page=await browser.newPage({viewport:{width:1400,height:1000}});page.setDefaultTimeout(20000);
  await page.goto(origin+'/message-boards');
  const open=page.getByRole('button',{name:'Open Report content acceptance',exact:true});
  if(await open.isVisible())await open.click();
  await page.getByText(marker,{exact:true}).waitFor();
  session=await host.connectCommunity();
  const administer=async operation=>{
    const wrapper=(await (await host.connectCommunity()).client.permission.administration({contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:community.community_id,operation}}})).message.value;
    return wrapper.value??wrapper;
  };
  const types=[];
  for (const name of ['Harassment', 'Unused configured type']) {
    const id=randomBytes(32).toString('hex'); types.push(id);
    const catalog=await administer({kind:'moderation',request:{kind:'list',definition_kind:'offence',enabled:null,cursor:null,limit:50}});
    const saved=await administer({kind:'moderation',request:{kind:'save',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:catalog.policy_revision,expected_catalog_revision:catalog.catalog_revision,expected_version:null,value:{id,version:'1',name,description:'',enabled:true,details:{kind:'offence',targets:['post'],default:null}}}});
    assert.equal(saved.kind,'saved',JSON.stringify(saved));
  }
  const post=(await query({kind:'posts',args:{channel_id:channel,page:{cursor:null,limit:100}}})).rows[0];
  const ids=[];
  for (let index=0;index<2;index++) {
    const id=randomBytes(32).toString('hex');ids.push(id);
    const submitted=await administer({kind:'reports',request:{kind:'submit',operation_id:randomBytes(32).toString('hex'),report_id:id,offence:{id:types[index],version:'1'},target:{kind:'post',id:post.post_id.replace('post05_',''),expected_revision:post.revision},information:`Reporter information ${index}`,evidence:[],images:[]}});
    assert.equal(submitted.kind,'saved',JSON.stringify(submitted));
  }
  await page.goto(`${origin}/community-management/${community.community_id}/reports/${ids[0]}`);
  await page.getByText('Reporter information 0',{exact:true}).waitFor();
  const detailsTab=page.getByRole('tab',{name:'Details',exact:true});
  assert.equal(await detailsTab.getAttribute('aria-selected'),'true');
  assert.equal(await detailsTab.locator('ng-icon').count(),1);
  assert.equal(await page.locator('.report-tabs').getAttribute('data-variant'),'line');
  assert.equal(await page.locator('.report-tabs').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  const underlineGap=await detailsTab.evaluate(tab=>{
    const header=tab.closest('header').getBoundingClientRect();
    const underline=getComputedStyle(tab,'::after');
    return header.bottom-(tab.getBoundingClientRect().bottom-parseFloat(underline.bottom));
  });
  assert.ok(Math.abs(underlineGap)<1, `Tab underline is ${underlineGap}px above the header separator`);
  await page.screenshot({path:'test-results/report-tabs.png'});
  await page.locator(`[data-submission-id="${ids[1]}"]`).waitFor();
  await page.evaluate(() => {
    window.originalEvidence=document.querySelector('.source');
    window.originalReports=document.querySelector('.case-submissions');
    window.detached=false;
    window.selectionObserver=new MutationObserver(() => {
      if (!window.originalEvidence.isConnected || !window.originalReports.isConnected) window.detached=true;
    });
    window.selectionObserver.observe(document.querySelector('app-community-report-detail'),{childList:true,subtree:true});
    document.querySelector('[aria-labelledby="report-evidence-heading"]').open=false;
  });
  await page.locator(`[data-submission-id="${ids[1]}"]`).click();
  await page.getByText('Reporter information 1',{exact:true}).waitFor();
  assert.equal(await page.locator(`[data-submission-id="${ids[1]}"]`).getAttribute('aria-current'),'page');
  assert.deepEqual(await page.evaluate(() => ({detached:window.detached,
    sameEvidence:window.originalEvidence===document.querySelector('.source'),
    sameReports:window.originalReports===document.querySelector('.case-submissions'),
    collapsed:!document.querySelector('[aria-labelledby="report-evidence-heading"]').open})),
    {detached:false,sameEvidence:true,sameReports:true,collapsed:true});
});
