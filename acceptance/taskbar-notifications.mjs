import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {cp,mkdir,writeFile} from 'node:fs/promises';
import {_electron as electron} from 'playwright-core';
import electronPath from 'electron';
import {extractAll} from '@electron/asar';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {launchBackground} from './background-fixture.mjs';
import {currentBuild} from '../scripts/release-files.mjs';

test('taskbar dot follows real unread notifications while minimized, clears on read and account lock', {timeout:90000}, async t=>{
  const directory=await testDirectory(t,'taskbar-notifications-');
  const service='pulchra-account-acceptance-'+randomUUID();
  const build=process.env.PULCHRA_DESKTOP_EXECUTABLE ? null : await currentBuild(process.cwd());
  const executablePath=process.env.PULCHRA_DESKTOP_EXECUTABLE ? path.resolve(process.env.PULCHRA_DESKTOP_EXECUTABLE) : electronPath;
  const args=[];
  if(build) {
    // This change is in the desktop/bridge only; exercise current production
    // sources with the existing verified UI, without an unnecessary UI rebuild.
    const appRoot=path.join(directory,'app');
    extractAll(path.join(build.directory,'win-unpacked/resources/app.asar'),appRoot);
    for(const name of ['desktop','bridge'])await cp(name,path.join(appRoot,name),{recursive:true});
    await cp('node_modules/@pulchra/standard-library',path.join(appRoot,'node_modules/@pulchra/standard-library'),{recursive:true});
    args.push(appRoot);
  }
  const env={...process.env,PULCHRA_DESKTOP_DATA_ROOT:path.join(directory,'account'),PULCHRA_DESKTOP_CREDENTIAL_SERVICE:service,PULCHRA_DESKTOP_LISTENER_PORT:'58834'};
  delete env.ELECTRON_RUN_AS_NODE;
  let background,desktop,peer,page;
  onCleanup(t,async attempt=>{
    await attempt(async()=>{if(page&&!page.isClosed()){await mkdir('test-results',{recursive:true});await writeFile('test-results/taskbar-page.txt',page.url()+'\n'+await page.locator('body').innerText());}});
    await attempt(async()=>{await mkdir('test-results',{recursive:true});await cp(path.join(directory,'background.log'),'test-results/taskbar-background.log').catch(error=>{if(error.code!=='ENOENT')throw error;});});
    await attempt(()=>desktop?.close());await attempt(()=>background?.close());await attempt(()=>peer?.stop());
    await attempt(()=>cleanupCredentials(service));await attempt(()=>cleanupCredentials(service+'-peer'));
  });
  background=await launchBackground({executablePath,args,env});
  desktop=await electron.launch({executablePath,args,env,timeout:30000});
  page=await desktop.firstWindow();page.setDefaultTimeout(10000);
  // Observe the real native call without replacing its behavior.
  await desktop.evaluate(({BrowserWindow})=>{
    globalThis.badgeCalls=[];
    const win=BrowserWindow.getAllWindows()[0],set=win.setOverlayIcon.bind(win);
    win.setOverlayIcon=(image,description)=>{globalThis.badgeCalls.push({dot:!!image&&!image.isEmpty(),description});return set(image,description);};
  });
  await page.getByRole('heading',{name:'Create your account',exact:true}).waitFor();
  const passphrase='Acceptance!7'+randomBytes(24).toString('hex');
  await page.getByLabel('Username',{exact:true}).fill('TaskbarRecipient');
  await page.getByLabel('Password',{exact:true}).fill(passphrase);
  await page.getByLabel('Repeat password',{exact:true}).fill(passphrase);
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('button',{name:'Create Account',exact:true}).click();
  await page.getByRole('heading',{name:'My Communities',exact:true}).waitFor();
  await page.goto(new URL('/my-feed',page.url()).href);
  const invoke=(command,request={})=>page.evaluate(async({command,request})=>{
    const response=await fetch('/api/invoke',{method:'POST',headers:{'Content-Type':'application/json','X-Pulchra-UI':'1'},body:JSON.stringify({command,request})});
    if(!response.ok)throw new Error('Bridge request failed: '+response.status);
    return (await response.json()).value;
  },{command,request});
  const social=async(method,route,body=null)=>{
    const result=await invoke('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method,path:route,query:{},body});
    assert.equal(result.status,200);return result.body;
  };
  const {link}=await social('GET','/users/me/link');
  peer=await startAccountHost({consent:true},{dataRoot:path.join(directory,'peer'),credentialService:service+'-peer',listenerPort:58835,signal:t.signal});
  await peer.request('account.enroll',{username:'TaskbarFollower',passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  const peerSocial=async(method,route,body=null)=>{
    const result=await peer.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method,path:route,query:{},body});
    assert.equal(result.status,200);return result.body;
  };
  const {profile}=await peerSocial('POST','/users/connect',{link});
  const badge=async(expected)=>{
    for(let n=0;n<100;n++) {
      const last=await desktop.evaluate(()=>globalThis.badgeCalls.at(-1));
      if(last?.dot===expected)return;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.fail('Expected taskbar dot='+expected+'; native calls: '+JSON.stringify(await desktop.evaluate(()=>globalThis.badgeCalls)));
  };
  await peerSocial('POST',`/users/${profile.userID}/follow`);
  assert.ok((await social('GET','/users/me/notifications')).items.some(row=>!row.read),'Real recipient inbox contains an unread notification');
  await badge(true);
  await desktop.evaluate(({BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0];win.restore();win.show();win.focus();});
  await page.goto(new URL('/notifications',page.url()).href);
  await page.getByRole('heading',{name:'Notifications',exact:true}).waitFor();
  await badge(true); // Opening the inbox does not mark its items read.
  await page.getByRole('button',{name:'Mark all as read',exact:true}).click();
  await page.getByRole('link',{name:'View unread notifications',exact:true}).waitFor({state:'hidden'});
  await badge(false);
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].minimize());
  await peerSocial('DELETE',`/users/${profile.userID}/follow`);
  await peerSocial('POST',`/users/${profile.userID}/follow`);
  await badge(true);
  // Capture the actual Windows taskbar for visual verification of the native overlay.
  const capture=await desktop.evaluate(async({desktopCapturer,screen})=>{
    const display=screen.getPrimaryDisplay(),scale=display.scaleFactor;
    const width=Math.round(display.size.width*scale),height=Math.round(display.size.height*scale);
    const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width,height}});
    const source=sources.find(source=>source.display_id===String(display.id))??sources[0];
    const size=source.thumbnail.getSize();
    return source.thumbnail.crop({x:0,y:Math.max(0,size.height-100),width:size.width,height:Math.min(100,size.height)}).toPNG().toString('base64');
  });
  await mkdir('test-results',{recursive:true});await writeFile('test-results/taskbar-unread.png',Buffer.from(capture,'base64'));
  await invoke('account.lock');
  await badge(false);
  t.diagnostic('Real follow notifications set the native taskbar overlay; reading clears it, minimized arrivals restore it, and account lock clears it.');
});
