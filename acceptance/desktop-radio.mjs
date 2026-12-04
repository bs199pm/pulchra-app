import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import path from 'node:path';
import {newRequestId,centralInviteUri} from '@pulchra/standard-library';
import {startCentralHost} from '@pulchra/standard-library/central/node';
import {packagedDesktop} from './packaged-desktop-fixture.mjs';
import {onCleanup} from './test-workspace.mjs';
import {startBotHost,connectBotAccount} from '../../morsbot/desktop/central-account.mjs';
import {requestBotAdmission,checkBotAdmission} from '../../morsbot/desktop/central-invitation.mjs';
import {removeFixtureAccount} from '../../morsbot/test/central-fixture-cleanup.mjs';
import {createRadioPlayer} from '../../morsbot/modules/music/runtime.mjs';
import {chromium as radioChromium} from '../../morsbot/node_modules/playwright-core/index.mjs';
import {registerHooks} from 'node:module';

// Exercise the pending SDK fix through Morsbot's production Radio adapter.
if(process.env.PULCHRA_RADIO_CHECK==='recovery')registerHooks({resolve(specifier,context,next){
  if(specifier==='@pulchra/standard-library/call-membership')return {url:new URL('../../pulchra-standard-library/src/call-membership.mjs',import.meta.url).href,shortCircuit:true};
  return next(specifier,context);
}});

