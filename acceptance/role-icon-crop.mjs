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

test('role icons crop to 16px and preserve compressed animation and still after reload', {timeout:90000}, async t => {
  const dataRoot=await testDirectory(t, 'role-icon-crop-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  let host;
  const bridge=createBridge({launch:async (...args) => host=await startAccountHost(...args),origin:'http://127.0.0.1:4201',binary:process.env.PULCHRA_TEST_HOST,dataRoot,credentialService,listenerPort:58800,signal:t.signal,
    log:(line,meta) => {if (meta?.stream === 'stderr') t.diagnostic(line);}});
  let browser, page;
  onCleanup(t, async attempt => {
    await attempt(() => page?.screenshot({path:'test-results/role-icon-final.png'}));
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
  const admin=async operation=>(await host.connectCommunity()).client.permission.admin(operation);
  const roles=await admin({kind:'list_roles'});
  const owner=roles.rows.find(role=>role.kind==='owner');
  const communityID=await page.evaluate(()=>window.ng.getComponent(document.querySelector('channel-list')).boards.prototype.activeCommunity().community_id);
  const route='http://127.0.0.1:4201/community-management/'+communityID+'/roles/'+owner.id;
  const tools=process.env.PULCHRA_TEST_MEDIA_TOOLS;
  assert(tools);
  for (const animated of [false,true]) {
    const source=path.join(dataRoot,animated?'source.apng':'source.png');
    const args=['-v','error','-y','-f','lavfi','-i','testsrc=size=256x128:rate=3','-frames:v',animated?'3':'1'];
    if(animated) args.push('-plays','0','-f','apng');
    const made=spawnSync(path.join(tools,'ffmpeg.exe'),[...args,source],{encoding:'utf8'});
    assert.equal(made.status,0,made.stderr);
    await page.goto(route);
    const chooser=page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'Upload icon',exact:true}).click();
    await (await chooser).setFiles(source);
    await page.getByRole('heading',{name:'Crop role icon',exact:true}).waitFor();
    await page.getByRole('group',{name:'Square crop position'}).press('End');
    await page.getByRole('button',{name:'Zoom in',exact:true}).click();
    await page.screenshot({path:'test-results/role-icon-crop.png'});
    await page.getByRole('button',{name:'Use picture',exact:true}).click();
    await page.locator('.role-icon-preview').waitFor();
    await page.getByRole('button',{name:'Save role',exact:true}).click();
    await page.getByText('Role changes saved.',{exact:true}).waitFor();
    const saved=(await admin({kind:'list_roles'})).rows.find(role=>role.id===owner.id);
    const pair=Buffer.from(saved.icon_image,'base64');
    const length=pair.readUInt32BE(0), main=pair.subarray(4,4+length), still=pair.subarray(4+length);
    assert.equal(still.length>0,animated);
    for(const [name,bytes,frames] of [['image',main,animated?3:1],...(animated?[['still',still,1]]:[])]) {
      const output=path.join(dataRoot,name);await writeFile(output,bytes);
      const probe=spawnSync(path.join(tools,'ffprobe.exe'),['-v','error','-count_frames','-show_entries','stream=codec_name,width,height,nb_read_frames','-of','json',output],{encoding:'utf8'});
      assert.equal(probe.status,0,probe.stderr);
      const stream=JSON.parse(probe.stdout).streams[0];
      assert.deepEqual([stream.width,stream.height,Number(stream.nb_read_frames)],[16,16,frames]);
      assert.equal(stream.codec_name,name==='image'&&animated?'apng':'webp');
    }
    await page.goto(route);await page.locator('.role-icon-preview').evaluate(image=>image.decode());
    assert.equal(await page.locator('.role-icon-preview').evaluate(image=>image.naturalWidth),16);
    t.diagnostic(JSON.stringify({animated,imageBytes:main.length,stillBytes:still.length,pairBytes:pair.length}));
  }
});
