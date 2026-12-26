import {mkdir, readdir, readFile, stat, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createRequire} from 'node:module';
import {compileSetup,framework} from './custom-installer.mjs';

const require=createRequire(import.meta.url);
const templates=path.join(path.dirname(require.resolve('app-builder-lib/package.json')),'templates/nsis');
const quote=value=>value.replaceAll('$','$$').replaceAll('"','$\\"');
const manifest='pulchra-install-files.sha256';

export async function prepareInstallerScript(directory, appDirectory, version='0.1.0') {
  await mkdir(directory,{recursive:true});
  await compileSetup(path.join(directory,'Pulchra-Uninstall-UI.exe'),version,{main:'Pulchra.Setup.UninstallProgram'});
  const helper=path.join(directory,'UpdateFiles.exe');
  execFileSync(path.join(framework,'csc.exe'),['/nologo','/optimize+','/target:exe','/out:'+helper,
    fileURLToPath(new URL('../installer/UpdateFiles.cs',import.meta.url))],{windowsHide:true});
  const files=[];
  async function walk(dir) {
    for(const entry of await readdir(dir,{withFileTypes:true})) {
      const file=path.join(dir,entry.name);
      if(entry.isDirectory())await walk(file);
      else files.push({file,relative:path.relative(appDirectory,file),size:(await stat(file)).size});
    }
  }
  await walk(appDirectory);
  const lines=[];
  for(const file of files)lines.push(createHash('sha256').update(await readFile(file.file)).digest('hex')+' '+file.relative);
  const manifestText=lines.join('\n')+'\n';
  const manifestHash=createHash('sha256').update(manifestText).digest('hex');
  const manifestPath=path.join(directory,manifest);
  await writeFile(manifestPath,manifestText);

  // Preserve the builder's uninstall/move path for older installations and changes of location.
  const section=await readFile(path.join(templates,'installSection.nsh'),'utf8');
  const uninstall='!insertmacro uninstallOldVersion SHELL_CONTEXT\n!insertmacro handleUninstallResult SHELL_CONTEXT';
  if(!section.replaceAll('\r\n','\n').includes(uninstall))throw Error('NSIS upgrade template changed');
  const upgradeInclude=fileURLToPath(new URL('../installer/update-files.nsh',import.meta.url));
  await writeFile(path.join(directory,'installSection.nsh'),section.replaceAll('\r\n','\n').replace(uninstall,
    ()=>`!include "${quote(upgradeInclude)}"\n!insertmacro PulchraUpgrade`));
  const total=files.reduce((sum,file)=>sum+file.size,0);
  let completed=0,lastPercent=-1;
  const instructions=[
    '!insertmacro PulchraStopHost "'+quote(helper)+'"',
    '${If} ${FileExists} "$INSTDIR\\resources\\host\\host-supervision.ps1"',
    `  nsExec::ExecToLog '"$SYSDIR\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\\resources\\host\\host-supervision.ps1" -Action Stop -Binary "$INSTDIR\\resources\\host\\pulchra-host.exe"'`,
    '  Pop $0',
    '${EndIf}',
    // Return write errors to the script instead of silently quitting from File.
    'SetOverwrite try',
  ];
  for(const [index,file] of files.entries()) {
    instructions.push('StrCpy $0 0','${If} $pulchraPlan != ""','  ClearErrors','  FileReadByte $pulchraPlan $0',
      '  IfErrors pulchraPlanFailed','${EndIf}','${If} $0 == 0');
    const percent=Math.floor(completed/Math.max(total,1)*100);
    if(percent!==lastPercent||index%128===0){
      const detail=quote(`Installing ${file.relative} (${index+1} of ${files.length})`);
      instructions.push(`!insertmacro PulchraProgress ${percent} "${detail}"`);
      lastPercent=percent;
    }
    const relativeDir=path.dirname(file.relative);
    instructions.push(`StrCpy $R7 "$INSTDIR\\${quote(file.relative)}"`,
      'ClearErrors',`SetOutPath "$INSTDIR\\${relativeDir==='.'?'':quote(relativeDir)}"`,'IfErrors pulchraFolderFailed',
      `File "${quote(file.file)}"`,'IfErrors pulchraWriteFailed','${EndIf}');
    completed+=file.size;
  }
  instructions.push('${If} $pulchraPlan != ""','  FileClose $pulchraPlan','${EndIf}',
    `StrCpy $R7 "$INSTDIR\\${manifest}"`, 'ClearErrors','SetOutPath "$INSTDIR"','IfErrors pulchraFolderFailed',
    `File "${quote(manifestPath)}"`,'IfErrors pulchraWriteFailed','SetOverwrite on',
    'Goto pulchraFilesReady',
    'pulchraPlanFailed:', '!insertmacro PulchraFail "Could not read the update plan. Run setup again."',
    'pulchraFolderFailed:', '!insertmacro PulchraFail "Could not create the folder for $R7. Check folder permissions."',
    'pulchraWriteFailed:', '!insertmacro PulchraWriteFailure',
    'pulchraFilesReady:',
    '!ifdef INSTALL_REGISTRY_KEY',`WriteRegStr SHELL_CONTEXT "${'${INSTALL_REGISTRY_KEY}'}" PulchraPackageManifest "${manifestHash}"`,'!endif',
    '!insertmacro PulchraProgress 100 "Application files installed"');
  const original=await readFile(path.join(templates,'include/installer.nsh'),'utf8');
  const embedded='!insertmacro extractEmbeddedAppPackage';
  const direct='File /r "${APP_BUILD_DIR}\\*.*"';
  if(!original.includes(embedded)||!original.includes(direct))throw new Error('NSIS installation template changed');
  const script=path.join(directory,'installer.nsh');
  await writeFile(script,'Var /GLOBAL pulchraPlan\n'+original.replace(embedded,()=>instructions.join('\n')).replace(direct,()=>instructions.join('\n')));
  return script;
}
