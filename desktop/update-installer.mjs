import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,lstat,open,rename,rm} from 'node:fs/promises';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import path from 'node:path';
import {validateUpdate} from './update-release.mjs';

async function regular(file) {
  const info=await lstat(file);
  if(!info.isFile()||info.isSymbolicLink())throw Error('Unexpected installer path');
  return info;
}
export async function verifyInstaller(file,release) {
  const metadata=validateUpdate(release),info=await regular(file);
  if(info.size!==metadata.size)throw Error('Installer size mismatch');
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file))hash.update(chunk);
  if(hash.digest('hex')!==metadata.sha256)throw Error('Installer checksum mismatch');
}
// Stage the native engine while the desktop is usable. The wrapper verifies
// the staged bytes against its embedded checksum before executing them.
async function prepareInstaller(file,size,signal) {
  const footer=Buffer.alloc(56);
  if(size<footer.length)return file;
  const end=size-footer.length,handle=await open(file,'r');
  try {
    const {bytesRead}=await handle.read(footer,0,footer.length,end);
    if(bytesRead!==footer.length)throw Error('Incomplete update installer');
  } finally {await handle.close();}
  if(footer.toString('ascii',40)!=='PULCHRA-SETUP-v1')return file;
  const length=Number(footer.readBigInt64LE(32));
  if(!Number.isSafeInteger(length)||length<=0||length>end)throw Error('Invalid installer payload size');
  const partial=file+'.'+randomUUID()+'.partial';
  try {
    await pipeline(createReadStream(file,{start:end-length,end:end-1}),createWriteStream(partial,{flags:'wx'}),{signal});
    await rename(partial,file+'.prepared');
  } finally {await rm(partial,{force:true});}
  return file;
}
export async function downloadInstaller(release,{directory,fetcher=fetch,signal,onProgress=()=>{}}) {
  release=validateUpdate(release);
  await mkdir(directory,{recursive:true});
  if((await lstat(directory)).isSymbolicLink())throw Error('Unexpected update directory');
  const file=path.join(directory,`Pulchra-${release.version}-Setup.exe`),partial=file+'.partial';
  let cached=false;
  try {await verifyInstaller(file,release);cached=true;}
  catch(error){if(error.code!=='ENOENT'){await regular(file);await rm(file);}}
  if(cached){onProgress(100);return prepareInstaller(file,release.size,signal);}
  try{await regular(partial);await rm(partial);}catch(error){if(error.code!=='ENOENT')throw error;}
  try {
    const response=await fetcher(release.downloadUrl,{signal,cache:'no-store'});
    if(!response.ok||!response.body)throw Error('Installer download unavailable');
    let received=0;
    const progress=new Transform({transform(chunk,_encoding,done){
      received+=chunk.length;
      if(received>release.size){done(Error('Installer exceeds expected size'));return;}
      // 100% is reserved for a fully verified download.
      onProgress(Math.min(99,received/release.size*100));done(null,chunk);
    }});
    await pipeline(Readable.fromWeb(response.body),progress,createWriteStream(partial,{flags:'wx'}),{signal});
    await verifyInstaller(partial,release);
    await rename(partial,file);onProgress(100);return prepareInstaller(file,release.size,signal);
  } catch(error){await rm(partial,{force:true});throw error;}
}
export async function launchInstaller(file,release,{executable=process.execPath,spawnProcess=spawn,relaunch=true}={}) {
  await verifyInstaller(file,release);
  const child=spawnProcess(file,['--updated','/S',...(relaunch?['--force-run']:[]),`/D=${path.dirname(executable)}`],
    {detached:true,stdio:'ignore',windowsHide:true,windowsVerbatimArguments:true});
  await once(child,'spawn');child.unref();
}
