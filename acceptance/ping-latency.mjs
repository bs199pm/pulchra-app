import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {createRequire} from 'node:module';
import {randomBytes, randomUUID, createHash} from 'node:crypto';
import {mkdir, writeFile, cp, readdir, open} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {_electron as electron} from 'playwright-core';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {launchBackground} from './background-fixture.mjs';
import {currentBuild} from '../scripts/release-files.mjs';
import {readHostBundle} from '../../pulchra-standard-library/scripts/host-bundle.mjs';

async function storageLayout(root, directory=root) {
  const records=[];
  for(const entry of await readdir(directory,{withFileTypes:true})) {
    const file=path.join(directory,entry.name);
    if(entry.isDirectory()) records.push(...await storageLayout(root,file));
    else if(entry.isFile() && /\.sqlite3?$/.test(entry.name)) {
      const handle=await open(file,'r');
      try {
        const header=Buffer.alloc(32); const {bytesRead}=await handle.read(header,0,32,0);
        records.push({path:path.relative(root,file).replaceAll('\\','/'),bytes:(await handle.stat()).size,
          namespace:header.subarray(0,bytesRead).toString()==='PULCHRA_RECORD_NAMESPACE_3\n'});
      } finally { await handle.close(); }
    }
  }
  return records;
}

test(process.env.PULCHRA_ACCEPTANCE_INVITE_ONLY === '1' ? 'visible desktop creates an invite with fresh storage' : 'visible desktop ping returns one private reply in under three seconds', {timeout:240000}, async t => {
  const directory=await testDirectory(t,'ping-latency-');
  const report=path.resolve('test-results/ping-latency',path.basename(directory));
  await mkdir(report,{recursive:true});
  const service=`pulchra-account-acceptance-${randomUUID()}`;
  const botRoot=path.join(directory,'bot');
  const botService=`org.pulchra.desktop.system-test.${createHash('sha256').update(path.join(botRoot,'account').toLowerCase()).digest('hex').slice(0,32)}`;
  const build=await currentBuild(process.cwd());
  let executablePath=path.resolve(process.env.PULCHRA_DESKTOP_EXECUTABLE ?? path.join(build.directory,'win-unpacked','Pulchra Desktop.exe'));
  if(process.env.PULCHRA_TEST_HOST_BUNDLE) {
    const bundle=await readHostBundle(path.resolve(process.env.PULCHRA_TEST_HOST_BUNDLE));
    const runtime=path.join(directory,'runtime');
    await cp(path.dirname(executablePath),runtime,{recursive:true});
    await cp(bundle.directory,path.join(runtime,'resources/host'),{recursive:true});
    executablePath=path.join(runtime,path.basename(executablePath));
  }
  const env={...process.env,PULCHRA_DESKTOP_DATA_ROOT:path.join(directory,'owner/account'),
    PULCHRA_DESKTOP_CREDENTIAL_SERVICE:service,PULCHRA_DESKTOP_LISTENER_PORT:'58870',PULCHRA_PROFILE_DIR:report};
  if (process.env.PULCHRA_PING_PROFILE === '0') delete env.PULCHRA_PROFILE_DIR;
  delete env.ELECTRON_RUN_AS_NODE;
  let desktop,background,bot,page,botPage;
  const samples=[],requests=[];
  onCleanup(t,async attempt=>{
    await attempt(async()=>{if(page)await page.screenshot({path:path.join(report,'owner-final.png')});});
    await attempt(async()=>{if(botPage){await botPage.screenshot({path:path.join(report,'bot-final.png')});await writeFile(path.join(report,'bot-state.json'),JSON.stringify(await botPage.evaluate(()=>window.morsbot.state()),null,2));}});
    await attempt(()=>writeFile(path.join(report,'timings.json'),JSON.stringify({samples,requests},null,2)));
    await attempt(()=>bot?.close()); await attempt(()=>desktop?.close()); await attempt(()=>background?.close());
    await attempt(async()=>{try {await cp(path.join(directory,'owner/background.log'),path.join(report,'background.log'));}
      catch(error){if(error.code!=='ENOENT')throw error;}});
    await attempt(()=>cleanupCredentials(service));
    await attempt(()=>{
      const options={encoding:'utf8',windowsHide:true,timeout:15000};
      for(const line of execFileSync('cmdkey.exe',['/list'],options).split(/\r?\n/)) {
        const target=/^\s*Target:\s*(.+)$/.exec(line)?.[1].trim();
        if(target?.endsWith('.'+botService))execFileSync('cmdkey.exe',[`/delete:${target}`],options);
      }
    });
  });
  background=await launchBackground({executablePath,env});
  desktop=await electron.launch({executablePath,env});
  page=await desktop.firstWindow();page.setDefaultTimeout(30000);
  page.on('pageerror',error=>requests.push({at:Date.now(),error:String(error)}));
  page.on('response',response=>{
    if(response.url().endsWith('/api/verified-bot-replies'))requests.push({at:Date.now(),stream:'verified_bot_replies',status:response.status()});
  });
  await page.waitForLoadState('domcontentloaded');
  const focusOwner=async()=>{
    await desktop.evaluate(({BrowserWindow})=>{const [window]=BrowserWindow.getAllWindows();window.show();window.focus();});
    await page.bringToFront();
    await page.locator('focus-lock-screen').waitFor({state:'hidden'});
  };
  await focusOwner();
  await page.addLocatorHandler(page.locator('focus-lock-screen'),async()=>{
    await desktop.evaluate(({BrowserWindow})=>{const [window]=BrowserWindow.getAllWindows();window.show();window.focus();});
    await page.bringToFront();
  });
  const startedRequests=new WeakMap();
  page.on('request',request=>{if(request.url().endsWith('/api/invoke'))startedRequests.set(request,{monotonic:performance.now(),at:Date.now()});});
  page.on('requestfinished',async request=>{const start=startedRequests.get(request);if(start!==undefined) {
    const body=request.postDataJSON();const entry={at:Date.now(),startedAt:start.at,command:body?.command,kind:body?.request?.kind,
      operationID:body?.request?.operation_id,invocationID:body?.request?.invocation_id,
      method:body?.request?.method,path:body?.request?.path,
      usageStart:body?.command==='community.usage'?body?.request?.start_ms:undefined,
      usageEnd:body?.command==='community.usage'?body?.request?.end_ms:undefined,
      action:body?.command==='command.request'?body?.request?.action?.kind:undefined,ms:performance.now()-start.monotonic};
    requests.push(entry);
    if(body?.command==='command.request' && body?.request?.kind==='status') {
      try {entry.state=(await (await request.response()).json()).value?.state;} catch {}
    }
  }});
  const passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await page.getByLabel('Username',{exact:true}).fill('PingAcceptance');
  await page.getByLabel('Password',{exact:true}).fill(passphrase);
  await page.getByLabel('Repeat password',{exact:true}).fill(passphrase);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.getByLabel('Community name',{exact:true}).fill('Live ping latency');
  await focusOwner();
  await page.getByRole('button',{name:'Create community',exact:true}).click();
  await page.waitForURL('**/message-boards');
  const invoke=(command,request={},communityId)=>page.evaluate(async args=>{
    const response=await fetch('/api/invoke',{method:'POST',headers:{'Content-Type':'application/json','X-Pulchra-UI':'1'},body:JSON.stringify(args)});
    const body=await response.json();if(!response.ok)throw new Error(JSON.stringify(body));return body.value;
  },{command,request,...(communityId?{context:{communityId}}:{})});
  const [community]=await invoke('community.list');
  const communityId=community.community_id;
  await page.getByRole('button',{name:'Community menu',exact:true}).click();
  await page.getByRole('menuitem',{name:'Share community',exact:true}).click();
  const [inviteResponse]=await Promise.all([
    page.waitForResponse(response=>response.url().endsWith('/api/invoke')
      && response.request().postDataJSON()?.command==='community.invites'
      && response.request().postDataJSON()?.request?.kind==='create'),
    page.getByRole('button',{name:'Create invite link',exact:true}).click(),
  ]);
  assert.ok(inviteResponse.ok(),`Invite creation failed: ${await inviteResponse.text()}`);
  await page.getByRole('heading',{name:'Create an invite link',exact:true}).waitFor({state:'detached'});
  const invites=await invoke('community.invites',{kind:'list'},communityId);
  const invite=invites.items.find(row=>!row.revoked).invite_uri;
  if(process.env.PULCHRA_ACCEPTANCE_INVITE_ONLY==='1')return;
  const botRequire=createRequire(path.resolve('../morsbot/package.json'));
  bot=await electron.launch({executablePath:botRequire('electron'),args:[path.resolve('../morsbot/desktop/main.mjs')],
    env:{...env,MORSBOT_DESKTOP_DATA_ROOT:botRoot}});
  botPage=await bot.firstWindow();botPage.setDefaultTimeout(30000);
  botPage.on('pageerror',error=>requests.push({at:Date.now(),side:'bot',error:String(error)}));
  await botPage.waitForLoadState('domcontentloaded');
  await botPage.getByRole('button',{name:'Add community',exact:true}).click();
  await botPage.getByLabel('Community invite').fill(invite);
  await botPage.getByRole('button',{name:'Join community',exact:true}).click();
  let pending;const deadline=Date.now()+60000;
  while(!pending) {
    pending=(await invoke('community.joins',{kind:'list'},communityId)).rows.find(row=>row.username.startsWith('bot-'));
    assert.ok(Date.now()<deadline,'Bot join request did not arrive');if(!pending)await delay(250);
  }
  await invoke('community.joins',{kind:'review',host_device:pending.host_device,request_id:pending.request_id,
    identity_id:pending.identity_id,device_id:pending.device_id,approve:true},communityId);
  await botPage.waitForFunction(()=>[...document.querySelectorAll('#community-list .pill')].some(row=>row.textContent==='ONLINE'),null,{timeout:60000});
  await focusOwner();
  for(let index=0;index<3;index++) {
    await page.getByRole('textbox',{name:'New message text',exact:true}).fill('/morsbot ping');
    await page.getByRole('option',{name:/^\/morsbot ping:/}).click();
    const before=await page.locator('user-message').filter({hasText:'Morsbot command processing:'}).count();
    await page.getByRole('button',{name:'Send message',exact:true}).evaluate(button=>{
      window.__pingAcceptanceClickAt=undefined;
      button.addEventListener('click',()=>{window.__pingAcceptanceClickAt=Date.now();},{once:true,capture:true});
    });
    const submittedAt=Date.now(),start=performance.now();
    await page.getByRole('button',{name:'Send message',exact:true}).press('Enter');
    const reply=page.locator('user-message').filter({hasText:'Morsbot command processing:'}).nth(before);
    await reply.waitFor({state:'visible'});
    const visibleAt=Date.now(),visibleMs=performance.now()-start;
    const clickedAt=await page.evaluate(()=>window.__pingAcceptanceClickAt);
    assert.ok(Number.isSafeInteger(clickedAt),'The real Send button click must be observed');
    await reply.getByText(/Total request.*visible:/).waitFor();
    const text=await reply.innerText();
    assert.match(text,/Only you can see this/,'Ping must remain private');
    assert.equal(await page.locator('user-message').filter({hasText:'Morsbot command processing:'}).count(),before+1,
      'The display timing must edit the same private reply');
    samples.push({submittedAt,clickedAt,visibleAt,editedAt:Date.now(),visibleMs,clickToVisibleMs:visibleAt-clickedAt,text});t.diagnostic(JSON.stringify(samples.at(-1)));
    await page.screenshot({path:path.join(report,`ping-${index+1}.png`)});
  }
  for(const sample of samples) {
    const invocation=requests.find(row=>row.action==='invoke' && row.startedAt>=sample.clickedAt && row.startedAt<sample.visibleAt);
    const completed=requests.find(row=>row.invocationID===invocation?.operationID && row.state==='completed');
    assert.ok(completed,'The private response must have an authorized completed status');
    const overlap=requests.filter(row=>row.command==='community.usage' && ['record','record_voice'].includes(row.kind)
      && row.startedAt>=sample.clickedAt && row.startedAt<completed.at);
    assert.equal(overlap.length,0,'Optional analytics must wait for the command result');
  }
  t.diagnostic('No optional analytics writes started while a ping result was pending.');
  const layouts={owner:await storageLayout(path.join(directory,'owner/account')),
    bot:await storageLayout(path.join(botRoot,'account'))};
  await writeFile(path.join(report,'storage-layout.json'),JSON.stringify(layouts,null,2));
  for(const [client,records] of Object.entries(layouts)) {
    const communities=new Map();
    for(const record of records) {
      const scope=/^((?:.*\/)?communities\/[^/]+)\//.exec(record.path)?.[1];
      if(scope) { if(!communities.has(scope))communities.set(scope,[]); communities.get(scope).push(record); }
    }
    assert.ok(communities.size>0,`${client} must have a real community storage scope`);
    for(const [scope,files] of communities) {
      assert.deepEqual(files.filter(file=>!file.namespace).map(file=>file.path),[`${scope}/records-v3.sqlite3`],
        `${client} ${scope} must use one physical database`);
    }
  }

  assert.ok(samples.every(sample=>sample.visibleMs<3000),`Visible ping exceeded 3 seconds: ${samples.map(sample=>Math.round(sample.visibleMs)).join(', ')} ms`);
});
