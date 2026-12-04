import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,cp,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {startAccountHost} from '@pulchra/standard-library';
import {testDirectory,onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {chromium} from 'playwright-core';
import {extractAll} from '@electron/asar';
import {currentBuild} from '../scripts/release-files.mjs';
import {decodeNameStyleCode} from '../src/core/utils/name-style-code.ts';

test('cold community reads persisted peer appearance without waiting for networking',{timeout:180000},async t=>{
  const displayName='༺₱µᥣׁׅ֪₵𝔥яą 𖠀 ϻðяཧ༻';
  const displayNameStyle=await decodeNameStyleCode('pns3:AHoOdW5pZnJha3R1cmNvb2v-__4DAAAABQgCAiU__gE4rf7_V_7__QIDA_lzFiwDELmBLgPZRu9aVT_-AWg6_v8p7AoDA-xImR0DELmBJgOoVfdJ');
  const root=await testDirectory(t,'cold-community-profiles-');
  let frontendRoot=path.resolve('.package-work/ui/browser');
  if(process.env.PULCHRA_TEST_RELEASED_UI){
    const build=await currentBuild(process.cwd());assert.ok(build);
    extractAll(path.join(build.directory,'win-unpacked/resources/app.asar'),path.join(root,'app'));
    frontendRoot=path.join(root,'app/ui');
  }
  await readFile(path.join(frontendRoot,'index.html'));
  let candidate;
  if(process.env.PULCHRA_TEST_HOST){
    const directory=path.join(root,'candidate-host');await mkdir(directory);
    await cp(fileURLToPath(new URL('../bin/media-tools',import.meta.resolve('@pulchra/standard-library'))),
      path.join(directory,'media-tools'),{recursive:true});
    candidate=path.join(directory,'pulchra-host.exe');
    await copyFile(process.env.PULCHRA_TEST_HOST,candidate);
  }
  const service='pulchra-account-acceptance-'+randomUUID();
  const password='Acceptance!7'+randomUUID();
  const step=label=>process.stdout.write(`Cold profile checkpoint: ${label}\n`);
  const hosts=[];
  let bridge,browser,page,releaseRefresh;
  const calls=[];
  onCleanup(t,async attempt=>{
    step('cleanup');
    await attempt(async()=>{
      await mkdir('test-results',{recursive:true});
      await writeFile('test-results/cold-community-profile-calls.json',JSON.stringify(calls,null,2));
      if(page && !t.passed){
        await writeFile('test-results/cold-community-profiles-body.txt',await page.locator('body').innerText());
        await page.screenshot({path:'test-results/cold-community-profiles-failed.png'});
      }
    });
    releaseRefresh?.();
    await attempt(()=>browser?.close());await attempt(()=>bridge?.stop());
    if(bridge){bridge.server.closeAllConnections();if(bridge.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));}
    for(const host of hosts)await attempt(()=>host.stop());
    for(const suffix of ['', '-peer'])await attempt(()=>cleanupCredentials(service+suffix));
  });
  const open=async(name,suffix,listenerPort,binary)=>{
    const host=await startAccountHost({consent:true},{dataRoot:path.join(root,name),credentialService:service+suffix,
      listenerPort,binary,signal:t.signal});
    hosts.push(host);return host;
  };
  const social=async(host,method,path,body=null)=>{
    const result=await host.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),method,path,query:{},body});
    assert.equal(result.status,200,JSON.stringify(result));return result.body;
  };
  const poll=async(read,ready,label)=>{
    for(let i=0;i<100;i++){const value=await read();if(ready(value))return value;await delay(150);}
    assert.fail(label);
  };
  // Seed through the packaged host; only the cold restart uses a candidate binary.
  const owner=await open('ProfileOwner','',58946);
  let peer=await open('ProfileViewer','-peer',58947);
  for(const [host,username] of [[owner,'ProfileOwner'],[peer,'ProfileViewer']])
    await host.request('account.enroll',{username,passphrase:password,enable_mfa:false,enable_windows_hello:false,focus_pin:null});
  const bytes=await readFile('acceptance/fixtures/emoji.png');
  const upload=await social(owner,'POST','/media',{mimeType:'image/png',fileSizeBytes:bytes.length,
    checksumSHA256:createHash('sha256').update(bytes).digest('hex'),spoilered:false,width:1,height:1});
  await social(owner,'PUT',`/media/${upload.mediaID}/content`,{offset:0,data:bytes.toString('base64'),complete:true});
  const saved=await social(owner,'PATCH','/users/me',{displayName,displayNameStyle,profilePicture:{imageMediaID:upload.mediaID,backgroundColor:'#111111'}});
  const account=saved.profile.userID;
  step('avatar saved');
  await owner.request('community.create',{display_name:'Cold profiles acceptance'});
  await owner.request('network.start');
  const session=await owner.connectCommunity();
  const invite=(await session.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'})).items.at(-1);
  await peer.request('setup.inspect',{invite_uri:invite.invite_uri});await peer.request('setup.confirm');
  const pending=(await poll(()=>session.client.community.joins({kind:'list'}),value=>value.rows.length,'Join request')).rows[0];
  await session.client.community.joins({kind:'review',host_device:pending.host_device,request_id:pending.request_id,
    identity_id:pending.identity_id,device_id:pending.device_id,approve:true});
  await poll(()=>peer.request('setup.poll'),value=>value.phase==='complete','Join completion');
  await peer.request('network.start');
  step('viewer joined');
  const joined=await peer.connectCommunity();
  const publisher=await owner.connectCommunity();
  const {channels}=await publisher.client.channel.listCommunity();
  const channelId=channels[0].id;
  await publisher.client.message.send('Cold profile appearance acceptance',{channelId});
  step('message sent');
  await poll(()=>joined.client.message.list({channelId}),value=>value.messages.some(row=>row.body==='Cold profile appearance acceptance'),'Message replication');
  await poll(()=>joined.client.community.realtimeSnapshot(),rows=>rows.some(row=>row.account_profile_id===account),'Signed account link');
  await poll(()=>social(peer,'POST','/users/batch',{userIDs:[account]}),value=>value.items.some(row=>row.displayName===displayName),'Persisted profile');
  const avatar=await peer.request('social.read_media',{media_id:upload.mediaID,offset:0,limit:65536});
  assert.ok(avatar.content_base64);
  step('peer appearance persisted');
  await owner.stop();await peer.stop();
  step('hosts stopped');
  peer=await open('ProfileViewer','-peer',58947,candidate);
  const nativeRequest=peer.request;
  peer.request=async(method,params)=>{
    const row={source:'native-control',command:method,path:params?.path,start:Date.now()};calls.push(row);
    try{return await nativeRequest(method,params);}finally{row.ms=Date.now()-row.start;}
  };
  assert.deepEqual(await peer.request('account.authenticate',{username:'ProfileViewer',passphrase:password,mfa_code:null}),{kind:'authenticated'});
  const binding=await peer.request('core.binding');
  await peer.request('core.handshake',binding);
  await peer.request('core.command',{correlation_id:'correlation_cold-profile-unlock',idempotency_key:'idempotency_cold-profile-unlock',
    command:{kind:'begin_unlock',args:{method:'operating_system'}}});
  await peer.request('community.select',{community_id:joined.communityId});
  step('cold community selected');
  await peer.connectCommunity();
  step('cold community connected');
  bridge=createBridge({origin:null,frontendRoot,launch:async()=>peer,signal:t.signal});
  await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  step('browser launched');
  page=await browser.newPage();page.setDefaultTimeout(15000);
  await page.addInitScript(name=>{
    window.nameFrames=[];
    const frame=()=>{
      if(window.chatAt===undefined && [...document.querySelectorAll('.message-body')].some(el=>el.textContent.includes('Cold profile appearance acceptance')))
        window.chatAt=performance.now();
      const element=[...document.querySelectorAll('.display-name-fill')].find(el=>el.textContent===name);
      if(element && window.nameDataAt===undefined)window.nameDataAt=performance.now();
      if(element && getComputedStyle(element).visibility==='visible'){
        const range=document.createRange();range.selectNodeContents(element);
        const width=range.getBoundingClientRect().width;
        if(window.nameFrames.at(-1)?.width!==width)window.nameFrames.push({ms:performance.now(),width});
        if(window.appearanceAt===undefined && [...document.querySelectorAll('img')].some(image=>image.alt===name+' profile picture' && image.complete && image.naturalWidth>0))
          window.appearanceAt=performance.now();
      }
      requestAnimationFrame(frame);
    };requestAnimationFrame(frame);
  },displayName);
  const requests=new WeakMap();
  page.on('request',request=>{
    if(request.url().includes('/api/social-media/')){
      const row={command:'social.media',start:Date.now()};calls.push(row);requests.set(request,row);
    }
    if(request.url().endsWith('/api/invoke')){
    const payload=request.postDataJSON();
    const row={command:payload?.command,path:payload?.request?.path,kind:payload?.request?.kind,start:Date.now()};
    calls.push(row);requests.set(request,row);
  }});
  page.on('response',async response=>{
    const row=requests.get(response.request());if(!row)return;
    row.ms=Date.now()-row.start;
    if(row.path==='/media/batch'){
      const payload=await response.json().catch(()=>null);
      row.assets=payload?.value?.body?.items?.length;row.errors=payload?.value?.body?.errors;
    }
    if(row.path==='/users/batch'){
      const payload=await response.json().catch(()=>null);
      row.profiles=payload?.value?.body?.items?.map(profile=>({name:profile.displayName,image:profile.profilePicture?.imageMediaID}));
    }
  });
  let refreshAttempts=0;
  const gate=new Promise(resolve=>releaseRefresh=resolve);
  await page.route('**/api/invoke',async route=>{
    const request=route.request().postDataJSON();
    if(request.command==='social.request' && request.request?.method==='GET' && request.request?.path===`/users/${account}`){
      refreshAttempts++;await gate;
    }
    await route.continue().catch(()=>{});
  });
  await page.goto(`http://127.0.0.1:${bridge.server.address().port}/message-boards`);
  const openCommunity=page.getByRole('button',{name:'Open Cold profiles acceptance',exact:true});
  if(await openCommunity.isVisible())await openCommunity.click();
  await page.getByText('Cold profile appearance acceptance',{exact:true}).waitFor();
  step('chat visible');
  await page.evaluate(()=>window.chatAt ??= performance.now());
  calls.push({checkpoint:'chat visible',start:Date.now()});
  await page.waitForFunction(name=>[...document.querySelectorAll('img')]
    .some(image=>image.alt===name+' profile picture' && image.complete && image.naturalWidth>0),displayName,{timeout:10000});
  await page.locator('.display-name-fill').filter({hasText:displayName}).first().waitFor({state:'visible'});
  await page.evaluate(()=>document.fonts.ready);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const timing=await page.evaluate(()=>({chatAt:window.chatAt,nameDataAt:window.nameDataAt,appearanceAt:window.appearanceAt}));
  const appearanceMs=timing.appearanceAt-timing.chatAt;
  const nameFrames=await page.evaluate(()=>window.nameFrames);
  const inlineAvatar=await page.locator('img').evaluateAll((images,name)=>
    images.some(image=>image.alt===name+' profile picture' && image.complete && image.naturalWidth>0 && image.currentSrc.startsWith('data:image/')),displayName);
  await poll(async()=>refreshAttempts,value=>value>0,'Background profile refresh');
  await mkdir('test-results',{recursive:true});
  await page.screenshot({path:'test-results/cold-community-profiles.png'});
  await writeFile('test-results/cold-community-profiles.json',JSON.stringify({appearanceMs,refreshAttempts,inlineAvatar,nameFrames,timing},null,2));
  t.diagnostic(`Persisted name and avatar rendered ${appearanceMs.toFixed(0)}ms after chat, with the owner offline and live refresh held pending.`);
  assert.equal(nameFrames.length,1,`Visible name changed font metrics: ${JSON.stringify(nameFrames)}`);
  assert.ok(appearanceMs<1000,`Cached appearance took ${appearanceMs.toFixed(0)}ms`);
});
