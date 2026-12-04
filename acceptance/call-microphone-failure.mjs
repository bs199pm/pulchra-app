import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

test('failed microphone does not block joining an empty call and can recover without rejoining',{timeout:120000},async t=>{
  const dataRoot=await testDirectory(t,'call-microphone-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  let host,bridge,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());
    await attempt(()=>bridge?.stop());
    await attempt(()=>host?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
  });
  host=await startAccountHost({consent:true},{dataRoot,credentialService,listenerPort:58864,signal:t.signal,
    ...(process.env.PULCHRA_TEST_HOST?{binary:process.env.PULCHRA_TEST_HOST}:{})});
  await host.request('account.enroll',{username:'MicrophoneAcceptance',passphrase:`Acceptance!7${randomBytes(24).toString('hex')}`,
    enable_mfa:false,enable_windows_hello:false,focus_pin:'2468'});
  await host.request('community.create',{display_name:'Microphone acceptance',description:'',visibility:'private'});
  bridge=createBridge({launch:async()=>host});
  await new Promise((resolve,reject)=>{bridge.server.once('error',reject);bridge.server.listen(4318,'127.0.0.1',resolve);});
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  const page=await browser.newPage();page.setDefaultTimeout(20000);
  const starts=[];
  page.on('request',request=>{
    if(request.method()!=='POST')return;
    try {const body=request.postDataJSON();if(body?.command==='call.request'&&['start_request','join_request'].includes(body.request?.message?.kind))starts.push(body);}catch{}
  });
  await page.addInitScript(()=>{
    const capture=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.microphoneBroken=true;
    navigator.mediaDevices.getUserMedia=constraints=>window.microphoneBroken&&constraints.audio
      ?Promise.reject(new DOMException('Could not start audio source','NotReadableError')):capture(constraints);
  });
  await page.goto('http://127.0.0.1:4200');
  await page.getByLabel('Pulchra PIN',{exact:true}).fill('2468');
  await page.getByRole('button',{name:'Unlock',exact:true}).click();
  await page.waitForURL('**/message-boards');
  await page.getByRole('tab',{name:'Voice Chat',exact:true}).click();
  await page.locator('channel-call-tab .call-join').click();
  await page.getByRole('button',{name:'Unmute microphone',exact:true}).waitFor();
  await page.getByText(/You joined muted/).first().waitFor();
  assert.equal(starts.length,1);
  await page.getByRole('button',{name:'Unmute microphone',exact:true}).click();
  await page.getByRole('button',{name:'Unmute microphone',exact:true}).waitFor();
  await page.evaluate(()=>window.microphoneBroken=false);
  await page.getByRole('button',{name:'Unmute microphone',exact:true}).click();
  await page.getByRole('button',{name:'Mute microphone',exact:true}).waitFor();
  assert.equal(starts.length,1,'Recovery must not start or join another call');
  await page.getByRole('button',{name:'Leave call',exact:true}).click();
  await page.locator('channel-call-tab .call-join').waitFor();
  t.diagnostic('Real native call joined with failed capture, stayed connected through retry failure, recovered microphone, and left.');
});
