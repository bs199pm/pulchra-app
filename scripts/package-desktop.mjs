import {execFileSync} from 'node:child_process';
import {cp,mkdir,readFile,writeFile,rm,realpath,lstat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Arch,Platform} from 'electron-builder';
import {buildDesktop} from './nsis-build.mjs';
import {build as bundle} from 'esbuild';
import {generatedPath,removeGenerated,verifyDesktopMedia,verifyDesktopUi,versionPattern} from './release-files.mjs';
import {stageHostFiles} from '@pulchra/standard-library/host-files';
import {wrapInstaller} from './custom-installer.mjs';
import {prepareInstallerScript} from './installer-progress.mjs';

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
await buildDesktop({effectiveOptionComputed:async()=>{
  await prepareInstallerScript(path.join(root,'.package-work','installer'),installerAppDirectory,version);
  return false;
},targets:platform.createTarget(process.argv.includes('--dir')?'dir':'nsis',arch),projectDir:stage,publish:'never',
  config:{appId:'org.pulchra.desktop',productName:'Pulchra Desktop',electronVersion:'44.5.1',
    ...(process.env.PULCHRA_ELECTRON_DIST?{electronDist:process.env.PULCHRA_ELECTRON_DIST}:{}),
    afterPack:async context=>{
      installerAppDirectory=context.appOutDir;
      // Electron can leave a diagnostic log in a reused runtime distribution.
      await rm(path.join(context.appOutDir,'debug.log'),{force:true});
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
    nsis:{oneClick:false,perMachine:false,allowToChangeInstallationDirectory:true,runAfterFinish:false,include:path.join(root,'installer','browser-access.nsh'),
      deleteAppDataOnUninstall:false,artifactName:'Pulchra-Desktop-${version}-Windows-x64-Setup.${ext}'},
  }});
if(!process.argv.includes('--dir')){
  const installer=path.join(output,`Pulchra-Desktop-${version}-Windows-x64-Setup.exe`);
  const mac=path.join(output,`Pulchra-Desktop-${version}-macOS-arm64.zip`);
  execFileSync('python',['-B','../packaging/linux-desktop/package.py','pulchra-app',version,output],{cwd:root,stdio:'inherit'});
  await wrapInstaller(installer,version);
  execFileSync('python',['scripts/package-macos.py',version,'--output',output],{cwd:root,stdio:'inherit'});
  execFileSync('powershell',['-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/sign-updates.ps1',installer,mac],{cwd:root,stdio:'inherit'});
  execFileSync('python',['-B','scripts/check-macos.py',version,output],{cwd:root,stdio:'inherit'});
}
