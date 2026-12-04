import * as sass from 'sass';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {writeFile, mkdir, readFile, copyFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {readConfiguration, performCompilation, formatDiagnostics} from '@angular/compiler-cli';
import {transformAsync} from '@babel/core';
import linker from '@angular/compiler-cli/linker/babel';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';

test(process.env.PULCHRA_CALL_SCREEN_AUDIO_ONLY === '1' ? 'screen-sharing dropdown toggles audio and restores cancelled state' : process.env.PULCHRA_CALL_ANIMATION_ONLY === '1' ? 'VC picker preserves existing animated reactions on both participants' : process.env.PULCHRA_CALL_LOBBY_ONLY === '1' ? 'VC lobby shows avatar tiles and connects before revealing live content' : process.env.PULCHRA_CALL_REACTIONS_ONLY === '1' ? 'VC picker sends rising, fading reactions to another browser participant' : 'call tiles fill the stage for audio and video, with twelve participants per page', {timeout:120000}, async t => {
  const root = await testDirectory(t, 'call-layout-');
  let bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(async () => {if (bridge) {await bridge.stop(); bridge.server.closeAllConnections(); await new Promise(resolve => bridge.server.close(resolve));}});
  });
  const compiled = path.join(root, 'compiled');
  const configuration = readConfiguration('tsconfig.app.json', {outDir:compiled,rootDir:process.cwd(),noEmit:false,sourceMap:false,declaration:false});
  const fixtureSource=path.join(root,'layout-host.ts');
  await writeFile(fixtureSource, `
    import {Component,viewChild} from '@angular/core';
    import {OverlayHostComponent} from '../../src/shared/overlay/overlay-host';
    import {HlmTabsImports} from '@spartan-ng/helm/tabs';
    import {HlmToaster} from '@spartan-ng/helm/sonner';
    import {ChannelHeader} from '../../src/shared/components/channel-header/channel-header.component';
    import {ChannelCallTab} from '../../src/shared/components/channel-display/channel-call-tab/channel-call-tab.component';
    @Component({standalone:true,imports:[OverlayHostComponent,ChannelHeader,ChannelCallTab,HlmTabsImports,HlmToaster],template:\`
      <div hlmTabs tab="vc" class="layout-host">
        <channel-header activePage="vc" [center]="call()?.joinedHere()?call()?.controls()??null:null"><span>General Chat</span></channel-header>
        <channel-call-tab channelID="test" /><hlm-toaster /><app-overlay-host />
      </div>\`})
    export class LayoutHost { readonly call=viewChild(ChannelCallTab); }
  `);
  const compilation = performCompilation({rootNames:[fixtureSource],options:configuration.options});
  assert.equal(compilation.diagnostics.filter(item => item.category === 1).length, 0, formatDiagnostics(compilation.diagnostics));
  const modulePath = file => JSON.stringify(path.join(compiled, 'src', file).replaceAll('\\','/'));
  await build({stdin:{contents:`
    import {createApplication} from '@angular/platform-browser';
    import {createComponent, signal, runInInjectionContext} from '@angular/core';
    import {Subject} from 'rxjs';
    import {ApiService} from ${modulePath('core/services/api.service.js')};
    import {LayoutHost} from ${JSON.stringify(path.join(compiled,path.relative(process.cwd(),fixtureSource)).replace(/\.ts$/,'.js').replaceAll('\\','/'))};
    import {HlmTabsImports} from '@spartan-ng/helm/tabs';
    import {HlmToaster} from '@spartan-ng/helm/sonner';
    import {ChannelHeader} from ${modulePath('shared/components/channel-header/channel-header.component.js')};
    import {provideRouter} from '@angular/router';
    import {ChannelCallTab} from ${modulePath('shared/components/channel-display/channel-call-tab/channel-call-tab.component.js')};
    import {CallRuntimeService} from ${modulePath('core/services/call-runtime.service.js')};
    import {ScreenSharePickerService} from ${modulePath('shared/components/channel-display/channel-call-tab/screen-share-picker.js')};
    import {CallAudioPlaybackService} from ${modulePath('core/services/call-audio-playback.service.js')};
    import {MessageBoardService} from ${modulePath('core/services/message-board.service.js')};
    import {UserService} from ${modulePath('core/services/user.service.js')};
    import {PresenceService} from ${modulePath('core/services/presence.service.js')};
    import {BlockService} from ${modulePath('core/services/block.service.js')};
    import {CommunityProfileService} from ${modulePath('core/services/community-profile.service.js')};
    import {CommunityRoleIconsService} from ${modulePath('core/services/community-role-icons.service.js')};
    import {CommunityEmojiService} from ${modulePath('core/services/community-emoji.service.js')};
    const peers=signal([]), camera=signal(false), stream=signal(null), screenStream=signal(null), mic=signal(true), sharing=signal(false), screenAudio=signal(false), joined=signal(true), phase=signal('active');
    const inputs={audioinput:signal(''),audiooutput:signal(''),videoinput:signal('')}; const error=signal(null); window.failCapture=()=>error.set('screen_capture_failed'); const level=signal(0), speaking=signal(false); const actions=[];window.actions=actions;
    let reactionRuntime;
    const app=await createApplication({providers:[provideRouter([]),
      {provide:ApiService,useValue:{sessionChanged:new Subject(),get:async()=>({}),put:async()=>({})}},
      {provide:PresenceService,useValue:{statusForUser:()=> 'offline'}},
      {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
      {provide:CommunityRoleIconsService,useValue:{forMember:()=>null}},
      {provide:CommunityProfileService,useValue:{isBot:()=>false,retain:()=>()=>{},accountID:()=>undefined}},
      {provide:UserService,useValue:{myUser:()=>({userID:'11111111-1111-4111-8111-111111111111',displayName:'Styled name',displayNameStyle:{effect:'gradient',type:'horizontal',colorStop1:'#ad63ff',colorStop2:'#aaff44',outlineColor:'#000000',outlineWidth:2,glowColor:'#ffffff',glowRadius:8,glowIntensity:60}}),getUserByID:()=>undefined}},
      {provide:MessageBoardService,useValue:{prototype:{activeCommunity:()=>null},hasCommunityPermission:()=>false,hasChannelPermission:()=>true,boardChannels:()=>[],currentUser:()=>({userID:'11111111-1111-4111-8111-111111111111',displayName:'Styled name',displayNameStyle:{effect:'gradient',type:'horizontal',colorStop1:'#ad63ff',colorStop2:'#aaff44',outlineColor:'#000000',outlineWidth:2,glowColor:'#ffffff',glowRadius:8,glowIntensity:60}}),userByID:id=>({userID:id,displayName:'Participant'})}},
      {provide:CallRuntimeService,useValue:{canReact:()=>true,canUseSoundboard:()=>true,noiseSuppression:()=>reactionRuntime.noiseSuppression(),noiseSuppressionSupported:()=>reactionRuntime.noiseSuppressionSupported(),setNoiseSuppression:value=>reactionRuntime.setNoiseSuppression(value),microphoneConstraints:(id=inputs.audioinput())=>reactionRuntime.microphoneConstraints(id),reactions:()=>reactionRuntime.reactions(),sendReaction:emoji=>reactionRuntime.sendReaction(emoji),initialize:async()=>true,observeCall:()=>()=>{},phase,inCall:joined,activeChannelID:()=> 'test',peerViews:peers,
        joinCall:()=>{phase.set('requesting_media');return new Promise(resolve=>window.completeLobbyJoin=()=>{joined.set(true);phase.set('active');peers.update(list=>list.map(peer=>({...peer,connectionState:'connecting'})));resolve(true);});},localScreenStream:screenStream,localStream:stream,cameraEnabled:camera,screenSharing:sharing,screenAudioEnabled:screenAudio,setScreenAudioEnabled:async value=>{if(!window.cancelScreenAudio)screenAudio.set(value);actions.push('screen-audio:'+value);},error,dismissError:()=>error.set(null),connectionPoor:()=>false,microphoneDevice:inputs.audioinput,speakerDevice:inputs.audiooutput,cameraDevice:inputs.videoinput,devicePending:()=>false,selectDevice:async(kind,id)=>{inputs[kind].set(id);actions.push(kind+':'+id);},localAudioLevel:()=>mic() ? level() : 0,localSpeaking:()=>mic() && speaking(),durationSeconds:()=>65,microphoneEnabled:mic,canModerate:()=>false,canStart:()=>true,setMicrophoneEnabled:value=>{mic.set(value);actions.push('microphone');},setCameraEnabled:async value=>{camera.set(value);actions.push('camera');},startScreenShare:async()=>{sharing.set(true);actions.push('screen');},stopScreenShare:async()=>sharing.set(false),leaveCall:async()=>{joined.set(false);actions.push('leave');}}}
    ]});
    reactionRuntime=runInInjectionContext(app.injector,()=>new CallRuntimeService());
    reactionRuntime.phaseValue.set('active');
    window.reactionRuntime=reactionRuntime;
    window.installAnimatedReaction=bytes=>{
      const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'image/png'}));
      app.injector.get(CommunityEmojiService).images.set(new Map([['ce_'+'a'.repeat(28),url]]));
      app.injector.get(CommunityEmojiService).entries.set([{id:'ce_'+'a'.repeat(28),name:'animated_test'}]);
    };
    const ref=createComponent(LayoutHost,{environmentInjector:app.injector,hostElement:document.querySelector('main')});
    app.attachView(ref.hostView);ref.changeDetectorRef.detectChanges();ref.changeDetectorRef.detectChanges();
    window.showLobby=count=>{
      joined.set(false);phase.set('idle');
      ref.instance.call().lobby.set(count?{channelID:'test',participants:Array.from({length:count},(_,i)=>({identityID:'peer'+i,deviceID:'device'+i}))}:null);
      ref.instance.call().lobbyReady.set(true);
    };
    window.openPicker=()=>{
      const canvas=document.createElement('canvas');canvas.width=480;canvas.height=270;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#25143d';ctx.fillRect(0,0,480,270);ctx.fillStyle='#a87cff';ctx.fillRect(24,24,432,28);ctx.fillStyle='#ddd';ctx.font='24px sans-serif';ctx.fillText('Preview workspace',30,115);
      const thumbnail=canvas.toDataURL();
      let receive,complete,reject;
      window.pickerSelection=undefined;
      window.pulchraDesktop={screenShare:{indicator:async()=>true,onSources:listener=>{receive=listener;return()=>{};},select:async(id,source)=>{window.pickerSelection=source;source?complete(new MediaStream()):reject(new DOMException('Cancelled','NotAllowedError'));return true;}}};
      navigator.mediaDevices.getDisplayMedia=()=>new Promise((resolve,deny)=>{complete=resolve;reject=deny;queueMicrotask(()=>receive({requestId:'test-request',sources:[{id:'screen:1',name:'Screen 1',kind:'screen',thumbnail},{id:'screen:2',name:'Screen 2',kind:'screen',thumbnail},{id:'window:1',name:'Test application',kind:'window',thumbnail}]}));});
      void app.injector.get(ScreenSharePickerService).capture({video:true}).catch(()=>{});
    };
    window.speech=async()=>{
      const context=new AudioContext();await context.resume();
      const oscillator=context.createOscillator(),gain=context.createGain(),destination=context.createMediaStreamDestination();
      oscillator.connect(gain);gain.connect(destination);gain.gain.value=.1;oscillator.start();
      const playback=app.injector.get(CallAudioPlaybackService);
      const stop=playback.observeSpeaking(destination.stream,(value,volume)=>{speaking.set(value);level.set(volume);});
      window.silence=()=>{gain.gain.value=0;}; window.louder=()=>{gain.gain.value=.3;};
      window.stopSpeech=async()=>{stop();oscillator.stop();await context.close();playback.close();};
    };
    window.connection=(state,poor=false)=>peers.update(list=>list.map(peer=>({...peer,connectionState:state,connectionPoor:poor})));
    window.remoteSpeech=value=>{peers.update(list=>list.map(peer=>({...peer,speaking:value})));};
    window.sharePreview=value=>{screenStream.set(value?stream():null);camera.set(false);};
    window.layout=(count,video=false)=>{
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
      canvas.getContext('2d').fillRect(0,0,640,360);
      const media=video?canvas.captureStream():null;
      stream()?.getTracks().forEach(track=>track.stop());stream.set(media);camera.set(video);
      peers.set(Array.from({length:count-1},(_,i)=>({participant:{identityID:'peer'+i,deviceID:'device'+i},remoteStream:media,
        connectionState:"connected",cameraEnabled:video,screenSharing:false,microphoneEnabled:true,connectionPoor:false,speaking:false})));
      ref.instance.call().pageIndex.set(0);ref.instance.call().focusedPeerKey.set(null);ref.changeDetectorRef.detectChanges();
    };
  `,resolveDir:process.cwd(),loader:'ts'},bundle:true,format:'esm',platform:'browser',target:'es2022',
    tsconfigRaw:{compilerOptions:{baseUrl:compiled,paths:{'@core/*':['src/core/*'],'@shared/*':['src/shared/*'],'@pages/*':['src/pages/*'],...Object.fromEntries(Object.entries(configuration.options.paths??{}).filter(([key])=>key.startsWith('@spartan')).map(([key,values])=>[key,values.map(value=>value.replace(/\.ts$/,'.js'))]))}}},
    plugins:[{name:'angular-linker',setup(builder){builder.onLoad({filter:/\.m?js$/},async args=>{
      const source=await readFile(args.path,'utf8');if(!source.includes('ngDeclare'))return;
      const result=await transformAsync(source,{filename:args.path,plugins:[[linker,{linkerJitMode:false}]],configFile:false,babelrc:false});return {contents:result.code,loader:'js'};
    });}}],outfile:path.join(root,'main.js'),logLevel:'silent'});
  await writeFile(path.join(root,'index.html'),`<!doctype html><html><head><style>
    *{box-sizing:border-box}html,body{margin:0;height:100%;background:#10091e;color:#eee;font-family:sans-serif}
    :root{--card:#191123;--border:#42334e;--radius:12px;--background:#10091e;--muted-foreground:#aaa;--primary:#9138ff;--shadow-soft:rgb(0 0 0 / .25)}
  .layout-host{container:channel-header / inline-size;display:flex;flex-direction:column;height:100vh}.layout-host>channel-call-tab{flex:1;min-height:0;height:0}
  </style></head><body><main></main><script type="module" src="/main.js"></script></body></html>`);
  await mkdir(path.join(root,'twemoji/svg'),{recursive:true});
  await copyFile('public/twemoji/svg/1f525.svg',path.join(root,'twemoji/svg/1f525.svg'));
  bridge=createBridge({origin:null,frontendRoot:root});await new Promise(resolve=>bridge.server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[];page.on('pageerror',error=>{errors.push(error.message);console.error(error.message);});
  await page.goto('http://127.0.0.1:'+bridge.server.address().port);
  await page.waitForFunction(()=>typeof window.layout==='function',{},{timeout:5000});
  if(process.env.PULCHRA_CALL_SCREEN_AUDIO_ONLY === '1') {
    const controls=page.locator('channel-header .call-controls');
    await controls.getByRole('button',{name:'Screen sharing options',exact:true}).click();
    const screenAudioToggle=page.getByRole('switch',{name:'Share computer audio',exact:true});
    assert.equal(await screenAudioToggle.getAttribute('aria-checked'),'false');
    await screenAudioToggle.click();
    assert.equal(await page.evaluate(()=>window.actions.at(-1)),'screen-audio:true');
    assert.equal(await screenAudioToggle.getAttribute('aria-checked'),'true');
    await page.screenshot({path:'test-results/screen-share-audio-menu.png'});
    await screenAudioToggle.click();
    assert.equal(await page.evaluate(()=>window.actions.at(-1)),'screen-audio:false');
    await page.evaluate(()=>window.cancelScreenAudio=true);
    await screenAudioToggle.click();
    await page.waitForFunction(()=>document.querySelector('#call-screen-audio')?.getAttribute('aria-checked')==='false');
    await page.keyboard.press('Escape');
    assert.deepEqual(errors,[]);
    return;
  }
  if(process.env.PULCHRA_HEADER_KEYBOARD_ONLY === '1') {
    const tabs=page.locator('channel-header .channel-actions [role=tab]');
    const labels=await tabs.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')));
    assert.ok(labels.length>2);
    const selectedBefore=await page.locator('channel-header [role=tab][aria-selected=true]').getAttribute('aria-label');
    await tabs.first().focus();
    for (const label of labels.slice(1)) {
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),label);
    }
    assert.equal(await page.locator('channel-header [role=tab][aria-selected=true]').getAttribute('aria-label'),selectedBefore,'Moving focus must not change views');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>!!document.activeElement?.closest('channel-header .channel-actions')),false,'Tab exits the last channel button');
    await tabs.last().focus();
    for (const label of labels.slice(0,-1).reverse()) {
      await page.keyboard.press('Shift+Tab');
      assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),label);
    }
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    assert.equal(await tabs.nth(2).getAttribute('aria-selected'),'true');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Space');
    assert.equal(await tabs.nth(1).getAttribute('aria-selected'),'true');
    assert.deepEqual(errors,[]);
    return;
  }
  if(process.env.PULCHRA_AUDIO_PREVIEW_ONLY === '1') {
    const theme = await postcss([tailwind()]).process(sass.compile('src/styles.scss',{logger:sass.Logger.silent}).css,{from:path.resolve('src/styles.scss')});
    await page.addStyleTag({content:theme.css});
    await page.evaluate(async () => {
      navigator.mediaDevices.getSupportedConstraints = () => ({noiseSuppression:true});
      navigator.mediaDevices.enumerateDevices = async () => [{kind:'audioinput',deviceId:'test-mic',label:'Test microphone'}];
      const context = new AudioContext(); await context.resume();
      const oscillator=context.createOscillator(), gain=context.createGain(), destination=context.createMediaStreamDestination();
      oscillator.connect(gain); gain.connect(destination); gain.gain.value=.1; oscillator.start();
      window.previewGain=gain; window.audioContext=context;
      window.audioPreviewTracks=[]; window.audioRequests=[];
      navigator.mediaDevices.getUserMedia=async constraints=>{
        window.audioRequests.push(constraints);
        const media=destination.stream.clone(); window.audioPreviewTracks.push(...media.getTracks()); return media;
      };
      const live=destination.stream.clone(); live.getAudioTracks()[0].enabled=false;
      live.getAudioTracks()[0].applyConstraints=async constraints=>{if(window.rejectNoise)throw new Error('Unsupported setting');window.liveNoise=constraints.noiseSuppression.exact;};
      window.reactionRuntime.localMediaStream=live;
    });
    await page.getByRole('button',{name:'Mute microphone',exact:true}).click();
    await page.getByRole('button',{name:'Audio devices',exact:true}).click();
    await page.getByRole('button',{name:'Preview microphone',exact:true}).click();
    const meter=page.getByRole('meter',{name:'Microphone level'});
    await page.waitForFunction(()=>Number(document.querySelector('[role=meter]').getAttribute('aria-valuenow'))>10);
    assert.equal(await page.getByRole('button',{name:'Unmute microphone',exact:true}).count(),1,'Private preview never unmutes the call');
    assert.equal(await page.evaluate(()=>window.reactionRuntime.localMediaStream.getAudioTracks()[0].enabled),false);
    await page.evaluate(()=>window.previewGain.gain.value=.36);
    await page.waitForFunction(()=>Number(document.querySelector('[role=meter]').getAttribute('aria-valuenow'))>95);
    await page.evaluate(()=>window.previewGain.gain.value=.26);
    await page.waitForFunction(()=>{const value=Number(document.querySelector('[role=meter]').getAttribute('aria-valuenow'));return value>60 && value<80;});
    const heldPeak=await page.locator('.microphone-level .is-peak').boundingBox();
    const meterBounds=await meter.boundingBox();
    assert.ok(heldPeak.x>meterBounds.x+meterBounds.width*.9,'Peak marker holds the previous loud level while the live level falls');
    assert.ok(await page.locator('.microphone-level .level-yellow.is-lit').count()>0);
    assert.equal(await page.locator('.microphone-level .level-red.is-lit').count(),0);
    await page.screenshot({path:'test-results/microphone-preview.png'});
    await page.waitForFunction(()=>!document.querySelector('.microphone-level .level-red.is-peak'));

    await page.evaluate(()=>window.previewGain.gain.value=0);
    await page.waitForFunction(()=>Number(document.querySelector('[role=meter]').getAttribute('aria-valuenow'))<1);
    const suppression=page.getByRole('switch',{name:'Noise suppression',exact:true});
    await suppression.click();
    await page.waitForFunction(()=>window.liveNoise===false && window.audioRequests.at(-1).audio.noiseSuppression.exact===false);
    assert.equal(await suppression.getAttribute('aria-checked'),'false');
    await suppression.click();
    await page.waitForFunction(()=>window.liveNoise===true && window.audioRequests.at(-1).audio.noiseSuppression.exact===true);
    await page.getByRole('menuitemradio',{name:'Test microphone',exact:true}).click();
    await page.waitForFunction(()=>window.audioRequests.at(-1).audio.deviceId?.exact==='test-mic');
    assert.equal(await page.evaluate(()=>window.audioPreviewTracks.slice(0,-1).every(track=>track.readyState==='ended')),true);
    await page.evaluate(()=>window.rejectNoise=true);
    await suppression.click();
    await page.waitForFunction(()=>window.reactionRuntime.error()==='noise_suppression_failed');
    await page.waitForFunction(()=>document.querySelector('[role=switch]')?.getAttribute('aria-checked')==='true', {}, {timeout:2000});
    assert.equal(await suppression.getAttribute('aria-checked'),'true','Rejected settings must retain the previous switch state');
    await page.getByRole('button',{name:'Stop preview',exact:true}).click();
    await page.waitForFunction(()=>window.audioPreviewTracks.every(track=>track.readyState==='ended'));
    assert.equal(await meter.getAttribute('aria-valuenow'),'0');
    assert.equal(await page.locator('.microphone-level .is-peak').count(),0,'Stopping clears the peak marker');
    await page.getByRole('button',{name:'Preview microphone',exact:true}).click();
    await page.waitForFunction(()=>window.audioPreviewTracks.at(-1).readyState==='live');
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>window.audioPreviewTracks.every(track=>track.readyState==='ended'));
    await page.evaluate(async()=>{
      window.reactionRuntime.localMediaStream.getTracks().forEach(track=>track.stop());
      window.reactionRuntime.localMediaStream=null;
      await window.audioContext.close();
    });
    assert.deepEqual(errors,[]);
    return;
  }
  if(process.env.PULCHRA_CAMERA_PREVIEW_ONLY === '1') {
    const theme = await postcss([tailwind()]).process(sass.compile('src/styles.scss',{logger:sass.Logger.silent}).css,{from:path.resolve('src/styles.scss')});
    await page.addStyleTag({content:theme.css});
    await page.evaluate(() => {
      window.previewTracks = [];
      navigator.mediaDevices.enumerateDevices = async () => [{kind:'videoinput',deviceId:'test-camera',label:'Test camera'}];
      navigator.mediaDevices.getUserMedia = async constraints => {
        window.previewConstraints = constraints;
        const canvas = document.createElement('canvas'); canvas.width=640; canvas.height=360;
        canvas.getContext('2d').fillRect(0,0,640,360);
        const stream = canvas.captureStream(); window.previewTracks.push(...stream.getTracks()); return stream;
      };
    });
    await page.getByRole('button', {name:'Camera devices',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.previewTracks.length),0,'Opening camera selection does not start capture');
    await page.getByRole('menuitemradio', {name:'Test camera',exact:true}).waitFor({timeout:3000});
    assert.equal(await page.locator('.camera-device-panel[data-slot=dropdown-menu] .device-option .device-radio').count(),2,'Keep original dropdown and custom radio styling');
    assert.equal(await page.locator('.camera-device-panel input[type=radio]').count(),0);
    await page.getByRole('button', {name:'Preview camera',exact:true}).click();
    assert.equal(await page.locator('dialog[open]').count(),0);
    await page.locator('.camera-device-panel').waitFor({timeout:3000});
    const selection = await page.locator('.camera-device-panel [data-slot=dropdown-menu-group]').boundingBox({timeout:3000});
    const preview = await page.locator('.private-camera-video').boundingBox();
    assert.ok(selection.y + selection.height <= preview.y, 'Camera selection appears above the inline preview');
    await page.waitForFunction(()=>document.querySelector('.private-camera-video video')?.srcObject?.active);
    assert.equal(await page.getByRole('button',{name:'Turn camera off',exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>window.previewConstraints.audio),false);
    await page.screenshot({path:'test-results/camera-inline-preview.png'});
    await page.getByRole('menuitemradio', {name:'Test camera',exact:true}).click();
    await page.waitForFunction(()=>window.previewConstraints.video.deviceId?.exact==='test-camera' && window.previewTracks.length===2);
    assert.equal(await page.evaluate(()=>window.previewTracks[0].readyState),'ended');
    assert.equal(await page.evaluate(()=>window.actions.includes('camera')),false);
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>window.previewTracks.every(track=>track.readyState==='ended'));
    await page.getByRole('button',{name:'Camera devices',exact:true}).click();
    await page.getByRole('button',{name:'Preview camera',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.private-camera-video video')?.srcObject?.active);
    await page.getByRole('button',{name:'Turn camera on',exact:true}).click();
    await page.getByRole('button',{name:'Turn camera off',exact:true}).waitFor();
    await page.waitForFunction(()=>window.previewTracks.every(track=>track.readyState==='ended'));
    await page.getByRole('button',{name:'Turn camera off',exact:true}).click();
    await page.getByRole('button',{name:'Turn camera on',exact:true}).click();
    await page.getByRole('button',{name:'Turn camera off',exact:true}).waitFor();
    assert.equal(await page.locator('dialog[open]').count(),0,'Main camera button still toggles immediately');
    await page.getByRole('button',{name:'Turn camera off',exact:true}).click();
    await page.evaluate(() => {
      const capture = navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia = constraints => new Promise(resolve => {
        window.finishPreview = async () => resolve(await capture(constraints));
      });
    });
    await page.getByRole('button',{name:'Camera devices',exact:true}).click();
    await page.getByRole('button',{name:'Preview camera',exact:true}).click();
    await page.getByText('Opening camera...', {exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await page.evaluate(()=>window.finishPreview());
    await page.waitForFunction(()=>window.previewTracks.every(track=>track.readyState==='ended'));
    assert.equal(await page.getByRole('button',{name:'Turn camera off',exact:true}).count(),0);
    assert.deepEqual(errors,[]);
    return;
  }
  if(process.env.PULCHRA_CALL_LOBBY_ONLY === '1') {
    const theme=await postcss([tailwind()]).process(sass.compile('src/styles.scss',{logger:sass.Logger.silent}).css,{from:path.resolve('src/styles.scss')});
    await page.addStyleTag({content:theme.css});
    await page.evaluate(()=>window.showLobby(0));
    await page.locator('.call-lobby').waitFor();
    assert.equal(await page.locator('.call-lobby .call-tile').count(),0,'An empty lobby has no participant tiles');
    await page.screenshot({path:'test-results/call-lobby-empty.png'});
    await page.evaluate(()=>{window.layout(4,true);window.showLobby(3);});
    await page.locator('.call-lobby').waitFor();
    assert.equal(await page.locator('.call-lobby .call-tile').count(),3);
    assert.equal(await page.locator('.call-lobby video, .call-lobby iframe').count(),0);
    const join=page.getByRole('button',{name:'Join call',exact:true});
    const bounds=await join.boundingBox(),stage=await page.locator('.call-lobby').boundingBox();
    assert.ok(bounds.x>stage.x && bounds.y>stage.y && bounds.y+bounds.height<stage.y+stage.height);
    await page.screenshot({path:'test-results/call-lobby.png'});
    await join.click();
    await page.getByRole('button',{name:'Connecting...',exact:true}).waitFor({timeout:2000});
    assert.equal(await page.getByRole('button',{name:'Connecting...',exact:true}).isDisabled(),true);
    await page.evaluate(()=>window.completeLobbyJoin());
    assert.equal(await page.locator('.call-lobby video, .call-lobby iframe').count(),0);
    await page.getByRole('button',{name:'Connecting...',exact:true}).waitFor({timeout:2000});
    await page.evaluate(()=>window.connection('connected'));
    await page.locator('.call-lobby').waitFor({state:'detached',timeout:2000});
    assert.ok(await page.locator('.call-stage video').count()>0);
    assert.deepEqual(errors,[]);
    return;
  }
  const other = await browser.newPage({viewport:{width:1440,height:900}});
  await other.goto('http://127.0.0.1:'+bridge.server.address().port);
  await other.waitForFunction(()=>window.reactionRuntime);
  for (const participant of [page,other]) await participant.evaluate(()=>{
    reactionRuntime.session={rtcConfiguration:{},localParticipant:{identityID:'local',deviceID:'local'}};
    window.reactionPeer=reactionRuntime.createPeer({identityID:'remote',deviceID:'remote'}).connection;
  });
  const offer=await page.evaluate(async()=>{
    await reactionPeer.setLocalDescription(await reactionPeer.createOffer());
    await new Promise(resolve=>{if(reactionPeer.iceGatheringState==='complete')resolve();else reactionPeer.addEventListener('icegatheringstatechange',()=>{if(reactionPeer.iceGatheringState==='complete')resolve();});});
    return reactionPeer.localDescription.toJSON();
  });
  const answer=await other.evaluate(async offer=>{
    await reactionPeer.setRemoteDescription(offer);
    await reactionPeer.setLocalDescription(await reactionPeer.createAnswer());
    await new Promise(resolve=>{if(reactionPeer.iceGatheringState==='complete')resolve();else reactionPeer.addEventListener('icegatheringstatechange',()=>{if(reactionPeer.iceGatheringState==='complete')resolve();});});
    return reactionPeer.localDescription.toJSON();
  },offer);
  await page.evaluate(answer=>reactionPeer.setRemoteDescription(answer),answer);
  for (const participant of [page,other]) await participant.waitForFunction(()=>[...reactionRuntime.peers.values()].every(peer=>peer.reactions.outgoing.readyState==='open'));
  if (process.env.PULCHRA_CALL_REACTIONS_ONLY === '1') {
    const theme = await postcss([tailwind()]).process(sass.compile('src/styles.scss',{logger:sass.Logger.silent}).css,{from:path.resolve('src/styles.scss')});
    await page.addStyleTag({content:theme.css});
    await other.addStyleTag({content:theme.css});
  }
  const reactionPicker = page.getByRole('button',{name:'Open emoji picker',exact:true}).filter({visible:true});
  if (process.env.PULCHRA_CALL_ANIMATION_ONLY !== '1') {
  const pickerBounds = await reactionPicker.boundingBox();
  const micBounds = await page.getByRole('button',{name:'Mute microphone',exact:true}).boundingBox();
  assert.ok(pickerBounds.x < micBounds.x, 'Reaction picker precedes microphone');
  await reactionPicker.click();
  await page.getByRole('searchbox',{name:'Search emoji',exact:true}).waitFor({timeout:5000});
  await page.getByRole('searchbox',{name:'Search emoji',exact:true}).fill('fire');
  await page.getByRole('button',{name:'fire',exact:true}).click();
  const reaction=page.locator('.call-reaction');
  await reaction.waitFor();
  assert.equal(await reaction.getAttribute('data-emoji'),'\u{1f525}');
  await other.locator('.call-reaction').waitFor();
  assert.equal(await other.locator('.call-reaction').getAttribute('data-emoji'),'\u{1f525}');
  for (const participant of [page,other]) await participant.waitForFunction(()=>document.querySelector('.call-reaction img')?.naturalWidth > 0, null, {timeout:2000});
  const initial=await reaction.boundingBox();
  await page.waitForFunction(y=>document.querySelector('.call-reaction').getBoundingClientRect().y < y-30, initial.y);
  assert.equal(await page.locator('.call-reactions').evaluate(el=>getComputedStyle(el).pointerEvents),'none');
  const motion=await reaction.evaluate(el=>{
    const animations=el.getAnimations({subtree:true});
    animations.forEach(animation=>animation.pause());
    const style=getComputedStyle(el),rise=parseFloat(style.getPropertyValue('--reaction-rise')),
      delay=parseFloat(style.getPropertyValue('--reaction-delay')),fade=parseFloat(style.getPropertyValue('--reaction-fade'));
    const sample=time=>{animations.forEach(animation=>animation.currentTime=time);const r=el.getBoundingClientRect();return {center:r.y+r.height/2,opacity:Number(getComputedStyle(el).opacity)};};
    const start=sample(0),arrived=sample(rise+30),held=sample(delay),faded=sample(delay+fade*.9);
    const bounds=el.parentElement.getBoundingClientRect();
    animations.forEach(animation=>{animation.currentTime=rise+30;animation.play();});
    return {start,arrived,held,faded,top:bounds.y,height:bounds.height,rise,hold:delay-rise};
  });
  assert.ok(motion.rise>=450 && motion.rise<=950 && motion.hold>=550 && motion.hold<=1650);
  assert.ok(motion.arrived.center<motion.start.center-100,'Reaction rises quickly');
  assert.ok(motion.arrived.center>motion.top+motion.height*.3 && motion.arrived.center<motion.top+motion.height*.7,'Reaction stops around the middle at its own height');
  assert.ok(Math.abs(motion.held.center-motion.arrived.center)<2,'Reaction settles instead of repeatedly bobbing');
  assert.ok(Math.abs(motion.faded.center-motion.held.center)<2 && motion.faded.opacity<.5,'Reaction fades at its resting height');
  await page.screenshot({path:'test-results/call-reaction.png'});
  await page.waitForFunction(()=>{const el=document.querySelector('.call-reaction');return el && Number(getComputedStyle(el).opacity)<.5;});
  await reaction.waitFor({state:'detached',timeout:5000});
  await other.locator('.call-reaction').waitFor({state:'detached',timeout:5000});
  assert.equal(await reactionPicker.getAttribute('aria-expanded'),'true','Picker stays open after selection');
  const fire=page.getByRole('button',{name:'fire',exact:true}).first();
  await fire.click();
  await page.waitForFunction(()=>Date.now()-reactionRuntime.lastReactionSent>180);
  await fire.click();
  for (const participant of [page,other]) await participant.waitForFunction(()=>document.querySelectorAll('.call-reaction').length===2);
  const variations=await page.evaluate(()=>reactionRuntime.reactions().map(({height,rise,hold})=>({height,rise,hold})));
  assert.notEqual(variations[0].height,variations[1].height);
  assert.notEqual(variations[0].rise,variations[1].rise);
  assert.notEqual(variations[0].hold,variations[1].hold);
  assert.equal(await reactionPicker.getAttribute('aria-expanded'),'true','Picker stays open for repeated reactions');
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>document.querySelector('[aria-label="Open emoji picker"]').getAttribute('aria-expanded')==='false',null,{timeout:2000});
  for (const participant of [page,other]) await participant.waitForFunction(()=>document.querySelectorAll('.call-reaction').length===0);
  }
  // Solid frames make a browser animation restart observable in screenshots.
  const animatedFile=path.join(root,'reaction.png');
  execFileSync(path.resolve('node_modules/@pulchra/standard-library/bin/media-tools/ffmpeg.exe'),
    ['-v','error','-f','lavfi','-i','color=red:s=48x48:r=10:d=0.4','-f','lavfi','-i','color=blue:s=48x48:r=10:d=4',
      '-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0,format=rgba','-plays','0','-f','apng',animatedFile],{windowsHide:true});
  const animatedBytes=[...await readFile(animatedFile)];
  for (const participant of [page,other]) {
    await participant.evaluate(bytes=>window.installAnimatedReaction(bytes),animatedBytes);
    await participant.addStyleTag({content:'.call-reaction {animation:none!important;bottom:10%!important;left:90%!important}.call-reaction emoji-display {animation:none!important}'});
  }
  await page.getByRole('button',{name:'Open emoji picker',exact:true}).filter({visible:true}).click();
  await page.getByRole('searchbox',{name:'Search emoji',exact:true}).fill('animated_test');
  await page.getByRole('button',{name:'animated_test',exact:true}).first().click();
  for (const participant of [page,other]) await participant.waitForFunction(()=>document.querySelector('.call-reaction img')?.naturalWidth>0);
  const firstFrame=await page.locator('.call-reaction img').screenshot();
  await page.waitForTimeout(600);
  const laterFrame=await page.locator('.call-reaction img').screenshot();
  await mkdir('test-results',{recursive:true});
  await writeFile('test-results/reaction-first.png',firstFrame);
  await writeFile('test-results/reaction-later.png',laterFrame);
  assert.notDeepEqual(laterFrame,firstFrame,'Animated reaction must advance beyond its first frame');
  await page.getByRole('button',{name:'animated_test',exact:true}).first().click();
  for (const participant of [page,other]) {
    await participant.waitForFunction(()=>document.querySelectorAll('.call-reaction img').length===2);
    // Move the new copy aside so the original remains visible in the screenshot.
    await participant.addStyleTag({content:'.call-reaction:last-child {left:75%!important}'});
    const after=await participant.locator('.call-reaction img').first().screenshot();
    await writeFile('test-results/reaction-after.png',after);
    assert.ok(after.equals(laterFrame),
      'Sending another animated reaction must not restart the existing image');
  }
  await page.keyboard.press('Escape');
  await other.close();
  await page.evaluate(()=>reactionRuntime.cleanup('idle'));
  if (process.env.PULCHRA_CALL_REACTIONS_ONLY === '1' || process.env.PULCHRA_CALL_ANIMATION_ONLY === '1') return;
  const geometry=()=>page.evaluate(async()=>{
    await Promise.all(document.querySelector('.call-grid').getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{}))); 
    const rect=node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
    return {stage:rect(document.querySelector('.call-grid')),tiles:[...document.querySelectorAll('.call-tile')].map(rect)};
  });
  await page.evaluate(()=>window.layout(1));
  const beforeMove=await geometry();
  await page.evaluate(()=>window.layout(2));
  await page.waitForFunction(()=>document.querySelector('.call-tile--local').getAnimations().some(animation=>animation.transitionProperty==='width'));
  const moving=await page.locator('.call-tile--local').evaluate(tile=>({width:tile.getBoundingClientRect().width,durations:tile.getAnimations().map(a=>a.effect.getTiming().duration)}));
  assert.ok(moving.width<beforeMove.tiles[0].width && moving.width>beforeMove.tiles[0].width/2-6);
  assert.ok(moving.durations.includes(500));
  await geometry();  const close=(actual,expected,label)=>assert.ok(Math.abs(actual-expected)<2,label+': '+actual+' vs '+expected);
  await mkdir('test-results',{recursive:true});
  for(const count of [1,2,3,4,5,6,7,8,9,10,11,12,13]){
    await page.evaluate(count=>window.layout(count),count);
    const {stage,tiles}=await geometry();
    assert.equal(tiles.length,Math.min(12,count));
    const columns=[...new Set(tiles.map(tile=>tile.x))].sort((a,b)=>a-b);
    assert.ok(columns.length<=4);
    for(const x of columns){
      const column=tiles.filter(tile=>tile.x===x).sort((a,b)=>a.y-b.y);assert.ok(column.length<=3);
      close(column[0].y,stage.y,'Column starts at stage top');close(column.at(-1).bottom,stage.bottom,'Column fills stage height');
    }
    if(count===1){close(tiles[0].width,stage.width,'Solo width');close(tiles[0].height,stage.height,'Solo height');}
    if(count===2){assert.equal(columns.length,2);close(tiles[0].width,tiles[1].width,'Equal halves');}
    if(count===3){assert.equal(columns.length,2);assert.equal(tiles.filter(tile=>tile.x===columns[0]).length,2);assert.equal(tiles.filter(tile=>tile.x===columns[1]).length,1);}
    if([1,2,3,12].includes(count))await page.screenshot({path:'test-results/call-layout-'+count+'.png'});
    const next=page.getByRole('button',{name:'Next participants',exact:true});assert.equal(await next.count(),count>12?1:0);
    if(count===13){await next.click();await page.waitForFunction(()=>document.querySelectorAll('.call-tile').length===1);const second=await geometry();assert.equal(second.tiles.length,1);close(second.tiles[0].height,second.stage.height,'Second page solo height');}
  }
  await page.evaluate(()=>window.layout(1));
  const connection=page.locator('.call-tile--local .call-connection-bars');
  assert.equal(await connection.count(),1);
  assert.equal(await connection.locator('.lit').count(),0);
  await page.evaluate(()=>window.layout(2,true));
  await page.waitForFunction(()=>document.querySelectorAll('.call-connection-bars .lit').length===3);
  assert.equal(await page.locator('.call-tile:not(.call-tile--local) .call-connection-bars').count(),0);
  await page.evaluate(()=>window.connection('connected',true));
  await page.waitForFunction(()=>document.querySelectorAll('.call-connection-bars .lit').length===1);
  assert.ok((await connection.getAttribute('aria-label')).includes('Poor'));
  await page.evaluate(()=>window.connection('disconnected'));
  await page.waitForFunction(()=>document.querySelectorAll('.call-connection-bars .lit').length===0);
  await page.evaluate(()=>window.connection('connecting'));
  await page.waitForFunction(()=>document.querySelectorAll('.call-connection-bars .lit').length===2);
  await page.evaluate(()=>window.connection('connected'));
  await page.evaluate(()=>window.speech());
  await page.waitForSelector('.call-tile--local.call-tile--speaking');
  await page.waitForFunction(()=>Number(document.querySelector('.call-tile--local').style.getPropertyValue('--voice-level')) > .1);
  const quietLevel=await page.locator('.call-tile--local').evaluate(tile=>Number(tile.style.getPropertyValue('--voice-level')));
  await page.evaluate(()=>window.louder());
  await page.waitForFunction(previous=>Number(document.querySelector('.call-tile--local').style.getPropertyValue('--voice-level')) > previous * 2,quietLevel);
  await page.evaluate(()=>window.layout(2));
  const avatar=page.locator('.call-tile--local .call-avatar');
  await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('.call-tile--local .call-avatar')).transform.split('(')[1].split(',')[0]) > 1);
  const appearance=await avatar.evaluate(node=>({shadow:getComputedStyle(node).filter,scale:Number(getComputedStyle(node).transform.split('(')[1].split(',')[0])}));
  assert.ok(appearance.shadow.includes('drop-shadow') && appearance.scale<=1.035);
  assert.equal(await page.locator('.call-nameplate user-display').first().evaluate(node=>getComputedStyle(node).overflow),'visible');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await avatar.evaluate(node=>getComputedStyle(node).transform),'none');
  await page.emulateMedia({reducedMotion:'no-preference'});
  const ring=await page.locator('.call-tile--local').evaluate(tile=>{const s=getComputedStyle(tile,'::after');return {width:s.borderTopWidth,z:s.zIndex,pointer:s.pointerEvents};});
  assert.deepEqual(ring,{width:'3px',z:'4',pointer:'none'});
  await page.getByRole('button',{name:'Mute microphone',exact:true}).click();
  await page.waitForSelector('.call-tile--local.call-tile--speaking',{state:'detached'});
  await page.getByRole('button',{name:'Unmute microphone',exact:true}).click();
  await page.waitForSelector('.call-tile--local.call-tile--speaking');
  await page.evaluate(()=>window.silence());
  await page.waitForSelector('.call-tile--local.call-tile--speaking',{state:'detached'});
  await page.evaluate(()=>window.remoteSpeech(true));
  await page.waitForSelector('.call-tile:not(.call-tile--local).call-tile--speaking');
  await page.evaluate(()=>window.remoteSpeech(false));
  await page.waitForSelector('.call-tile:not(.call-tile--local).call-tile--speaking',{state:'detached'});
  await page.evaluate(()=>window.stopSpeech());
  await page.evaluate(()=>window.layout(3));const audio=await geometry();
  await page.evaluate(()=>window.layout(3,true));assert.deepEqual(await geometry(),audio,'Camera state must not resize participants');
  await page.getByRole('button',{name:'Focus your preview',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.call-tile').length===1);const focused=await geometry();assert.equal(focused.tiles.length,1);close(focused.tiles[0].height,focused.stage.height,'Focused height');
  assert.equal(await page.locator('channel-call-tab .call-controls').count(),0);
  const controls=page.locator('channel-header .call-controls');assert.equal(await controls.count(),1);
  const header=await page.locator('channel-header').boundingBox(),bar=await controls.boundingBox();
  close(bar.x+bar.width/2,header.x+header.width/2,'Controls centered in header');
  assert.equal(await controls.getByRole('button',{name:'Leave call',exact:true}).innerText(),'');
  for(const [name,action] of [['Mute microphone','microphone'],['Turn camera off','camera'],['Share screen','screen']]){
    await controls.getByRole('button',{name,exact:true}).click();assert.equal(await page.evaluate(()=>window.actions.at(-1)),action);
  }
  await page.setViewportSize({width:600,height:800});
  const compact=await controls.boundingBox(),compactHeader=await page.locator('channel-header').boundingBox();
  assert.ok(compact.x>=0 && compact.x+compact.width<=600 && compact.y+compact.height<=compactHeader.y+compactHeader.height);
  await page.screenshot({path:'test-results/call-layout-header-narrow.png'});
  await page.evaluate(()=>{navigator.mediaDevices.enumerateDevices=async()=>[
    {kind:'audioinput',deviceId:'mic-a',label:'Test microphone with a deliberately long device name that must stay on one line and be truncated'},
    {kind:'audiooutput',deviceId:'speaker-a',label:'Test speaker'},
    {kind:'videoinput',deviceId:'camera-a',label:'Test camera'}];});
  await controls.getByRole('button',{name:'Audio devices',exact:true}).click();
  const deviceLabel=page.locator('.device-label').filter({hasText:'Test microphone with a deliberately long'});
  await deviceLabel.waitFor();
  const labelStyle=await deviceLabel.evaluate(node=>({overflow:getComputedStyle(node).textOverflow,whiteSpace:getComputedStyle(node).whiteSpace,align:getComputedStyle(node).textAlign,truncated:node.scrollWidth>node.clientWidth}));
  assert.deepEqual(labelStyle,{overflow:'ellipsis',whiteSpace:'nowrap',align:'left',truncated:true});
  assert.equal(await page.locator('.device-option[aria-checked="true"] .device-radio').first().evaluate(node=>getComputedStyle(node,'::after').opacity),'1');
  assert.equal(await page.locator('hlm-dropdown-menu-radio-indicator').count(),0);
  await page.screenshot({path:'test-results/call-device-radio-menu.png'});
  await page.locator('.call-grid').click({position:{x:10,y:10}});
  await page.locator('.call-device-menu').waitFor({state:'detached',timeout:1500});
  await controls.getByRole('button',{name:'Audio devices',exact:true}).click();
  await page.getByRole('menuitemradio',{name:'Test microphone with a deliberately long device name that must stay on one line and be truncated',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.actions.at(-1)),'audioinput:mic-a');
  await page.getByRole('menuitemradio',{name:'Test speaker',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.actions.at(-1)),'audiooutput:speaker-a');
  await page.keyboard.press('Escape');
  await controls.getByRole('button',{name:'Camera devices',exact:true}).click();
  await page.getByRole('menuitemradio',{name:'Test camera',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.actions.at(-1)),'videoinput:camera-a');
  await page.locator('.call-grid').click({position:{x:10,y:10}});
  await page.locator('.camera-device-panel').waitFor({state:'detached',timeout:1500});
  await page.setViewportSize({width:1000,height:800});
  const themed = await postcss([tailwind()]).process(sass.compile('src/styles.scss',{logger:sass.Logger.silent}).css,{from:path.resolve('src/styles.scss')});
  await page.addStyleTag({content:themed.css});
  await page.evaluate(()=>window.openPicker());
  const picker=page.locator('screen-share-picker');
  await picker.waitFor();
  assert.equal(await picker.locator('.source-card').count(),2);
  assert.equal(await picker.getByRole('button',{name:'Share',exact:true}).isDisabled(),true);
  await picker.locator('img').first().evaluate(img=>img.decode());
  await picker.getByRole('button',{name:'Screen 2',exact:false}).click();
  assert.equal(await page.evaluate(()=>window.pickerSelection),undefined);
  await page.waitForFunction(()=>!document.querySelector('screen-share-picker hlm-dialog-footer button:last-child').disabled);
  assert.ok((await reactionPicker.boundingBox()).width>600);
  await page.screenshot({path:'test-results/screen-share-picker.png'});
  await picker.getByRole('button',{name:'Share',exact:true}).click();
  await page.waitForFunction(()=>window.pickerSelection==='screen:2');
  await picker.waitFor({state:'detached'});
  await page.evaluate(()=>window.openPicker());
  await picker.getByRole('button',{name:'Windows',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('screen-share-picker .source-card').length===1);
  await picker.getByRole('button',{name:'Test application',exact:false}).click();
  await picker.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.waitForFunction(()=>window.pickerSelection===null);
  await picker.waitFor({state:'detached'});
  const stageBeforeError=await geometry();
  await page.evaluate(()=>window.failCapture());
  await page.locator('[data-sonner-toast][data-type="error"]').filter({hasText:'Screen sharing could not start'}).waitFor();
  assert.equal(await page.locator('channel-call-tab [role="alert"]').count(),0);
  assert.deepEqual(await geometry(),stageBeforeError);
  await page.evaluate(()=>{window.layout(1,true);window.sharePreview(true);});
  const screenPreview=page.getByLabel('Your screen share preview');
  await screenPreview.waitFor();
  await page.waitForFunction(()=>document.querySelector('video')?.videoWidth>0);
  assert.equal(await screenPreview.evaluate(video=>getComputedStyle(video).transform),'none');
  await page.evaluate(()=>window.sharePreview(false));
  assert.equal(await screenPreview.count(),0);
  await page.evaluate(()=>window.layout(1));
  await controls.getByRole('button',{name:'Leave call',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.actions.at(-1)),'leave');
  await page.waitForFunction(()=>!document.querySelector('channel-header .call-controls'));
  assert.deepEqual(errors,[]);
});
