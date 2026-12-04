import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID,randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {extractAll} from '@electron/asar';
import {_electron as electron,chromium} from 'playwright-core';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {currentBuild} from '../scripts/release-files.mjs';
import {readRuntime} from './fixtures/legacy-runtime-client.mjs';
import {repository} from '../desktop/update-release.mjs';
const execute=promisify(execFile);

test('browser and desktop share a standalone background host over trusted local HTTPS',{timeout:180000},async t=>{
  const directory=await testDirectory(t,'background-browser-'),appRoot=path.join(directory,'app'),data=path.join(directory,'data'),tls=path.join(directory,'tls');
  const service='pulchra-account-acceptance-'+randomUUID();
  const setup=path.resolve('installer/setup.ps1');
  let background,desktop,browser;
  const blockers=[];
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>desktop?.close());await attempt(()=>background?.close());
    await attempt(()=>execute('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',setup,'-Action','Remove','-StateDirectory',tls,'-TestOnly'],{windowsHide:true}));
    await attempt(()=>cleanupCredentials(service));
    for(const server of blockers)await attempt(()=>new Promise(resolve=>server.close(resolve)));
  });
  // Reproduce a PC with web software on both default ports. Never stop an
  // existing listener; reserve a port only if it is free and clean up our own.
  for(const port of [80,443]) {
    const server=createServer();
    await new Promise((resolve,reject)=>{
      server.once('error',error=>['EADDRINUSE','EACCES'].includes(error.code)?resolve():reject(error));
      server.listen(port,'127.0.0.1',()=>{blockers.push(server);resolve();});
    });
  }
  await execute('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',setup,'-Action','Install','-StateDirectory',tls,'-TestOnly'],{windowsHide:true});
  let executable=process.env.PULCHRA_DESKTOP_EXECUTABLE,args=[];
  if(!executable){
    const built=await currentBuild(process.cwd());assert.ok(built,'A packaged UI is required.');
    extractAll(path.join(built.directory,'win-unpacked/resources/app.asar'),appRoot);
    for(const name of ['desktop','bridge'])await cp(name,path.join(appRoot,name),{recursive:true});
    const pkg=JSON.parse(await readFile(path.join(appRoot,'package.json'),'utf8'));pkg.main='desktop/entry.mjs';
    await writeFile(path.join(appRoot,'package.json'),JSON.stringify(pkg));
    executable=path.resolve('node_modules/electron/dist/electron.exe');args=[appRoot];
  }
  const env={...process.env,PULCHRA_DESKTOP_DATA_ROOT:path.join(data,'account'),PULCHRA_DESKTOP_CREDENTIAL_SERVICE:service,
    PULCHRA_DESKTOP_LISTENER_PORT:'58839',PULCHRA_BROWSER_DIRECTORY:tls};delete env.ELECTRON_RUN_AS_NODE;
  background=await electron.launch({executablePath:path.resolve(executable),args:[...args,'--background-host'],env,timeout:30000});
  background.process().stderr.on('data',value=>{if(String(value).includes('failed'))t.diagnostic(String(value));});
  let runtime;
  for(let n=0;n<120;n++){try {runtime=await readRuntime(data);break;}catch{await delay(250);}}
  assert.ok(runtime,'Background runtime becomes ready without a desktop');
  assert.equal(new URL(runtime.browserOrigin).hostname,'pulchra.mors');
  assert.ok(Number(new URL(runtime.browserOrigin).port)>0,'Uses an available HTTPS port when 443 is occupied');
  assert.equal((await readFile(path.join(tls,'port'),'utf8')).trim(),new URL(runtime.browserOrigin).port);
  if(process.env.PULCHRA_BACKGROUND_CHECKPOINT==='runtime')return;
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,
    args:['--host-resolver-rules=MAP pulchra.mors 127.0.0.1','--no-proxy-server']});
  const page=await browser.newPage();page.setDefaultTimeout(20000);
  await page.goto(runtime.browserOrigin); // Trusted HTTPS on the selected port; no certificate-error bypass.
  assert.equal(new URL(page.url()).origin,runtime.browserOrigin);
  assert.equal(await page.evaluate(()=>isSecureContext),true);
  await page.getByLabel('Username',{exact:true}).fill('BrowserAcceptance');
  const password='Browser!7'+randomBytes(24).toString('hex');
  await page.getByLabel('Password',{exact:true}).fill(password);await page.getByLabel('Repeat password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Continue',exact:true}).click();await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.getByLabel('Community name',{exact:true}).fill('Shared browser community');
  await page.getByRole('button',{name:'Create community',exact:true}).click();await page.waitForURL(url => /^\/a\/c\/community_[a-f0-9]{32}$/.test(url.pathname));
  const message='Message from the browser';
  await page.getByRole('textbox',{name:'New message text',exact:true}).fill(message);await page.getByRole('button',{name:'Send message',exact:true}).click();
  await page.locator('user-message').getByText(message,{exact:true}).waitFor();
  desktop=await electron.launch({executablePath:path.resolve(executable),args,env,timeout:30000});
  const window=await desktop.firstWindow();window.setDefaultTimeout(20000);
  await window.waitForURL(url=>url.origin===runtime.origin);
  // Both clients read the same community and message from one SDK host.
  await window.goto(runtime.origin+'/message-boards');
  try {await window.locator('user-message').getByText(message,{exact:true}).waitFor();}
  catch(error) {
    await mkdir('test-results',{recursive:true});
    await window.screenshot({path:'test-results/background-browser-desktop-failure.png'});
    await writeFile('test-results/background-browser-desktop-failure.txt',await window.locator('body').innerText());
    throw error;
  }
  const desktopPid=desktop.process().pid;
  assert.notEqual(desktopPid,runtime.pid);
  const closed=desktop.waitForEvent('close');await window.getByRole('button',{name:'Close window',exact:true}).click();await closed;desktop=undefined;
  assert.equal((await readRuntime(data)).pid,runtime.pid,'Closing desktop leaves the same background process alive');
  await page.reload();await page.locator('user-message').getByText(message,{exact:true}).waitFor();
  await page.getByRole('textbox',{name:'New message text',exact:true}).fill('Desktop closed; browser still works');
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  await page.locator('user-message').getByText('Desktop closed; browser still works',{exact:true}).waitFor();
  assert.equal(await page.evaluate(async()=>{
    const response=await fetch('/api/runtime');return response.status;
  }),403,'Browser cannot access the private runtime control endpoint');
  assert.equal(await page.evaluate(async()=>{
    const response=await fetch('/api/invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});return response.status;
  }),403,'Missing UI anti-CSRF header is rejected');
  const savedOrigin=runtime.browserOrigin;
  await background.close();background=undefined;
  background=await electron.launch({executablePath:path.resolve(executable),args:[...args,'--background-host'],env,timeout:30000});
  runtime=undefined;
  for(let n=0;n<120;n++){try {runtime=await readRuntime(data);break;}catch{await delay(250);}}
  assert.equal(runtime?.browserOrigin,savedOrigin,'Browser address survives background restart');
  await page.reload();
  await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
  await page.getByLabel('Username',{exact:true}).fill('BrowserAcceptance');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Login',exact:true}).click();
  await page.locator('user-message').getByText('Desktop closed; browser still works',{exact:true}).waitFor();
  await mkdir('test-results',{recursive:true});await page.screenshot({path:'test-results/background-browser.png'});
  const version=`${Number(runtime.version.split('.')[0])+1}.0.0`;
  await background.evaluate(({net,powerMonitor},{version,repository})=>{
    net.fetch=async()=>new Response(JSON.stringify({tag_name:`v${version}`,draft:false,prerelease:false,assets:[{
      name:`Pulchra-Desktop-${version}-Windows-x64-Setup.exe`,state:'uploaded',size:100,
      browser_download_url:`https://github.com/${repository}/releases/download/v${version}/Pulchra-Desktop-${version}-Windows-x64-Setup.exe`}]}));
    powerMonitor.emit('resume');
  },{version,repository});
  await page.getByRole('heading',{name:'Update required',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Quit',exact:true}).count(),0,'Browser does not show a desktop-only quit action');
  await writeFile('test-results/background-browser.json',JSON.stringify({trustedHttps:true,occupiedPorts80And443:true,selectedPortSaved:true,stableBrowserAddressAfterRestart:true,sharedAccount:true,sharedHistory:true,independentProcesses:true,browserAfterDesktopExit:true,browserUpdates:true},null,2));
});
