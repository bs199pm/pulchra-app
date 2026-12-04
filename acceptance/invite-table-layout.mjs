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

test('invite tables share height, scroll internally, and give collapsed space to the other table', {timeout:180000}, async t => {
  const root=await testDirectory(t,'invite-table-layout-');
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  const passphrase=`Invite layout acceptance!7${randomUUID()}`;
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
  owner=await open('owner',58963);
  await owner.request('account.enroll',{username:'InviteLayoutOwner',passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await owner.request('community.create',{display_name:'Invite layout'});
  const community_id=(await owner.request('community.list'))[0].community_id;
  await owner.request('network.start');
  const session=await owner.connectCommunity();
  for(let i=0;i<25;i++) await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'});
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
  await page.goto(`http://127.0.0.1:${proxy.address().port}/community-management/${community_id}/invites`);
  const invites=page.getByRole('region',{name:'Invite link table',exact:true});
  const requests=page.getByRole('region',{name:'Pending join request table',exact:true});
  await invites.getByRole('table').getByRole('row').nth(25).waitFor({timeout:45000});
  const sizes=async()=>({invites:await invites.boundingBox(),requests:await requests.boundingBox()});
  for (const name of ['Invite links','Pending join requests']) {
    const toggle=page.getByRole('button',{name,exact:true});
    await toggle.hover();
    assert.equal(await toggle.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
    const before=await toggle.boundingBox();
    await page.mouse.down();
    const pressed=await toggle.boundingBox();
    assert.equal(pressed.y,before.y,'Pressing the heading must not shift its text');
    await page.mouse.up();
    await until(async()=>await toggle.getAttribute('aria-expanded')==='false','Heading collapses after mouse release');
    assert.equal(await toggle.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
    assert.equal((await toggle.boundingBox()).height,before.height,'Collapsed heading keeps its height');
    await toggle.click();
    await until(async()=>await toggle.getAttribute('aria-expanded')==='true','Heading reopens after click');
  }
  const both=await sizes();
  assert.ok(Math.abs(both.invites.height-both.requests.height)<2,JSON.stringify(both));
  assert.ok(await invites.evaluate(el=>el.scrollHeight>el.clientHeight),'Invite rows overflow inside their viewport');
  await invites.evaluate(el=>el.scrollTop=200);
  assert.ok(await invites.evaluate(el=>el.scrollTop>0));
  const pageDoesNotScroll=async()=>assert.equal(await page.locator('.workspace-content').evaluate(el=>el.scrollHeight>el.clientHeight+1),false);
  await pageDoesNotScroll();
  await page.getByRole('button',{name:'Invite links',exact:true}).click();
  await invites.waitFor({state:'hidden'});
  assert.equal(await invites.count(),0);
  assert.ok((await requests.boundingBox()).height>both.requests.height+100);
  await page.getByRole('button',{name:'Invite links',exact:true}).click();
  await page.getByRole('button',{name:'Pending join requests',exact:true}).click();
  await requests.waitFor({state:'hidden'});
  assert.equal(await requests.count(),0);
  assert.ok((await invites.boundingBox()).height>both.invites.height+100);
  await page.getByRole('button',{name:'Pending join requests',exact:true}).click();
  await page.getByRole('searchbox',{name:'Search invite links',exact:true}).fill('no matching invite');
  await page.getByRole('button',{name:'Invite links',exact:true}).click();
  await page.getByRole('button',{name:'Pending join requests',exact:true}).click();
  await pageDoesNotScroll();
  await page.getByRole('button',{name:'Invite links',exact:true}).click();
  assert.equal(await page.getByRole('searchbox',{name:'Search invite links',exact:true}).inputValue(),'no matching invite');
  await page.getByRole('searchbox',{name:'Search invite links',exact:true}).fill('');
  await page.getByRole('button',{name:'Pending join requests',exact:true}).click();
  await page.setViewportSize({width:1100,height:520});
  await until(async()=>await requests.evaluate(el=>el.scrollHeight>el.clientHeight),'Pending requests scroll inside the table on a short window');
  await requests.evaluate(el=>el.scrollTop=50);
  assert.ok(await requests.evaluate(el=>el.scrollTop>0));
  await pageDoesNotScroll();
  await page.setViewportSize({width:1440,height:1000});
  await mkdir('test-results',{recursive:true});
  await page.screenshot({path:'test-results/invite-table-layout.png'});
  assert.deepEqual(pageErrors,[]);
  t.diagnostic('Both tables share available height; each scrolls internally; either or both sections collapse, with filters preserved.');
});
