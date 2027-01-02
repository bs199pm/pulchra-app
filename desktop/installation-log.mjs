import {createHash,randomUUID} from 'node:crypto';
import {crc32} from 'node:zlib';
import {appendFileSync, mkdirSync, mkdtempSync, renameSync, statSync, statfsSync, readFileSync, readdirSync, writeFileSync, unlinkSync, rmdirSync} from 'node:fs';
import {homedir, tmpdir, release, version as osVersion, arch} from 'node:os';
import path from 'node:path';
import {debugError} from './debug-log.mjs';

export function installationDirectory(platform=process.platform, home=homedir(), env=process.env) {
  if(platform==='darwin')return path.join(home,'Library','Logs','Pulchra');
  if(platform==='win32')return path.join(env.LOCALAPPDATA || path.join(home,'AppData','Local'),'Pulchra','Logs');
  return path.join(env.XDG_STATE_HOME || path.join(home,'.local','state'),'pulchra','logs');
}

export async function verifyRuntime(root,files){
  if(!files)throw Error('No packaged host for '+process.platform+' '+process.arch);
  const {readFile,access,constants}=await import('node:fs/promises');
  for(const [name,expected] of Object.entries(files)){
    const file=path.join(root,name);
    await access(file,constants.R_OK | constants.X_OK);
    // ensureHost checks the primary executable itself before every launch.
    if(!name.startsWith('pulchra-host-v2') && createHash('sha256').update(await readFile(file)).digest('hex')!==expected)
      throw Error('Packaged helper integrity check failed: '+name);
  }
}

