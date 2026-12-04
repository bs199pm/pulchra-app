import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import path from 'node:path';
import {testDirectory,onCleanup} from './test-workspace.mjs';
const exec=promisify(execFile),require=createRequire(import.meta.url);
test('FE-P02 real Electron protected host startup survives parent exit and is reused',{timeout:60000},async t=>{
 const directory=await testDirectory(t,'fe-desktop-host-');
 const manifest=JSON.parse(await readFile('../pulchra-host-v2/test-results/sdk-authority/artifacts.json','utf8'));
 const host={...manifest.artifacts.host,path:path.resolve('../pulchra-host-v2/test-results/desktop-origin/prior-host.exe')},report={package:'FE-P02a',status:'FAIL',hostSha256:host.sha256,limits:'Real desktop lifecycle module and OS-protected credentials; not rendered frontend acceptance.'};
 let pid;
 onCleanup(t,async attempt=>{
  await attempt(async()=>{if(pid)await exec('taskkill.exe',['/PID',String(pid),'/T','/F'],{windowsHide:true,timeout:10000});});
  await attempt(async()=>{await mkdir('test-results',{recursive:true});report.cleanup='Task-owned host/observer terminated; testDirectory owns all disposable config/bootstrap files; no account created';await writeFile('test-results/fe-p02-desktop-host.json',JSON.stringify(report,null,2)+'\n');});
 });
 const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');const port=reservation.address().port;await new Promise(r=>reservation.close(r));
 const config=path.join(directory,'host.json'),stateFile=path.join(directory,'host-session.json');
 await writeFile(config,JSON.stringify({bind:'127.0.0.1:'+port,data_dir:path.join(directory,'vault'),local_token_stdin:true,browser_origins:['pulchra-ui://app']}));
 assert.equal(createHash('sha256').update(await readFile(host.path)).digest('hex'),host.sha256);
 // Reproduce the existing desktop-origin contract gap before narrowing this
 // lifecycle checkpoint to an already-supported loopback browser origin.
 await assert.rejects(exec(host.path,['--config',config],{windowsHide:true,timeout:5000}),error=>{report.desktopOriginFailure=error.stderr;return /invalid browser origin/.test(error.stderr??'');});
 await writeFile(config,JSON.stringify({bind:'127.0.0.1:'+port,data_dir:path.join(directory,'vault'),local_token_stdin:true,browser_origins:['http://127.0.0.1:4200']}));
 const script=path.join(directory,'desktop.mjs');
 await writeFile(script,`import {app,safeStorage} from 'electron';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {ensureHost} from ${JSON.stringify(pathToFileURL(path.resolve('desktop/host-lifecycle.mjs')).href)};
import {connectCentralHost} from ${JSON.stringify(pathToFileURL(require.resolve('@pulchra/standard-library')).href)};
app.setPath('userData',${JSON.stringify(path.join(directory,'electron'))});
app.whenReady().then(async()=>{
try{
 const options=${JSON.stringify({binary:host.path,sha256:host.sha256,config,stateFile})};
 await assert.rejects(ensureHost({...options,safeStorage,sha256:'0'.repeat(64)}),/hash mismatch/);
 let previous;try{previous=JSON.parse(await readFile(options.stateFile,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
 const connection=await ensureHost({...options,safeStorage});
 if(previous)assert.ok(connection.token===safeStorage.decryptString(Buffer.from(previous.protectedToken,'base64')),'Restart must preserve the protected desktop bootstrap credential');
 const client=connectCentralHost(connection);assert.equal((await client.account.status()).kind,'enrollment_required');client.disconnect();
 const wrong=connectCentralHost({...connection,token:'0'.repeat(64)});await assert.rejects(wrong.account.status(),e=>e.status===403);wrong.disconnect();
 console.log(JSON.stringify({pid:connection.pid,reused:connection.reused,encrypted:safeStorage.isEncryptionAvailable()}));app.exit(0);
}catch(error){console.error(error.message);app.exit(1);}
});`);
 try{
  const environment={...process.env,ELECTRON_ENABLE_LOGGING:'0'};delete environment.ELECTRON_RUN_AS_NODE;
  const run=async()=>{const result=await exec(require('electron'),[script],{windowsHide:true,timeout:25000,env:environment});return JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));};
  const first=await run();pid=first.pid;assert.equal(first.reused,false);assert.equal(first.encrypted,true);process.kill(pid,0);
  const second=await run();assert.equal(second.reused,true);assert.equal(second.pid,pid);process.kill(pid,0);
  await exec('taskkill.exe',['/PID',String(pid),'/T','/F'],{windowsHide:true,timeout:10000});pid=undefined;
  const third=await run();pid=third.pid;assert.equal(third.reused,false);process.kill(pid,0);
  const record=JSON.parse(await readFile(stateFile,'utf8'));assert.equal(record.token,undefined);assert.ok(record.protectedToken.length>64);assert.ok(!/^[a-f0-9]{64}$/.test(record.protectedToken));
  report.status='PASS';report.checks=['hash mismatch rejected before startup','actual Electron safeStorage protects persisted local credential','wrong token denied by actual host','detached host survives first desktop process exit','second desktop process authenticates and reuses same host PID','configuration contains no local token','host restart retains protected bootstrap credential for existing renderer connections'];
 }catch(error){report.failure=(error.stderr??error.message).replace(/\b[a-f0-9]{64}\b/g,'[redacted]');try{pid=JSON.parse(await readFile(stateFile,'utf8')).pid;}catch{}throw error;}
});
