import {testDirectory} from './test-workspace.mjs';
import assert from 'node:assert/strict';
import {mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import {installerExtractor} from '../scripts/installer-extractor.mjs';
import {currentBuild,verifyDesktopMedia,verifyDesktopUi} from '../scripts/release-files.mjs';
import {extractPayload} from '../scripts/custom-installer.mjs';

test('installer payload matches the accepted desktop without changing Windows registration',{timeout:90000},async t=>{
  const sevenZip=process.env.PULCHRA_7ZIP??await installerExtractor();

  const workspace=await testDirectory(t, 'installer-payload-');
  const extraction=path.join(workspace,'payload');
  const completed=process.env.PULCHRA_INSTALLER_FILE?null:await currentBuild(process.cwd());
  assert.ok(process.env.PULCHRA_INSTALLER_FILE||completed,'Run npm run package first.');
  const installer=path.resolve(process.env.PULCHRA_INSTALLER_FILE??path.join(completed.directory,`Pulchra-Desktop-${completed.manifest.version}-Windows-x64-Setup.exe`));
  const unpacked=process.env.PULCHRA_DESKTOP_DIRECTORY??path.join(completed.directory,'win-unpacked');
  const backend=path.join(workspace,'engine.exe');
  await extractPayload(installer,backend);
  execFileSync(installer,['--verify-payload'],{windowsHide:true,stdio:'pipe',timeout:30000});
  execFileSync(sevenZip,['x',backend,`-o${extraction}`,'-y'],{windowsHide:true,stdio:'pipe',timeout:60000});
  const hash=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
  const uninstallHash=await hash(path.join(extraction,'Uninstall Pulchra Desktop.exe'));
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
    path.resolve('acceptance/verify-uninstall-resource.ps1'),'-Installer',installer,'-ExpectedHash',uninstallHash],
    {windowsHide:true,stdio:'pipe',timeout:30000});
  const files=[];
  async function verify(dir){for(const entry of await readdir(dir,{withFileTypes:true})){
    const file=path.join(dir,entry.name);
    if(entry.isDirectory())await verify(file);
    else {const relative=path.relative(unpacked,file);const sha256=await hash(file);
      assert.equal(sha256,await hash(path.join(extraction,relative)),relative);
      files.push({path:relative,sha256});}
  }}
  await verify(unpacked);
  for(const required of ['Pulchra Desktop.exe','resources/app.asar',
    'resources/host/pulchra-host-v2.exe','resources/host/ui/index.html',
    'resources/node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json',
    'resources/node_modules/@pulchra/standard-library/src/central.mjs',
    'resources/host/media-tools/ffmpeg.exe','resources/host/media-tools/ffprobe.exe',
    'resources/host/media-tools/LICENSE.txt','resources/host/media-tools/SOURCE.json','resources/licenses/angular/3rdpartylicenses.txt']){
    assert.ok(files.some(file=>file.path.replaceAll('\\','/')===required),required);
  }
  const compatibility=JSON.parse(await readFile('node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json','utf8'));
  assert.equal(await hash(path.join(extraction,'resources/host/pulchra-host-v2.exe')),compatibility.hostSha256);
  await verifyDesktopMedia(path.join(extraction,'resources/host/media-tools'));
  await verifyDesktopUi(path.join(extraction,'resources/host/ui'), completed
    ? path.join(completed.directory,'ui-manifest.json') : path.resolve('.package-work/ui-manifest.json'));
  for(const retired of ['resources/host/pulchra-host.exe','resources/host/host-supervision.vbs','resources/host/host-supervision.ps1']){
    assert.ok(!files.some(file=>file.path.split(path.sep).join('/')===retired),retired);
  }
  await mkdir('test-results',{recursive:true});
  await writeFile('test-results/installer-artifact.json',JSON.stringify({installer,sha256:await hash(installer),
    comparedFiles:files.length,files,bundledUninstallEngineSha256:uninstallHash,completedAt:new Date().toISOString(),osRegistrationChanged:false},null,2)+'\n');
  t.diagnostic(`Installer extraction matched all ${files.length} packaged files; no installation or registry writes.`);
});
