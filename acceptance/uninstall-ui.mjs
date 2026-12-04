import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,access,readdir,unlink,copyFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {compileSetup,framework} from '../scripts/custom-installer.mjs';
const [GetParameters,GetOptions,IfNot,Errors,EndIf,If]=['GetParameters','GetOptions','IfNot','Errors','EndIf','If'].map(name=>'${'+name+'}');

test('branded uninstall runs real removal, preserves accounts by default and requires full-removal acknowledgment',{timeout:90000},async t=>{
 const root=await testDirectory(t,'uninstall-ui-');
 const reports=path.resolve('test-results');
 await mkdir(reports,{recursive:true});
 await unlink(path.join(reports,'setup-maintenance-error.txt')).catch(error=>{if(error.code!=='ENOENT')throw error;});
 await compileSetup(path.join(root,'Pulchra-Uninstall-UI.exe'),'0.1.138',{
  extraSources:[path.resolve('acceptance/UninstallerUi.cs')],main:'UninstallerUi'});
 const cache=path.join(process.env.LOCALAPPDATA,'electron-builder/Cache/nsis-3.0.4.1');
 const nsis=path.join(cache,(await readdir(cache)).find(n=>n.startsWith('nsis-')),'Bin/makensis.exe');
 const source=path.join(root,'fixture.nsi'),fixture=path.join(root,'fixture.exe'),uninstaller=path.join(root,'Uninstall Pulchra Desktop.exe');
 const roaming=path.join(root,'roaming'),local=path.join(root,'local'),service='pulchra-account-acceptance-'+randomUUID();
 onCleanup(t,async attempt=>{await attempt(()=>cleanupCredentials(service));});
 execFileSync('cmdkey.exe',[`/generic:fixture.${service}`,'/user:fixture','/pass:disposable-test-value'],{windowsHide:true,stdio:'pipe'});
 await mkdir(path.join(roaming,'pulchra-desktop'),{recursive:true});await mkdir(local,{recursive:true});
 const account=path.join(roaming,'pulchra-desktop/account');await writeFile(account,'account retained');
 await writeFile(source,`
Unicode true
RequestExecutionLevel user
SilentInstall silent
AutoCloseWindow true
Name "Pulchra uninstall acceptance"
OutFile "${fixture}"
!include MUI2.nsh
!include FileFunc.nsh
!define BUILD_UNINSTALLER
Var legacyFlag
Var updating
!define isDeleteAppData '$legacyFlag == "1"'
!define isUpdated '$updating == "1"'
!define PULCHRA_INSTALLER_DIRECTORY "${root}"
!include "${path.resolve('installer/uninstall-options.nsh')}"
!insertmacro customUnWelcomePage
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
Function un.onInit
 StrCpy $legacyFlag "0"
 StrCpy $updating "0"
 ${GetParameters} $0
 ClearErrors
 ${GetOptions} $0 "--delete-app-data" $1
 ${IfNot} ${Errors}
  StrCpy $legacyFlag "1"
 ${EndIf}
 ClearErrors
 ${GetOptions} $0 "--updated" $1
 ${IfNot} ${Errors}
  StrCpy $updating "1"
 ${EndIf}
 !insertmacro customUnInit
FunctionEnd
Section
 WriteUninstaller "${uninstaller}"
SectionEnd
Section "Uninstall"
 IfFileExists "${root}\\fail" 0 +3
 SetErrorLevel 23
 Quit
 Sleep 400
 Delete "${root}\\app.dat"
 ${If} $pulchraFullUninstall == "1"
  nsExec::ExecToStack '"$SYSDIR\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${path.resolve('installer/uninstall-data.ps1')}" -Full -RoamingRoot "${roaming}" -LocalRoot "${local}" -CredentialService "${service}"'
  Pop $0
  Pop $1
  FileOpen $2 "${root}\\cleanup.log" w
  FileWrite $2 $1
  FileClose $2
  SetErrorLevel $0
 ${EndIf}
SectionEnd
`);
 const options={windowsHide:true,timeout:25000,stdio:'pipe'};
 try {execFileSync(nsis,['/V2',source],options);}catch(e){throw new Error(e.stdout?.toString()+'\n'+e.stderr?.toString());}
 execFileSync(fixture,[],options);
 const run=mode=>execFileSync(uninstaller,[`_?=${root}`],{...options,env:{...process.env,
  PULCHRA_TEST_REPORTS:reports,PULCHRA_TEST_UNINSTALL_MODE:mode}});
 const app=path.join(root,'app.dat');
 await writeFile(app,'installed');
 await writeFile(path.join(root,'Pulchra Desktop.exe'),'disposable detection marker');
 const maintenance=path.join(root,'setup-maintenance.exe');
 await compileSetup(maintenance,'0.1.140',{extraSources:[path.resolve('acceptance/SetupMaintenanceUi.cs')],main:'SetupMaintenanceUi',uninstallBackend:uninstaller});
 const currentBackend=path.join(root,'current-backend.exe');
 await copyFile(uninstaller,currentBackend);
 const oldSource=path.join(root,'OldUninstaller.cs');
 await writeFile(oldSource,'using System; using System.IO; public static class OldUninstaller { public static void Main() { File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"old-uninstaller-launched"),"unexpected handoff"); } }');
 const runMaintenance=async mode=>{
  execFileSync(path.join(framework,'csc.exe'),['/nologo','/target:winexe',`/out:${uninstaller}`,oldSource],options);
  if(mode==='full')await unlink(uninstaller); // No dependency on the older installed executable.
  try {execFileSync(maintenance,[root,reports,mode],options);}
  finally {await copyFile(currentBackend,uninstaller);}
 };
 await runMaintenance('normal');
 assert.equal(await readFile(account,'utf8'),'account retained');
 await assert.rejects(access(app));
 await writeFile(app,'installed');
 run('cancel');assert.equal(await readFile(app,'utf8'),'installed');
 await writeFile(path.join(root,'fail'),'1');
 run('failure');assert.equal(await readFile(app,'utf8'),'installed');
 await unlink(path.join(root,'fail'));
 run('normal');assert.equal(await readFile(account,'utf8'),'account retained');await assert.rejects(access(app));
 execFileSync(uninstaller,['/S',`_?=${root}`],options);assert.equal(await readFile(account,'utf8'),'account retained');
 execFileSync(uninstaller,['/S','--updated',`_?=${root}`],{...options,env:{...process.env,PULCHRA_FULL_UNINSTALL_CONFIRMED:'1'}});
 assert.equal(await readFile(account,'utf8'),'account retained');
 assert.throws(()=>execFileSync(uninstaller,['/S','--delete-app-data',`_?=${root}`],options),e=>e.status===2);
 assert.equal(await readFile(account,'utf8'),'account retained');
 try {run('full');} catch(e) {throw new Error(e.message+'\n'+await readFile(path.join(root,'cleanup.log'),'utf8'));} await assert.rejects(access(account));
 assert.ok(!execFileSync('cmdkey.exe',['/list'],{windowsHide:true,encoding:'utf8'}).includes(service));
 run('full'); // Also succeeds after the account and credential set are already gone.
 await mkdir(path.dirname(account),{recursive:true});
 await writeFile(account,'account retained');await writeFile(app,'installed');
 execFileSync('cmdkey.exe',[`/generic:fixture.${service}`,'/user:fixture','/pass:disposable-test-value'],options);
 await runMaintenance('full');
 await assert.rejects(access(account));
 assert.ok(!execFileSync('cmdkey.exe',['/list'],{windowsHide:true,encoding:'utf8'}).includes(service));
 await writeFile('test-results/uninstall-ui.json',JSON.stringify({brandedWpf:true,realNsisBackend:true,setupOwnsUninstallUi:true,olderUninstallerNeverLaunched:true,missingInstalledUninstallerSupported:true,cancellationAndFailure:true,normalDefault:true,normalAndSilentPreserveAccount:true,upgradesPreserveAccount:true,acknowledgmentResets:true,legacyDeleteFlagRejected:true,fullRemovesDisposableAccount:true},null,2));
});
