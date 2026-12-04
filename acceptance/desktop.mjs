import {newRequestId} from '@pulchra/standard-library/browser';
import {packagedDesktop} from './packaged-desktop-fixture.mjs';
import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';

test('packaged desktop preserves real accounts, messages and native window controls', {timeout:180000},async t=>{
  const fixture=await packagedDesktop(t,'desktop-',{withServer:true});
  const {directory,executablePath,username,password:passphrase,env}=fixture;
  let desktop,page,releaseSend=()=>{};const errors=[];
  t.after(()=>releaseSend());
  async function openChannelPage(name) {
    const tab=page.getByRole('tab',{name,exact:true});
    if (await tab.isVisible()) await tab.click();
    else {
      await page.getByRole('button',{name:'Open channel views menu',exact:true}).click();
      await page.getByRole('menuitem',{name,exact:true}).click();
    }
  }
  async function launch(args=[]) {
    page=await fixture.launch(args);desktop=fixture.app;
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{
      const operation=/^Pulchra UI error ([\w.:-]+)/.exec(message.text());
      if(operation)t.diagnostic(message.text());
    });
    desktop.process().stderr.on('data',data=>{if(String(data).includes('Error')) console.log('Desktop:',String(data).slice(0,1500));});
    await page.waitForLoadState('domcontentloaded');
  }
  try {
    await launch();
    await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor();
    assert.equal(await page.evaluate(async()=>{try{await WebAssembly.compile(new Uint8Array([0,97,115,109,1,0,0,0]));return true;}catch{return false;}}),true,'QuickJS WebAssembly must be permitted by the packaged CSP');
    const engine=await page.evaluate(()=>new Promise((resolve,reject)=>{
      const worker=new Worker('/bot-embed-sandbox/worker.js');
      const timer=setTimeout(()=>{worker.terminate();reject(new Error('Real embed engine startup timed out'));},5000);
      worker.onerror=()=>{clearTimeout(timer);worker.terminate();reject(new Error('Real embed worker failed'));};
      worker.onmessage=({data})=>{
        if(data.error){clearTimeout(timer);worker.terminate();reject(new Error(JSON.stringify(data)));}
        else if(data.loaded)worker.postMessage({sequence:1,source:'event=>({patches:[],echo:event.type,network:typeof fetch,imports:typeof importScripts,workers:typeof Worker})'});
        else if(data.ready)worker.postMessage({sequence:2,event:JSON.stringify({type:'acceptance',id:null,values:{}})});
        else {clearTimeout(timer);worker.terminate();resolve(JSON.parse(data.result));}
      };
    }));
    assert.deepEqual(engine,{patches:[],echo:'acceptance',network:'undefined',imports:'undefined',workers:'undefined'});
    t.diagnostic('Packaged QuickJS worker executed a real guest roundtrip with no network/import/worker globals.');
    assert.equal(await page.evaluate(()=>typeof window.pulchraDesktop?.window?.close),'function');
    await fixture.enroll();
    assert.equal(await page.getByRole('button',{name:'Open invitation file',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Relay files',exact:true}).count(),0);
    await mkdir('test-results',{recursive:true});
    await page.screenshot({path:'test-results/community-hub.png'});
    const scope=await fixture.community();
    const roleEditorPath='/a/c/'+scope+'/community-management/roles/protected:1';
    await page.evaluate(route=>{history.pushState(null,'',route);window.dispatchEvent(new PopStateEvent('popstate'));},roleEditorPath);
    const chooserOpened = page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'Upload icon',exact:true}).click();
    const chooser = await chooserOpened;
    // Playwright intercepts the OS picker. Reproduce its native focus handoff.
    await desktop.evaluate(async ({BrowserWindow}) => {
      global.rolePickerPrimary = BrowserWindow.getAllWindows()[0];
      global.rolePickerOther = new BrowserWindow({width:300,height:200});
      await global.rolePickerOther.loadURL('about:blank');
      global.rolePickerOther.focus();
    });
    await page.waitForTimeout(300);
    assert.equal(await page.locator('focus-lock-screen').count(),0,'role icon picker must not lock the editor');
    await desktop.evaluate(() => {global.rolePickerOther.close();global.rolePickerPrimary.focus();});
    await chooser.setFiles('acceptance/fixtures/emoji.png');
    await page.getByRole('heading',{name:'Crop role icon',exact:true}).waitFor();
    await page.getByRole('button',{name:'Use picture',exact:true}).click();
    await page.getByAltText('Role icon preview',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Save role',exact:true}).click();
    await page.waitForURL('**/roles');
    // Start the next workflow from a fresh renderer, as the packaged test did
    // before migration. The desktop host retains the saved role and account.
    await page.goto(new URL('/community-hub',page.url()).href);
    const login=page.locator('#login-passphrase');
    await login.or(page.locator('app-community-hub')).first().waitFor();
    if(await login.isVisible()){
      await page.locator('#login-username').fill(username);await login.fill(passphrase);
      await page.locator('.account-form button[type=submit]').click();
    }
    await page.locator('app-community-hub').waitFor();
    await fixture.openBoard();
    t.diagnostic('Upload icon survived native focus handoff, displayed a preview, and saved successfully.');
    // Keep the real native send response pending until Voice Chat is open.
    // This deterministically exercises navigation during optimistic sending.
    const nativeSend=Promise.withResolvers(), sendCompletion=Promise.withResolvers(), sendDelivered=Promise.withResolvers();
    releaseSend=()=>sendCompletion.resolve();
    let heldSend=false;
    const holdSend=async route=>{
      const request=route.request().postDataJSON();
      if(heldSend||request?.text!==body)return route.continue();
      heldSend=true;
      const response=await route.fetch();nativeSend.resolve(response.status());
      await sendCompletion.promise;
      await route.fulfill({response});sendDelivered.resolve();
    };
    await page.route('**/v1/messages',holdSend);
    const body='Persisted through the packaged desktop host';
    await page.getByRole('textbox',{name:'New message text',exact:true}).fill(body);
    await page.getByRole('button',{name:'Send message',exact:true}).click();
    assert.equal(await nativeSend.promise,200,'Host must accept the original send');
    await page.locator('[data-message-id]').filter({hasText:body}).first().waitFor();
    await openChannelPage('Voice Chat');
    releaseSend();await sendDelivered.promise;
    await page.waitForFunction(()=>!document.querySelector('[aria-label="New message text"]')?.textContent);
    assert.equal(new URL(page.url()).searchParams.get('tab'),'vc');
    await page.unroute('**/v1/messages',holdSend);
    await openChannelPage('Channel Messages');
    await page.locator('[data-message-id]').filter({hasText:body}).first().waitFor();
    const policy=await fixture.client.invite.policy(scope);
    await fixture.client.invite.change({requestId:newRequestId(),scopeId:scope,revision:Number(policy.revision),
      change:{kind:'policy',enabled:true,approval:true,automatic:false,maxDuration:null,maxUses:null,
        defaultDuration:null,defaultUses:null,noExpiry:true,unlimited:true}});
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Share community',exact:true}).click();
    await page.getByRole('button',{name:'Create invite link',exact:true}).click();
    await page.getByRole('heading',{name:'Create an invite link',exact:true}).waitFor({state:'detached'});
    await page.getByRole('button',{name:'Community menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Manage community',exact:true}).click();
    await page.waitForURL('**/a/c/*/community-management/invites');
    const invitation=(await fixture.client.invite.catalog({scopeId:scope,after:''})).items.find(item=>item.invite);
    assert.ok(invitation);
    await page.getByRole('button',{name:/^Copy invite /}).first().click();
    await page.getByText('Invite link copied.',{exact:true}).waitFor();
    const copied=await desktop.evaluate(({clipboard})=>clipboard.readText());
    assert.match(copied,/^https:\/\/pulchra\.mors\/join\/#[A-Za-z0-9_-]{21}[AQgw]$/);
    assert.equal(copied,'https://pulchra.mors/join/'+invitation.invite.linkCode,'Clipboard must contain the exact issued invitation');
    assert.equal(await page.evaluate(async()=>{
      try {await navigator.clipboard.readText();return true;} catch {return false;}
    }),false,'Allowing copy must not grant clipboard read access');
    await page.getByRole('link',{name:'Back to channels',exact:true}).click();
    t.diagnostic('The invite management table copied the real invitation to the Windows clipboard.');
    await mkdir('test-results',{recursive:true});await page.screenshot({path:'test-results/desktop.png'});
    await page.getByRole('button',{name:'Close window',exact:true}).click();
    assert.equal(await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),false);
    await fixture.close();desktop=undefined;
    assert.equal((await fixture.client.account.status()).kind,'ready');
    await fixture.client.account.lock();
    await launch();
    await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
    const installedVersion=await desktop.evaluate(({app})=>app.getVersion());
    await page.getByText(`Version ${installedVersion}`,{exact:true}).waitFor({state:'visible'});
    assert.equal((await page.locator('.account-version').innerText()).trim(),`Version ${installedVersion}`,
      'Login must show the installed desktop version');
    t.diagnostic(`Login displays installed version ${installedVersion}.`);
    await page.getByLabel('Username',{exact:true}).fill(username);
    await page.getByLabel('Password',{exact:true}).fill(passphrase);
    await page.getByRole('button',{name:'Login',exact:true}).click();
    await page.waitForURL(url=>url.pathname!=='/login' && url.pathname!=='/');
    await fixture.openBoard();
    await page.locator('[data-message-id]').filter({hasText:body}).first().waitFor();
    t.diagnostic('Packaged executable enrolled, created a community, sent a message, closed, reopened and retained history.');
    const maximized=await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isMaximized());
    await page.getByRole('button',{name:maximized?'Restore window':'Maximize window',exact:true}).click();
    await page.waitForFunction(was=>document.querySelector(`button[aria-label="${was?'Maximize window':'Restore window'}"]`)!==null,maximized);
    assert.equal(await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isMaximized()),!maximized);
    await page.getByRole('button',{name:'Minimize window',exact:true}).click();
    assert.equal(await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isMinimized()),true);
    await desktop.evaluate(async ({BrowserWindow})=>{
      const w=BrowserWindow.getAllWindows()[0];
      const restored=new Promise(resolve=>w.once('restore',resolve));
      w.restore();
      await restored;
      w.show();
      w.focus();
    });
    await page.waitForFunction(()=>document.visibilityState==='visible' && document.hasFocus());
    await page.locator('focus-lock-screen').waitFor({state:'hidden'});
    await page.locator('[data-message-id]:visible').filter({hasText:body}).first().waitFor();
    const profileUri='https://pulchra.mors/a/u/'+username+'?tab=posts';
    const second=spawn(executablePath,['--user-data-dir='+directory,profileUri],{env,windowsHide:true,stdio:'ignore'});
    await new Promise((resolve,reject)=>{second.once('error',reject);second.once('exit',resolve);});
    await page.waitForURL(url=>url.pathname==='/a/u/'+username && url.search==='?tab=posts');
    await page.getByRole('button',{name:'Edit profile and appearance',exact:true}).waitFor();
    t.diagnostic('Hot username profile link opened the account profile and preserved the selected tab.');
    await fixture.client.account.lock();
    await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
    assert.equal(await page.locator('user-message').count(),0);
    t.diagnostic('Native account lock invalidated the renderer and removed private message content.');
    await fixture.close();desktop=undefined;
    await launch([profileUri]);
    await page.getByLabel('Username',{exact:true}).fill(username);await page.getByLabel('Password',{exact:true}).fill(passphrase);
    await page.getByRole('button',{name:'Login',exact:true}).click();
    await page.waitForURL(url=>url.pathname==='/a/u/'+username && url.search==='?tab=posts');
    await page.getByRole('button',{name:'Edit profile and appearance',exact:true}).waitFor();
    t.diagnostic('Cold profile link survived startup and sign-in before delivery.');
    // Exercise the real close control after the cold-link navigation settles.
    // Playwright's app.close() during renderer teardown can leave its IPC
    // streams waiting indefinitely even after the Electron process exits.

    await page.getByRole('button',{name:'Close window',exact:true}).click();
    assert.equal(await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),false);
    await fixture.close();desktop=undefined;
    assert.equal((await fixture.client.account.status()).kind,'ready');
    assert.deepEqual(errors,[]);
    await writeFile('test-results/desktop-acceptance.json',JSON.stringify({executablePath,
      sha256:createHash('sha256').update(await readFile(executablePath)).digest('hex'),completedAt:new Date().toISOString(),
      account:true,restartHistory:true,windowControls:true,quickjsWorker:true,profileLinks:{hot:true,cold:true,behavior:'Username profile opens with selected tab'},
      nativeAccountInvalidation:true,communityHubUnrequestedButtonsAbsent:true,loginVersion:installedVersion,
      inviteClipboardCopy:true,clipboardReadDenied:true,
      manualLimits:['Live calls, popout and the former activity runner require central media integration','Actual biometric consent not exercised','Physical workstation lock/suspend not triggered','OS association delivery tracked separately']},null,2)+'\n');
  } catch(error){
    releaseSend();
    if(page&&!page.isClosed())console.log('Desktop state:',await page.evaluate(()=>({
      path:location.pathname,visible:document.visibilityState,focused:document.hasFocus(),
      shield:!!document.querySelector('focus-lock-screen'),concealed:!!document.querySelector('.session-content[inert]'),
      channelSelected:new URLSearchParams(location.search).has('selectedChannelID'),
      channelButtons:document.querySelectorAll('.channel-button').length,
      emptyBoard:!!document.querySelector('.home-empty-state'),
      rows:document.querySelectorAll('[data-message-id]').length
    })));
    const content=await readFile(path.join(directory,'debug.log'),'utf8').catch(()=>null);
    if(content!==null)await writeFile('test-results/desktop-failure-debug.log',content);
    console.log('Desktop errors:',errors);throw error;
  }
});
