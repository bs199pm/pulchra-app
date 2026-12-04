import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import path from 'node:path';
import {connectHost} from '@pulchra/standard-library/browser';

// Test-owned native process. The packaged frontend and SDK only connect to it.
export async function launchTestHost({directory,service,port}) {
  const binary=path.resolve(process.env.PULCHRA_DIRECT_HOST_BINARY??'node_modules/@pulchra/standard-library/bin/pulchra-host.exe');
  const child=spawn(binary,['--serve'],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,
    LOCALAPPDATA:path.join(directory,'native'),PULCHRA_HOST_CREDENTIAL_SERVICE:service,
    PULCHRA_HOST_LISTENER_PORT:String(port),PULCHRA_HOST_CLIENT_PORT:'0',
    PATH:path.resolve('node_modules/@pulchra/standard-library/bin/media-tools')+path.delimiter+process.env.PATH}});
  let diagnostics='',client;
  child.stderr.on('data',data=>{diagnostics+=data;});
  const lines=createInterface({input:child.stdout});
  const close=async()=>{
    client?.disconnect();lines.close();
    if(child.exitCode===null && child.pid){const done=once(child,'exit');child.kill();await done;}
  };
  try {
    const origin=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Test host did not listen: '+diagnostics)),30000);
      const fail=error=>{clearTimeout(timer);reject(error);};
      child.once('error',fail);
      child.once('exit',code=>fail(new Error(`Test host exited ${code}: ${diagnostics}`)));
      lines.on('line',line=>{try{const value=JSON.parse(line);if(value.event==='listening'){clearTimeout(timer);resolve(value.origin);}}catch{}});
    });
    client=connectHost({endpoint:origin});
    return {origin,client,process:child,diagnostics:()=>diagnostics,close};
  } catch(error){await close();throw error;}
}
