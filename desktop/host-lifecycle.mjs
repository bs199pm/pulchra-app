import {createServer} from 'node:net';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {stat,readFile,writeFile,rename,mkdir,unlink,realpath} from 'node:fs/promises';
import path from 'node:path';
import {homedir} from 'node:os';
import {connectCentralHost} from '@pulchra/standard-library/central';

// Electron's single-instance lock owns cross-process serialization. Never expose
// this module or safeStorage to untrusted renderer frames.
const pending=new Map();
// Gatekeeper may give the installed bundle a new mount on each launch.
export function sameMacHost(previous,current) {
 const suffix='/Pulchra Desktop.app/Contents/Resources/host/pulchra-host-v2';
 const translocated=file=>typeof file==='string' && file.endsWith(suffix)
   && /\/AppTranslocation\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\/d$/i.test(file.slice(0,-suffix.length));
 const installed=file=>file==='/Applications'+suffix || file===homedir()+'/Applications'+suffix;
 return translocated(previous) ? translocated(current)||installed(current) : installed(previous)&&translocated(current);
}
export function ensureHost(options) {
 const key=path.resolve(options.stateFile);
 if(!pending.has(key))pending.set(key,ensure(options).finally(()=>pending.delete(key)));
 return pending.get(key);
}
export function superviseHost(options,{onError=()=>{},onRestart=()=>{},intervalMs=5000}={}) {
 let stopped=false;
 const timer=setInterval(()=>{if(!stopped)void ensureHost(options).then(connection=>{
   if(!stopped&&!connection.reused)return onRestart(connection);
 }).catch(error=>{if(!stopped)onError(error);});},intervalMs);timer.unref();
 return ()=>{stopped=true;clearInterval(timer);};
}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const alive=pid=>{try{process.kill(pid,0);return true;}catch(e){if(e.code==='ESRCH')return false;throw e;}};
// Pick a loopback port without guessing the machine's ephemeral range. Another
// process can claim it before the host binds, so retry only proven bind failures.
async function freePort(address){
 const listener=createServer();
 listener.listen({host:address,port:0,exclusive:true});
 await once(listener,'listening');
 const port=listener.address().port;
 await new Promise(resolve=>listener.close(resolve));
 return port;
}

