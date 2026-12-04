import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {onCleanup} from './test-workspace.mjs';

test('screen audio reaches a real WebRTC receiver independently of microphone mute', {timeout:60000}, async t=>{
  let server,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close()); await attempt(()=>server?.closeAllConnections());
    if(server?.listening)await attempt(()=>new Promise(resolve=>server.close(resolve)));
  });
  const root=fileURLToPath(new URL('../',import.meta.url));
  const bundled=await build({absWorkingDir:root,bundle:true,write:false,format:'esm',platform:'browser',tsconfig:'tsconfig.app.json',stdin:{resolveDir:root,contents:`
    import '@angular/compiler';
    import {createEnvironmentInjector,signal} from '@angular/core';
    import {CallRuntimeService} from './src/core/services/call-runtime.service';
    import {CALLS_V1_CLIENT,WEBRTC_PLATFORM} from './src/core/interfaces/calls-v1';
    import {CallAudioPlaybackService} from './src/core/services/call-audio-playback.service';
    import {CallVolumePreferencesService} from './src/core/services/call-volume-preferences.service';
    import {CommunitySoundbiteService} from './src/core/services/community-soundbite.service';
    import {CallViewState} from './src/core/services/call-view-state.service';
    const context=new AudioContext();await context.resume();
    const tone=frequency=>{const oscillator=context.createOscillator(),output=context.createMediaStreamDestination();oscillator.frequency.value=frequency;oscillator.connect(output);oscillator.start();return output.stream;};
    const mic=tone(440);window.mic=mic;window.originalMic=mic.getAudioTracks()[0];
    const local={identityID:'local',deviceID:'local'},remote={identityID:'remote',deviceID:'remote'};
    const descriptor={callID:'call',channelID:'channel',generation:'1',localParticipant:local,participants:[local,remote],rtcConfiguration:{iceServers:[]}};
    const receiver=new RTCPeerConnection();window.receiver=receiver;let listener;const candidates=[];
    const receive=signal=>listener({...descriptor,sender:remote,recipient:local,...signal});
    receiver.onicecandidate=event=>{if(event.candidate)receive({kind:'ice_candidate',candidate:event.candidate.toJSON()});};
    const meter=context.createAnalyser(),silent=context.createGain();silent.gain.value=0;meter.connect(silent);silent.connect(context.destination);
    receiver.ontrack=event=>{if(event.track.kind==='audio'){const stream=new MediaStream([event.track]);const audio=document.createElement('audio');audio.autoplay=true;audio.muted=true;audio.srcObject=stream;document.body.append(audio);void audio.play();context.createMediaStreamSource(stream).connect(meter);}};
    window.rms=()=>{const data=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(data);return Math.sqrt(data.reduce((sum,n)=>sum+n*n,0)/data.length);};
    window.captures=[];window.captureMode='audio';
    const injector=createEnvironmentInjector([
      CallRuntimeService,CallViewState,
      {provide:CallVolumePreferencesService,useValue:{ready:()=>true,volume:()=>100}},
      {provide:CommunitySoundbiteService,useValue:{}},
      {provide:CallAudioPlaybackService,useValue:{outputDevice:signal(''),prepare(){},close(){},stopSoundbite(){},observeSpeaking:()=>()=>{}}},
      {provide:CALLS_V1_CLIENT,useValue:{negotiate:async()=>true,join:async()=>descriptor,leave:async()=>{},subscribeLifecycle:()=>()=>{},subscribeSignals:fn=>{listener=fn;return()=>{};},sendSignal:async signal=>{
        if(signal.kind==='ice_candidate'){if(receiver.remoteDescription)await receiver.addIceCandidate(signal.candidate);else candidates.push(signal.candidate);}
        if(signal.kind==='offer'){
          await receiver.setRemoteDescription(signal.description);
          for(const candidate of candidates.splice(0))await receiver.addIceCandidate(candidate);
          await receiver.setLocalDescription(await receiver.createAnswer());receive({kind:'answer',description:receiver.localDescription.toJSON()});
        }
      }}},
      {provide:WEBRTC_PLATFORM,useValue:{getUserMedia:async constraints=>constraints.audio?.deviceId ? tone(660) : mic,createPeerConnection:()=>new RTCPeerConnection(),getDisplayMedia:async constraints=>{
        window.captures.push(constraints);
        if(window.captureMode==='cancel')throw new DOMException('Cancelled','NotAllowedError');
        const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;canvas.getContext('2d').fillRect(0,0,64,64);
        const stream=canvas.captureStream(10);
        if(constraints.audio && window.captureMode==='audio')stream.addTrack(tone(880).getAudioTracks()[0]);
        return stream;
      }}}
    ]);
    window.calls=injector.get(CallRuntimeService);await window.calls.initialize();await window.calls.joinCall('channel');
    window.ready=true;
  `}});
  server=createServer((req,res)=>{if(req.url==='/test.js'){res.setHeader('Content-Type','text/javascript');res.end(bundled.outputFiles[0].text);}else res.end('<script type="module" src="/test.js"></script>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
  const page=await browser.newPage();page.on('pageerror',error=>t.diagnostic(error.stack));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(()=>window.ready,null,{timeout:5000});
  try {await page.waitForFunction(()=>window.rms()>0.1,null,{timeout:5000});}
  catch(error){t.diagnostic(JSON.stringify(await page.evaluate(async()=>({phase:window.calls.phase(),error:window.calls.error(),rms:window.rms(),peers:window.calls.peerViews().map(p=>({state:p.connectionState})),receiver:window.receiver.connectionState,stats:[...(await window.receiver.getStats()).values()].filter(r=>r.type==='inbound-rtp')}))));throw error;}
  await page.evaluate(()=>window.calls.setMicrophoneEnabled(false));
  await page.waitForFunction(()=>window.rms()<0.001);
  assert.equal(await page.evaluate(()=>window.calls.startScreenShare()),true);
  assert.equal(await page.evaluate(()=>window.captures[0].audio),false);
  // Cancelled recapture retains the original video and audio remains off.
  await page.evaluate(async()=>{window.original=window.calls.localScreenStream();window.captureMode='cancel';await window.calls.setScreenAudioEnabled(true);});
  assert.equal(await page.evaluate(()=>window.calls.localScreenStream()===window.original && !window.calls.screenAudioEnabled()),true);
  await page.evaluate(async()=>{window.captureMode='audio';await window.calls.setScreenAudioEnabled(true);});
  await page.waitForFunction(()=>window.rms()>0.1);
  assert.equal(await page.evaluate(()=>window.calls.screenAudioEnabled() && !window.calls.microphoneEnabled()),true);
  await page.evaluate(()=>window.calls.selectDevice('audioinput','replacement-mic'));
  assert.equal(await page.evaluate(()=>!window.calls.localStream().getAudioTracks()[0].enabled && window.originalMic.readyState==='ended'),true);
  await page.waitForFunction(()=>window.rms()>0.1);
  const captures=await page.evaluate(()=>window.captures.length);
  await page.evaluate(()=>window.calls.setScreenAudioEnabled(false));
  await page.waitForFunction(()=>window.rms()<0.001);
  assert.equal(await page.evaluate(()=>window.calls.screenSharing()),true);
  await page.evaluate(()=>window.calls.setScreenAudioEnabled(true));
  await page.waitForFunction(()=>window.rms()>0.1);
  assert.equal(await page.evaluate(()=>window.captures.length),captures,'existing audio track toggles without capture picker');
  await page.evaluate(()=>window.calls.stopScreenShare());
  await page.waitForFunction(()=>window.rms()<0.001);
  await page.evaluate(()=>window.calls.setMicrophoneEnabled(true));
  await page.waitForFunction(()=>window.rms()>0.1);
  // A source without audio is reported truthfully and remains a video share.
  await page.evaluate(async()=>{window.captureMode='silent';await window.calls.startScreenShare();});
  assert.equal(await page.evaluate(()=>window.calls.screenAudioEnabled()),false);
  assert.match(await page.evaluate(()=>window.calls.error()),/audio was not provided/);
  await page.evaluate(async()=>{window.finalScreen=window.calls.localScreenStream();await window.calls.leaveCall();});
  assert.equal(await page.evaluate(()=>window.finalScreen.getTracks().every(track=>track.readyState==='ended') && window.mic.getTracks().every(track=>track.readyState==='ended')),true);
});
