import path from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {_electron as electron} from 'playwright-core';
import {launchBackground} from '../acceptance/background-fixture.mjs';

// This is the preserved, invited diagnostic account, not a disposable test.
const root=path.resolve('.pulchra/navigation-diagnostic');
const config=JSON.parse(await readFile(path.join(root,'diagnostic.json'),'utf8'));
if(!config.password || !config.joinSubmitted)throw new Error('Existing enrolled diagnostic account required');
await mkdir('test-results',{recursive:true});
const report={samples:[],navigation:[],requests:[],errors:[]};
let desktop,background,page,started=performance.now();
const elapsed=()=>Math.round(performance.now()-started);
const save=()=>writeFile('test-results/community-history.json',JSON.stringify(report,null,2));
try {
 const executablePath=path.join(process.env.LOCALAPPDATA,'Programs/Pulchra Desktop/Pulchra Desktop.exe');
 const env={...process.env,PULCHRA_DESKTOP_DATA_ROOT:path.join(root,'account'),PULCHRA_DESKTOP_CREDENTIAL_SERVICE:config.credentialService,PULCHRA_DESKTOP_LISTENER_PORT:'58994'};
 delete env.ELECTRON_RUN_AS_NODE;
 background=await launchBackground({executablePath,env});
 desktop=await electron.launch({executablePath,env,timeout:30000});
 page=await desktop.firstWindow();page.setDefaultTimeout(10000);
 await page.evaluate(()=>{
   window.diagnosticLongTasks=[];
   new PerformanceObserver(list=>{for(const e of list.getEntries())window.diagnosticLongTasks.push({start:e.startTime,ms:e.duration});}).observe({type:'longtask',buffered:true});
 });
 const pending=new Map();
 page.on('request',req=>{if(new URL(req.url()).pathname==='/api/invoke'){
   const body=req.postDataJSON();pending.set(req,{command:body.command,query:body.request?.message?.args?.value?.query?.kind,at:elapsed(),start:performance.now()});
 }});
 page.on('response',async res=>{
   const item=pending.get(res.request());if(!item)return;pending.delete(res.request());
   const row={command:item.command,query:item.query,at:item.at,ms:Math.round(performance.now()-item.start),status:res.status()};
   if(['network.status','network.diagnostics','community.usage'].includes(item.command)){
     const body=await res.json().catch(()=>null);row.result=body;
   }
   report.requests.push(row);
 });
 page.on('requestfailed',req=>{const item=pending.get(req);if(item){report.requests.push({command:item.command,at:item.at,failed:req.failure()?.errorText});pending.delete(req);}});
 page.on('pageerror',error=>report.errors.push({at:elapsed(),message:error.message}));
 const password=await desktop.evaluate(({safeStorage},encrypted)=>safeStorage.decryptString(Buffer.from(encrypted,'base64')),config.password);
 await page.getByLabel('Username',{exact:true}).fill(config.username);
 await page.getByLabel('Password',{exact:true}).fill(password);
 started=performance.now();
 await page.getByRole('button',{name:'Login',exact:true}).click();
 await page.getByRole('button',{name:'Open account menu',exact:true}).waitFor({timeout:45000});
 report.headerMs=elapsed();console.log('Header available at '+elapsed()+'ms');
 if(new URL(page.url()).pathname==='/community-hub'){
   await page.getByRole('button',{name:'Open Sharps',exact:true}).click({timeout:45000});
 }
 await page.getByRole('button',{name:'Community menu',exact:true}).waitFor({timeout:45000});
 report.boardHeaderMs=elapsed();console.log('Community board header at '+elapsed()+'ms');
 const sample=async label=>{
   const state=await page.evaluate(()=>({url:location.pathname+location.search,
     channels:document.querySelectorAll('a[href*="channel"],button.channel-item').length,
     messages:document.querySelectorAll('user-message[data-message-id]').length,
     loading:!!document.querySelector('[aria-label="Loading messages"]'),
     older:!!Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Load older messages'),
     longTasks:window.diagnosticLongTasks?.splice(0)??[],
     statuses:Array.from(document.querySelectorAll('[role="status"],[role="alert"]')).map(e=>e.textContent.trim()).filter(Boolean).slice(0,8)}));
   report.samples.push({label,at:elapsed(),...state,pending:[...pending.values()].map(p=>({command:p.command,query:p.query,ageMs:elapsed()-p.at}))});
   console.log(JSON.stringify({label,at:elapsed(),url:state.url,messages:state.messages,loading:state.loading,pending:pending.size}));await save();
 };
 const navigate=async label=>{
   const original=page.url();const start=performance.now();
   try {
     await page.getByRole('button',{name:'Open account menu',exact:true}).click({timeout:6000});
     await page.getByRole('link',{name:'View profile',exact:true}).click({timeout:6000});
     await page.waitForURL(/\/(profile|a\/u\/)/,{timeout:6000});
     report.navigation.push({label,at:elapsed(),ms:Math.round(performance.now()-start),ok:true});
   }catch(error){report.navigation.push({label,at:elapsed(),ms:Math.round(performance.now()-start),ok:false,error:error.message.split('\n')[0]});}
   if(page.url()!==original)await page.goBack({waitUntil:'domcontentloaded'});
   await save();
 };
 await sample('first header');await navigate('immediate sign-in');
 for(let i=0;i<12;i++){
   await page.waitForTimeout(10000);
   await sample('sync observation '+i);
   if([0,3,8].includes(i))await navigate('during sync '+i);
   if(i===1){
     const general=page.getByRole('button',{name:/General Chat/});
     if(await general.count()===1)await general.click();
   }
   if([4,6,9].includes(i)){
     const older=page.getByRole('button',{name:'Load older messages',exact:true});
     if(await older.isVisible().catch(()=>false)){
       const at=elapsed();await older.click();report.navigation.push({label:'load older requested',at});
     }
   }
 }
 await page.getByRole('button',{name:'Community menu',exact:true}).click({timeout:5000}).catch(()=>{});
 report.managementAvailable=await page.getByRole('link',{name:'Manage community',exact:true}).count()>0;
 await page.keyboard.press('Escape');
 await page.screenshot({path:'test-results/community-history.png'});
 console.log('History observation complete; management available: '+report.managementAvailable);
}catch(error){report.errors.push({at:elapsed(),message:error.message});console.error(error.message.split('\n')[0]);process.exitCode=1;}
finally{await save();await desktop?.close().catch(()=>{});await background?.close().catch(()=>{});console.log('Existing diagnostic identity and credentials preserved.');}
