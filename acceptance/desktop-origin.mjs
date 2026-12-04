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
import {build} from 'esbuild';
import {testDirectory,onCleanup} from './test-workspace.mjs';
const exec=promisify(execFile),require=createRequire(import.meta.url);
test('approved desktop origin uses installed SDK in real Electron renderer',{timeout:60000},async t=>{
 const dir=await testDirectory(t,'fe-desktop-origin-');
 const prior=JSON.parse(await readFile(process.env.PULCHRA_FE_ARTIFACTS??'../pulchra-host-v2/test-results/account-lifecycle/artifacts.json','utf8'));
 const binary=prior.artifacts.host.path,sha256=createHash('sha256').update(await readFile(binary)).digest('hex');
 const stateFile=path.join(dir,'session.json');
 const report={status:'FAIL',hostSha256:sha256,limits:'Actual Electron custom-origin SDK boundary; not the normal rendered Angular application or full host release qualification.'};
 onCleanup(t,async attempt=>{
  await attempt(async()=>{let state;try{state=JSON.parse(await readFile(stateFile,'utf8'));}catch(e){if(e.code==='ENOENT')return;throw e;}await exec('taskkill.exe',['/PID',String(state.pid),'/T','/F'],{windowsHide:true,timeout:10000});});
  await attempt(async()=>{report.cleanup='Owned host and Electron terminated; disposable workspace removed; no account created';await writeFile('test-results/fe-lifecycle-desktop-origin.json',JSON.stringify(report,null,2)+'\n');});
 });
 const reservation=createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');const port=reservation.address().port;await new Promise(r=>reservation.close(r));
 const config=path.join(dir,'host.json'),root=path.join(dir,'ui');await mkdir(root);
 await writeFile(config,JSON.stringify({bind:'127.0.0.1:'+port,data_dir:path.join(dir,'vault'),local_token_stdin:true,browser_origins:['pulchra-ui://app']}));
 const browser=path.resolve('src/core/runtime/central-host.mjs');
 await build({stdin:{contents:`import {centralHost} from ${JSON.stringify(browser)};import {connectCentralHost} from "@pulchra/standard-library/browser";globalThis.centralHost=centralHost;globalThis.connectCentralHost=connectCentralHost;`,resolveDir:process.cwd()},bundle:true,platform:'browser',outfile:path.join(root,'sdk.js')});
 await writeFile(path.join(root,'index.html'),'<!doctype html><title>Desktop origin acceptance</title><script src="/sdk.js"></script>');
 const script=path.join(dir,'main.mjs');
 await writeFile(script,`import {app,protocol,BrowserWindow,safeStorage} from 'electron';
import assert from 'node:assert/strict';
import {ensureHost} from ${JSON.stringify(pathToFileURL(path.resolve('desktop/host-lifecycle.mjs')).href)};
import {installUiProtocol} from ${JSON.stringify(pathToFileURL(path.resolve('desktop/ui-protocol.mjs')).href)};
protocol.registerSchemesAsPrivileged([{scheme:'pulchra-ui',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]);
app.setPath('userData',${JSON.stringify(path.join(dir,'electron'))});
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{try{
 const connection=await ensureHost({...${JSON.stringify({binary,sha256,config,stateFile})},safeStorage});
 installUiProtocol({protocol,root:${JSON.stringify(root)},hostOrigin:connection.endpoint});
 const window=new BrowserWindow({show:false,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
 const denials=[];window.webContents.session.webRequest.onHeadersReceived((details,callback)=>{if(details.statusCode===403)denials.push(new URL(details.url).pathname);callback({});});
 await window.loadURL('pulchra-ui://app');
 const outcome=await window.webContents.executeJavaScript('('+ (async function(connection){
   globalThis.pulchraDesktop={hostOrigin:connection.endpoint,hostToken:connection.token};
   const client=globalThis.centralHost();if(client!==globalThis.centralHost())throw Error('SDK connection duplicated');
   const status=await client.account.status();
   const session=await client.account.session();if(session.phase!=='locked')throw Error('Fresh host lifecycle phase');
   let protectedDenied=false;try{await client.file.cache();}catch{protectedDenied=true;}
   client.disconnect();
   const wrong=globalThis.connectCentralHost({...connection,token:'0'.repeat(64)});
   let wrongDenied=false;try{await wrong.account.session();}catch{wrongDenied=true;}finally{wrong.disconnect();}
   return {status:status.kind,protectedDenied,wrongDenied,origin:location.origin};
 }).toString()+')('+JSON.stringify(connection)+')');
 assert.equal(outcome.status,'enrollment_required');assert.equal(outcome.origin,'pulchra-ui://app');assert.ok(outcome.protectedDenied);assert.ok(outcome.wrongDenied);assert.ok(denials.includes('/v1/files/cache'));assert.ok(denials.includes('/v1/account/session'));
 for(const origin of ['null','pulchra-ui://other','https://unconfigured.example']){
   const response=await fetch(connection.endpoint+'/v1/account/session',{headers:{Origin:origin,Authorization:'Bearer '+connection.token}});assert.equal(response.status,403);
 }
 const activity=await window.webContents.executeJavaScript("fetch('/call-activity/index.html').then(r=>r.status)");assert.equal(activity,503);
 window.hide();await window.loadURL('pulchra-ui://app');
 const existing=await ensureHost({...${JSON.stringify({binary,sha256,config,stateFile})},safeStorage});
 assert.equal(existing.endpoint,connection.endpoint);assert.equal(existing.token,connection.token);
 window.destroy();
 const reopened=new BrowserWindow({show:false,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
 await reopened.loadURL('pulchra-ui://app');
 const phase=await reopened.webContents.executeJavaScript('('+ (async function(connection){
   globalThis.pulchraDesktop={hostOrigin:connection.endpoint,hostToken:connection.token};
   return (await globalThis.centralHost().account.session()).phase;
 }).toString()+')('+JSON.stringify(existing)+')');
 assert.equal(phase,'locked');outcome.reopenedWithSameHost=true;
 console.log(JSON.stringify(outcome));reopened.destroy();app.exit(0);
 }catch(e){console.error(e.message);app.exit(1);}});`);
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 try{const result=await exec(require('electron'),[script],{windowsHide:true,timeout:40000,env});report.checks=JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));report.status='PASS';}
 catch(e){report.failure=(e.stderr??e.message).replace(/\b[a-f0-9]{64}\b/g,'[redacted]');throw new Error(report.failure);}
});