async function ensure(options,attempt=0) {
 const {sha256,stateFile,safeStorage,monitorRoot,launcher,launcherApp,onStarted=()=>{},browserPort}=options;
 let {binary,config}=options;
 if(!path.isAbsolute(binary??'')||!path.isAbsolute(config??'')||!path.isAbsolute(stateFile??'')||!/^[0-9a-f]{64}$/.test(sha256??''))throw Error('Explicit pinned host/configuration required.');
 if(!safeStorage?.isEncryptionAvailable()||(process.platform==='linux' && safeStorage.getSelectedStorageBackend?.()==='basic_text'))throw Error('OS-protected local credential storage unavailable.');
 binary=await realpath(binary);config=await realpath(config);
 const binaryIdentity=process.platform==='linux' && process.env.APPDIR && binary===path.join(process.env.APPDIR,'resources/host/pulchra-host-v2')
   ? 'appimage:resources/host/pulchra-host-v2' : binary;
 if(hash(await readFile(binary))!==sha256)throw Error('Host artifact hash mismatch.');
 const configBytes=await readFile(config),cfg=JSON.parse(configBytes),configHash=hash(configBytes);
 if(cfg.local_token_stdin!==true||'local_token'in cfg||!path.isAbsolute(cfg.data_dir??''))throw Error('Fresh protected host configuration required.');
 const match=/^(127\.0\.0\.1|\[::1\]):([0-9]+)$/.exec(cfg.bind);
 if(!match||Number(match[2])<1||Number(match[2])>65535)throw Error('A fixed literal-loopback host port is required for reuse.');
 const endpoint='http://'+cfg.bind;
 // Authenticate the loopback connection without opening the account vault.
 // server.status reads the host's in-memory configuration, even when offline.
 const probe=async token=>{
  const client=connectCentralHost({endpoint,token});
  try{await client.server.status({signal:AbortSignal.timeout(2000)});}
  finally{client.disconnect();}
 };
 let saved,reusableToken;
 try{saved=JSON.parse(await readFile(stateFile,'utf8'));}catch(error){if(error.code!=='ENOENT')throw Error('Invalid protected host bootstrap record.');}
 if(saved){
  const sameBinary=saved.binary===binaryIdentity || (process.platform==='darwin' && sameMacHost(saved.binary,binaryIdentity));
  if(saved.version!==1||!sameBinary||!/^[0-9a-f]{64}$/.test(saved.sha256??'')||saved.config!==config||saved.configHash!==configHash||saved.endpoint!==endpoint||!Number.isSafeInteger(saved.pid)||saved.pid<1)throw Error('Host bootstrap identity/configuration mismatch.');
  if(saved.sha256!==sha256){
   if(alive(saved.pid))throw Error('A process still has the previous host PID. Restart the computer to finish the desktop update.');
   // The installed executable was verified above. A new process gets a fresh
   // credential and must bind the configured endpoint before we probe it.
  }else{
  const token=safeStorage.decryptString(Buffer.from(saved.protectedToken,'base64'));
  if(!/^[0-9a-f]{64}$/.test(token))throw Error('Invalid protected local credential.');
  // A stale endpoint can now belong to a different local application.
  if(alive(saved.pid)){
   try{await probe(token);return {endpoint,token,pid:saved.pid,reused:true};}
   catch(error){if(alive(saved.pid))throw Error('Existing host is running but unavailable; refusing a competing process.');}
  }
  reusableToken=token;
  }
 }
 const token=reusableToken??randomBytes(32).toString('hex');
 const env={...process.env,PULCHRA_MONITOR_ROOT:monitorRoot,PULCHRA_SERVER_LAUNCHER:launcher,PULCHRA_SERVER_LAUNCHER_APP:launcherApp};
 if(browserPort!==undefined)env.PULCHRA_V2_BROWSER_TLS_PORT=String(browserPort);
 if(process.platform==='darwin' && browserPort!==undefined && env.PULCHRA_V2_BROWSER_DIRECTORY){
  const {macBrowserSockets}=await import('./setup/browser.mjs');
  Object.assign(env,await macBrowserSockets(env.PULCHRA_V2_BROWSER_DIRECTORY,browserPort!==0,
   (port,error)=>options.onPortBusy?.(port===443?'browser':'redirect',port,port===443?browserPort:'disabled',error.code??error.name)));
 }
 const child=spawn(binary,['--config',config],{cwd:path.dirname(binary),env,windowsHide:true,detached:true,stdio:['pipe','pipe','pipe']});
 // The host can fail while its protected bootstrap record is being written.
 // Observe close immediately, after stderr has drained, even on that path.
 let closed=false,diagnostic='';
 child.once('close',()=>{closed=true;});
 child.stderr.setEncoding('utf8');
 child.stderr.on('data',text=>{diagnostic=(diagnostic+text).slice(-4096);});
 let spawned=false;child.stdin.on('error',()=>{});
 try{
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});spawned=true;
  // Save before delivering the token: a renderer/main crash must not orphan an
  // authenticated host with an unrecoverable local credential.
  await mkdir(path.dirname(stateFile),{recursive:true});
  const record={version:1,binary:binaryIdentity,sha256,config,configHash,endpoint,pid:child.pid,protectedToken:safeStorage.encryptString(token).toString('base64')};
  const temporary=stateFile+'.pending';await writeFile(temporary,JSON.stringify(record),{mode:0o600});await rename(temporary,stateFile);
  const ready=new Promise((resolve,reject)=>{
   let data='';const finish=(error)=>{clearTimeout(timer);child.stdout.off('data',read);child.off('close',exit);error?reject(error):resolve();};
   const exit=()=>finish(Object.assign(Error('Host exited before readiness.'),{
     exitCode:child.exitCode,signal:child.signalCode,reason:diagnostic.trim() || 'No diagnostic output',port:Number(match[2])
   }));
   const read=bytes=>{data+=bytes.toString('utf8');if(data.length>4096)return finish(Error('Invalid host readiness response.'));if(data.includes('\n'))finish(data.split('\n')[0].trim()==='listening '+cfg.bind?null:Error('Unexpected host endpoint.'));};
   const timer=setTimeout(()=>finish(Error('Host readiness deadline.')),15000);child.stdout.on('data',read);if(closed)exit();else child.once('close',exit);
  });
  child.stdin.end(token);await ready;await probe(token);
  child.stdout.destroy();child.stderr.destroy();child.unref();onStarted(child.pid);
  return {endpoint,token,pid:child.pid,reused:false};
 }catch(error){
  if(spawned && child.exitCode===null && child.signalCode===null){
   const exited=new Promise(resolve=>child.once('exit',resolve));
   child.kill();await exited;
  }
  child.stdout.destroy();child.stderr.destroy();
  if(diagnostic.trim() && !error.reason)error.reason=diagnostic.trim();
  const cause=error.reason?.split('\n').at(-1)?.trim();
  if(error.exitCode===1 && cause==='browser HTTPS port unavailable' && browserPort>0){
   // The host supports port zero for HTTPS and publishes its actual port.
   options.onPortBusy?.('browser',browserPort);
   return ensure({...options,browserPort:0},attempt);
  }
  if(error.exitCode===1 && cause==='local listener unavailable' && options.autoPort && attempt<3){
   const port=await freePort(match[1]==='[::1]'?'::1':match[1]);
   options.onPortBusy?.('desktop',Number(match[2]),port);
   // Only our failed child owned this bootstrap record. Drop it before the
   // atomic config replacement so interruption cannot leave a stale hash.
   const next=config+'.port-pending';
   await writeFile(next,JSON.stringify({...cfg,bind:match[1]+':'+port}),{mode:0o600});
   await unlink(stateFile);
   await rename(next,config);
   return ensure(options,attempt+1);
  }
  // A file at the configured data root can fail during server discovery
  // before native vault initialization. Record the condition without the path.
  try{
   if(!(await stat(cfg.data_dir)).isDirectory())error.storageIssue='Data root is not a directory';
  }catch(check){if(check.code!=='ENOENT')error.storageIssue=check.code;}
  throw error;
 }
}
