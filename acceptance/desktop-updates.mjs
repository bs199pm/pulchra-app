import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';

import {packagedDesktop} from './packaged-desktop-fixture.mjs';
import path from 'node:path';
import test from 'node:test';
import {repository} from '../desktop/update-release.mjs';

test('packaged desktop requires a newer release, opens its installer, and stays blocked offline after restart', {timeout:150000}, async t=>{
  const fixture=await packagedDesktop(t,'updates-');
  const {directory}=fixture;
  let desktop,page;
  async function launch() {
    page=await fixture.launch();desktop=fixture.app;
    assert.equal(await page.evaluate(()=>typeof window.pulchraDesktop?.updates?.state),'function');
    await page.waitForFunction(async()=>!(await window.pulchraDesktop.updates.state()).checking);
  }
  await launch();
  await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor();
  const currentVersion=await desktop.evaluate(({app})=>app.getVersion());
  const version=`${Number(currentVersion.split('.')[0])+1}.0.0`;
  const downloadUrl=`https://github.com/${repository}/releases/download/v${version}/Pulchra-Desktop-${version}-Windows-x64-Setup.exe`;
  // Intercept only the external boundary in the running main process. The
  // production resume event, parser, IPC, view, cache all run normally.
  await desktop.evaluate(({shell})=>{
    globalThis.updateDownloads=[];
    shell.openExternal=async url=>{globalThis.updateDownloads.push(url);};
  });
  await desktop.evaluate(({net,powerMonitor},{version,downloadUrl})=>{
    net.fetch=async()=>new Response(JSON.stringify({tag_name:`v${version}`,draft:false,prerelease:false,
      assets:[{name:`Pulchra-Desktop-${version}-Windows-x64-Setup.exe`,state:'uploaded',size:100,browser_download_url:downloadUrl}]}));
    powerMonitor.emit('resume');
  },{version,downloadUrl});
  await page.getByRole('heading',{name:'Update required',exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Create your account',exact:true}).count(),0);
  await page.getByRole('button',{name:'Download update',exact:true}).click();
  assert.deepEqual(await desktop.evaluate(()=>globalThis.updateDownloads),[downloadUrl]);
  await page.waitForFunction(async()=>!(await window.pulchraDesktop.updates.state()).checking);
  assert.equal(JSON.parse(await readFile(path.join(directory,'frontend-update.json'),'utf8')).version,version);
  await mkdir('test-results',{recursive:true});await page.screenshot({path:'test-results/update-required.png'});
  await page.reload();
  await page.getByRole('heading',{name:'Update required',exact:true}).waitFor();
  await fixture.close();desktop=undefined;
  await launch();
  await desktop.evaluate(({net,powerMonitor})=>{net.fetch=async()=>{throw new Error('Offline');};powerMonitor.emit('resume');});
  await page.getByRole('heading',{name:'Update required',exact:true}).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('button',{name:'Download update',exact:true}).isVisible(),true);
  await Promise.all([desktop.waitForEvent('close'),page.getByRole('button',{name:'Quit',exact:true}).click()]);desktop=undefined;
  // Installing the requested version makes the remembered requirement obsolete.
  await writeFile(path.join(directory,'frontend-update.json'),JSON.stringify({version:currentVersion,
    downloadUrl:`https://github.com/${repository}/releases/download/v${currentVersion}/Pulchra-Desktop-${currentVersion}-Windows-x64-Setup.exe`}));
  await launch();
  await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor();
  await writeFile('test-results/desktop-updates.json',JSON.stringify({currentVersion,requiredVersion:version,
    forcedScreen:true,installerLink:true,reloadBlocked:true,restartOfflineBlocked:true,currentVersionAllowed:true},null,2));
});
