import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {once} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {_electron as electron} from 'playwright-core';
import {connectCentralHost} from '@pulchra/standard-library/browser';
import {testDirectory,onCleanup} from './test-workspace.mjs';

test('desktop starts and restarts its host, preserves it on exit, and reuses it on reopen',{timeout:120000},async t=>{
  const directory=await testDirectory(t,'desktop-host-');
  const executablePath=path.resolve(process.env.PULCHRA_DESKTOP_EXECUTABLE??'.package-work/output/win-unpacked/Pulchra Desktop.exe');
  const dataRoot=path.join(directory,'account');
  const port=createServer();
  await new Promise((resolve,reject)=>port.once('error',reject).listen(0,'127.0.0.1',resolve));
  const endpoint='http://127.0.0.1:'+port.address().port;
  await new Promise(resolve=>port.close(resolve));
  // This disposable host must not inherit the installed browser certificate or
  // compete with the user's pulchra.mors listener. Browser serving is qualified
  // separately in browser-v2.mjs with its own certificate directory and ports.
  const env={...process.env,PULCHRA_HOST_ORIGIN:endpoint,PULCHRA_DESKTOP_DATA_ROOT:dataRoot,
    PULCHRA_V2_BROWSER_DIRECTORY:path.join(directory,'browser')};
  for(const key of ['ELECTRON_RUN_AS_NODE','PULCHRA_V2_BINARY','PULCHRA_V2_SHA256','PULCHRA_V2_CONFIG'])delete env[key];
  let desktop,client;
  const state=async()=>{
    const saved=JSON.parse(await readFile(path.join(dataRoot,'host-session.json'),'utf8'));
    assert.equal(saved.endpoint,endpoint);
    assert.equal(saved.config,path.join(dataRoot,'host.json'));
    assert.equal(saved.binary,path.join(path.dirname(executablePath),'resources','host','pulchra-host-v2.exe'));
    assert.ok(Number.isSafeInteger(saved.pid)&&saved.pid>0);
    return saved.pid;
  };
  const quit=async()=>{
    if(!desktop)return;
    const child=desktop.process();
    if(child.exitCode===null){const exited=once(child,'exit');await desktop.evaluate(({app})=>{setTimeout(()=>app.quit(),0);});await exited;}
    desktop=undefined;
  };
  onCleanup(t,async attempt=>{
    await attempt(quit);
    client?.disconnect();
    await attempt(async()=>{
      try{process.kill(await state());}catch(error){if(!['ENOENT','ESRCH'].includes(error.code))throw error;}
    });
  });
  const launch=async()=>{
    desktop=await electron.launch({executablePath,env,args:['--user-data-dir='+directory],timeout:30000});
    let page;
    try{page=await desktop.firstWindow({timeout:20000});}
    catch(error){
      const debug=await readFile(path.join(directory,'debug.log'),'utf8').catch(()=>null);
      if(debug)await writeFile(path.resolve('test-results/desktop-host-lifecycle-startup.log'),debug);
      throw error;
    }
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    try{
      // The bounded update check follows host readiness. Give navigation its
      // own startup deadline after the window is created.
      await page.waitForURL(url=>url.protocol==='pulchra-ui:',{timeout:30000});
      await page.locator('#register-username').waitFor({timeout:20000});
    }
    catch(error){t.diagnostic(JSON.stringify({url:page.url(),body:await page.locator('body').innerText(),errors}));throw error;}
    const credentials=await page.evaluate(()=>({endpoint:window.pulchraDesktop.hostOrigin,token:window.pulchraDesktop.hostToken}));
    assert.equal(credentials.endpoint,endpoint);
    client?.disconnect();
    client=connectCentralHost(credentials);
    return page;
  };
  const page=await launch();
  const first=await state();
  assert.equal((await client.account.status()).kind,'enrollment_required');
  process.kill(first);
  const deadline=Date.now()+20000;
  let replacement=first;
  while(replacement===first){
    assert.ok(Date.now()<deadline,'Desktop must restart a killed host');
    await delay(100);
    replacement=await state();
  }
  // The supervisor saves the new PID before the replacement accepts requests.
  for(;;){
    try{await client.account.status({signal:AbortSignal.timeout(2000)});break;}
    catch(error){if(Date.now()>deadline)throw error;await delay(100);}
  }
  await page.getByRole('button',{name:'Close window',exact:true}).click();
  assert.equal(await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),false);
  await quit();
  assert.equal((await client.account.status()).kind,'enrollment_required');
  await launch();
  assert.equal(await state(),replacement,'Reopening must reuse the surviving host');
  assert.equal((await client.account.status()).kind,'enrollment_required');
  await quit();
  const bootstrap=path.join(dataRoot,'host-session.json');
  const previous=JSON.parse(await readFile(bootstrap,'utf8'));
  await writeFile(bootstrap,JSON.stringify({...previous,sha256:'0'.repeat(64)}));
  // Reproduce installation while the previous background host is still alive.
  // The installer must complete this handoff without opening a desktop window.
  await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
    '-File',path.resolve('installer/start-background-host.ps1'),'-Executable',executablePath],{env,windowsHide:true,timeout:45000});
  assert.throws(()=>process.kill(replacement,0),error=>error.code==='ESRCH');
  const background=await state();
  assert.notEqual(background,replacement);
  assert.match(await readFile(path.join(directory,'debug.log'),'utf8'),/background_host_ready/);
  await launch();
  assert.equal(await state(),background,'Opening Desktop must reuse the installer-started host');
  const upgraded=JSON.parse(await readFile(bootstrap,'utf8'));
  assert.equal(upgraded.sha256,previous.sha256);
  assert.notEqual(upgraded.protectedToken,previous.protectedToken);
  assert.equal((await client.account.status()).kind,'enrollment_required');
});
