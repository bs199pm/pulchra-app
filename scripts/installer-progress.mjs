import {mkdir, readdir, readFile, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {compileSetup} from './custom-installer.mjs';

const require=createRequire(import.meta.url);
const templates=path.join(path.dirname(require.resolve('app-builder-lib/package.json')),'templates/nsis');
const quote=value=>value.replaceAll('$','$$').replaceAll('"','$\\"');

// Use the builder's lifecycle/upgrade logic, with explicit file instructions so
// the silent backend can report completed work to the branded window.
export async function prepareInstallerScript(directory, appDirectory, version='0.1.0') {
  await mkdir(directory,{recursive:true});
  await compileSetup(path.join(directory,'Pulchra-Uninstall-UI.exe'),version,{main:'Pulchra.Setup.UninstallProgram'});
  const files=[];
  async function walk(dir) {
    for(const entry of await readdir(dir,{withFileTypes:true})) {
      const file=path.join(dir,entry.name);
      if(entry.isDirectory())await walk(file);
      else files.push({file,relative:path.relative(appDirectory,file),size:(await stat(file)).size});
    }
  }
  await walk(appDirectory);
  const total=files.reduce((sum,file)=>sum+file.size,0);
  let completed=0;
  const instructions=[
    '${If} ${FileExists} "$INSTDIR\\resources\\host\\host-supervision.ps1"',
    `  nsExec::ExecToLog '"$SYSDIR\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\\resources\\host\\host-supervision.ps1" -Action Stop -Binary "$INSTDIR\\resources\\host\\pulchra-host.exe"'`,
    '  Pop $0',
    '${EndIf}',
  ];
  for(const [index,file] of files.entries()) {
    const detail=quote(`Installing ${file.relative} (${index+1} of ${files.length})`);
    instructions.push(`!insertmacro PulchraProgress ${Math.floor(completed/Math.max(total,1)*100)} "${detail}"`);
    const relativeDir=path.dirname(file.relative);
    instructions.push(`SetOutPath "$INSTDIR\\${relativeDir==='.'?'':quote(relativeDir)}"`,
      'ClearErrors',`File "${quote(file.file)}"`,
      '${If} ${Errors}', '  SetErrorLevel 1', '  Abort', '${EndIf}');
    completed+=file.size;
  }
  instructions.push('SetOutPath "$INSTDIR"',
    '!insertmacro PulchraProgress 100 "Application files installed"');
  const original=await readFile(path.join(templates,'include/installer.nsh'),'utf8');
  const embedded='!insertmacro extractEmbeddedAppPackage';
  const direct='File /r "${APP_BUILD_DIR}\\*.*"';
  if(!original.includes(embedded)||!original.includes(direct))throw new Error('NSIS installation template changed');
  const script=path.join(directory,'installer.nsh');
  await writeFile(script,original.replace(embedded,()=>instructions.join('\n')).replace(direct,()=>instructions.join('\n')));
  return script;
}