// Never serialize process arguments, environment, config objects or IPC data.
function safeText(value) {
  return String(value).split(homedir()).join('~')
    .replace(/-----BEGIN [^-]+-----[\s\S]*?(?:-----END [^-]+-----|$)/gi,'[private material]')
    .replace(/\bBearer\s+[^\s"']+/gi,'Bearer [redacted]')
    .replace(/(["']?(?:[a-z_-]*(?:password|passphrase|token|secret|authorization|cookie|api[_-]?key|private[_-]?key)|focus_pin|content_base64|message_body)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\r\n]+)/gi,'$1[redacted]')
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi,'[email]')
    .replace(/(?:https?|pulchra):\/\/\S+/gi,'[address]')
    .replace(/\b[a-f0-9]{64,}\b/gi,'[redacted]')
    .replace(/(--?(?:password|passphrase|token|secret|authorization)\s+)\S+/gi,'$1[redacted]').slice(0,8192);
}

// One uncompressed UTF-8 file. Setup must work offline, without an installed
// archiver or access to the application data directory.
function zipReport(text) {
  const data=Buffer.from(text), name=Buffer.from('installation.log');
  const header=Buffer.alloc(30), index=Buffer.alloc(46), end=Buffer.alloc(22);
  header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20,4);
  header.writeUInt16LE(33,12); // 1980-01-01 DOS date
  header.writeUInt32LE(crc32(data),14);
  header.writeUInt32LE(data.length,18);header.writeUInt32LE(data.length,22);
  header.writeUInt16LE(name.length,26);
  index.writeUInt32LE(0x02014b50);index.writeUInt16LE(20,4);
  header.copy(index,6,4);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);
  end.writeUInt32LE(index.length+name.length,12);
  end.writeUInt32LE(header.length+name.length+data.length,16);
  return Buffer.concat([header,name,data,index,name,end]);
}

function storage(folder) {
  try {
    while(!statSync(folder,{throwIfNoEntry:false}) && folder!==path.dirname(folder))folder=path.dirname(folder);
    const info=statfsSync(folder);
    const result={freeMiB:Math.floor(info.bavail*info.bsize/1048576)};
    try {
      const probe=mkdtempSync(path.join(folder,'.pulchra-check-'));
      rmdirSync(probe);
      result.writable=true;
    }catch(error){result.writable=false;result.code=error.code;}
    return result;
  } catch(error){return {code:error.code};}
}

export function createInstallationLog({directory=installationDirectory(),version,system,dialog,shell,attemptId,slowMs=30000}) {
  if(!/^[0-9a-f]{32}$/.test(attemptId??''))attemptId=randomUUID().replaceAll('-','');

  let file=path.join(directory,'installation.log');
  const context={attemptId,version,os:process.platform,system:system || osVersion(),release:release(),arch:arch(),
    runtimeArch:process.arch,electron:process.versions.electron,node:process.versions.node,pid:process.pid};
  let launch=performance.now();
  let stage='Starting desktop',started=launch,timer,marker,handingOff=false;
  function retry(){
    settle();
    context.attemptId=attemptId=randomUUID().replaceAll('-','');
    launch=started=performance.now();
    stage='Retrying setup';
  }
  function settle(){
    clearTimeout(timer);
    handingOff=false;
    if(marker){try{unlinkSync(marker);}catch{} marker=undefined;}
  }
  function checkpoint(){
    try {
      const folder=path.dirname(file);
      if(!marker){
        for(const name of readdirSync(folder)){
          if(!/^desktop-[0-9]+[.]pending$/.test(name))continue;
          const old=path.join(folder,name);
          try{
            const prior=JSON.parse(readFileSync(old,'utf8'));
            if(prior.attemptId===attemptId && prior.handoff){
              unlinkSync(old);
              write('handoff',{priorStage:prior.stage,lastProgress:prior.time});
              continue;
            }
            if(prior.pid!==process.pid){
              try{process.kill(prior.pid,0);continue;}catch(error){if(error.code!=='ESRCH')continue;}
            }
            write('interrupted',{priorAttempt:prior.attemptId,priorStage:prior.stage,priorVersion:prior.version,lastProgress:prior.time});
            unlinkSync(old);
          }catch{}
        }
        marker=path.join(folder,'desktop-'+process.pid+'.pending');
      }
      writeFileSync(marker,JSON.stringify({pid:process.pid,attemptId,version,stage,handoff:handingOff,time:new Date().toISOString()}),{mode:0o600});
    }catch{}
  }
  function step(name,fields){
    clearTimeout(timer);
    const now=performance.now(),previousStage=stage;
    stage=name;
    const saved=write('stage',{previousStage,...fields});
    started=now;
    if(saved)checkpoint();
    timer=setTimeout(()=>write('slow',{thresholdMs:slowMs}),slowMs);
    timer.unref();
  }
  function exportReport(){
    const records=[];
    for(const source of [file+'.previous',file]){
      try{
        for(const line of readFileSync(source,'utf8').split('\n')){
          if(!line.includes(attemptId))continue;
          try{
            const row=JSON.parse(line);
            if(row.attemptId===attemptId)records.push(JSON.stringify(row,(_,v)=>typeof v==='string'?safeText(v):v));
          }catch{} // Never copy arbitrary text or old unsanitized logs.
        }
      }catch(error){if(error.code!=='ENOENT')throw error;}
    }
    if(!records.length)throw Error('No saved diagnostics for this attempt.');
    const output=path.join(path.dirname(file),'Pulchra-'+attemptId.slice(0,8)+'-'+Date.now()+'.zip');
    writeFileSync(output,zipReport(records.join('\n')+'\n'),{flag:'wx',mode:0o600});
    return output;
  }
  function write(event,fields) {
    try {
      const line=JSON.stringify({time:new Date().toISOString(),...context,event,stage,
        totalMs:Math.round(performance.now()-launch),elapsedMs:Math.round(performance.now()-started),...fields},(_,value)=>typeof value==='string'?safeText(value):value);
      try {
        mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
        if(statSync(file,{throwIfNoEntry:false})?.size>1024*1024)renameSync(file,file+'.previous');
        appendFileSync(file,line+'\n',{mode:0o600});
      }catch(error){
        if(path.dirname(file)!==directory)return false;
        const fallback=path.join(mkdtempSync(path.join(tmpdir(),'Pulchra-setup-')),'installation.log');
        appendFileSync(fallback,JSON.stringify({...JSON.parse(line),primaryLogError:error.code})+'\n',{mode:0o600});
        file=fallback;
      }
      return true;
    }catch{return false;} // Diagnostics must never prevent setup or hide the original failure.
  }
  function failure(error,operation=stage) {
    const diagnostic=debugError(error);
    if(error instanceof SyntaxError){
      diagnostic.message='Invalid configuration or syntax';
      delete diagnostic.stack;
    }
    return write('failure',{operation,error:diagnostic,exitCode:error?.exitCode,signal:error?.signal,
      port:error?.port,storageIssue:error?.storageIssue,osCode:error?.cause?.code,diagnosticCode:error?.diagnosticCode});
  }
  function report(title,error,{operation=stage,silent=false}={}) {
    const saved=failure(error,operation);
    settle();
    if(silent)return;
    const detail=operation+'\n'+safeText(debugError(error).message ?? 'Unexpected failure')+
      (saved?'\n\nLog file\n'+file:'\n\nCould not write the installation log. Check disk space and folder permissions.');
    try{
      const response=dialog.showMessageBoxSync({type:'error',title,message:title,detail,
        buttons:saved?['Close','Show Log File','Export diagnostics ZIP']:['Close'],defaultId:0,cancelId:0,noLink:true});
      if(saved && response===1)shell.showItemInFolder(file);
      if(saved && response===2){
        try{shell.showItemInFolder(exportReport());}
        catch{dialog.showErrorBox('Could not export diagnostics','The original log is at '+file);}
      }
    }catch{dialog.showErrorBox(title,detail);}
  }
  return {get file(){return file;},get attemptId(){return attemptId;},failure,report,step,exportReport,settle,retry,
    handoff(){handingOff=true;checkpoint();},
    quit(){if(!handingOff)settle();},
    complete(operation){write('complete',{operation});settle();},
    preflight(target,fields){write('preflight',{...fields,destination:storage(target),temporary:storage(tmpdir())});}
  };
}
