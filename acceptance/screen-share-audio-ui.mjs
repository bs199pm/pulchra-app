import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';

test('screen-share audio dropdown controls captured audio in the running app', {timeout:120000}, async t=>{
  const origin=`http://127.0.0.1:${process.env.PULCHRA_UI_PORT ?? 4200}`;
  const dataRoot=await testDirectory(t,'screen-audio-ui-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const bridge=createBridge({origin,dataRoot,credentialService,binary:process.env.PULCHRA_TEST_HOST,listenerPort:58989,signal:t.signal});
  let browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>bridge.stop());await attempt(()=>bridge.server.closeAllConnections());
    if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']});
  const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'no-preference'});
  await page.route('**/api/**', async route => {
    const incoming = route.request();
    const response = await new Promise((resolve, reject) => {
      const req = request({hostname: '127.0.0.1', port: bridge.server.address().port,
        path: new URL(incoming.url()).pathname, method: incoming.method(), headers: {...incoming.headers(), host: new URL(origin).host}}, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
      }); req.on('error', reject); req.end(incoming.postDataBuffer());
    }); if(response.status >= 400) t.diagnostic(`${incoming.postDataJSON()?.command ?? new URL(incoming.url()).pathname}: ${response.status} ${response.body}`); await route.fulfill(response);
  });
  page.on('pageerror', error => t.diagnostic(error.message));
  await page.addInitScript(()=>{
    navigator.mediaDevices.getDisplayMedia=async constraints=>{
      window.captureConstraints=constraints;
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
      canvas.getContext('2d').fillRect(0,0,640,360);
      const stream=canvas.captureStream(10);
      if(constraints.audio){const context=new AudioContext();await context.resume();const oscillator=context.createOscillator(),out=context.createMediaStreamDestination();oscillator.connect(out);oscillator.start();stream.addTrack(out.stream.getAudioTracks()[0]);}
      window.screenAudioStream=stream;return stream;
    };
  });
  await page.goto(origin);
  await page.getByLabel('Username', {exact:true}).waitFor({timeout:10000}).catch(async error => {t.diagnostic(await page.locator('body').innerText()); throw error;});
  const password=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username',{exact:true}).fill('ChannelReturn');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByLabel('Repeat password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.getByLabel('Community name',{exact:true}).fill('Channel Return');
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  page.setDefaultTimeout(10000);
  await page.getByRole('tab',{name:'Voice Chat',exact:true}).click();
  await page.locator('channel-call-tab .call-join').click();
  await page.getByRole('button',{name:'Leave call',exact:true}).waitFor();
  const share=page.getByRole('button',{name:'Share screen',exact:true});
  const camera=page.getByRole('button',{name:'Turn camera on',exact:true});
  assert.equal(await share.evaluate(el=>getComputedStyle(el).color),await camera.evaluate(el=>getComputedStyle(el).color));
  const menu=page.getByRole('button',{name:'Screen sharing options',exact:true});
  await menu.click();
  const toggle=page.getByRole('switch',{name:'Share computer audio',exact:true});
  assert.equal(await toggle.getAttribute('aria-checked'),'false');
  await toggle.click();await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Share screen',exact:true}).click();
  await page.getByRole('button',{name:'Stop sharing',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Stop sharing',exact:true}).evaluate(el=>el.classList.contains('control-off')),false);
  assert.ok(await page.evaluate(()=>window.captureConstraints.audio));
  await menu.click();
  assert.equal(await toggle.getAttribute('aria-checked'),'true');
  await page.screenshot({path:'test-results/screen-share-audio-menu.png'});
  await toggle.click();
  await page.waitForFunction(()=>!window.screenAudioStream.getAudioTracks()[0].enabled);
  assert.equal(await page.getByRole('button',{name:'Stop sharing',exact:true}).count(),1);
  await toggle.click();
  await page.waitForFunction(()=>window.screenAudioStream.getAudioTracks()[0].enabled);
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Stop sharing',exact:true}).click();
  await share.waitFor();
  assert.equal(await share.evaluate(el=>el.classList.contains('control-off')),true);
  await page.getByRole('button',{name:'Leave call',exact:true}).click();
  await page.unrouteAll({behavior:'ignoreErrors'});
});
