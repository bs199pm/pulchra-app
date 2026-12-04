import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

// 7za supports 7z payloads but not the NSIS file-by-file container. Extract
// the full official CLI locally; never install or execute its setup program.
export async function installerExtractor() {
  const directory=fileURLToPath(new URL('../test-results/7zip/',import.meta.url));
  await mkdir(directory,{recursive:true});
  const archive=path.join(directory,'7z2604-x64.exe');
  let bytes=await readFile(archive).catch(error=>{if(error.code!=='ENOENT')throw error;return null;});
  if(!bytes){
    if(process.env.PULCHRA_OFFLINE==='1')throw new Error(`Offline prerequisite missing: ${archive}`);
    const response=await fetch('https://github.com/ip7z/7zip/releases/download/26.04/7z2604-x64.exe');
    if(!response.ok)throw new Error(`7-Zip download failed: ${response.status}`);
    bytes=Buffer.from(await response.arrayBuffer());
  }
  if(createHash('sha256').update(bytes).digest('hex')!=='d54bf805f9f3704d1e8db2fa3498ae7ef2df0312b40b558e7c71c734430a665d')throw new Error('7-Zip checksum mismatch');
  await writeFile(archive,bytes);
  const sevenZip=await createRequire(import.meta.url)('app-builder-lib/out/toolsets/7zip.js').getPath7za();
  execFileSync(sevenZip,['x',archive,`-o${directory}`,'7z.exe','7z.dll','-y'],{windowsHide:true,stdio:'pipe',timeout:30000});
  return path.join(directory,'7z.exe');
}
