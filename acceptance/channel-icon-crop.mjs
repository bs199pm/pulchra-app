// Run against the frontend development server on port 4201; its proxy uses port 4318.
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {startAccountHost} from '@pulchra/standard-library';

import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';

test('channel icons crop to 64px and preserve animated companions', {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t, 'creation-transition-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  let host;
  const bridge=createBridge({launch:async (...args) => host=await startAccountHost(...args),origin:'http://127.0.0.1:4201',binary:process.env.PULCHRA_TEST_HOST,dataRoot,credentialService,listenerPort:58800,signal:t.signal,
    log:(line,meta) => {if (meta?.stream === 'stderr') t.diagnostic(line);}});
  let browser, page;
  onCleanup(t, async attempt => {
    await attempt(() => page?.unrouteAll({behavior:'ignoreErrors'}));
    await attempt(() => browser?.close()); await attempt(() => bridge.stop()); await attempt(() => bridge.server.closeAllConnections());
    if(bridge.server.listening) await attempt(() => new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(() => cleanupCredentials(credentialService));
  });
  // Use the development proxy directly so native session events stay streamed.
  await new Promise((resolve,reject) => {
    bridge.server.once('error',reject);
    bridge.server.listen(4318,'127.0.0.1',resolve);
  });
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  page=await browser.newPage();
  page.setDefaultTimeout(15000);
  await page.goto('http://127.0.0.1:4201');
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
  await page.getByLabel('Community name',{exact:true}).fill('Crop acceptance');
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.waitForURL('**/message-boards',{timeout:30000});
  await page.getByRole('region',{name:'Selected message board'}).waitFor();
  await page.getByRole('heading',{name:'Loading message boards',exact:true}).waitFor({state:'hidden'});
  const uploads=[];
  page.on('response',async response=>{
    if(response.url().endsWith('/api/invoke') && response.request().postDataJSON()?.command==='asset.channelIconImages') {
      const body=await response.json();
      uploads.push(body.value);
    }
  });
  const fixture=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=256;canvas.height=128;
    const ctx=canvas.getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,128,128);
    ctx.fillStyle='lime';ctx.fillRect(128,0,128,128);return canvas.toDataURL();
  });
  await page.getByRole('button',{name:/Create (uncategorized message board|message board in)/}).first().click();
  await page.locator('#create-channel-name').fill('Cropped icon');
  const chooser=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Choose image',exact:true}).click();
  await (await chooser).setFiles({name:'icon.png',mimeType:'image/png',buffer:Buffer.from(fixture.split(',')[1],'base64')});
  await page.getByRole('heading',{name:'Crop channel icon'}).waitFor();
  await page.getByRole('group',{name:'Square crop position'}).press('End');
  await page.getByRole('button',{name:'Use picture',exact:true}).click();
  await page.getByRole('button',{name:'Change image',exact:true}).waitFor();
  await page.getByRole('button',{name:'Create message board',exact:true}).click();
  await page.getByRole('heading',{name:'Create a message board',exact:true}).waitFor({state:'hidden',timeout:30000});
  assert.equal(uploads.length,1);
  assert.deepEqual([uploads[0].width,uploads[0].height],[64,64]);
  assert.equal(uploads[0].media_type,'image/webp');
  assert.equal(uploads[0].still,null);
  const session=await host.connectCommunity();
  const query=await session.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'channels',args:{page:{cursor:null,limit:100}}}}}}});
  const channel=query.message.args.value.args.value.rows.find(row=>row.name==='Cropped icon');
  const saved=await session.client.asset.get({kind:'read',asset:{kind:'channel_icon',channel_id:channel.channel_id.replace(/^channel05_/,'')}});
  const pixels=await page.evaluate(async base64=>{
    const img=new Image();img.src='data:image/webp;base64,'+base64;await img.decode();
    const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);return [...ctx.getImageData(32,32,1,1).data];
  },saved.content_base64);
  assert(pixels[1]>230 && pixels[0]<25,'Saved crop must use the selected right-hand green area');
  // Edit the same channel with a real three-frame landscape animation.
  const tools=process.env.PULCHRA_TEST_MEDIA_TOOLS;
  assert(tools,'Set PULCHRA_TEST_MEDIA_TOOLS to the packaged FFmpeg directory');
  const animation=path.join(dataRoot,'animated-icon.png');
  const generated=spawnSync(path.join(tools,'ffmpeg.exe'),['-v','error','-y','-f','lavfi','-i','testsrc=size=256x128:rate=3','-frames:v','3','-plays','0','-f','apng',animation],{encoding:'utf8'});
  assert.equal(generated.status,0,generated.stderr);
  await page.getByRole('tab',{name:'Channel Settings',exact:true}).click();
  const settings=page.locator('channel-settings-tab');
  const chooseAnimation=page.waitForEvent('filechooser');
  await settings.getByRole('button',{name:'Upload image',exact:true}).click();
  await (await chooseAnimation).setFiles(animation);
  await page.getByRole('heading',{name:'Crop channel icon'}).waitFor();
  await page.getByRole('button',{name:'Zoom in',exact:true}).click();
  await page.getByRole('group',{name:'Square crop position'}).press('End');
  await page.screenshot({path:'test-results/channel-icon-crop.png'});
  await page.getByRole('button',{name:'Use picture',exact:true}).click();
  await settings.getByRole('button',{name:'Upload image',exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('channel-settings-tab button[aria-label="Upload image"]')?.disabled);
  assert.equal(uploads.length,2);
  const animated=uploads[1];
  assert.deepEqual([animated.width,animated.height,animated.media_type],[64,64,'image/apng']);
  assert.deepEqual([animated.still.width,animated.still.height,animated.still.media_type],[64,64,'image/webp']);
  await settings.getByRole('button',{name:'Save changes',exact:true}).click();
  await page.getByText('Changes saved.',{exact:true}).waitFor();
  await page.getByRole('tab',{name:'Channel Messages',exact:true}).click();
  const rendered=page.locator('.channel-button').filter({hasText:'Cropped icon'}).locator('.channel-icon-animated:not(.channel-icon-hidden) img');
  await rendered.waitFor();
  await rendered.evaluate(img=>img.decode());
  const data=await rendered.evaluate(async img=>[...new Uint8Array(await (await fetch(img.src)).arrayBuffer())]);
  const output=path.join(dataRoot,'stored-icon.apng');await writeFile(output,Buffer.from(data));
  const probed=spawnSync(path.join(tools,'ffprobe.exe'),['-v','error','-count_frames','-show_entries','stream=width,height,nb_read_frames','-of','json',output],{encoding:'utf8'});
  assert.equal(probed.status,0,probed.stderr);
  const stream=JSON.parse(probed.stdout).streams[0];
  assert.deepEqual([stream.width,stream.height,stream.nb_read_frames],[64,64,'3']);
  t.diagnostic(JSON.stringify({static:uploads[0],animated}));
});

