import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';

test('conversation skeleton aligns with real messages and composer',{timeout:150000},async t=>{
  const dataRoot=await testDirectory(t,'message-skeleton-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const origin=process.env.PULCHRA_TEST_ORIGIN??'http://127.0.0.1:4201';
  const bridge=createBridge({origin,dataRoot,credentialService,listenerPort:58988,signal:t.signal});
  let browser,release=()=>{},hold=false;
  onCleanup(t,async attempt=>{
    release();await attempt(()=>browser?.close());await attempt(()=>bridge.stop());
    await attempt(()=>bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1920,height:950},reducedMotion:'reduce'});
  page.setDefaultTimeout(15000);
  let gate=Promise.resolve();
  await page.route('**/api/**',async route=>{
    const incoming=route.request();
    if(hold && /"kind"\s*:\s*"channels"/.test(incoming.postData()??'')) await gate;
    const response=await new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port:bridge.server.address().port,path:new URL(incoming.url()).pathname,
        method:incoming.method(),headers:{...incoming.headers(),host:new URL(origin).host}},res=>{
        const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });req.on('error',reject);req.end(incoming.postDataBuffer());
    });await route.fulfill(response);
  });
  await page.goto(origin);
  const password=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username',{exact:true}).fill('SkeletonLayout');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByLabel('Repeat password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.getByLabel('Community name',{exact:true}).fill('Skeleton alignment');
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.getByRole('textbox',{name:'New message text',exact:true}).fill('A real message for layout comparison');
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  await page.locator('user-message').filter({hasText:'A real message'}).waitFor();
  const differences=[];
  for(const width of [1920,980,640]) {
    await page.setViewportSize({width,height:950});
    hold=true;gate=new Promise(resolve=>{release=resolve;});
    await page.reload();
    const loading=page.locator('app-skeleton-layout[layout="conversation"]');
    await loading.waitFor();
    const skeleton={composer:await loading.locator('.composer').boundingBox(),avatar:await loading.locator('.message-avatar').first().boundingBox(),
      author:await loading.locator('.messages .label').first().boundingBox()};
    await page.screenshot({path:`test-results/message-skeleton-${width}.png`});
    hold=false;release();
    const actualComposer=page.locator('channel-messages-tab .send-message-container');
    await actualComposer.waitFor();
    const message=page.locator('user-message').filter({hasText:'A real message'}).first();await message.waitFor();
    const actual={composer:await actualComposer.boundingBox(),avatar:await message.locator('.user-pfp').boundingBox(),author:await message.locator('.content-top-row').boundingBox()};
    await page.screenshot({path:`test-results/message-loaded-${width}.png`});
    for(const [part,axes] of [['composer',['x','y','width','height']],['avatar',['x','y','width']],['author',['x']]]) {
      for(const axis of axes) if(Math.abs(skeleton[part][axis]-actual[part][axis])>1) differences.push({width,part,axis,loading:skeleton[part][axis],loaded:actual[part][axis]});
    }
  }
  assert.deepEqual(differences,[],'Loading placeholders must occupy the same positions as real content');
});
