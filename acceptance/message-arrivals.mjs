import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

test('new messages rise softly while loaded history and reduced motion stay still', {timeout:90000}, async t=>{
  const dataRoot=await testDirectory(t,'message-arrivals-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin:null,dataRoot,credentialService,frontendRoot:path.resolve('.package-work/ui/browser'),listenerPort:58833,signal:t.signal});
  let browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge.stop());await attempt(()=>bridge.server.closeAllConnections());
    if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'no-preference'});
  await page.addInitScript(()=>{
    window.arrivals=[];
    const animate=Element.prototype.animate;
    Element.prototype.animate=function(frames,options){
      const result=animate.call(this,frames,options);
      if(this.matches('[messageSurface]')) window.arrivals.push({frames,options,text:this.textContent});
      return result;
    };
  });
  await page.goto(`http://127.0.0.1:${bridge.server.address().port}`);
  const password=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username',{exact:true}).fill('AnimationAcceptance');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByLabel('Repeat password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.getByLabel('Community name',{exact:true}).fill('Animation Community');
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  const send=async text=>{
    await page.getByRole('textbox',{name:'New message text',exact:true}).fill(text);
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    await page.locator('user-message').getByText(text,{exact:true}).waitFor();
  };
  await send('First softly arriving message');
  await page.waitForFunction(()=>window.arrivals.length>0,{},{timeout:3000});
  const first=await page.evaluate(()=>window.arrivals);
  assert.equal(first.length,1);assert.equal(first[0].options.duration,220);
  assert.equal(first[0].frames[0].transform,'translateY(8px)');
  await send('Second softly arriving message');
  await page.waitForFunction(()=>window.arrivals.length===2);
  await page.reload();
  await page.locator('user-message').getByText('Second softly arriving message',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.arrivals.length),0,'History must not animate on reload');
  await page.emulateMedia({reducedMotion:'reduce'});
  await send('Reduced motion message');
  assert.equal(await page.evaluate(()=>window.arrivals.length),0,'Reduced motion must disable arrivals');
});