test('packaged call shows Morsbot radio, sidebar activity and elapsed time without an unavailable banner',{timeout:180000},async t=>{
  const eventLoopGaps=[];
  let lastTick=Date.now();
  const loopTimer=setInterval(()=>{const now=Date.now();if(now-lastTick>100)eventLoopGaps.push({at:now,ms:now-lastTick});lastTick=now;},25);
  t.after(()=>clearInterval(loopTimer));
  const diagnosticHost=process.env.PULCHRA_RADIO_DIAGNOSTIC_HOST;
  const hostArtifact=diagnosticHost?{path:diagnosticHost,sha256:createHash('sha256').update(await readFile(diagnosticHost)).digest('hex')}:undefined;
  const diagnosticServer=process.env.PULCHRA_RADIO_DIAGNOSTIC_SERVER;
  const serverArtifact=diagnosticServer?{path:diagnosticServer,sha256:createHash('sha256').update(await readFile(diagnosticServer)).digest('hex')}:undefined;
  const fixture=await packagedDesktop(t,'desktop-radio-',{withServer:true,enableMedia:true,hostArtifact,serverArtifact});
  const page=await fixture.launch();
  const mediaWorkers=[];
  page.on('worker',worker=>{
    mediaWorkers.push(worker);
    void worker.evaluate(()=>{
      self.radioFrameTimings=[];
      const request=self.fetch;
      self.fetch=async(...args)=>{
        const start=Date.now(),response=await request(...args);
        if(String(args[0]).includes('/frames'))self.radioFrameTimings.push({start,ms:Date.now()-start});
        return response;
      };
    }).catch(()=>{});
  });
  await fixture.app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(window=>{
    window.webContents.setAudioMuted(true);
    window.webContents.setBackgroundThrottling(false);
  }));
  await page.addInitScript(()=>{
    window.radioCues=[];
    const playMedia=HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play=function(...args){
      const cue=this.src.match(/\/(vc-join|vc-leave)\.wav$/)?.[1];
      if(!cue)return playMedia.apply(this,args);
      const record={cue,ended:false};window.radioCues.push(record);
      this.addEventListener('ended',()=>{record.ended=true;},{once:true});
      const playing=playMedia.apply(this,args);
      playing.catch(error=>{record.error=error.message;});return playing;
    };
    window.radioEncoded=[];
    const receiveStreams=RTCRtpReceiver.prototype.createEncodedStreams;
    RTCRtpReceiver.prototype.createEncodedStreams=function(){
      const streams=receiveStreams.call(this),track=this.track;
      return {...streams,readable:streams.readable.pipeThrough(new TransformStream({transform(frame,writer){
        if(track.kind==='audio')window.radioEncoded.push({at:Date.now(),timestamp:frame.timestamp,track:track.id});
        writer.enqueue(frame);
      }}))};
    };
    window.radioFrameTimings=[];window.radioLongTasks=[];
    new PerformanceObserver(list=>{for(const entry of list.getEntries())window.radioLongTasks.push({start:performance.timeOrigin+entry.startTime,ms:entry.duration});}).observe({type:'longtask',buffered:true});
    const fetchFrame=window.fetch;
    window.fetch=async(...args)=>{
      const start=Date.now();
      const result=await fetchFrame(...args);
      if(String(args[0]).includes('/frames'))window.radioFrameTimings.push({start,ms:Date.now()-start});
      return result;
    };
    const Native=RTCPeerConnection;
    window.radioConnections=[];
    window.RTCPeerConnection=class extends Native {
      constructor(...args){super(...args);this.activityChannels=[];window.radioConnections.push(this);}
      createDataChannel(...args){const channel=super.createDataChannel(...args);this.activityChannels.push(channel);return channel;}
    };
  });
  await page.reload();

  page.on('console',message=>{if(message.type()==='error')t.diagnostic(message.text());});
  page.on('pageerror',error=>t.diagnostic(error.stack??error.message));
  await fixture.enroll();
  // Measure continuous playback, not the intentional account lock on blur.
  await fixture.client.account.setLockOnBlur({enabled:false,passphrase:fixture.password,code:null});
  await page.reload();
  await page.locator('app-community-hub').waitFor();
  const community=await fixture.community();
  await fixture.openBoard();
  const owner=fixture.client;
  const channel=(await owner.channel.list({parentScopeId:community})).channels.find(row=>row.name==='general').scopeId;
  const config=JSON.parse(await readFile(path.join(fixture.directory,'account/host.json'),'utf8'));
  const botConfig=path.join(fixture.directory,'bot.json');
  await writeFile(botConfig,JSON.stringify({...config,bind:'127.0.0.1:0',data_dir:path.join(fixture.directory,'bot-vault')}));
  const binary=diagnosticHost??path.join(path.dirname(fixture.executablePath),'resources/host/pulchra-host-v2.exe');
  const bot=diagnosticHost?await startCentralHost({binary,config:botConfig,sha256:hostArtifact.sha256}):await startBotHost({binary,config:botConfig});
  const membership=[];
  for(const method of ['control','roster','open','publish']){
    const operation=bot.client.media[method];
    bot.client.media[method]=async(...args)=>{
      const row={method,at:Date.now(),action:args[0]?.action,generation:args[0]?.generation};membership.push(row);
      try{
        const value=await operation(...args);row.finished=Date.now();row.result={generation:value.generation,expiresAt:value.expiresAt,state:value.state,
          participants:value.participants?.map(p=>({device:p.deviceId.slice(-8),expiresAt:p.expiresAt})),publisher:value.publisherDevice?.slice(-8)};
        if(method!=='roster')console.log('Radio membership '+JSON.stringify(row));
        return value;
      }catch(error){row.finished=Date.now();row.error={status:error.status,message:error.message};console.log('Radio membership failure '+JSON.stringify(membership.slice(-6)));throw error;}
    };
  }
  t.after(()=>writeFile('test-results/radio-membership.json',JSON.stringify(membership,null,2)));
  const sealTimings=[],sealSpans=[];
  let injectStall=false,injectedStallAt;
  const frame=bot.client.media.frame;
  bot.client.media.frame=async(...args)=>{
    const start=performance.now(),at=Date.now();
    if(injectStall&&args[1]?.kind==='opus'){
      injectStall=false;injectedStallAt=at;
      await new Promise(resolve=>setTimeout(resolve,320));
    }
    try{return await frame(...args);}finally{if(args[1]?.kind==='opus'){const ms=performance.now()-start;sealTimings.push(ms);if(ms>30)sealSpans.push({at,ms});}}
  };
  onCleanup(t,attempt=>attempt(()=>bot.stop()));
  const credentials={username:'radiobot',passphrase:'Radio!9'+randomBytes(24).toString('hex')};
  await connectBotAccount(bot.client,credentials);
  onCleanup(t,attempt=>attempt(()=>removeFixtureAccount(bot.client,credentials)));
  await bot.client.identity.publish({username:'radiobot',displayName:'Morsbot',listed:true});
  const change=async change=>{
    try{await owner.message.sync(community);}catch(error){
      console.log('Radio setup owner state',JSON.stringify({account:await owner.account.status(),session:await owner.account.session()}));
      throw error;
    }
    return owner.invite.change({scopeId:community,requestId:newRequestId(),revision:Number((await owner.community.ownership(community)).revision),change});
  };
  await change({kind:'policy',enabled:true,approval:true,automatic:true,maxDuration:3600,maxUses:5,defaultDuration:1800,defaultUses:1,noExpiry:false,unlimited:false});
  const {invite}=await change({kind:'create',duration:1800,maxUses:1,automatic:true});
  const request=await requestBotAdmission(bot.client,centralInviteUri(invite),newRequestId());
  const review=(await owner.invite.pending({scopeId:community,after:0})).requests[0];
  await change({kind:'decide',identityId:review.identityId,deviceId:review.deviceId,operationId:review.operationId,approve:true,botPermissions:review.botPermissions});
  for(let i=0;;i++){
    if(await checkBotAdmission(bot.client,request,review.identityId,t.signal)==='active')break;
    assert.ok(i<60,'Bot admission must complete');await new Promise(resolve=>setTimeout(resolve,250));
  }
  const roleId='role_'+'c'.repeat(51)+'a';
  const revision=async()=>{await owner.message.sync(community);return Number((await owner.community.ownership(community)).revision);};
  await owner.roles.change({scopeId:community,requestId:newRequestId(),revision:await revision(),change:{kind:'put',roleId,roleRevision:0,position:30,permissions:65,name:'Radio listener'}});
  await owner.roles.change({scopeId:community,requestId:newRequestId(),revision:await revision(),change:{kind:'assign',roleId,roleRevision:1,identityId:review.identityId}});
  const identity=await owner.server.session();
  const grant=newRequestId();
  const prekey=await bot.client.prekey.publish({scopeId:channel,requestId:grant,senderIdentity:identity.identityId,senderDevice:identity.deviceId});
  await owner.channel.grant({requestId:newRequestId(),scopeId:channel,recipientIdentity:review.identityId,recipientDevice:review.deviceId,prekeyId:prekey.prekeyId});
  await bot.client.channel.join({scopeId:channel,prekeyRequestId:grant});
  await bot.client.signals.publish({scopeId:channel,kind:'call',active:true,callMedia:{microphoneEnabled:true,cameraEnabled:false,screenSharing:false}});
  await bot.client.signals.publish({scopeId:channel,kind:'call',active:false});
  const radio=await createRadioPlayer();
  let sourcePage;
  const launch=radioChromium.launch.bind(radioChromium);
  radioChromium.launch=async(...args)=>{
    const browser=await launch(...args),newPage=browser.newPage.bind(browser);
    browser.newPage=async(...args)=>{
      const page=await newPage(...args);sourcePage=page;
      await page.addInitScript(()=>{
        window.radioEncoded=[];window.radioLongTasks=[];
        new PerformanceObserver(list=>{for(const entry of list.getEntries())window.radioLongTasks.push({start:performance.timeOrigin+entry.startTime,ms:entry.duration});}).observe({type:'longtask',buffered:true});
        const sendStreams=RTCRtpSender.prototype.createEncodedStreams;
        RTCRtpSender.prototype.createEncodedStreams=function(){
          const streams=sendStreams.call(this);
          return {...streams,readable:streams.readable.pipeThrough(new TransformStream({transform(frame,writer){
            window.radioEncoded.push({at:Date.now(),timestamp:frame.timestamp});writer.enqueue(frame);
          }}))};
        };
      });
      return page;
    };return browser;
  };
  t.after(()=>{radioChromium.launch=launch;});
  onCleanup(t,attempt=>attempt(()=>radio.close()));
  let unavailableUntil=0,failedReads=0,leaves=0;
  const musicHost=process.env.PULCHRA_RADIO_CHECK==='recovery'?{...bot.client,media:{...bot.client.media,
    async roster(...args){if(Date.now()<unavailableUntil){failedReads++;throw Object.assign(Error('Injected temporary host unavailability'),{status:503});}return bot.client.media.roster(...args);},
    async control(input){if(input.action==='leave')leaves++;return bot.client.media.control(input);}
  }}:bot.client;
  const musicSession=await radio.join({communityId:community,musicChannel:()=>({host:musicHost,scopeId:channel})},channel);
  const initialSharedCall=await owner.media.active(channel);
  await fixture.app.evaluate(({BrowserWindow})=>{const window=BrowserWindow.getAllWindows()[0];window.show();window.focus();});
  await page.getByRole('tab',{name:'Voice Chat',exact:true}).click();
  const joinAt=Date.now();
  await page.getByRole('button',{name:/Join.*call/i}).click();
  // Electron owns these frame identities even when Playwright loses the
  // execution context during the sandbox runner's document replacement.
  const renderer=(code,activity=false)=>fixture.app.evaluate(async({BrowserWindow},{code,activity})=>{
    const main=BrowserWindow.getAllWindows()[0].webContents.mainFrame;
    const frame=activity?main.framesInSubtree.find(frame=>frame!==main&&frame.url.includes('/call-activity/')):main;
    return frame?await frame.executeJavaScript(code,true):null;
  },{code,activity});
  const until=async(code,timeout=20000,activity=true)=>{
    const deadline=Date.now()+timeout;
    while(Date.now()<deadline){const value=await renderer(code,activity);if(value)return value;await new Promise(resolve=>setTimeout(resolve,100));}
    console.log('Timed out desktop state',await renderer(`({path:location.href,buttons:Array.from(document.querySelectorAll('button')).filter(b=>/call/i.test(b.textContent+' '+b.getAttribute('aria-label'))).map(b=>({label:b.getAttribute('aria-label'),text:b.textContent,disabled:b.disabled})),text:document.body.innerText.slice(-1500)})`));
    throw Error('Activity condition timed out: '+code);
  };
  const navigate=(link,content)=>renderer(`new Promise((resolve,reject)=>{
    const started=performance.now();
    const timer=setTimeout(()=>{observer.disconnect();reject(Error('Navigation timed out'));},5000);
    const observer=new MutationObserver(()=>{
      if(document.querySelector(${JSON.stringify(content)})){
        clearTimeout(timer);observer.disconnect();resolve(performance.now()-started);
      }
    });
    observer.observe(document.body,{subtree:true,childList:true});
    document.querySelector(${JSON.stringify(link)}).click();
  })`,true);
  if(process.env.PULCHRA_RADIO_CHECK==='recovery'){
    await until(`!!document.querySelector('audio.call-peer-audio')?.srcObject`,20000,false);
    const originalPage=sourcePage;
    unavailableUntil=Date.now()+8000;
    await new Promise(resolve=>setTimeout(resolve,11000));
    assert.ok(failedReads>=4,'Fault exceeds the old one-second retry window');
    assert.equal(musicSession.closed,false);assert.equal(leaves,0);
    assert.equal(sourcePage,originalPage);assert.equal(sourcePage.isClosed(),false);
    assert.equal((await owner.media.active(channel)).callId,initialSharedCall.callId);
    await until(`document.querySelectorAll('channel-list .voice-participant').length===2`,20000,false);
    const frames=await sourcePage.evaluate(()=>window.radioEncoded.length);
    await new Promise(resolve=>setTimeout(resolve,1000));
    assert.ok(await sourcePage.evaluate(()=>window.radioEncoded.length)>frames,'Radio continues encoding audio after recovery');
    await radio.close();assert.equal(leaves,1);return;
  }
  if(process.env.PULCHRA_RADIO_CHECK==='sidebar'){
    await until(`document.querySelectorAll('channel-list .voice-participant').length===2 && !!document.querySelector('channel-list .voice-duration')`,20000,false);
    const before=await renderer('location.href');
    const click=async selector=>{
      const point=await renderer(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      await page.mouse.click(point.x,point.y);
    };
    await click('channel-list .voice-dropline');
    await until(`document.querySelector('channel-list .voice-tree').hidden`,5000,false);
    assert.equal(await renderer(`document.querySelector('channel-list .voice-info').getAttribute('aria-expanded')`),'false');
    await click('channel-list .voice-duration');
    await until(`!document.querySelector('channel-list .voice-tree').hidden`,5000,false);
    await click('channel-list .voice-seat-count');
    await until(`document.querySelector('channel-list .voice-tree').hidden`,5000,false);
    await page.keyboard.press('Enter');
    await until(`!document.querySelector('channel-list .voice-tree').hidden`,5000,false);
    await page.keyboard.press('Space');
    await until(`document.querySelector('channel-list .voice-tree').hidden`,5000,false);
    await page.keyboard.press('Space');
    await until(`!document.querySelector('channel-list .voice-tree').hidden`,5000,false);
    assert.equal(await renderer('location.href'),before,'Toggling participants must not navigate or change the call');
    const alignment=await renderer(`(()=>{
      const row=document.querySelector('channel-list .voice-participant');
      const icon=row.closest('li[hlmsidebarmenuitem]')?.querySelector('channel-name ng-icon') ?? document.querySelector('channel-list channel-name ng-icon');
      const r=row.getBoundingClientRect(),i=icon.getBoundingClientRect(),line=getComputedStyle(row,'::before');
      return {line:r.x+parseFloat(line.left)+.5,icon:i.x+i.width/2};
    })()`);
    assert.ok(Math.abs(alignment.line-alignment.icon)<=1,JSON.stringify(alignment));
    await renderer('document.activeElement?.blur()');
    await page.mouse.move(400,100);
    await page.locator('channel-list').screenshot({path:'test-results/voice-droplines.png'});
    console.log('Dropline, timer, count, Enter and Space toggle the real VC list without navigation.');
    return;
  }
    if(process.env.PULCHRA_RADIO_CHECK==='shared-state'){
      await until("!!document.querySelector('button[aria-label=\"Leave call\"]')",20000,false);
      const current=await owner.media.active(channel);
      assert.equal(current.callId,initialSharedCall.callId);
      assert.equal(current.startedAtUnixMs,initialSharedCall.startedAtUnixMs);
      const checkClock=async()=>{
        const text=await renderer(`document.querySelector('channel-list .voice-duration')?.textContent`);
        const elapsed=text?.trim().split(':').reduce((total,part)=>total*60+Number(part),0);
        assert.ok(Number.isFinite(elapsed)&&Math.abs(elapsed-Math.floor((Date.now()-Number(current.startedAtUnixMs))/1000))<=5,`Shared clock mismatch: ${text}`);
      };
      await renderer(`document.querySelector('button[aria-label="Leave call"]').click()`);
      await until("!document.querySelector('button[aria-label=\"Leave call\"]')",20000,false);
      await until("!!document.querySelector('channel-list img[alt=\"Pulchra Radio\"]') && !!document.querySelector('channel-list .voice-duration')",12000,false);
      assert.ok(Number(current.startedAtUnixMs)>0,'Active call exposes its shared start time');
      await checkClock();
      assert.equal((await owner.media.active(channel)).startedAtUnixMs,current.startedAtUnixMs);
      console.log('Shared state survived local leave',current);
      await page.reload();
      await until("!!document.querySelector('channel-list img[alt=\"Pulchra Radio\"]') && !!document.querySelector('channel-list .voice-duration')",20000,false);
      await checkClock();
      console.log('Shared state survived desktop reload outside call');
      await until(`Array.from(document.querySelectorAll('button')).some(button=>/Join.*call/i.test(button.textContent)&&!button.disabled)`,20000,false);
      await renderer(`Array.from(document.querySelectorAll('button')).find(button=>/Join.*call/i.test(button.textContent)&&!button.disabled).click()`);
      await until("!!document.querySelector('button[aria-label=\"Leave call\"]')",20000,false);
      assert.equal((await owner.media.active(channel)).startedAtUnixMs,current.startedAtUnixMs,'Rejoining preserves the shared call start');
      await checkClock();
      await renderer(`document.querySelector('button[aria-label="Leave call"]').click()`);
      await until("!document.querySelector('button[aria-label=\"Leave call\"]')",20000,false);
      await radio.close();
      await until("!document.querySelector('channel-list .voice-duration') && !document.querySelector('channel-list img[alt=\"Pulchra Radio\"]')",20000,false);
      console.log('Shared Radio activity and call duration survived local leave/rejoin and cleared when the call ended.');
      return;
    }
  const uiReady=(async()=>{
    await until('document.readyState!=="loading"');
    const activityMs=Date.now()-joinAt;
    await until(`(()=>{const name=document.querySelector('.song-name');return name&&name.getClientRects().length&&!name.textContent.includes('Loading song')})()`);
    const controlsMs=Date.now()-joinAt;
    await until(`(()=>{const image=document.querySelector('.album-art');return image?.src.startsWith('blob:')&&image.complete&&image.naturalWidth>0})()`);
    const artworkMs=Date.now()-joinAt;
    const navigationMs=await navigate('.artist-name','.artist-albums a');
    return {activityMs,controlsMs,artworkMs,controlsAfterActivityMs:controlsMs-activityMs,artworkAfterActivityMs:artworkMs-activityMs,navigationMs};
  })().catch(error=>({error:error.message,elapsedMs:Date.now()-joinAt}));
  {
    const ui=await uiReady;
    assert.equal(ui.error,undefined,JSON.stringify(ui));
    const sidebar=await renderer(`({icon:!!document.querySelector('channel-list img[alt="Pulchra Radio"]'),timer:document.querySelector('channel-list .voice-duration')?.textContent,banner:document.body.innerText.includes('This feature is unavailable in this version of Pulchra.')})`);
    assert.ok(sidebar.icon,'Sidebar must show the Radio activity icon');
    assert.ok(sidebar.timer,'Sidebar must show call duration');
    assert.equal(sidebar.banner,false,'Joining the call must not show an unavailable banner');
    if(process.env.PULCHRA_RADIO_CHECK==='sounds'){
      const cues=()=>renderer('window.radioCues');
      assert.deepEqual(await cues(),[],'Existing Radio membership is the initial baseline, not a new join');
      await radio.close();
      await until("window.radioCues.some(c=>c.cue==='vc-leave'&&c.ended)",20000,false);
      await radio.join({communityId:community,musicChannel:()=>({host:bot.client,scopeId:channel})},channel);
      await until("window.radioCues.some(c=>c.cue==='vc-join'&&c.ended)",20000,false);
      await new Promise(resolve=>setTimeout(resolve,8000));
      assert.deepEqual((await cues()).map(c=>c.cue),['vc-leave','vc-join'],'Roster refreshes must not replay joins');
      await radio.close();
      await until("window.radioCues.filter(c=>c.cue==='vc-leave'&&c.ended).length===2",20000,false);
      const played=await cues();
      assert.deepEqual(played.map(c=>c.cue),['vc-leave','vc-join','vc-leave']);
      assert.ok(played.every(c=>c.ended&&!c.error),'Every cue must play successfully, not merely be requested');
      console.log('Radio leave, rejoin and leave played the expected WAV cues exactly once each.');
      return;
    }
    if(process.env.PULCHRA_RADIO_CHECK==='overlays'){
    // Activity iframe clicks must dismiss both app popovers and CDK menus.
    await renderer("window.radioPointerEvents=[];for(const type of ['pointerdown','click'])document.addEventListener(type,e=>window.radioPointerEvents.push({type,target:e.target.tagName}),true)",true);
    const clickAt=(x,y)=>page.mouse.click(x,y);
    const clickActivity=async()=>{
      const point=await renderer(`(()=>{
        const frame=document.querySelector('call-activity-panel iframe'),r=frame.getBoundingClientRect();
        for(const fy of [.75,.5,.25])for(const fx of [.85,.5,.15]){
          const x=r.x+r.width*fx,y=r.y+r.height*fy;
          if(document.elementFromPoint(x,y)===frame)return {x,y};
        }
        return {error:'No unobscured activity point',rect:{x:r.x,y:r.y,width:r.width,height:r.height}};
      })()`);
      assert.equal(point.error,undefined,JSON.stringify(point));
      await clickAt(point.x,point.y);
    };
    for(const label of ['Open emoji picker','Open soundboard','Audio devices','Camera devices','Screen sharing options','Participant controls']){
      const selector=label==='Participant controls'?'.call-tile--activity button[aria-label^="Manage "]':`button[aria-label=${JSON.stringify(label)}]`;
      await renderer(`document.querySelector(${JSON.stringify(selector)}).click()`);
      await until(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-expanded')==='true'`,5000,false);
      const clicks=await renderer("window.radioPointerEvents.filter(e=>e.type==='click').length",true);
      await clickActivity();
      await until(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-expanded')!=='true'`,5000,false);
      await until(`window.radioPointerEvents.filter(e=>e.type==='click').length>${clicks}`,2000,true).catch(async error=>{console.log('Activity click receipt '+label,await renderer('window.radioPointerEvents',true));throw error;});
      console.log('Activity click dismissed '+label);
    }
    console.log('Activity clicks dismissed emoji, soundboard, device and participant menus.');
    return;
    }
    const audioSnapshot=()=>renderer(`(async()=>{
      const pc=window.radioConnections.find(pc=>pc.activityChannels.length>0&&pc.connectionState==='connected');
      if(!pc)return null;
      return {...[...(await pc.getStats()).values()].find(r=>r.type==='inbound-rtp'&&r.kind==='audio'),bufferTarget:pc.getReceivers().find(r=>r.track.kind==='audio')?.jitterBufferTarget};
    })()`);
    await new Promise(resolve=>setTimeout(resolve,2000));
    assert.notEqual(await renderer("document.querySelector('channel-list .voice-duration')?.textContent"),sidebar.timer,'Call duration must advance');
    await renderer("window.radioViewIdentity='persistent-radio-view'",true);
    await renderer("window.radioOriginalFrame=document.querySelector('call-activity-panel iframe');window.radioOriginalSink=document.querySelector('audio.call-peer-audio');window.radioOriginalStream=window.radioOriginalSink?.srcObject");
    await renderer("window.radioOriginalBoard=document.querySelector('app-message-boards')");
    const unchanged=async()=>{
      assert.equal(await renderer('window.radioViewIdentity',true),'persistent-radio-view','View changes must preserve the live activity document and navigation');
      assert.equal(await renderer("document.querySelector('call-activity-panel iframe')===window.radioOriginalFrame"),true,'Reuse the activity iframe');
      assert.equal(await renderer("document.querySelector('audio.call-peer-audio')===window.radioOriginalSink&&window.radioOriginalSink.srcObject===window.radioOriginalStream"),true,'Keep the same audio element and stream');
    };
    const samples=[await audioSnapshot()];
    console.log('Activity ready '+JSON.stringify(ui)+'; measuring 60 seconds of continuous playback.');
    for(let i=0;i<6;i++){
      await new Promise(resolve=>setTimeout(resolve,10000));
      samples.push(await audioSnapshot());
      if(i===0){
        await renderer("document.querySelector('.call-tile--activity button[aria-label^=\"Focus \"]').click()");
        await until("document.querySelectorAll('.call-tile').length===1",5000,false);
        await unchanged();
        await renderer("document.querySelector('.call-tile button[aria-label=\"View participant fullscreen\"]').click()");
        await until('!!document.fullscreenElement',5000,false);
        await unchanged();
        await renderer('document.exitFullscreen()');
      }
      if(i===1)injectStall=true;
      if(i===3){
        await renderer("document.querySelector('[role=tab][aria-label=\"Channel Messages\"]').click()");
        await until("!!document.querySelector('.call-popout-preview iframe')",5000,false);
        await unchanged();
      }
      if(i===4){
        await renderer("document.querySelector('button.call-popout-channel').click()");
        await until("!!document.querySelector('.call-tile--activity iframe')",5000,false);
        await unchanged();
        assert.equal(await renderer("document.querySelector('app-message-boards')===window.radioOriginalBoard"),true,'Returning from preview must not recreate the community view');
        await renderer("document.querySelector('[aria-label=\"Return to participant grid\"]').click()");
        await until("document.querySelectorAll('.call-tile').length===2",5000,false);
        await unchanged();
      }
      if(i===2){
        ui.albumNavigationMs=await navigate('.artist-albums a','.overview-content > .album-tracks li');
        // Isolate this stress from the later mini-preview return transition.
        await renderer('(()=>{const end=performance.now()+700;while(performance.now()<end){}})()');
      }
    }
    const source=await sourcePage.evaluate(async()=>[...(await window.radioConnection.getStats()).values()].filter(r=>['outbound-rtp','remote-inbound-rtp','media-source'].includes(r.type)));
    const receiver=await renderer('({frames:window.radioFrameTimings,longTasks:window.radioLongTasks,encoded:window.radioEncoded})');
    const sender=await sourcePage.evaluate(()=>({encoded:window.radioEncoded,longTasks:window.radioLongTasks}));
    const workers=await Promise.all(mediaWorkers.map(worker=>worker.evaluate(()=>self.radioFrameTimings).catch(()=>null)));
    const report={ui,samples,source,sealTimings,sealSpans,eventLoopGaps,receiver,sender,workers,injectedStallAt};
    await writeFile('test-results/radio-continuity.json',JSON.stringify(report,null,2));
    assert.ok(injectedStallAt,'Exercise the observed 320 ms sender stall during playback');
    assert.equal(samples[0]?.bufferTarget,500,'Music uses its playback buffer');
    assert.ok(samples.every(sample=>sample&&sample.ssrc===samples[0].ssrc),'Radio must remain connected across renewals');
    const first=samples[0],last=samples.at(-1),concealed=last.concealedSamples-first.concealedSamples,total=last.totalSamplesReceived-first.totalSamplesReceived;
    console.log('Continuous audio '+JSON.stringify({concealed,total,ratio:concealed/total,packetsLost:last.packetsLost-first.packetsLost,events:last.concealmentEvents-first.concealmentEvents,ui}));
    assert.ok(total>=48000*55,'At least 55 seconds of decoded audio must reach playback');
    assert.ok(concealed/total<0.001,'Steady playback must conceal less than 0.1% of samples');
    assert.ok(ui.navigationMs<1000&&ui.albumNavigationMs<1000,'Activity navigation must settle within one second');
    assert.ok(ui.artworkAfterActivityMs<2000,'Radio controls and current artwork must settle within two seconds of receiving the activity');
    await writeFile('test-results/desktop-radio.png',Buffer.from(await fixture.app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')),'base64'));
  }

});
