import {createServer, request} from 'node:http';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('emoji and soundbite tables share height and preserve state while collapsed', {timeout:180000}, async t => {
  const root=await testDirectory(t,'media-table-layout-');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  const passphrase=`Media layout acceptance!7${randomUUID()}`;
  let owner, bridge, proxy, browser, page;
  const failures=[];
  onCleanup(t,async attempt=>{
    if (!t.passed && page) await attempt(async()=>t.diagnostic((await page.locator('body').innerText()).slice(-4500)));
    await attempt(()=>browser?.close());await attempt(()=>bridge?.stop());
    await attempt(async()=>{bridge?.server.closeAllConnections();if(bridge?.server.listening)await new Promise(resolve=>bridge.server.close(resolve));});
    await attempt(async()=>{proxy?.closeAllConnections();if(proxy?.listening)await new Promise(resolve=>proxy.close(resolve));});
    if (!t.passed) for (const line of failures.slice(-24)) t.diagnostic(line);
    await attempt(()=>owner?.stop());
    await attempt(()=>cleanupCredentials(service)); await attempt(()=>cleanupCredentials(service+'-peer'));
  });
  const open=(name,port)=>startAccountHost({consent:true},{dataRoot:path.join(root,name),
    credentialService:service+(name==='owner'?'-peer':''),listenerPort:port,
    binary:process.env.PULCHRA_ACCEPTANCE_HOST,signal:t.signal,log:(text,options)=>{if(options?.level==='error')failures.push(`${name}: ${text} ${JSON.stringify({fields:options.fields,location:options.location})}`);}});
  const until=async(fn,message)=>{
    for(let i=0;i<240;i++){if(await fn())return;await delay(250,undefined,{signal:t.signal});}
    assert.fail(message);
  };
  owner=await open('owner',58973);
  await owner.request('account.enroll',{username:'MediaLayoutOwner',passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await owner.request('community.create',{display_name:'Media layout'});
  const community_id=(await owner.request('community.list'))[0].community_id;
  await owner.request('network.start');
  bridge=createBridge({launch:async()=>owner,signal:t.signal,frontendRoot:path.resolve('public')});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));await bridge.open();
  proxy=createServer((req,res)=>{
    const upstream=request({hostname:'127.0.0.1',port:req.url.startsWith('/api/')?bridge.server.address().port:4200,
      path:req.url,method:req.method,headers:{...req.headers,host:'127.0.0.1:4200',origin:'http://127.0.0.1:4200'}},reply=>{res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);});
    upstream.on('error',()=>res.destroy());res.on('close',()=>upstream.destroy());req.pipe(upstream);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(15000);
  const pageErrors=[];page.on('pageerror',error=>pageErrors.push(error.message));
  await page.goto(`http://127.0.0.1:${proxy.address().port}/community-management/${community_id}/emojis`);
  const emojis=page.getByRole('region',{name:'Community emojis',exact:true});
  const sounds=page.getByRole('region',{name:'Community soundbite table',exact:true});
  await page.getByText('No community emojis yet.',{exact:true}).waitFor({timeout:45000});
  await page.getByText('No soundbites',{exact:true}).waitFor();
  const toggle=async name=>{
    const button=page.getByRole('button',{name,exact:true});
    const before=await button.getAttribute('aria-expanded');
    await button.click();
    await until(async()=>await button.getAttribute('aria-expanded')!==before,'Section toggle updates');
  };
  const both={emojis:await emojis.boundingBox(),sounds:await sounds.boundingBox()};
  assert.ok(Math.abs(both.emojis.height-both.sounds.height)<2,JSON.stringify(both));
  const emojiSection=await page.locator('app-community-emojis > section').boundingBox();
  const soundSection=await page.locator('app-community-emojis > app-soundboard').boundingBox();
  assert.ok(Math.abs(soundSection.y-emojiSection.y-emojiSection.height-24)<2,'Only the intended gap separates the two sections');
  for(const [name,region,other,otherHeight,search] of [
    ['Community emojis',emojis,sounds,both.sounds.height,'Search emojis'],
    ['Community soundbites',sounds,emojis,both.emojis.height,'Search soundbites'],
  ]) {
    const button=page.getByRole('button',{name,exact:true});
    assert.equal(await button.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
    await page.getByRole('searchbox',{name:search,exact:true}).fill('saved_filter');
    await toggle(name);await region.waitFor({state:'hidden'});
    assert.ok((await other.boundingBox()).height>otherHeight+100);
    await toggle(name);
    assert.equal(await page.getByRole('searchbox',{name:search,exact:true}).inputValue(),'saved_filter');
    await page.getByRole('searchbox',{name:search,exact:true}).fill('');
  }
  await toggle('Community emojis');await toggle('Community soundbites');
  assert.equal(await emojis.isVisible(),false);assert.equal(await sounds.isVisible(),false);
  await toggle('Community emojis');await toggle('Community soundbites');
  // Adding remains usable in each section's dialog.
  for(const [add,field] of [['Add emoji','Emoji name'],['Add soundbite','Soundbite name']]) {
    await page.getByRole('button',{name:add,exact:true}).click();
    const dialog=page.getByRole('dialog',{name:add,exact:true});await dialog.waitFor();
    await dialog.getByLabel(field,{exact:true}).fill('draft_name');
    await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  }
  await page.setViewportSize({width:1100,height:440});
  for(const region of [emojis,sounds]) {
    await until(async()=>await region.evaluate(el=>el.scrollHeight>el.clientHeight),'Table scrolls on a short window');
    await region.evaluate(el=>el.scrollTop=40);assert.ok(await region.evaluate(el=>el.scrollTop>0));
  }
  assert.equal(await page.locator('.workspace-content').evaluate(el=>el.scrollHeight>el.clientHeight+1),false);
  await page.setViewportSize({width:1440,height:1000});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const finalSizes={emojis:await emojis.boundingBox(),sounds:await sounds.boundingBox()};
  t.diagnostic(JSON.stringify(finalSizes));
  assert.ok(Math.abs(finalSizes.emojis.height-finalSizes.sounds.height)<2,JSON.stringify(finalSizes));
  const footer=await page.getByRole('navigation',{name:'Soundbite pages',exact:true}).boundingBox();
  assert.ok(footer.y+footer.height<=1000,'Soundbite pagination remains visible after resizing');
  await mkdir('test-results',{recursive:true});await page.screenshot({path:'test-results/media-table-layout.png'});
  assert.deepEqual(pageErrors,[]);
  t.diagnostic('Equal-height media tables, independent scrolling, collapse/reopen, preserved filters and working add dialogs.');
});
