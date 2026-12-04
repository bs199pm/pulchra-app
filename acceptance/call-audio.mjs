import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {onCleanup} from './test-workspace.mjs';

test('production call audio attenuates, boosts and mutes a real received WebRTC stream', {timeout:45000},async t=>{
  let server,browser;
  onCleanup(t,async attempt=>{
    await attempt(()=>browser?.close());await attempt(()=>server?.closeAllConnections());
    if(server?.listening)await attempt(()=>new Promise(resolve=>server.close(resolve)));
  });
  const root=fileURLToPath(new URL('../',import.meta.url));
  const bundled=await build({absWorkingDir:root,bundle:true,write:false,format:'esm',platform:'browser',tsconfig:'tsconfig.app.json',
    stdin:{resolveDir:root,contents:`
      import '@angular/compiler';
      import {createEnvironmentInjector} from '@angular/core';
      import {CALL_AUDIO_CONTEXT,CallAudioPlaybackService} from './src/core/services/call-audio-playback.service';
      const context=new AudioContext(), meter=context.createAnalyser();
      const silent=context.createGain();silent.gain.value=0;meter.connect(silent);silent.connect(context.destination);
      window.playbackContext=context;
      // Measure the exact output of the production gain graph without playing
      // test tones through the user's physical speakers.
      const injector=createEnvironmentInjector([
        CallAudioPlaybackService,
        {provide:CALL_AUDIO_CONTEXT,useValue:()=>({
          get state(){return context.state;},destination:meter,
          createGain:()=>context.createGain(),createMediaStreamSource:s=>context.createMediaStreamSource(s),
          resume:()=>context.resume(),close:()=>context.close()
        })}
      ]);
      window.playback=injector.get(CallAudioPlaybackService);
      window.rms=()=>{const data=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(data);return Math.sqrt(data.reduce((sum,n)=>sum+n*n,0)/data.length);};
    `}});
  server=createServer((req,res)=>{
    if(req.url==='/audio.js'){res.setHeader('Content-Type','text/javascript');res.end(bundled.outputFiles[0].text);}
    else res.end('<!doctype html><script type="module" src="/audio.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  try{await page.waitForFunction(()=>window.playback,null,{timeout:5000});}
  catch(error){t.diagnostic(JSON.stringify(errors));throw error;}
  await page.evaluate(async()=>{
    const context=new AudioContext();await context.resume();
    const oscillator=context.createOscillator(), capture=context.createMediaStreamDestination();
    oscillator.connect(capture);oscillator.start();
    const sender=new RTCPeerConnection(),receiver=new RTCPeerConnection();
    window.receiver=receiver;
    sender.onicecandidate=e=>{if(e.candidate)void receiver.addIceCandidate(e.candidate);};
    receiver.onicecandidate=e=>{if(e.candidate)void sender.addIceCandidate(e.candidate);};
    receiver.ontrack=async e=>{
      const audio=document.createElement('audio');audio.autoplay=true;audio.muted=true;
      document.body.append(audio);window.sink=window.playback.attach(audio);
      window.sink.setStream(e.streams[0]);window.sink.setVolume(100);await audio.play();
    };
    sender.addTrack(capture.stream.getAudioTracks()[0],capture.stream);
    await sender.setLocalDescription(await sender.createOffer());
    await receiver.setRemoteDescription(sender.localDescription);
    await receiver.setLocalDescription(await receiver.createAnswer());
    await sender.setRemoteDescription(receiver.localDescription);
  });
  try {await page.waitForFunction(()=>window.rms()>0.1,null,{timeout:10000});}
  catch(error){t.diagnostic(JSON.stringify(await page.evaluate(async()=>({
    state:window.playbackContext.state,rms:window.rms(),
    audio:[...document.querySelectorAll('audio')].map(a=>({muted:a.muted,paused:a.paused,time:a.currentTime,volume:a.volume})),
    stats:[...(await window.receiver.getStats()).values()].filter(r=>r.type==='inbound-rtp'),
  }))));t.diagnostic(JSON.stringify(errors));throw error;}
  async function measure(percent) {
    return page.evaluate(async percent=>{
      window.sink.setVolume(percent);
      await new Promise(resolve=>setTimeout(resolve,250));
      const samples=[];
      for(let n=0;n<10;n++){samples.push(window.rms());await new Promise(resolve=>setTimeout(resolve,20));}
      return samples.reduce((sum,n)=>sum+n,0)/samples.length;
    },percent);
  }
  const full=await measure(100),half=await measure(50),muted=await measure(0),boost=await measure(200);
  t.diagnostic(JSON.stringify({full,half,boost,muted}));
  assert.ok(half/full>0.45&&half/full<0.55,'50% scales received audio amplitude by half');
  assert.equal(muted,0);
  assert.equal(await page.locator('audio').evaluate(audio=>audio.muted),true);
  assert.ok(boost/full>1.9&&boost/full<2.1,'200% doubles received audio amplitude');
});
