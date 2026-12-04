import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {testDirectory} from './test-workspace.mjs';
import {compileSetup,appendPayload,extractPayload,framework} from '../scripts/custom-installer.mjs';
import {prepareInstallerScript} from '../scripts/installer-progress.mjs';
import {build,Platform} from 'electron-builder';

test('custom installer guided flow, payload integrity, options and silent compatibility',{timeout:90000},async t=>{
  const work=await testDirectory(t,'installer-ui-');
  const diagnostics=path.resolve('test-results');
  await mkdir(diagnostics,{recursive:true});
  const fixture=path.join(work,'engine.exe');
  execFileSync(path.join(framework,'csc.exe'),['/nologo','/target:winexe',`/out:${fixture}`,path.resolve('acceptance/InstallerEngineFixture.cs')],{windowsHide:true});
  const app=path.join(work,'app');
  await mkdir(app);
  await writeFile(path.join(app,'first.dat'),Buffer.alloc(1024*1024,1));
  await writeFile(path.join(app,'second-文件.dat'),Buffer.alloc(1024*1024,2));
  const generated=path.join(work,'generated');
  await prepareInstallerScript(generated,app);
  const generatedInclude=path.join(generated,'installer.nsh');
  // Hold the actual native file boundary long enough to inspect its rendered state.
  await writeFile(generatedInclude,(await readFile(generatedInclude,'utf8')).replaceAll(/(!insertmacro PulchraProgress 50 [^\n]+\n)/g,'$1Sleep 400\n'));
  const require=createRequire(import.meta.url);
  const templates=path.join(path.dirname(require.resolve('app-builder-lib/package.json')),'templates/nsis/include');
  const nsis=await require('app-builder-lib/out/toolsets/windows.js').getMakeNsisPath();
  const native=path.join(work,'native.exe');
  const script=path.join(work,'native.nsi');
  await writeFile(script,`Unicode true
RequestExecutionLevel user
SilentInstall silent
OutFile "${native}"
!include LogicLib.nsh
!include FileFunc.nsh
!addincludedir "${templates}"
!cd "${generated}"
!include "${path.resolve('installer/progress.nsh')}"
!define APP_BUILD_DIR "${app}"
!define UNINSTALL_FILENAME "fixture.exe"
!define UNINSTALLER_OUT_FILE "${fixture}"
!include installer.nsh
Section
!insertmacro installApplicationFiles
\u0024{GetParameters} $0
ExecWait '"$INSTDIR\\fixture.exe" $0 /D=$INSTDIR' $1
SetErrorLevel $1
SectionEnd
`);
  execFileSync(nsis.path,['/V2',script],{windowsHide:true,env:{...process.env,...nsis.env}});
  const progressFile=path.join(work,'progress.txt');
  execFileSync(native,['/S',`/D=${path.join(work,'native-check')}`],{windowsHide:true,windowsVerbatimArguments:true,env:{...process.env,PULCHRA_SETUP_PROGRESS_FILE:progressFile}});
  assert.match(await readFile(progressFile,'utf16le'),/50\|Installing second-文件.dat/);
  const ui=path.join(work,'setup-ui.exe');
  await compileSetup(ui,'0.1.71',{extraSources:[path.resolve('acceptance/InstallerUi.cs')],main:'InstallerUi'});
  await appendPayload(ui,native);
  execFileSync(ui,[diagnostics,path.join(work,'Install with spaces')],{windowsHide:true,timeout:45000,env:{...process.env,PULCHRA_TEST_SETUP_SCRIPT:path.resolve('installer/setup.ps1')}});
  const report=JSON.parse(await readFile(path.join(diagnostics,'installer-ui.json'),'utf8'));
  assert.equal(report.guidedFlow,true);
  assert.equal(report.fileProgress,true);
  const production=path.join(work,'setup.exe');
  await compileSetup(production,'0.1.71',{extraSources:[path.resolve('acceptance/InstallerUi.cs')],main:'SetupCommandFixture'});
  await appendPayload(production,fixture);
  execFileSync(production,['--verify-payload'],{windowsHide:true,timeout:15000});
  const silentLocation=path.join(work,'Silent install');
  // /D= is deliberately unquoted and final, matching the NSIS CLI convention.
  execFileSync(production,['/S','--updated',`/D=${silentLocation}`],{windowsHide:true,windowsVerbatimArguments:true,timeout:15000});
  assert.match(await readFile(path.join(silentLocation,'arguments.txt'),'utf8'),/\/S --updated \/D=/);
  const extracted=path.join(work,'extracted.exe');
  await extractPayload(production,extracted);
  assert.deepEqual(await readFile(extracted),await readFile(fixture));
  const tampered=await readFile(production); tampered[tampered.length-57]^=1;
  await writeFile(production,tampered);
  assert.throws(()=>execFileSync(production,['--verify-payload'],{windowsHide:true,timeout:15000}),{status:1});
  await assert.rejects(extractPayload(production,extracted),/checksum/);
  t.diagnostic('Rendered the production WPF flow with a disposable backend; no live app installation or OS registration changes.');
});

test('progress template compiles through the production NSIS lifecycle',{timeout:90000},async t=>{
  const work=await testDirectory(t,'installer-package-');
  const app=path.join(work,'app');
  const generated=path.join(work,'generated');
  await mkdir(path.join(app,'resources'),{recursive:true});
  await writeFile(path.join(work,'package.json'),JSON.stringify({name:'pulchra-installer-test',version:'1.0.0',description:'Installer acceptance',author:'Pulchra'}));
  execFileSync(path.join(framework,'csc.exe'),['/nologo','/target:winexe',`/out:${path.join(app,'Pulchra Installer Test.exe')}`,path.resolve('acceptance/InstallerEngineFixture.cs')],{windowsHide:true});
  const include=path.join(work,'include.nsh');
  await writeFile(include,`!define PULCHRA_INSTALLER_DIRECTORY "${generated}"\n!include "${path.resolve('installer/browser-access.nsh')}"\n`);
  const outputs=await build({projectDir:work,prepackaged:app,publish:'never',targets:Platform.WINDOWS.createTarget('nsis'),
    effectiveOptionComputed:async()=>{await prepareInstallerScript(generated,app);return false;},
    config:{appId:'org.pulchra.installer-test',productName:'Pulchra Installer Test',electronVersion:'44.5.1',
      directories:{output:path.join(work,'output')},
      win:{icon:path.resolve('public/favicon.ico'),signExecutable:false},
      nsis:{oneClick:false,perMachine:false,allowToChangeInstallationDirectory:true,runAfterFinish:false,include}}});
  assert.ok(outputs.some(file=>file.endsWith('.exe')));
  t.diagnostic('Compiled the production installer and uninstaller using disposable application files; did not install or register them.');
});
