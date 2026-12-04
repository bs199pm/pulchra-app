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

test('community hub is clickable throughout its title-bar overlap', {timeout:180000},async t=>{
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
    // Reproduce lost title-bar clearance: native drag regions still cover this area.
    // The panel must remain interactive even before a replacement bar is measured.
    await page.evaluate(()=>document.documentElement.style.removeProperty('--desktop-titlebar-height'));
    if (process.env.PULCHRA_TEST_HEADER_STYLES === '1') {
      const {compileString}=await import('sass');
      await page.addStyleTag({content:compileString(await readFile('src/shared/layout/header/header.component.scss','utf8')).css});
    }
    await page.getByRole('button',{name:'Open communities',exact:true}).click();
    const hub=page.getByRole('link',{name:'Community hub',exact:true});
    await hub.waitFor();
    const geometry=await hub.evaluate(link=>{
      const sheet=link.closest('.navigation-sheet');
      const header=document.querySelector('.site-header');
      return {link:link.getBoundingClientRect().toJSON(),header:header.getBoundingClientRect().toJSON(),
        sheetRegion:getComputedStyle(sheet).webkitAppRegion,headerRegion:getComputedStyle(header).webkitAppRegion};
    });
    t.diagnostic(JSON.stringify(geometry));
    assert.equal(geometry.headerRegion,'drag');
    for (const fraction of [0.15,0.5,0.85]) {
      if(fraction!==0.15) await page.getByRole('button',{name:'Open communities',exact:true}).click();
      await hub.waitFor();
      await hub.click({trial:true});
      const box=await hub.boundingBox();
      const x=box.x+box.width/2,y=box.y+box.height*fraction;
      const hit=await hub.evaluate((link,{x,y})=>({matches:link.contains(document.elementFromPoint(x,y)),target:document.elementFromPoint(x,y)?.outerHTML.slice(0,350)}),{x,y});
      assert.ok(hit.matches);
      const point=await desktop.evaluate(({BrowserWindow,screen},{x,y})=>{
        const w=BrowserWindow.getAllWindows()[0];w.focus();
        const b=w.getContentBounds(),zoom=w.webContents.getZoomFactor();
        return screen.dipToScreenPoint({x:Math.round(b.x+x*zoom),y:Math.round(b.y+y*zoom)});
      },{x,y});
      await promisify(execFile)('powershell.exe',['-NoProfile','-Command',`
        Add-Type 'using System; using System.Runtime.InteropServices; public class Pointer { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint dx,uint dy,uint data,UIntPtr extra); }';
        [Pointer]::SetProcessDPIAware() | Out-Null;
        $shell = New-Object -ComObject WScript.Shell;
        $shell.AppActivate(${desktop.process().pid}) | Out-Null;
        Start-Sleep -Milliseconds 150;
        [Pointer]::SetCursorPos(${point.x},${point.y}) | Out-Null;
        Start-Sleep -Milliseconds 150;
        [Pointer]::mouse_event(2,0,0,0,[UIntPtr]::Zero);
        [Pointer]::mouse_event(4,0,0,0,[UIntPtr]::Zero);
      `],{windowsHide:true});
      await page.waitForURL('**/community-hub');
      await hub.waitFor({state:'hidden'});
    }
  }
});
