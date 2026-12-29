import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {cp,mkdir,readFile,writeFile,rm,realpath,lstat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Arch,Platform} from 'electron-builder';
import {buildDesktop} from './nsis-build.mjs';
import {build as bundle} from 'esbuild';
import {generatedPath,removeGenerated,verifyDesktopMedia,verifyDesktopUi,versionPattern,sha256} from './release-files.mjs';
import {stageHostFiles} from '@pulchra/standard-library/host-files';
import {wrapInstaller} from './custom-installer.mjs';
import {prepareInstallerScript} from './installer-progress.mjs';
import {assetName} from '../desktop/update-metadata.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const stage=await generatedPath(root,'.package-work/desktop-app');
const pkg=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
const version=process.env.PULCHRA_PACKAGE_VERSION??pkg.version;
const platform=Platform.WINDOWS, arch=Arch.x64;
if(!versionPattern.test(version))throw new Error('Invalid desktop package version.');
const outputDirectory=process.argv.includes('--versioned-output')?`.package-work/output-${version}`:'.package-work/output';
const output=await generatedPath(root,outputDirectory);
const sdk=path.join(root,'node_modules','@pulchra','standard-library');
const hostBinary=process.env.PULCHRA_V2_BINARY;
if(!hostBinary || !path.isAbsolute(hostBinary))throw Error('Set PULCHRA_V2_BINARY to the qualified standalone host.');
const mediaDirectory=process.env.PULCHRA_MEDIA_TOOLS??path.join(path.dirname(hostBinary),'media-tools');
const mediaFiles=await verifyDesktopMedia(mediaDirectory);
await verifyDesktopUi(path.join(root,'.package-work/ui/browser'),path.join(root,'.package-work/ui-manifest.json'));
if(JSON.parse(await readFile(path.join(root,'.package-work/ui/browser/app-version.json'),'utf8')).version!==version)throw Error('Packaged web and desktop versions differ. Repackage the UI with PULCHRA_PACKAGE_VERSION='+version);
if(path.relative(root,stage)!==path.join('.package-work','desktop-app'))throw new Error('Unexpected staging path.');
const resolvedRoot=await realpath(root),resolvedParent=await realpath(path.dirname(stage));
if(path.relative(resolvedRoot,resolvedParent)!=='.package-work')throw new Error('Staging parent leaves the frontend workspace.');
const stageInfo=await lstat(stage).catch(error=>{if(error.code!=='ENOENT')throw error;return null;});
if(stageInfo?.isSymbolicLink() || stageInfo && path.relative(resolvedParent,await realpath(stage))!=='desktop-app')throw new Error('Linked staging directory is not permitted.');
await rm(stage,{recursive:true,force:true});
await removeGenerated(root,outputDirectory);
await mkdir(stage,{recursive:true});
const hostStage=path.join(stage,'native-host');
const hostFiles=await stageHostFiles(`${platform.nodeName}-${Arch[arch]}`,hostBinary,hostStage);
await cp(path.join(root,'desktop'),path.join(stage,'desktop'),{recursive:true});
const runtimeFiles=['gif-media.mjs','browser-utils.mjs','server-history.mjs'].map(name=>'src/core/runtime/'+name);
for(const file of runtimeFiles)await cp(path.join(root,file),path.join(stage,file));
await bundle({entryPoints:[path.join(root,'desktop/link-preview.mjs')],outfile:path.join(stage,'desktop/link-preview.mjs'),bundle:true,platform:'node',format:'esm',target:'node24'});
await writeFile(path.join(stage,'package.json'),JSON.stringify({name:'pulchra-desktop',version,private:true,
  description:'Pulchra Desktop',author:'Pulchra Project',type:'module',main:'desktop/entry.mjs'},null,2));
