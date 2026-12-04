import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {cp,mkdir,readFile,writeFile,readdir,access} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,randomBytes} from 'node:crypto';
import {extractAll} from '@electron/asar';
import {_electron as electron} from 'playwright-core';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {launchBackground} from './background-fixture.mjs';
import {currentBuild} from '../scripts/release-files.mjs';
import {browserAccess} from './fixtures/legacy-browser-access.mjs';
import {readRuntime} from './fixtures/legacy-runtime-client.mjs';
const execute=promisify(execFile);

test('installer browser choice persists, removes TLS when disabled, and keeps the desktop usable',{timeout:90000},async t=>{
  const root=await testDirectory(t,'browser-options-'),tls=path.join(root,'tls'),data=path.join(root,'data'),appRoot=path.join(root,'app');
  const service='pulchra-account-acceptance-'+randomUUID(),setup=path.resolve('installer/setup.ps1');
  const previous=process.env.PULCHRA_BROWSER_DIRECTORY;
  let background,desktop;
  const configure=(action,...args)=>execute('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',setup,'-Action',action,'-StateDirectory',tls,'-TestOnly',...args],{windowsHide:true});
  onCleanup(t,async attempt=>{
    if(previous===undefined)delete process.env.PULCHRA_BROWSER_DIRECTORY;else process.env.PULCHRA_BROWSER_DIRECTORY=previous;
    await attempt(()=>desktop?.close());await attempt(()=>background?.close());
    await attempt(()=>configure('Remove'));await attempt(()=>cleanupCredentials(service));
  });
  // Compile the production NSIS argument parser into an isolated setup driver.
  // Its only install action calls the actual setup script with disposable state.
  const cache=path.join(process.env.LOCALAPPDATA,'electron-builder/Cache/nsis-3.0.4.1');
  const nsis=path.join(cache,(await readdir(cache)).find(n=>n.startsWith('nsis-')),'Bin/makensis.exe');
  const fixture=path.join(root,'choice.exe'),source=path.join(root,'choice.nsi');
  await writeFile(source,`Unicode true
RequestExecutionLevel user
SilentInstall silent
OutFile "${fixture}"
!include LogicLib.nsh
!include FileFunc.nsh
!include "${path.resolve('installer/browser-access.nsh')}"
Section
 !insertmacro PulchraBrowserAccessOption
 ExecWait '\"$SYSDIR\\WindowsPowerShell\\v1.0\\powershell.exe\" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"${setup}\" -Action Install -BrowserAccess $1 -StateDirectory \"${tls}\" -TestOnly' $0
 SetErrorLevel $0
SectionEnd
`);
  await execute(nsis,[source],{windowsHide:true});
  const install=(...args)=>execute(fixture,['/S',...args],{windowsHide:true});
  process.env.PULCHRA_BROWSER_DIRECTORY=tls;
  await install('--disable-browser-access');
  assert.equal(await browserAccess({script:setup}),undefined);
  await assert.rejects(access(path.join(tls,'tls.json')));
  await install(); // Silent upgrades keep the last explicit choice.
  assert.equal(await browserAccess({script:setup}),undefined);
  await install('--enable-browser-access');
  assert.equal((await browserAccess({script:setup,isolated:true})).origin,'https://pulchra.mors');
  await assert.rejects(access(path.join(tls,'disabled')));
  await install();assert.equal((await browserAccess({script:setup,isolated:true})).origin,'https://pulchra.mors');
  await install('--disable-browser-access');await configure('Prepare');
  assert.equal(await browserAccess({script:setup}),undefined);
  for(const file of ['tls.json','server.pfx'])await assert.rejects(access(path.join(tls,file)));

  let executablePath=process.env.PULCHRA_DESKTOP_EXECUTABLE,args=[];
  if(!executablePath){
    const built=await currentBuild(process.cwd());assert.ok(built,'A previously packaged UI is required');
    extractAll(path.join(built.directory,'win-unpacked/resources/app.asar'),appRoot);
    for(const name of ['desktop','bridge'])await cp(name,path.join(appRoot,name),{recursive:true});
    executablePath=path.resolve('node_modules/electron/dist/electron.exe');args=[appRoot];
  }
  const env={...process.env,PULCHRA_DESKTOP_DATA_ROOT:path.join(data,'account'),PULCHRA_DESKTOP_CREDENTIAL_SERVICE:service,PULCHRA_DESKTOP_LISTENER_PORT:'58849'};
  delete env.ELECTRON_RUN_AS_NODE;
  background=await launchBackground({executablePath,args,env});
  const runtime=await readRuntime(data);assert.equal(runtime.browserOrigin,null);
  desktop=await electron.launch({executablePath,args,env,timeout:20000});
  const page=await desktop.firstWindow();page.setDefaultTimeout(15000);
  await page.getByLabel('Username',{exact:true}).fill('DesktopOnlyAcceptance');
  const password='Acceptance!7'+randomBytes(24).toString('hex');
  await page.getByLabel('Password',{exact:true}).fill(password);await page.getByLabel('Repeat password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Continue',exact:true}).click();await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
  const closed=desktop.waitForEvent('close');await page.getByRole('button',{name:'Close window',exact:true}).click();await closed;desktop=undefined;
  assert.equal((await readRuntime(data)).pid,runtime.pid);
  await mkdir('test-results',{recursive:true});
  await writeFile('test-results/browser-access-options.json',JSON.stringify({nsisOptions:true,disabledUpgradePreserved:true,enabledUpgradePreserved:true,disabledRemovesTls:true,desktopEnrollment:true,backgroundSurvivesDesktopClose:true},null,2));
});
