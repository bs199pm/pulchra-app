import {cp,readFile,stat,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {generatedPath,promoteBuild,repository,sha256,verifyDesktopUi,versionPattern} from './release-files.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const version=process.argv[2];
if(!versionPattern.test(version??''))throw new Error('Provide the completed offline build version.');
const stagedDirectory=`.package-work/output-${version}`;
const staged=await generatedPath(root,stagedDirectory);
const resources=path.join(staged,'win-unpacked/resources');
const sdk=JSON.parse(await readFile(path.join(resources,'node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json')));
const expected=JSON.parse(await readFile(path.join(root,'node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json')));
const hostHash=await sha256(path.join(resources,'host/pulchra-host-v2.exe'));
if(sdk.version!==expected.version||sdk.hostSha256!==expected.hostSha256||hostHash!==expected.hostSha256)
  throw new Error('Offline frontend payload does not match the current qualified SDK/host.');
const uiManifest=path.join(root,'.package-work/ui-manifest.json');
await verifyDesktopUi(path.join(resources,'host/ui'),uiManifest);
await cp(uiManifest,path.join(staged,'ui-manifest.json'));
const installer=`Pulchra-Desktop-${version}-Windows-x64-Setup.exe`;
const assets=[];
for(const name of [installer,`${installer}.blockmap`,'ui-manifest.json']){
  const file=path.join(staged,name);
  assets.push({name,bytes:(await stat(file)).size,sha256:await sha256(file)});
}
const manifest={version,repository,offline:true,sourceRevision:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true}).trim(),
  sourceDirty:true,builtAt:new Date().toISOString(),platform:'win32-x64',signed:false,sdkVersion:sdk.version,
  host:{sha256:hostHash,localContractSha256:sdk.hostLocalContractSha256},assets,
  verified:['packaged-host-sdk-match','ui-manifest'],skipped:['release-acceptance']};
await writeFile(path.join(staged,'release.json'),JSON.stringify(manifest,null,2)+'\n');
const sums=[...assets,{name:'release.json',sha256:await sha256(path.join(staged,'release.json'))}];
await writeFile(path.join(staged,'SHA256SUMS'),sums.map(item=>`${item.sha256}  ${item.name}\n`).join(''));
console.log(`Offline installer ready: ${await promoteBuild(root,version,{stagedDirectory,cleanupWork:false})}`);
