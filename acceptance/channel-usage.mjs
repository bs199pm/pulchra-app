import {startAccountHost} from '@pulchra/standard-library';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {request} from 'node:http';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('channel usage measures focused views and preserves interaction history through the real host', {timeout:180000}, async t => {
  const dataRoot=await testDirectory(t, 'channel-usage-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const origin = process.env.PULCHRA_TEST_ORIGIN ?? 'http://127.0.0.1:4200';
  let host;
  let lastStats;
  const bridge=createBridge({launch: async (...args) => host = await startAccountHost(...args),origin,dataRoot,credentialService,listenerPort:58827,signal:t.signal,binary:process.env.PULCHRA_TEST_HOST});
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
  t.diagnostic('Disposable credential namespace: '+credentialService);
  page.on('pageerror',error=>{failures.push(error.message);t.diagnostic(error.message);});
  page.on('response',async response=>{
    if(response.ok() && /^\/v1\/channels\/[^/]+\/usage$/.test(new URL(response.url()).pathname))lastStats=await response.json();
  });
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
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.getByLabel('Community name',{exact:true}).fill('Browser Community');
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.waitForURL('**/message-boards',{timeout:15000});
    await page.getByRole('region',{name:'Selected message board'}).waitFor();
    await page.getByRole('heading',{name:'Loading message boards',exact:true}).waitFor({state:'hidden',timeout:15000});
    await page.getByRole('heading',{name:'Loading messages',exact:true}).waitFor({state:'hidden',timeout:15000});
    const messageText='Usage acceptance message';
    await page.getByRole('textbox',{name:'New message text',exact:true}).fill(messageText);
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    const message=page.locator('user-message').filter({hasText:messageText});
    await message.waitFor();
    await message.hover();
    await message.getByRole('button',{name:'Add reaction',exact:true}).click();
    const emoji=page.locator('emoji-panel button').filter({has:page.locator('emoji-display')}).first();
    await emoji.click();
    await message.getByRole('button',{name:/1 reactions/}).waitFor();
    await page.getByRole('tab',{name:'Channel Settings',exact:true}).click();
    const stats=page.getByRole('region',{name:'Usage Stats',exact:true});
    await stats.scrollIntoViewIfNeeded();
    const waitFor=async predicate=>{
      const deadline=Date.now()+30000;
      while(!predicate(lastStats?.days?.at(-1))){if(Date.now()>deadline)throw new Error('Usage did not converge: '+JSON.stringify(lastStats));await new Promise(resolve=>setTimeout(resolve,100));}
    };
    await waitFor(day=>day?.unique_views===1 && day.total_ms>=1000 && day.messages===1 && day.reactions===1);
    assert.equal(lastStats.days.length,14);
    assert.equal(lastStats.days.at(-1).day_ms,Math.floor(Date.now()/86400000)*86400000);
    assert.ok(lastStats.days.slice(0,13).every(d=>d.unique_views===null));
    assert.equal(await stats.locator('figure').count(),4);
    const toggle=stats.getByRole('button',{name:'Usage Stats',exact:true});
    const info=stats.getByRole('button',{name:'About usage stats',exact:true});
    await toggle.hover();await page.waitForTimeout(700);
    assert.equal(await page.getByRole('tooltip').count(),0,'Heading hover must not open help');
    await info.hover();await page.getByRole('tooltip').waitFor();
    await toggle.hover();await page.getByRole('tooltip').waitFor({state:'hidden'});
    await toggle.focus();await page.keyboard.press('Tab');
    assert.equal(await info.evaluate(el=>el===document.activeElement),true);
    await page.getByRole('tooltip').waitFor();
    await page.keyboard.press('Escape');await page.getByRole('tooltip').waitFor({state:'hidden'});
    await toggle.click();await page.waitForFunction(el=>el.getAttribute('aria-expanded')==='false',await toggle.elementHandle());
    await toggle.press('Enter');await page.waitForFunction(el=>el.getAttribute('aria-expanded')==='true',await toggle.elementHandle());
    await page.getByRole('tab',{name:'Channel Messages',exact:true}).click();
    await message.getByRole('button',{name:/1 reactions/}).click();
    await message.hover();
    await message.getByRole('button',{name:'More message actions',exact:true}).click();
    await page.getByRole('menuitem',{name:'Delete message',exact:true}).click();
    const confirm=page.getByRole('alertdialog');
    if(await confirm.count())await confirm.getByRole('button',{name:/Delete/}).click();
    await message.waitFor({state:'detached'});
    lastStats=undefined;
    await page.getByRole('tab',{name:'Channel Settings',exact:true}).click();
    await waitFor(day=>day?.messages===1 && day.reactions===1 && day.unique_views===1);
    await page.reload();
    await page.getByRole('tab',{name:'Channel Settings',exact:true}).click();
    lastStats=undefined;
    await waitFor(day=>day?.messages===1 && day.reactions===1 && day.unique_views===1);
    await stats.scrollIntoViewIfNeeded();
    await mkdir('test-results',{recursive:true});
    await page.screenshot({path:'test-results/channel-usage.png',fullPage:true});
    assert.deepEqual(failures,[]);
  }catch(error){
    await mkdir('test-results',{recursive:true});
    await writeFile('test-results/channel-usage-dom.txt',await page.locator('body').innerText());
    await page.screenshot({path:'test-results/channel-usage-failure.png',fullPage:true}).catch(()=>{});
    throw error;
  }
});
