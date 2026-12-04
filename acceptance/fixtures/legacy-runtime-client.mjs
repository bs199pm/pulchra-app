import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';

export async function readRuntime(directory) {
  const runtime=JSON.parse(await readFile(path.join(directory,'runtime.json'),'utf8'));
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(runtime.origin) || !/^[a-f0-9]{64}$/.test(runtime.token)) throw new Error('Invalid local runtime address.');
  const response=await fetch(runtime.origin+'/api/runtime',{headers:{'X-Pulchra-Runtime':runtime.token},signal:AbortSignal.timeout(2000)});
  if(!response.ok)throw new Error('Background service is unavailable.');
  return {...runtime,...await response.json()};
}

export async function ensureRuntime({directory,executable,args=[],env=process.env}) {
  try {return await readRuntime(directory);} catch {}
  // A separate process owns the SDK and account. Closing the desktop never owns
  // or terminates it. The background process has its own single-instance lock.
  const child=spawn(executable,[...args,'--background-host'],{detached:true,stdio:'ignore',windowsHide:true,env});
  let failure;child.once('error',error=>{failure=error;});child.unref();
  for(let n=0;n<120;n++) {
    if(failure)throw failure;
    try {return await readRuntime(directory);} catch {}
    await delay(250);
  }
  throw new Error('Pulchra background service could not start. Check background.log or run the installer to repair browser access.');
}
