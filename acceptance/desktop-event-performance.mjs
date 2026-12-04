import {cleanupCredentials} from './cleanup-credentials.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';
﻿import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, cp, writeFile, readFile} from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';

import path from 'node:path';
import {extractAll} from '@electron/asar';
import {_electron as electron} from 'playwright-core';
import {currentBuild} from '../scripts/release-files.mjs';

test('native changes reach the rendered desktop with p99 below 100 ms',{timeout:240000},async t=>{
  const root=await testDirectory(t, 'event-performance-'),appRoot=path.join(root,'app');
  const service=`pulchra-account-acceptance-${randomUUID()}`;let desktop;
  onCleanup(t, async attempt => {
    const startupError=await attempt(() => readFile(path.join(root,'startup-error.txt'),'utf8').catch(()=>null));if(startupError)t.diagnostic(startupError);
    await attempt(() => desktop?.close());
    await attempt(() => mkdir('test-results',{recursive:true}));await attempt(() => cp(path.join(root,'data/debug.log'),'test-results/desktop-event-performance.log').catch(()=>{}));
    await attempt(() => cleanupCredentials(service));
  });
  const build=await currentBuild(process.cwd());assert(build);
  extractAll(path.join(build.directory,'win-unpacked/resources/app.asar'),appRoot);
  for(const name of ['desktop','bridge'])await cp(name,path.join(appRoot,name),{recursive:true});
  await cp('.package-work/ui/browser',path.join(appRoot,'ui'),{recursive:true});
  const sdk=path.join(appRoot,'node_modules/@pulchra/standard-library');
  await cp('node_modules/@pulchra/standard-library/src',path.join(sdk,'src'),{recursive:true});
  await cp('node_modules/@pulchra/standard-library/package.json',path.join(sdk,'package.json'));
  await cp('node_modules/@pulchra/standard-library/bin',path.join(sdk,'bin'),{recursive:true});
  await mkdir(path.join(sdk,'bin'),{recursive:true});
  await cp(process.env.PULCHRA_TEST_HOST??'node_modules/@pulchra/standard-library/bin/pulchra-host.exe',path.join(sdk,'bin/pulchra-host.exe'));
  const pkg=JSON.parse(await readFile(path.join(appRoot,'package.json'),'utf8'));
  await writeFile(path.join(appRoot,'acceptance-main.mjs'),`import {writeFileSync} from 'node:fs';\nimport {app} from 'electron';\nimport('./${pkg.main}').catch(error=>{writeFileSync(${JSON.stringify(path.join(root,'startup-error.txt'))},error.stack);app.exit(1);});\n`);
  pkg.main='acceptance-main.mjs';await writeFile(path.join(appRoot,'package.json'),JSON.stringify(pkg));
  const env={...process.env,PULCHRA_DESKTOP_DATA_ROOT:path.join(root,'data/account'),PULCHRA_DESKTOP_CREDENTIAL_SERVICE:service,PULCHRA_DESKTOP_LISTENER_PORT:'58894'};
  delete env.ELECTRON_RUN_AS_NODE;
  desktop=await electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:[appRoot],env});
  let stderr='';desktop.process().stderr.on('data',chunk=>{stderr+=chunk;});
  const page=await desktop.firstWindow({timeout:10000}).catch(async error=>{throw new Error(`${error.message}\n${await readFile(path.join(root,'startup-error.txt'),'utf8').catch(()=>stderr.slice(-6000))}`);});page.setDefaultTimeout(20000);
  const secret=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username',{exact:true}).fill('EventPerformance');
  await page.getByLabel('Password',{exact:true}).fill(secret);await page.getByLabel('Repeat password',{exact:true}).fill(secret);
  await page.getByRole('button',{name:'Continue',exact:true}).click();await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
  await page.getByRole('button',{name:'Create community',exact:true}).click();await page.getByLabel('Community name',{exact:true}).fill('Event performance');
  await page.getByRole('button',{name:'Create community',exact:true}).click();await page.waitForURL('**/message-boards');
  await page.getByRole('textbox',{name:'New message text',exact:true}).waitFor();
  const samples=Number(process.env.PULCHRA_PERF_SAMPLES??200);
  const measurements=await page.evaluate(async samples=>{
    const invoke=async(command,request={})=>{
      const response=await fetch('/api/invoke',{method:'POST',headers:{'Content-Type':'application/json','X-Pulchra-UI':'1'},body:JSON.stringify({command,request})});
      const result=await response.json();if(!response.ok)throw new Error(command+' failed');return result.value;
    };
    const channels=await invoke('message.query',{contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'channels',args:{page:{cursor:null,limit:100}}}}}}});
    const channel_id=channels.message.args.value.args.value.rows.find(row=>!row.internal).channel_id;
    const id=prefix=>prefix+Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('');
    const values=[];
    for(let i=0;i<samples;i++){
      const body=`Latency sample ${i} ${crypto.randomUUID()}`;
      const start=performance.now();let visibleAt;
      const visible=new Promise((resolve,reject)=>{
        const observer=new MutationObserver(()=>{
          if([...document.querySelectorAll('user-message')].some(node=>node.textContent.includes(body))){visibleAt=performance.now();observer.disconnect();clearTimeout(timer);resolve();}
        });
        const timer=setTimeout(()=>{observer.disconnect();reject(new Error('Native event did not render'));},5000);
        observer.observe(document.body,{subtree:true,childList:true,characterData:true});
      });
      const reply=await invoke('message.command',{contract:'app-api/0.5',message:{kind:'command_request',args:{value:{command:{kind:'create_post',args:{
        operation_id:id('op05_'),post_id:id('post05_'),channel_id,reply_to_post_id:null,body,content_warning:null,attachments:[],mention_profile_ids:[]}}}}}});
      if(reply.message.kind!=='command_outcome')throw new Error('Post failed');
      const committedAt=performance.now();await visible;
      values.push({request_to_dom_ms:visibleAt-start,ack_to_dom_ms:Math.max(0,visibleAt-committedAt),command_ms:committedAt-start});
      // Let one change finish before the next sample; idle checks separately
      // verify the app does not poll between changes.
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    return values;
  },samples);
  const metrics=Object.keys(measurements[0]).map(name=>{const rows=measurements.map(row=>row[name]).sort((a,b)=>a-b);return {name,samples,p50_ms:rows[Math.ceil(samples*.5)-1],p99_ms:rows[Math.ceil(samples*.99)-1],max_ms:rows.at(-1)};});
  await mkdir('test-results',{recursive:true});await writeFile('test-results/desktop-event-performance.json',JSON.stringify({metrics,measurements},null,2));
  for(const row of metrics)t.diagnostic(JSON.stringify(row));
  // Request -> DOM includes local command execution, a conservative upper bound
  // on commit -> DOM. The acknowledgement metric alone could hide queue delays.
  assert(metrics.find(row=>row.name==='request_to_dom_ms').p99_ms<100,'Local command-to-render p99 exceeds 100 ms');
});
