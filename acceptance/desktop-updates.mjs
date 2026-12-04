import assert from 'node:assert/strict';
import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createPackage} from '@electron/asar';
import {build} from 'esbuild';
import path from 'node:path';
import test from 'node:test';
import {packagedDesktop} from './packaged-desktop-fixture.mjs';
import {testDirectory} from './test-workspace.mjs';
import {repository} from '../desktop/update-release.mjs';

test('desktop offers, downloads with progress, defers and confirms restart', {timeout:180000}, async t=>{
  if(process.env.PULCHRA_UPDATE_BASE){
    const stage=await testDirectory(t,'update-runtime-'),source=await testDirectory(t,'update-source-');
    await cp(process.env.PULCHRA_UPDATE_BASE,stage,{recursive:true});
    await cp('desktop',path.join(source,'desktop'),{recursive:true});
    await build({entryPoints:['desktop/link-preview.mjs'],outfile:path.join(source,'desktop/link-preview.mjs'),bundle:true,platform:'node',format:'esm',target:'node24'});
    await writeFile(path.join(source,'package.json'),JSON.stringify({name:'pulchra-desktop',version:'0.1.0',type:'module',main:'desktop/entry.mjs'}));
    await createPackage(source,path.join(stage,'resources/app.asar'));
    await cp('.package-work/ui/browser',path.join(stage,'resources/host/ui'),{recursive:true});
    process.env.PULCHRA_DESKTOP_EXECUTABLE=path.join(stage,'Pulchra Desktop.exe');
  }
  const fixture=await packagedDesktop(t,'updates-');
  const page=await fixture.launch(),desktop=fixture.app;
  await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor();
  await page.waitForFunction(async()=>!(await window.pulchraDesktop.updates.state()).checking);
  const version='9.0.0',bytes=Buffer.alloc(4096,42),sha256=createHash('sha256').update(bytes).digest('hex');
  const downloadUrl=`https://github.com/${repository}/releases/download/v${version}/Pulchra-Desktop-${version}-Windows-x64-Setup.exe`;
  await desktop.evaluate(({net,powerMonitor},{version,downloadUrl,sha256})=>{
    globalThis.downloadCount=0;
    net.fetch=async url=>{
      if(url===downloadUrl){
        globalThis.downloadCount++;
        return new Response(new ReadableStream({start(controller){
          controller.enqueue(new Uint8Array(2048).fill(42));
          globalThis.finishUpdateDownload=()=>{controller.enqueue(new Uint8Array(2048).fill(42));controller.close();};
        }}));
      }
      return Response.json({tag_name:`v${version}`,draft:false,prerelease:false,assets:[{name:`Pulchra-Desktop-${version}-Windows-x64-Setup.exe`,state:'uploaded',size:4096,digest:'sha256:'+sha256,browser_download_url:downloadUrl}]});
    };
    powerMonitor.emit('resume');
  },{version,downloadUrl,sha256});
  await page.getByRole('button',{name:'Update',exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Create your account',exact:true}).isVisible(),true);
  assert.equal(await desktop.evaluate(()=>globalThis.downloadCount),0);
  await page.getByRole('button',{name:'Update',exact:true}).click();
  const downloading=page.getByRole('button',{name:'Downloading 50%',exact:true});
  await downloading.waitFor();assert.equal(await downloading.isDisabled(),true);
  await mkdir('test-results',{recursive:true});await page.screenshot({path:'test-results/update-downloading.png'});
  await desktop.evaluate(()=>globalThis.finishUpdateDownload());
  await page.getByRole('heading',{name:'Update ready',exact:true}).waitFor();
  await page.screenshot({path:'test-results/update-ready.png'});
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  const restart=page.getByRole('button',{name:'Restart to update',exact:true});await restart.waitFor();
  assert.deepEqual(await readFile(path.join(fixture.directory,'updates',`Pulchra-${version}-Setup.exe`)),bytes);
  assert.equal(await desktop.evaluate(()=>globalThis.downloadCount),1);
  const receipt=path.join(fixture.directory,'installer-launch.json');
  // Mock only process creation: real download, hash validation, host shutdown,
  // IPC, UI confirmation, and app exit all run in production code.
  await desktop.evaluate(async(_electron,receipt)=>{
    const {createRequire,syncBuiltinESMExports}=process.getBuiltinModule('node:module');
    const require=createRequire(process.execPath),childProcess=require('node:child_process');
    childProcess.spawn=(file,args,options)=>{
      require('node:fs').writeFileSync(receipt,JSON.stringify({file,args,options}));
      const child=new (require('node:events').EventEmitter)();child.unref=()=>{};
      queueMicrotask(()=>child.emit('spawn'));return child;
    };
    syncBuiltinESMExports();
  },receipt);
  fixture.disconnectClient();
  await restart.click();await page.getByRole('heading',{name:'Update ready',exact:true}).waitFor();
  await Promise.all([desktop.waitForEvent('close'),page.getByRole('button',{name:'Restart now',exact:true}).click()]);
  const launch=JSON.parse(await readFile(receipt,'utf8'));
  assert.equal(launch.args.at(-1),'/D='+path.dirname(fixture.executablePath));
  assert.ok(launch.args.includes('--force-run'));
  await writeFile('test-results/desktop-updates.json',JSON.stringify({optional:true,progress:true,verifiedDownload:true,defer:true,restartConfirmed:true,installerSpawnMocked:true},null,2));
});
