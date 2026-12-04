import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {_electron as electron} from 'playwright-core';
import {launchBackground} from '../acceptance/background-fixture.mjs';

// Persistent diagnostic identity: never use testDirectory or credential cleanup here.
const root=path.resolve('.pulchra/navigation-diagnostic');
await mkdir(root,{recursive:true});await mkdir('test-results',{recursive:true});
const configFile=path.join(root,'diagnostic.json');
let config=await readFile(configFile,'utf8').then(JSON.parse,e=>{if(e.code==='ENOENT')return null;throw e;});
if(!config){config={username:'NavigationDiagnostic',credentialService:`pulchra-navigation-diagnostic-${randomUUID()}`};await writeFile(configFile,JSON.stringify(config));}
let desktop,background,page;let stage='starting';const calls=[],errors=[],steps=[];
const checkpoint=async name=>{stage=name;console.log(name);await writeFile('test-results/invited-navigation.json',JSON.stringify({stage,steps,calls,errors},null,2));};
try {
 const executablePath=path.join(process.env.LOCALAPPDATA,'Programs/Pulchra Desktop/Pulchra Desktop.exe');
 const env={...process.env,PULCHRA_DESKTOP_DATA_ROOT:path.join(root,'account'),PULCHRA_DESKTOP_CREDENTIAL_SERVICE:config.credentialService,PULCHRA_DESKTOP_LISTENER_PORT:'58994'};delete env.ELECTRON_RUN_AS_NODE;
 background=await launchBackground({executablePath,env});desktop=await electron.launch({executablePath,env,timeout:30000});page=await desktop.firstWindow();page.setDefaultTimeout(30000);
 const window=await desktop.browserWindow(page);await window.evaluate(w=>{w.show();w.focus();});
 if(!config.password){config.password=await desktop.evaluate(({safeStorage},password)=>{if(!safeStorage.isEncryptionAvailable())throw new Error('Credential encryption unavailable');return safeStorage.encryptString(password).toString('base64');},'Diagnostic!7'+randomUUID());await writeFile(configFile,JSON.stringify(config));}
 const password=await desktop.evaluate(({safeStorage},encrypted)=>safeStorage.decryptString(Buffer.from(encrypted,'base64')),config.password);
 const starts=new WeakMap();page.on('request',req=>{if(new URL(req.url()).pathname==='/api/invoke')starts.set(req,{stage,command:req.postDataJSON()?.command,start:performance.now()});});
 page.on('response',res=>{const item=starts.get(res.request());if(item)calls.push({stage:item.stage,command:item.command,ms:performance.now()-item.start,status:res.status()});});
 page.on('response',async res=>{if(res.request().postData()?.includes('setup.inspect')&&res.status()!==200){const body=await res.json().catch(()=>null);errors.push({stage,previewError:body});console.log('Invite preview response: '+JSON.stringify(body));}});
 page.on('pageerror',e=>errors.push({stage,message:e.message}));
 await page.getByLabel('Username',{exact:true}).waitFor();
 if(await page.getByLabel('Repeat password',{exact:true}).count()){
  await checkpoint('creating preserved account');
  const invite=(await readFile('test-results/invite-input.txt','utf8')).trim();
  await window.evaluate((w,link)=>w.webContents.send('desktop:open-link',link),invite);
  await page.getByLabel('Username',{exact:true}).fill(config.username);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByLabel('Repeat password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Continue',exact:true}).click();await page.getByRole('button',{name:'Continue',exact:true}).click();await page.getByRole('button',{name:'Create Account',exact:true}).click();
 } else {
  await page.getByLabel('Username',{exact:true}).fill(config.username);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Login',exact:true}).click();
 }
 if(!config.joinSubmitted){
  const invite=(await readFile('test-results/invite-input.txt','utf8')).trim();
  await window.evaluate((w,link)=>w.webContents.send('desktop:open-link',link),invite);
  await checkpoint('invite preview');
  await page.getByRole('button',{name:/^(Request to join|Join community)$/}).waitFor({timeout:45000});
  await page.getByRole('button',{name:/^(Request to join|Join community)$/}).click();config.joinSubmitted=true;await writeFile(configFile,JSON.stringify(config));
 }
 await checkpoint('waiting for Open Sharps');
 await page.getByRole('button',{name:'Open Sharps',exact:true}).click({timeout:60000});
 await page.getByRole('button',{name:'Community menu',exact:true}).waitFor({timeout:30000});
 await checkpoint('logging out before sign-in measurement');
 await page.getByRole('button',{name:'Open account menu',exact:true}).click();await page.getByRole('button',{name:'Log out',exact:true}).click();
 await page.getByLabel('Username',{exact:true}).fill(config.username);await page.getByLabel('Password',{exact:true}).fill(password);
 await checkpoint('sign-in');const loginStart=performance.now();await page.getByRole('button',{name:'Login',exact:true}).click();
 await page.getByRole('button',{name:'Open account menu',exact:true}).waitFor();steps.push({stage,headerMs:performance.now()-loginStart});
 await checkpoint('profile navigation');const clickStart=performance.now();await page.getByRole('button',{name:'Open account menu',exact:true}).click();await page.getByRole('link',{name:'View profile',exact:true}).click();await page.waitForURL(/\/(profile|a\/u\/)/,{timeout:10000});steps.push({stage,navigationMs:performance.now()-clickStart});
 await checkpoint('profile navigation complete');
} catch(error){errors.push({stage,message:error.message});console.error('Diagnostic stopped at '+stage+': '+error.message.split('\n')[0]);process.exitCode=1;}
finally {
 if(page&&!page.isClosed()) {await page.screenshot({path:'test-results/invited-navigation.png'}).catch(()=>{});steps.push({stage,screen:await page.locator('body').innerText().then(s=>s.slice(0,2200)).catch(()=>'unavailable')});}
 await writeFile('test-results/invited-navigation.json',JSON.stringify({stage,steps,calls,errors},null,2));
 await desktop?.close().catch(()=>{});await background?.close().catch(()=>{});
 console.log('Account and encrypted credentials preserved at '+root);
}