let installerAppDirectory;
const releaseChecks=process.env.PULCHRA_RELEASE_CHECKS==='1';
const draft=releaseChecks && process.env.PULCHRA_DRAFT_QUEUE && process.env.PULCHRA_DRAFT_REVISION
  ? (await import('./release.mjs')).frontendDraft(await import(pathToFileURL(process.env.PULCHRA_DRAFT_QUEUE)),
      output,version,process.env.PULCHRA_DRAFT_REVISION) : null;
const cache=draft && process.env.PULCHRA_CHECKPOINTS
  ? (await import(process.env.PULCHRA_CHECKPOINTS)).checkpoints('pulchra-app',version) : null;
const filesFor=cache && (await import('./release.mjs')).platformFiles;
async function packageStep(target,work){
  if(!cache)return work();
  const files=filesFor(version,target).map(name=>path.join(output,name));
  if(target==='win32-x64')files.push(path.join(output,'win-unpacked'));
  await cache.run(target,work,files,'product',await sha256(path.join(root,'.package-work/ui-manifest.json')));
}
async function run(command,args,env=process.env){
  const proc=spawn(command,args,{cwd:root,stdio:'inherit',windowsHide:true,env});
  const [code]=await once(proc,'close');
  if(code!==0)throw Error(`${command} ${args.join(' ')} failed (${code})`);
}
async function packagePlatform(worker,task,...args){
  console.log(worker+' starting '+task);
  await run('python',['-B',...args]);
  console.log(worker+' completed '+task);
}
async function verifyWindows(directory){
  const env={...process.env,PULCHRA_DESKTOP_DIRECTORY:directory,
    PULCHRA_DESKTOP_EXECUTABLE:path.join(directory,'Pulchra Desktop.exe')};
  const checks=cache?.dependingOn(await sha256(path.join(directory,'resources/app.asar')));
  if(env.PULCHRA_TEST_QUEUE){
    const {frontendDesktop}=await import(pathToFileURL(env.PULCHRA_TEST_QUEUE));
    return frontendDesktop(run,env,checks);
  }
  // Windows checks share the interactive desktop. Keep them in order.
  for(const name of ['test:host-lifecycle','test:desktop','test:logging','test:updates']){
    const execute=()=>run(process.execPath,[process.env.npm_execpath,'run',name],env);
    const report={'test:desktop':'desktop-acceptance','test:updates':'desktop-updates'}[name];
    if(checks)await checks.run(name,execute,report?['test-results/'+report+'.json']:[]);
    else await execute();
  }
}
function signPackage(file){
  execFileSync('powershell',['-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/sign-updates.ps1',file],{cwd:root,stdio:'inherit',windowsHide:true});
}
async function packageMac(){
  await packagePlatform('Mac','Package macOS','scripts/package-macos.py',version,'--output',output);
  signPackage(path.join(output,`Pulchra-Desktop-${version}-macOS-arm64.zip`));
  await packagePlatform('Mac','Verify macOS package','scripts/check-macos.py',version,output);
  if(releaseChecks)await packagePlatform('Mac','macOS UI tests','scripts/check-macos.py',version,output,'--gui');
}
async function indexedPackage(target,build){
  await packageStep(target,async()=>{
    await build();
    const file=path.join(output,assetName(version,target));
    const {buildBlockMap}=createRequire(import.meta.url)('app-builder-lib/out/targets/blockmap/blockmap.js');
    await buildBlockMap(file,'gzip',file+'.blockmap');
  });
  draft?.add(target);
}
let platforms,checks;
function startPlatforms(){
  platforms=Promise.allSettled([
    indexedPackage('linux-x64',()=>packagePlatform('Docker','Linux package','../packaging/linux-desktop/package.py','pulchra-app',version,output)),
    indexedPackage('darwin-arm64',packageMac),
  ]);
}
// Only the temporary 7z uses this level. NSIS compresses the actual installer.
process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL ??= '0';
console.log('Local starting Windows installer');
const windows=packageStep('win32-x64',()=>buildDesktop({effectiveOptionComputed:async()=>{
  await prepareInstallerScript(path.join(root,'.package-work','installer'),installerAppDirectory,version);
  // The unpacked tree is complete and the installer input manifest is frozen.
  if(releaseChecks)checks??=Promise.allSettled([verifyWindows(installerAppDirectory)]);
  return false;
},targets:platform.createTarget(process.argv.includes('--dir')?'dir':'nsis',arch),projectDir:stage,publish:'never',
  config:{appId:'org.pulchra.desktop',productName:'Pulchra Desktop',electronVersion:'44.5.1',
    ...(process.env.PULCHRA_ELECTRON_DIST?{electronDist:process.env.PULCHRA_ELECTRON_DIST}:{}),
    afterPack:async context=>{
      installerAppDirectory=context.appOutDir;
      // Electron can leave a diagnostic log in a reused runtime distribution.
      await rm(path.join(context.appOutDir,'debug.log'),{force:true});
      // These packages read only the finished resources. NSIS can compress
      // the Windows tree while the Mac and Linux builders work.
      if(!process.argv.includes('--dir'))startPlatforms();
    },
    directories:{output},asar:true,npmRebuild:false,
    files:['desktop/**',...runtimeFiles,'!desktop/*.test.mjs','!desktop/host-supervision.*','package.json'],
    extraResources:[{from:path.join(root,'.package-work','ui','browser'),to:'host/ui'},{from:path.join(root,'installer'),to:'browser-access',filter:['*.ps1']},
      {from:hostStage,to:'host',filter:hostFiles},
      {from:mediaDirectory,to:'host/media-tools',filter:mediaFiles},
      {from:sdk,to:'node_modules/@pulchra/standard-library',filter:['src/**','package.json','SDK_COMPATIBILITY.json']},
      {from:sdk,to:'licenses/standard-library',filter:['LICENSE-MIT','LICENSE-APACHE']},
      {from:root,to:'licenses/frontend',filter:['LICENSE-MIT','LICENSE-APACHE']},
      {from:path.join(root,'.package-work','ui'),to:'licenses/angular',filter:['3rdpartylicenses.txt']}],
    protocols:[{name:'Pulchra invitation and profile links',schemes:['pulchra']}],
    win:{icon:path.join(root,'public','favicon.ico'),target:'nsis',signExecutable:false},
    // wrapInstaller builds the blockmap after it adds the custom setup UI.
    // Our generated File instructions embed every executable directly, including
    // Electron and both media tools. Avoid duplicating them in the temporary 7z.
    nsis:{preCompressedFileExtensions:['.exe'],differentialPackage:false,oneClick:false,perMachine:false,allowToChangeInstallationDirectory:true,runAfterFinish:false,include:path.join(root,'installer','browser-access.nsh'),
      deleteAppDataOnUninstall:false,artifactName:'Pulchra-Desktop-${version}-Windows-x64-Setup.${ext}'},
  }}).then(async()=>{
    if(!process.argv.includes('--dir')){
      const installer=path.join(output,`Pulchra-Desktop-${version}-Windows-x64-Setup.exe`);
      await wrapInstaller(installer,version);
      signPackage(installer);
    }
  }));
try {
  await windows;
  // Restoring Windows skips electron-builder's afterPack and option hooks.
  if(cache && !platforms){
    startPlatforms();
    checks=Promise.allSettled([verifyWindows(path.join(output,'win-unpacked'))]);
  }
  draft?.add('win32-x64');
} finally {
  console.log('Local completed Windows installer');
  await Promise.all([platforms,checks]);
  await draft?.finish();
}
if(!process.argv.includes('--dir')){
  for(const result of await platforms)if(result.status==='rejected')throw result.reason;
  if(releaseChecks){
    if(!checks)throw Error('Windows package checks did not start.');
    const [result]=await checks;
    if(result.status==='rejected')throw result.reason;
  }
}
