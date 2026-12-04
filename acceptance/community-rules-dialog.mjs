import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
// Run while the Angular browser server is available at http://127.0.0.1:4200.
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {cp,mkdir} from 'node:fs/promises';
import path from 'node:path';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('required rules reuse the branded modal over an inert community', {timeout:120000}, async t => {
  const origin = `http://127.0.0.1:${process.env.PULCHRA_UI_PORT ?? 4201}`;
  const dataRoot=await testDirectory(t, 'browser-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  let binary;
  if(process.env.PULCHRA_TEST_HOST) {
    binary=path.join(dataRoot,'host/pulchra-host.exe');await mkdir(path.dirname(binary));
    await cp(process.env.PULCHRA_TEST_HOST,binary);
    await cp('node_modules/@pulchra/standard-library/bin/media-tools',path.join(dataRoot,'host/media-tools'),{recursive:true});
  }
  const bridge=createBridge({origin,dataRoot,credentialService,listenerPort:58983,signal:t.signal,binary});
  let browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close()); await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();
  page.setDefaultTimeout(15000);
  const failures=[];
  page.on('pageerror',error=>failures.push(error.message));
  // Isolate test identity while exercising the unchanged browser code and bridge.
  // Angular's real proxy is checked separately by the startup smoke test.
  const routeBrowser = async (targetPage,targetBridge) => targetPage.route('**/api/**',async route=> {
    const incoming=route.request();
    const response=await new Promise((resolve,reject)=> {
      const req=request({hostname:'127.0.0.1',port:targetBridge.server.address().port,path:new URL(incoming.url()).pathname,
        method:incoming.method(),headers:{...incoming.headers(),host:new URL(origin).host}},res=> {
        const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });req.on('error',reject); req.end(incoming.postDataBuffer());
    });
    await route.fulfill(response);
  });
  await routeBrowser(page,bridge);
  try {
    await page.goto(origin);
    await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor({timeout:20000});
    const username = 'BrowserAcceptance';
    const passphrase = `Acceptance!7${randomBytes(24).toString('hex')}`;
    await page.getByLabel('Username',{exact:true}).fill(username);
    await page.getByLabel('Password',{exact:true}).fill(passphrase);
    await page.getByLabel('Repeat password',{exact:true}).fill(passphrase);
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Create Account',exact:true}).click();
    await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor({timeout:15000});
    const host=await bridge.open();
    await host.request('community.create',{display_name:'Browser Community'});
    await host.request('network.start');
    await page.goto(origin+'/message-boards');
    await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
    const community=(await host.request('community.list')).find(c=>c.active).community_id;
    const admin=async operation=>page.evaluate(async ({community,operation})=>{
      const response=await fetch('/api/invoke',{method:'POST',headers:{'Content-Type':'application/json','X-Pulchra-UI':'1'},
        body:JSON.stringify({command:'permission.administration',request:{contract:'app-api/0.5',message:{kind:'administration_request',value:{community_id:community,operation}}}})});
      const reply=await response.json();if (!response.ok) throw new Error(JSON.stringify(reply));return reply.value.message.value;
    },{community,operation});
    const publish=async markdown=>{
      const current=await admin({kind:'read_rules'});
      const result=await admin({kind:'publish_rules',operation_id:randomBytes(32).toString('hex'),expected_policy_revision:current.policy_revision,enabled:true,markdown});
      assert.equal(result.kind,'saved');
    };
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
    await page.getByRole('link',{name:'Rules & Terms',exact:true}).click();
    await page.getByRole('textbox',{name:'Community rules Markdown',exact:true}).fill('Updated rules: be kind.');
    await page.getByRole('checkbox',{name:'Require members to accept rules & terms'}).click();
    await page.locator('hlm-sidebar-wrapper').first().evaluate(el=>el.dataset.acceptanceMarker='preserved');
    await page.getByRole('button',{name:'Save changes',exact:true}).click();
    const dialog=page.getByRole('dialog');await dialog.waitFor();
    assert.equal(await page.locator('.community-gated-content').evaluate(el=>el.inert),true);
    assert.equal(await page.locator('hlm-sidebar-wrapper').first().getAttribute('data-acceptance-marker'),'preserved');
    await dialog.locator('community-card').getByText('Browser Community',{exact:true}).waitFor();
    await dialog.getByText('Updated rules: be kind.',{exact:true}).waitFor();
    await page.keyboard.press('Escape');await page.mouse.click(2,150);
    assert.equal(await dialog.isVisible(),true);assert.equal(await dialog.locator('[hlmDialogClose]').count(),0);
    await page.screenshot({path:'test-results/rules-required-desktop.png'});
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(()=>{const box=document.querySelector('.community-rules-dialog')?.getBoundingClientRect();return box && box.x>=0 && box.right<=innerWidth;},{},{timeout:2000});
    const box=await dialog.locator('.community-rules-dialog').boundingBox();assert.ok(box.x>=0 && box.x+box.width<=391);
    await page.screenshot({path:'test-results/rules-required-mobile.png'});
    await dialog.getByRole('button',{name:'I accept the rules & terms',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
    assert.equal(await page.locator('.community-gated-content').evaluate(el=>el.inert),false);
    assert.equal(await page.locator('hlm-sidebar-wrapper').first().getAttribute('data-acceptance-marker'),'preserved');
    await page.setViewportSize({width:1280,height:720});
    await page.getByRole('link',{name:'Back to channels',exact:true}).click();
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Rules & Terms',exact:true}).click();await dialog.waitFor();
    assert.equal(await dialog.getByRole('button',{name:'Close',exact:true}).count(),1);
    assert.equal(await dialog.getByRole('button',{name:'I accept the rules & terms',exact:true}).count(),0);
    await page.screenshot({path:'test-results/rules-view-desktop.png'});
    await dialog.getByRole('button',{name:'Close',exact:true}).click();
    await publish('Second publication');
    await page.reload();await dialog.waitFor();
    assert.equal(await page.locator('channel-display').count(),0,'cold blocked open must not mount protected content');
    await dialog.getByRole('button',{name:'I accept the rules & terms',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
    await publish('Third publication');await page.reload();await dialog.waitFor();

    await dialog.getByRole('link',{name:'Back to communities',exact:true}).click();
    await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
    assert.deepEqual(failures,[]);
    t.diagnostic('Real host: required modal, inert preserved community, Escape/backdrop blocking, acceptance, read-only reuse, cold-open gate, and exit passed.');
  } catch(error) {
    console.log('Visible UI at failure:',(await page.locator('body').innerText()).slice(0,4500));
    throw error;
  }
});
