import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {request} from 'node:http';
import {mkdir} from 'node:fs/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('profile action buttons share compact sizing without overflow on desktop and phone', {timeout:120000}, async t => {
  const root = await testDirectory(t,'profile-actions-');
  const service = 'pulchra-account-acceptance-'+randomUUID();
  const origin = process.env.PULCHRA_TEST_ORIGIN ?? 'http://127.0.0.1:4201';
  let host,peer,bridge,browser;
  onCleanup(t,async attempt => {
    await attempt(()=>browser?.close()); await attempt(()=>bridge?.stop());
    if(bridge){bridge.server.closeAllConnections();if(bridge.server.listening)await attempt(()=>new Promise(r=>bridge.server.close(r)));}
    await attempt(()=>host?.stop());await attempt(()=>peer?.stop());
    await attempt(()=>cleanupCredentials(service));await attempt(()=>cleanupCredentials(service+'-peer'));
  });
  const start = (name,port) => startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:service+(name==='peer'?'-peer':''),listenerPort:port,binary:process.env.PULCHRA_TEST_HOST,signal:t.signal});
  host=await start('owner',58953);peer=await start('peer',58954);
  for(const [client,username] of [[host,'ProfileOwner'],[peer,'ProfileVisitor']]) {
    await client.request('account.enroll',{username,passphrase:'Acceptance!7'+randomUUID(),enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  }
  const social = async (client,method,path,body=null) => {
    const r=await client.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method,path,query:{},body});
    assert.equal(r.status,200,JSON.stringify(r.body));return r.body;
  };
  await host.request('community.create',{display_name:'Profile layout'});
  const {link}=await social(peer,'GET','/users/me/link');
  const {profile}=await social(host,'POST','/users/connect',{link});
  bridge=createBridge({origin,launch:async()=>host,signal:t.signal});
  await new Promise(r=>bridge.server.listen(0,'127.0.0.1',r));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage();page.setDefaultTimeout(15000);
  await page.route('**/api/**',async route=>{
    const incoming=route.request();
    const response=await new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port:bridge.server.address().port,path:new URL(incoming.url()).pathname,method:incoming.method(),headers:{...incoming.headers(),host:new URL(origin).host}},res=>{
        const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      });req.on('error',reject);req.end(incoming.postDataBuffer());
    });await route.fulfill(response);
  });
  await mkdir('test-results',{recursive:true});
  for(const width of [1280,390]) {
    await page.setViewportSize({width,height:844});
    for(const own of [true,false]) {
      await page.goto(origin+(own?'/profile':`/a/u/${profile.userID}?tab=posts`));
      await page.getByRole('button',{name:own?'Create a new post':'Send a direct message',exact:true}).waitFor();
      const buttons=page.locator('.profile-actions > button');
      const boxes=await buttons.evaluateAll(elements=>elements.map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};}));
      assert.ok(boxes.every(b=>b.height===28),'Every profile action uses the shared compact 28px height');
      assert.ok(boxes.every(b=>b.y===boxes[0].y),'Profile actions align on the same row');
      assert.ok(boxes.every(b=>b.x>=0 && b.x+b.width<=width),'Profile actions stay inside the viewport');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await page.screenshot({path:`test-results/profile-actions-${own?'own':'visitor'}-${width}.png`});
      if(!own){
        assert.equal(await page.getByRole('button',{name:'More profile options',exact:true}).count(),0);
        assert.equal(await page.getByText('Report user',{exact:true}).count(),0);
        await page.getByRole('button',{name:'Block user',exact:true}).click();
        await page.getByRole('heading',{name:'Block this user?',exact:true}).waitFor();
        await page.getByRole('button',{name:'Cancel',exact:true}).click();
        if(width===390){
          await page.getByRole('button',{name:'Block user',exact:true}).click();
          await page.getByRole('alertdialog').getByRole('button',{name:'Block user',exact:true}).click();
          await page.getByRole('button',{name:'Unblock user',exact:true}).click();
          await page.locator('.profile-actions').getByRole('button',{name:'Block user',exact:true}).waitFor();
        }
      }
    }
  }
});
