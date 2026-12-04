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

test('emoji uploads crop to 40px with WebP static and animation plus still after reload', {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t, 'emoji-crop-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  let host;
  const bridge=createBridge({launch:async (...args) => host=await startAccountHost(...args),origin:'http://127.0.0.1:4201',binary:process.env.PULCHRA_TEST_HOST,dataRoot,credentialService,listenerPort:58800,signal:t.signal,
    log:(line,meta) => {if (meta?.stream === 'stderr') t.diagnostic(line);}});
  let browser, page;
  onCleanup(t, async attempt => {
    await attempt(() => page?.screenshot({path:'test-results/emoji-final.png'}));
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
  const asset=async operation=>(await host.connectCommunity()).client.asset.get(operation);
  await page.getByRole('button',{name:'Community menu',exact:true}).click();
  await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
  await page.getByRole('link',{name:'Emojis & soundbites',exact:true}).click();
  const tools=process.env.PULCHRA_TEST_MEDIA_TOOLS;
  assert(tools);
  for (const animated of [false,true]) {
    const source=path.join(dataRoot,animated?'source.apng':'source.png');
    const args=['-v','error','-y','-f','lavfi','-i','testsrc=size=256x128:rate=3','-frames:v',animated?'3':'1'];
    if(animated) args.push('-plays','0','-f','apng');
    assert.equal(spawnSync(path.join(tools,'ffmpeg.exe'),[...args,source]).status,0);
    await page.getByRole('button',{name:'Add emoji',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Add emoji',exact:true});
    const chooser=page.waitForEvent('filechooser');
    await dialog.getByRole('button',{name:'Choose image',exact:true}).click();
    await (await chooser).setFiles(source);
    await page.getByRole('heading',{name:'Crop community emoji',exact:true}).waitFor();
    await page.getByRole('group',{name:'Square crop position'}).press('ArrowRight');
    await page.getByRole('button',{name:'Zoom in',exact:true}).click();
    await page.screenshot({path:'test-results/emoji-crop.png'});
    await page.getByRole('button',{name:'Use picture',exact:true}).click();
    await dialog.getByLabel('Emoji name',{exact:true}).fill(animated?'AnimatedCrop':'StaticCrop');
    await dialog.getByRole('button',{name:'Add emoji',exact:true}).click();
    await dialog.waitFor({state:'detached'});
    await page.reload();
    await page.getByRole('heading',{name:'Community emojis',exact:true}).waitFor();
    const catalog=await asset({kind:'emojis',after:''});
    const entry=catalog.rows.find(e=>e.name===(animated?'AnimatedCrop':'StaticCrop'));
    assert(entry);
    const image=await asset({kind:'emoji_image',emoji_id:entry.id,offset:0});
    assert.equal(Boolean(image.still_data_url),animated);
    const main=Buffer.from(image.chunk,'base64');
    assert.equal(main.length,image.total);
    const still=animated?Buffer.from(image.still_data_url.split(',')[1],'base64'):null;
    for (const [name,bytes,frames] of [['main',main,animated?3:1],...(still?[['still',still,1]]:[])]) {
      const output=path.join(dataRoot,name);await writeFile(output,bytes);
      const probe=spawnSync(path.join(tools,'ffprobe.exe'),['-v','error','-count_frames','-show_entries','stream=codec_name,width,height,nb_read_frames','-of','json',output],{encoding:'utf8'});
      assert.equal(probe.status,0,probe.stderr);
      const stream=JSON.parse(probe.stdout).streams[0];
      assert.deepEqual([stream.width,stream.height,Number(stream.nb_read_frames)],[40,40,frames]);
      assert.equal(stream.codec_name,name==='main'&&animated?'apng':'webp');
    }
    const row=page.locator('tr[data-emoji-name="'+entry.name+'"] img');
    await row.waitFor();
    await row.evaluate(img=>img.decode());
    assert.equal(await row.evaluate(img=>img.naturalWidth),40);
    if(animated) {
      await page.emulateMedia({reducedMotion:'reduce'});
      await page.waitForFunction(() => document.querySelector('tr[data-emoji-name="AnimatedCrop"] img')?.getAttribute('src')?.startsWith('data:image/webp;'));
      await page.emulateMedia({reducedMotion:'no-preference'});
      await page.waitForFunction(() => document.querySelector('tr[data-emoji-name="AnimatedCrop"] img')?.getAttribute('src')?.startsWith('blob:'));
    }
    t.diagnostic(JSON.stringify({animated,imageBytes:main.length,stillBytes:still?.length??0}));
  }
});
