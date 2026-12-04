import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes,randomUUID} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {_electron as electron} from 'playwright-core';
import {currentBuild} from '../scripts/release-files.mjs';
import {launchBackground} from './background-fixture.mjs';

test('Add media focus handoff does not lock the desktop; later app switching does', {timeout:180000},async t=>{
  const directory=await testDirectory(t, 'desktop-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const completed=process.env.PULCHRA_DESKTOP_EXECUTABLE?null:await currentBuild(process.cwd());
  assert.ok(process.env.PULCHRA_DESKTOP_EXECUTABLE||completed,'Run npm run package first.');
  const executablePath=path.resolve(process.env.PULCHRA_DESKTOP_EXECUTABLE??path.join(completed.directory,'win-unpacked','Pulchra Desktop.exe'));
  const env={...process.env,PULCHRA_DESKTOP_DATA_ROOT:path.join(directory,'account'),
    PULCHRA_DESKTOP_CREDENTIAL_SERVICE:credentialService,PULCHRA_DESKTOP_LISTENER_PORT:'58830'};
  delete env.ELECTRON_RUN_AS_NODE;
  let desktop,page,background;
  onCleanup(t, async attempt => {
    await attempt(() => desktop?.close());
    await attempt(() => background?.close());
    await attempt(() => cleanupCredentials(credentialService));
  });
  async function launch(args=[]) {
    background??=await launchBackground({executablePath,env});
    desktop=await electron.launch({executablePath,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',...args],env,timeout:30000});
    page=await desktop.firstWindow();page.setDefaultTimeout(15000);
    desktop.process().stderr.on('data',data=>{if(String(data).includes('Error')) console.log('Desktop:',String(data).slice(0,1500));});
    await page.waitForLoadState('domcontentloaded');
  }
  {
    await launch();
    await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor();
    const username='DesktopAcceptance',passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;
    await page.getByLabel('Username',{exact:true}).fill(username);
    await page.getByLabel('Password',{exact:true}).fill(passphrase);
    await page.getByLabel('Repeat password',{exact:true}).fill(passphrase);
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Continue',exact:true}).click();
    await page.getByRole('button',{name:'Create Account',exact:true}).click();
    await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.getByLabel('Community name',{exact:true}).fill('Desktop Community');
    await page.getByRole('button',{name:'Create community',exact:true}).click();
    await page.waitForURL('**/message-boards');
    await desktop.close();desktop=undefined;
    await background.close();background=undefined;
    await launch();
    await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
    await page.getByLabel('Username',{exact:true}).fill(username);
    await page.getByLabel('Password',{exact:true}).fill(passphrase);
    await page.getByRole('button',{name:'Login',exact:true}).click();
    await page.waitForURL('**/message-boards');
    await page.goto(new URL('/profile',page.url()).href);
    await page.getByRole('button',{name:'Create a new post',exact:true}).click();
    await page.getByRole('textbox',{name:'Description',exact:true}).fill('Keep my draft after lock');
    await page.getByRole('button',{name:'Followers',exact:true}).click();
    await desktop.evaluate(({BrowserWindow})=>{global.pickerPrimary=BrowserWindow.getAllWindows()[0];global.pickerPrimary.focus();});
    const chooserPromise=page.waitForEvent('filechooser');
    await page.locator('.composer-add').click();
    const chooser=await chooserPromise;
    // Playwright intercepts the OS picker. Reproduce its BrowserWindow focus handoff.
    await desktop.evaluate(async({BrowserWindow})=>{global.pickerOther=new BrowserWindow({width:400,height:300});await global.pickerOther.loadURL('about:blank');global.pickerOther.focus();});
    await page.waitForTimeout(300);
    assert.equal(await page.locator('focus-lock-screen').count(),0);
    assert.ok(await page.locator('.post-composer-dialog').isVisible());
    const heic = await readFile('acceptance/fixtures/example.heic'); // Public libheif sample.
    await chooser.setFiles([{name:'PHOTO.HEIC',mimeType:'',buffer:heic}]);
    await desktop.evaluate(()=>{global.pickerOther.close();global.pickerPrimary.focus();});
    await page.waitForTimeout(100);
    await desktop.evaluate(async({BrowserWindow})=>{global.pickerOther=new BrowserWindow({width:400,height:300});await global.pickerOther.loadURL('about:blank');global.pickerOther.focus();});
    await page.locator('focus-lock-screen').waitFor();
    await desktop.evaluate(()=>{global.pickerOther.close();global.pickerPrimary.focus();});
    await page.locator('focus-lock-screen').waitFor({state:'hidden'});
    await page.locator('.post-composer-dialog').waitFor();
    assert.equal(await page.getByRole('textbox',{name:'Description',exact:true}).innerText(),'Keep my draft after lock');
    assert.ok(await page.getByRole('button',{name:'Followers',exact:true}).evaluate(button=>button.classList.contains('selected')));
    await page.waitForFunction(()=>{const image=document.querySelector('.composer-media figure img');return image?.complete && image.naturalWidth>0;},{},{timeout:60000});
    assert.equal(await page.locator('.composer-media figure').count(),1);
    t.diagnostic('Add media kept the post editor open during native blur; subsequent app focus loss locked normally.');
  }
});
