import test from 'node:test';
import {newRequestId} from '@pulchra/standard-library/browser';
import assert from 'node:assert/strict';
import {mkdir,copyFile,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {packagedDesktop} from './packaged-desktop-fixture.mjs';
import {onCleanup} from './test-workspace.mjs';

test('empty unopened channels stay muted while unread state loads',{timeout:180000},async t=>{
  const fixture=await packagedDesktop(t,'empty-channel-',{withServer:true});
  const certificate=path.join(fixture.directory,'browser');
  await mkdir(certificate);
  const source=process.env.PULCHRA_TEST_BROWSER_CERTIFICATE;
  assert.ok(source,'Set PULCHRA_TEST_BROWSER_CERTIFICATE to the trusted browser certificate directory');
  for(const file of ['tls.json','server.pfx'])await copyFile(path.join(source,file),path.join(certificate,file));
  Object.assign(fixture.env,{PULCHRA_V2_BROWSER_DIRECTORY:certificate,
    PULCHRA_V2_UI_DIRECTORY:path.resolve(process.env.PULCHRA_TEST_UI_DIRECTORY??'.package-work/ui/browser'),PULCHRA_V2_BROWSER_TLS_PORT:'0',PULCHRA_V2_BROWSER_HTTP_PORT:'0'});
  await fixture.launch();await fixture.enroll();
  await fixture.client.account.setLockOnBlur({enabled:false,passphrase:fixture.password,code:null});
  await fixture.close();
  const port=(await readFile(path.join(certificate,'port'),'utf8')).trim();
  const browser=await chromium.launch({channel:'msedge',headless:true,args:['--host-resolver-rules=MAP pulchra.mors 127.0.0.1','--no-proxy-server']});
  onCleanup(t,attempt=>attempt(()=>browser.close()));
  const page=await browser.newPage();page.setDefaultTimeout(20000);
  onCleanup(t,async attempt=>{
    if(!t.passed)await attempt(async()=>{
      await page.screenshot({path:'test-results/empty-channel-failure.png'});
      await writeFile('test-results/empty-channel-failure.txt',await page.locator('body').innerText());
    });
  });
  await page.goto('https://pulchra.mors:'+port+'/community-hub');
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.locator('#prototype-display-name').fill('Viewed community');
  await page.locator('#prototype-description').fill('Community list regression');
  await page.locator('.create-community-action').click();
  await page.waitForURL(url=>url.pathname.startsWith('/a/c/'));
  const viewed=new URL(page.url()).pathname.split('/')[3];
  const parentRevision=Number((await fixture.client.roles.list(viewed)).revision);
  const empty=await fixture.client.channel.create({requestId:newRequestId(),parentScopeId:viewed,parentRevision,name:'Empty unopened',private:false});
  await fixture.client.message.sync(empty.scopeId);
  assert.equal((await fixture.client.readState.get({scopeId:empty.scopeId})).unreadCount,0);
  let releaseReads;
  const gate=new Promise(resolve=>releaseReads=resolve);
  onCleanup(t,async()=>releaseReads());
  await page.route('**/v1/read-state/get',async route=>{await gate;await route.continue().catch(()=>{});});
  await page.reload();
  const title=page.locator('.channel-button').filter({hasText:'Empty unopened'}).locator('.channel-title');
  await title.waitFor();
  assert.equal(await title.evaluate(el=>el.classList.contains('channel-title-read')),true,'Unknown unread state must not highlight an empty unopened channel');
  releaseReads();await page.unrouteAll({behavior:'wait'});
  await page.screenshot({path:'test-results/empty-channel-unread.png'});
});
