import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
// Run while the Angular browser server is available at http://127.0.0.1:4200.
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';

import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {verifyCommunityEmojis} from './community-emojis.mjs';
import {verifyCommunityEmojiRename} from './community-emoji-rename.mjs';

test('focused owner emoji management through the production bridge', {timeout:120000}, async t => {
  const origin = `http://127.0.0.1:${process.env.PULCHRA_UI_PORT ?? 4200}`;
  const dataRoot=await testDirectory(t, 'browser-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin,dataRoot,credentialService,listenerPort:58803,signal:t.signal});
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
  const sdkCalls=[];
  page.on('pageerror',error=>failures.push(error.message));
  // Isolate test identity while exercising the unchanged browser code and bridge.
  // Angular's real proxy is checked separately by the startup smoke test.
  const routeBrowser = async (targetPage,targetBridge) => targetPage.route('**/api/**',async route=> {
    const incoming=route.request();
    if (incoming.postData()?.includes('publish_rules')) await delay(800);
    const response=await new Promise((resolve,reject)=> {
      const req=request({hostname:'127.0.0.1',port:targetBridge.server.address().port,path:new URL(incoming.url()).pathname,
        method:incoming.method(),headers:{...incoming.headers(),host:new URL(origin).host}},res=> {
        const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });req.on('error',reject); req.end(incoming.postDataBuffer());
    });
    const call=incoming.method()==='POST' ? incoming.postDataJSON() : null;
    if(call?.command?.startsWith('asset.')) {
      const result=JSON.parse(response.body).value;
      sdkCalls.push({method:call.command,kind:call.request?.kind,status:response.status,
        rows:result?.rows?.length,hasId:typeof result?.id==='string',code:JSON.parse(response.body).code});
    }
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
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.getByLabel('Community name',{exact:true}).fill('Browser Community');
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
    await verifyCommunityEmojis(page);
    await verifyCommunityEmojiRename(page);
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
    await page.getByRole('link',{name:'Rules & Terms',exact:true}).click();
    const rules=page.getByRole('textbox',{name:'Community rules Markdown',exact:true});
    await rules.waitFor();
    const footer=page.locator('footer[aria-label="Community rules actions"]');
    await footer.waitFor({timeout:3000});
    const saveRules=footer.getByRole('button',{name:'Save changes',exact:true});
    const discardRules=footer.getByRole('button',{name:'Discard changes',exact:true});
    assert.equal(await saveRules.isDisabled(),true);
    assert.equal(await discardRules.isDisabled(),true);
    await rules.fill('Discard this draft');
    await page.getByRole('checkbox',{name:'Require members to accept rules & terms'}).click();
    await page.waitForFunction(()=>document.querySelector('app-community-rules [role="checkbox"]')?.getAttribute('aria-checked')==='true');
    await discardRules.click();
    await page.waitForFunction(()=>document.querySelector('app-community-rules [role="checkbox"]')?.getAttribute('aria-checked')==='false');
    assert.equal((await rules.innerText()).trim(),'');
    assert.equal(await page.getByRole('checkbox',{name:'Require members to accept rules & terms'}).isChecked(),false);
    const bounds=await footer.boundingBox();
    assert.ok(Math.abs(bounds.y+bounds.height-page.viewportSize().height)<=2,'Rules footer stays at the bottom');
    await page.getByRole('button',{name:'Insert emoji',exact:true}).click();
    const picker=page.getByRole('dialog',{name:'Emoji picker',exact:true});
    await picker.getByRole('searchbox',{name:'Search emoji',exact:true}).fill('Renamed_Emoji');
    await picker.getByRole('button',{name:'Renamed_Emoji',exact:true}).first().click({timeout:3000});
    await rules.locator('img[alt=":Renamed_Emoji:"]').waitFor();
    await rules.fill(':Renamed');
    await page.getByRole('option',{name:':Renamed_Emoji:',exact:true}).click();
    await rules.locator('img[alt=":Renamed_Emoji:"]').waitFor();
    await saveRules.click();
    const saving=footer.getByRole('button',{name:'Saving…',exact:true});
    await saving.locator('hlm-spinner').waitFor();
    assert.equal(await saving.isDisabled(),true);
    assert.equal(await discardRules.isDisabled(),true);
    await page.locator('[data-sonner-toast]').getByText('Community rules saved.',{exact:true}).waitFor();
    assert.equal(await page.locator('app-community-rules').getByText('Community rules saved.',{exact:true}).count(),0);
    await page.reload();
    await rules.locator('img[alt=":Renamed_Emoji:"]').waitFor();
    await page.screenshot({path:'test-results/rules-footer-desktop.png'});
    const rulesBounds=await footer.boundingBox();
    await page.getByRole('link',{name:'Display & Accessibility',exact:true}).click();
    await page.locator('footer[aria-label="Community appearance actions"]').waitFor();
    const appearanceBounds=await page.locator('footer[aria-label="Community appearance actions"]').boundingBox();
    for (const key of ['x','y','width','height']) assert.ok(Math.abs(rulesBounds[key]-appearanceBounds[key])<=2,`Matching footer ${key}`);
    await page.getByRole('link',{name:'Rules & Terms',exact:true}).click();
    await page.setViewportSize({width:390,height:844});
    await footer.waitFor();
    const mobileBounds=await footer.boundingBox();
    assert.ok(mobileBounds.x>=0 && mobileBounds.x+mobileBounds.width<=391 && Math.abs(mobileBounds.y+mobileBounds.height-844)<=2);
    await page.screenshot({path:'test-results/rules-footer-mobile.png'});
    await page.setViewportSize({width:1280,height:720});
    await page.getByRole('link',{name:'Back to channels',exact:true}).click();
    t.diagnostic('Rules editor community picker, shortcode suggestions, save and reload passed.');
    assert.deepEqual(failures,[]);
    t.diagnostic('Emoji management table and popup passed add/cancel, picker interoperability, removal, rename, historical messages/reactions and reload persistence.');
  } catch(error) {
    console.log('Visible UI at failure:',(await page.locator('body').innerText()).slice(0,4500));
    console.log('SDK asset calls:',sdkCalls);
    throw error;
  }
});
