import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createInstallationLog} from './installation-log.mjs';
import {ensureHost} from './host-lifecycle.mjs';

test('host reuse authenticates locally without requesting protected account storage',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pulchra-probe-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const binary=await realpath(process.execPath);
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const sha256=hash(await readFile(binary));
  const config=path.join(await realpath(directory),'host.json');
  const stateFile=path.join(directory,'session.json');
  const settings=JSON.stringify({bind:'127.0.0.1:14318',local_token_stdin:true,data_dir:directory});
  await writeFile(config,settings);
  await writeFile(stateFile,JSON.stringify({version:1,binary,sha256,config,configHash:hash(settings),
    endpoint:'http://127.0.0.1:14318',pid:process.pid,protectedToken:'dGVzdA=='}));
  let decryptions=0;
  const safeStorage={isEncryptionAvailable:()=>true,decryptString:()=>{decryptions++;return 'a'.repeat(64);}};
  const options={binary,sha256,config,stateFile,safeStorage};
  const request=t.mock.method(globalThis,'fetch',async(_url,options)=>{
    assert.equal(_url.href,'http://127.0.0.1:14318/v1/server');
    assert.equal(options.method,'GET');
    assert.equal(options.headers.Authorization,'Bearer '+'a'.repeat(64));
    return Response.json({serverUrl:null,source:'unconfigured',pinnedNetworkId:null,wireVersion:null});
  });
  assert.equal((await ensureHost(options)).reused,true);
  assert.equal(request.mock.callCount(),1);
  assert.equal(decryptions,1);
  request.mock.mockImplementation(async()=>new Response(null,{status:403}));
  await assert.rejects(ensureHost(options),/refusing a competing process/);
  assert.equal(request.mock.callCount(),2);
});

test('host exiting before readiness reports the actual listener failure and exit status', {skip:!process.env.PULCHRA_V2_BINARY}, async t=>{
  const {createServer}=await import('node:net');
  const {once}=await import('node:events');
  const listener=createServer().listen(0,'127.0.0.1');
  t.after(()=>listener.close());
  await once(listener,'listening');
  const directory=await mkdtemp(path.join(tmpdir(),'pulchra-occupied-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const binary=await realpath(process.env.PULCHRA_V2_BINARY);
  const sha256=createHash('sha256').update(await readFile(binary)).digest('hex');
  const config=path.join(directory,'host.json');
  await writeFile(config,JSON.stringify({bind:'127.0.0.1:'+listener.address().port,data_dir:directory,local_token_stdin:true}));
  const safeStorage={isEncryptionAvailable:()=>true,encryptString:()=>Buffer.from('test')};
  let revealed;
  const log=createInstallationLog({directory,version:'0.1.108',dialog:{showMessageBoxSync:()=>1},
    shell:{showItemInFolder:file=>{revealed=file;}}});
  log.step('Starting the local host');
  await assert.rejects(ensureHost({binary,sha256,config,stateFile:path.join(directory,'state'),safeStorage}),error=>{
    assert.match(error.message,/Host exited before readiness/);
    assert.match(error.reason,/local listener unavailable$/);
    assert.equal(error.exitCode,1);
    log.report('Pulchra could not start',error);
    return true;
  });
  assert.equal(revealed,log.file);
  const report=JSON.parse((await readFile(revealed,'utf8')).trim().split('\n').at(-1));
  assert.equal(report.stage,'Starting the local host');
  assert.match(report.error.reason,/local listener unavailable$/);
  assert.equal(report.exitCode,1);
  assert.equal(report.port,listener.address().port);
  assert.equal(report.os,process.platform);
  assert.equal(report.version,'0.1.108');
  assert.ok(Date.parse(report.time));
});

test('desktop can start, reuse and restart with both preferred and replacement ports occupied', {skip:!process.env.PULCHRA_V2_BINARY}, async t=>{
  const {createServer}=await import('node:net');
  const {once}=await import('node:events');
  const {setTimeout:delay}=await import('node:timers/promises');
  let contacts=0,pid;
  async function occupy(port) {
    const listener=createServer(socket=>{contacts++;socket.destroy();}).listen(port,'127.0.0.1');
    t.after(()=>listener.close());
    await once(listener,'listening');
    return listener.address().port;
  }
  const directory=await mkdtemp(path.join(tmpdir(),'pulchra-auto-port-'));
  t.after(async()=>{await stop();await rm(directory,{recursive:true,force:true});});
  const binary=await realpath(process.env.PULCHRA_V2_BINARY);
  const sha256=createHash('sha256').update(await readFile(binary)).digest('hex');
  const config=path.join(directory,'host.json');
  const port=await occupy(0);
  await writeFile(config,JSON.stringify({bind:'127.0.0.1:'+port,data_dir:directory,local_token_stdin:true}));
  const safeStorage={isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from(value),decryptString:value=>value.toString()};
  const options={binary,sha256,config,stateFile:path.join(directory,'state'),safeStorage,autoPort:true};
  async function stop(){
    if(!pid)return;
    process.kill(pid);
    for(let i=0;i<150;i++){
      try{process.kill(pid,0);}catch{pid=null;return;}
      await delay(20);
    }
    assert.fail('Host did not stop');
  }

  const first=await ensureHost(options);
  pid=first.pid;
  assert.notEqual(first.endpoint,'http://127.0.0.1:'+port);
  assert.equal(new URL(first.endpoint).hostname,'127.0.0.1');
  assert.deepEqual(await ensureHost(options),{...first,reused:true});
  await stop();
  // Windows can retain the listener briefly after the process exits.
  for(let i=0;;i++){
    try{await occupy(Number(new URL(first.endpoint).port));break;}
    catch(error){if(error.code!=='EADDRINUSE'||i===40)throw error;await delay(100);}
  }
  const second=await ensureHost(options);
  pid=second.pid;
  assert.notEqual(second.endpoint,first.endpoint);
  assert.deepEqual(await ensureHost(options),{...second,reused:true});
  assert.equal(contacts,0,'Never send credentials to the occupant of a stale port');
});

test('host storage startup failures identify the operation in the exported report', {skip:!process.env.PULCHRA_V2_BINARY}, async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pulchra-storage-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const config=path.join(directory,'host.json');
  // Use a directory at the lock path so all OSes reach the same vault operation.
  await mkdir(path.join(directory,'host-v2.lock'));
  await writeFile(config,JSON.stringify({bind:'127.0.0.1:4318',data_dir:directory,local_token_stdin:true}));
  const binary=await realpath(process.env.PULCHRA_V2_BINARY);
  const sha256=createHash('sha256').update(await readFile(binary)).digest('hex');
  const safeStorage={isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from(value),decryptString:value=>value.toString()};
  const log=createInstallationLog({directory,version:'test'});
  log.step('Starting the local host');
  await assert.rejects(ensureHost({binary,sha256,config,stateFile:path.join(directory,'state'),safeStorage,autoPort:true}),error=>{
    log.report('Startup failed',error,{silent:true});
    return error.exitCode===1;
  });
  const archive=await readFile(log.exportReport());
  assert.ok(archive.includes('startup: open storage lock:'),await readFile(log.file,'utf8'));
  assert.ok(!archive.includes('protectedToken'));
});
