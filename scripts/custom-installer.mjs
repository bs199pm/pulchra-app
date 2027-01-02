import {execFileSync} from 'node:child_process';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {installerExtractor} from './installer-extractor.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
export const framework=path.join(process.env.WINDIR??'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319');
export async function compileSetup(output,version,{extraSources=[],main='Pulchra.Setup.Program',uninstallBackend}={}) {
  if(!/^\d+\.\d+\.\d+$/.test(version))throw new Error('Invalid setup version');
  await mkdir(path.dirname(output),{recursive:true});
  const info=path.join(path.dirname(output),'Setup.AssemblyInfo.cs');
  await writeFile(info,`using System.Reflection; [assembly:AssemblyVersion("${version}.0")] [assembly:AssemblyProduct("Pulchra Desktop")] [assembly:AssemblyTitle("Pulchra Desktop Setup")] [assembly:AssemblyCompany("Pulchra Project")]`);
  const references=['System.dll','System.Core.dll','System.IO.Compression.dll','System.Web.Extensions.dll','System.Xaml.dll','System.Windows.Forms.dll',
    'WPF/WindowsBase.dll','WPF/PresentationCore.dll','WPF/PresentationFramework.dll'];
  execFileSync(path.join(framework,'csc.exe'),['/nologo','/codepage:65001','/target:winexe','/platform:x64','/optimize+',`/main:${main}`,`/out:${output}`,
    `/win32icon:${path.join(root,'public/favicon.ico')}`,`/win32manifest:${path.join(root,'installer/setup.manifest')}`,
    ...references.map(file=>`/reference:${path.join(framework,file)}`),
    `/resource:${path.join(root,'installer/Setup.xaml')},Setup.xaml`,`/resource:${path.join(root,'public/logo-colorized.png')},Logo.png`,
    ...(uninstallBackend?[`/resource:${uninstallBackend},UninstallEngine.exe`]:[]),
    path.join(root,'installer/Setup.cs'),path.join(root,'installer/Diagnostics.cs'),path.join(root,'installer/Uninstall.cs'),info,...extraSources],{windowsHide:true,stdio:'pipe'});
}
export async function appendPayload(wrapper,backend) {
  const [shell,payload]=await Promise.all([readFile(wrapper),readFile(backend)]);
  const footer=Buffer.alloc(56);
  createHash('sha256').update(payload).digest().copy(footer);
  footer.writeBigInt64LE(BigInt(payload.length),32);
  footer.write('PULCHRA-SETUP-v1',40,'ascii');
  await writeFile(wrapper,Buffer.concat([shell,payload,footer]));
}
export async function extractPayload(installer,destination) {
  const data=await readFile(installer);
  if(data.length<56 || data.subarray(-16).toString('ascii')!=='PULCHRA-SETUP-v1')throw new Error('Missing custom installer payload');
  const length=Number(data.readBigInt64LE(data.length-24));
  if(!Number.isSafeInteger(length)||length<=0||length>data.length-56)throw new Error('Invalid installer payload length');
  const payload=data.subarray(data.length-56-length,data.length-56);
  if(!createHash('sha256').update(payload).digest().equals(data.subarray(data.length-56,data.length-24)))throw new Error('Installer payload checksum mismatch');
  await writeFile(destination,payload);
}
export async function wrapInstaller(installer,version) {
  const shell=path.join(root,'.package-work','custom-setup','Pulchra-Setup.exe');
  const directory=path.dirname(shell);
  await mkdir(directory,{recursive:true});
  execFileSync(await installerExtractor(),['e',installer,`-o${directory}`,'Uninstall Pulchra Desktop.exe','-y'],{windowsHide:true,stdio:'pipe',timeout:60000});
  const uninstallBackend=path.join(directory,'Uninstall Pulchra Desktop.exe');
  // Include this build's actual removal engine, never a previously installed UI.
  await readFile(uninstallBackend);
  await compileSetup(shell,version,{uninstallBackend});
  await appendPayload(shell,installer);
  await writeFile(installer,await readFile(shell));
  const {buildBlockMap}=createRequire(import.meta.url)('app-builder-lib/out/targets/blockmap/blockmap.js');
  await buildBlockMap(installer,'gzip',`${installer}.blockmap`);
}

