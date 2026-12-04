import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {chromium,_electron as electron} from 'playwright-core';
import {startAccountHost} from '@pulchra/standard-library';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {launchBackground} from './background-fixture.mjs';

test('password login reaches a usable community composer within three seconds',{timeout:180000},async t=>{
  const root=await testDirectory(t,'login-to-message-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const password=`LoginTiming!7${randomUUID()}`;
  const executablePath=process.env.PULCHRA_DESKTOP_EXECUTABLE;
  let host,bridge,browser,page,desktop,background,cycle=-1,start=0;
  const calls=[],samples=[],native=[],notificationCheckpoints=[];
  const timed=async(command,action)=>{
    const at=performance.now(),row={cycle,command,startMs:at-start};
    try{return await action();}finally{native.push({...row,durationMs:performance.now()-at});}
  };
  onCleanup(t,async attempt=>{
    await attempt(async()=>{await mkdir('test-results',{recursive:true});await writeFile('test-results/login-to-message.json',JSON.stringify({samples,calls,native,notificationCheckpoints},null,2));});
    if(!t.passed&&page)await attempt(async()=>writeFile('test-results/login-to-message-body.txt',await page.locator('body').innerText()));
    await attempt(()=>desktop?.close());await attempt(()=>background?.close());
    if(executablePath)await attempt(async()=>writeFile('test-results/login-native.log',await readFile(path.join(root,'background.log'))));
    await attempt(()=>browser?.close());await attempt(()=>bridge?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>host?.stop());await attempt(()=>cleanupCredentials(credentialService));
  });
  const options={dataRoot:path.join(root,'account'),credentialService,listenerPort:58985,signal:t.signal};
  host=await startAccountHost({consent:true},options);
  await host.request('account.enroll',{username:'LoginTiming',passphrase:password,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  await host.request('community.create',{display_name:'Login timing acceptance'});
  await host.stop();host=undefined;
  if(executablePath){
    const env={...process.env,PULCHRA_DESKTOP_DATA_ROOT:options.dataRoot,
      PULCHRA_DESKTOP_CREDENTIAL_SERVICE:credentialService,PULCHRA_DESKTOP_LISTENER_PORT:String(options.listenerPort)};
    delete env.ELECTRON_RUN_AS_NODE;
    background=await launchBackground({executablePath,env});
    desktop=await electron.launch({executablePath,env,timeout:30000});
    page=await desktop.firstWindow();
  }else{
    bridge=createBridge({...options,origin:null,frontendRoot:path.resolve('.package-work/ui/browser'),launch:async(...args)=>{
      const owner=await startAccountHost(...args);
      return {...owner,request:(command,request)=>timed(command,()=>owner.request(command,request)),
        connectCommunity:async id=>{
          const session=await timed(id===undefined?'connect.active':'connect.scoped',()=>owner.connectCommunity(id));
          return {...session,client:{...session.client,message:{...session.client.message,events:async envelope=>{
            const reply=await session.client.message.events(envelope);
            const request=envelope.message.args.value;
            if(request.subscription_id.startsWith('subscription_notifications-')&&reply.message.kind==='event_batch')
              notificationCheckpoints.push(request.after_revision);
            return reply;
          }}}};
        }};
    }});
    await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
    browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage();
  }
  page.setDefaultTimeout(30000);
  const pending=new WeakMap();
  page.on('request',req=>{
    if(new URL(req.url()).pathname!=='/api/invoke')return;
    const value=req.postDataJSON();
    pending.set(req,{cycle,command:value.command,query:value.request?.message?.args?.value?.query?.kind,startMs:performance.now()-start,at:performance.now()});
  });
  page.on('response',res=>{const row=pending.get(res.request());if(row)calls.push({...row,at:undefined,durationMs:performance.now()-row.at,status:res.status()});});
  if(bridge)await page.goto(`http://127.0.0.1:${bridge.server.address().port}/login`);
  for(cycle=0;cycle<2;cycle++){
    await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
    await page.getByLabel('Username',{exact:true}).fill('LoginTiming');
    await page.getByLabel('Password',{exact:true}).fill(password);
    await page.evaluate(()=>{
      window.loginClick=0;
      document.addEventListener('click',event=>{
        if(event.target.closest('button')?.textContent.trim()==='Login')window.loginClick=Date.now();
      },{capture:true,once:true});
    });
    start=performance.now();
    await page.getByRole('button',{name:'Login',exact:true}).click();
    const clickedAt=await page.evaluate(()=>window.loginClick);
    assert(clickedAt>0);
    await page.waitForFunction(()=>{
      const editor=document.querySelector('[aria-label="New message text"]');
      return editor?.isContentEditable&&editor.getClientRects().length&&!editor.closest('[inert], [aria-hidden="true"]');
    });
    const readyMs=Date.now()-clickedAt;
    const body=`Login timing ${cycle} ${randomUUID()}`;
    await page.getByRole('textbox',{name:'New message text',exact:true}).fill(body);
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    const sentMs=Date.now()-clickedAt;
    await page.waitForFunction(()=>document.querySelector('[aria-label="New message text"]')?.textContent==='');
    await page.locator('.message-text').filter({hasText:body}).waitFor();
    const authenticationMs=calls.find(row=>row.cycle===cycle&&row.command==='account.authenticate')?.durationMs;
    samples.push({cycle,kind:cycle===0?'reopened-host':'repeat-login',runtime:executablePath?'desktop':'browser',authenticationMs,
      readyMs,sentMs,savedMs:Date.now()-clickedAt});
    t.diagnostic(JSON.stringify(samples.at(-1)));
    if(cycle<1){
      await page.getByRole('button',{name:'Open account menu',exact:true}).click();
      const locked=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/invoke'
        && response.request().postDataJSON()?.command==='account.lock');
      await page.getByRole('button',{name:'Log out',exact:true}).click();
      await locked;
      await page.waitForURL(url=>url.pathname==='/'||url.pathname==='/login');
      await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
      await page.reload();
    }
  }
  assert(samples.every(sample=>sample.sentMs<3000),'Login to sending a message exceeded three seconds');
  if(bridge)assert(notificationCheckpoints.length>0&&notificationCheckpoints.every(revision=>BigInt(revision)>0n),
    'Background notifications must subscribe successfully without replaying history from zero');
});
