// Synthetic tracks use each authenticated local host for frame encryption and decryption.
import assert from 'node:assert/strict';
import {connectCentralHost} from '@pulchra/standard-library/central';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const {clients, call, generation, mediaPort, musicOnly=false} = JSON.parse(input);
const frameModule=await readFile(new URL(import.meta.resolve('@pulchra/standard-library/call-frames')));
const origin = createServer((req, res) => {
  if(req.url==='/frames.mjs'){res.writeHead(200,{'content-type':'text/javascript'});res.end(frameModule);return;}
  res.writeHead(200, {'content-type':'text/html'});
  res.end('<canvas width=160 height=120></canvas>');
});
await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({
  executablePath: process.env.PULCHRA_TEST_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--autoplay-policy=no-user-gesture-required', '--allow-loopback-in-peer-connection', '--mute-audio'],
});
let radio;
try {
  const hosts=clients.map(c=>connectCentralHost({endpoint:c.local,token:c.token}));
  const pages = await Promise.all(clients.map(async (_,index) => {
    if (musicOnly && index===0) {
      const {openRadio}=await import('../../morsbot/modules/music/runtime.mjs');
      radio=await openRadio({audioOnly:true});
      return radio.page;
    }
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:' + origin.address().port);
    return page;
  }));
  await Promise.all(pages.map(async (page, i) => {
    if (musicOnly && i===0) {
      const {publishRadioAudio}=await import('../../morsbot/modules/music/runtime.mjs');
      const checkClient={media:{frame:hosts[0].media.frame, transport:async(id,input)=>{
        await assert.rejects(hosts[0].media.transport(id,{...input,tracks:input.tracks.map(t=>({...t,sourceDevice:clients[1].device}))}),error=>error.status===403);
        return hosts[0].media.transport(id,input);
      }}};
      await publishRadioAudio(page,checkClient,{callId:call,generation,deviceId:clients[0].device,handle:clients[0].handle});
      await page.evaluate(()=>{window.pc=window.radioConnection;window.opened={audio:0,video:0};});
      return;
    }
    await page.exposeFunction('hostFrame',async fields=>(await hosts[i].media.frame(call,{...fields,handle:clients[i].handle,generation})).data);
    const request = await page.evaluate(async ({own, other, i, musicOnly}) => {
      const pc = new RTCPeerConnection({iceServers: [], encodedInsertableStreams: true});
      window.pc = pc;
      pc.ontrack = ({track}) => {
        const element = document.createElement(track.kind);
        element.autoplay = true;
        element.srcObject = new MediaStream([track]);
        document.body.appendChild(element);
        element.play().catch(e => window.mediaError = e.name);
      };
      window.opened = {audio: 0, video: 0};
      const {pipeCallFrames}=await import('/frames.mjs');
      function transform(endpoint, kind, send) {
        pipeCallFrames(endpoint, async data=>{
          const result=await window.hostFrame({kind:kind==='audio'?'opus':'vp8',action:send?'seal':'open',sourceDevice:send?own:other,data});
          if (!send) window.opened[kind]++;
          return result;
        }).catch(error=>window.mediaError=error.message);
      }
      const canvas = document.querySelector('canvas');
      const ctx = canvas.getContext('2d');
      let red = i * 80;
      setInterval(() => {ctx.fillStyle = 'rgb(' + (++red % 256) + ',40,100)';ctx.fillRect(0,0,160,120);},80);
      const audio = new AudioContext();
      await audio.resume();
      const oscillator = audio.createOscillator(), destination = audio.createMediaStreamDestination();
      oscillator.frequency.value = 400 + i * 300;
      oscillator.connect(destination); oscillator.start();
      const rows = [];
      for (const track of [destination.stream.getAudioTracks()[0], canvas.captureStream(12).getVideoTracks()[0]]) {
        const kind = track.kind;
        if (musicOnly && kind!=='audio') continue;
        for (const send of [true,false]) {
          if (musicOnly && send !== (i===0)) continue;
          const t = pc.addTransceiver(send ? track : kind,{direction:send?'sendonly':'recvonly'});
          const mime = kind==='video'?'video/vp8':'audio/opus';
          t.setCodecPreferences(RTCRtpSender.getCapabilities(kind).codecs.filter(c => c.mimeType.toLowerCase()===mime));
          transform(send?t.sender:t.receiver,kind,send);
          rows.push({t,kind,sourceDevice:send?own:other});
        }
      }
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      return {offer, tracks:rows.map(({t,...row})=>({...row,mid:t.mid}))};
    },{i,own:clients[i].device,other:clients[1-i].device,musicOnly});
    const negotiate = (changes = {}) => fetch(clients[i].local+'/v1/media/calls/'+call+'/transport',{
      method:'POST',headers:{authorization:'Bearer '+clients[i].token,'content-type':'application/json'},
      body:JSON.stringify({...request,generation,handle:clients[i].handle,...changes}),
    });
    if (i===0) {
      assert.equal((await negotiate({handle:clients[1].handle})).status,403,'other host handle denied');
      assert.equal((await negotiate({tracks:request.tracks.map(t=>({...t,sourceDevice:''}))})).status,403,'unlisted source denied');
    }
    if (musicOnly) {
      const otherSource=clients[1].device;
      assert.equal((await negotiate({tracks:request.tracks.map(t=>({...t,sourceDevice:otherSource}))})).status,403,'human publication and bot subscription denied');
    }
    const response = await negotiate();
    if (!response.ok) throw new Error('Authenticated host signaling HTTP '+response.status+' '+(await response.text()).slice(0,100));
    await page.evaluate(answer=>window.pc.setRemoteDescription(answer),await response.json());
  }));
  const observations = await Promise.all(pages.map(async (page,index) => {
    await page.evaluate(async ({musicOnly,index}) => {
      const deadline = performance.now()+6500;
      let inbound;
      do {
        inbound=[...(await pc.getStats()).values()].filter(s=>s.type==='inbound-rtp');
        if (window.mediaError) throw Error(window.mediaError);
        if (musicOnly && index===0 && pc.connectionState==='connected') return;
        if (opened.audio>=4 && inbound.some(s=>s.kind==='audio' && s.totalSamplesReceived>0 && s.totalAudioEnergy>0) && (musicOnly || (opened.video>=2 && inbound.some(s=>s.kind==='video' && s.framesDecoded>0)))) return;
        await new Promise(resolve=>setTimeout(resolve,80));
      } while(performance.now()<deadline);
      throw Error('Playback deadline '+JSON.stringify({connection:pc.connectionState,opened,inbound:inbound.map(s=>[s.kind,s.packetsReceived,s.totalSamplesReceived,s.totalAudioEnergy,s.framesDecoded])}));
    },{musicOnly,index});
    return page.evaluate(async ()=>{
      const stats = [...(await window.pc.getStats()).values()];
      const pair=stats.find(s=>s.id===stats.find(t=>t.type==='transport')?.selectedCandidatePairId);
      const selected=stats.find(s=>s.type==='remote-candidate' && s.id===pair?.remoteCandidateId);
      return {selected:{port:selected?.port,protocol:selected?.protocol,address:selected?.address},opened:window.opened,error:window.mediaError,decoded:stats.find(s=>s.type==='inbound-rtp'&&s.kind==='video')?.framesDecoded,
        audioSamples:stats.find(s=>s.type==='inbound-rtp'&&s.kind==='audio')?.totalSamplesReceived,
        remote:stats.filter(s=>s.type==='remote-candidate').map(s=>({address:s.address,port:s.port,protocol:s.protocol}))};
    });
  }));
  for (const [index,row] of observations.entries()) {
    assert.equal(row.error,undefined);
    if (musicOnly && index===0) {
      assert.equal(row.audioSamples,undefined);
      assert.equal(row.decoded,undefined);
    }
    else assert.ok((musicOnly || row.decoded>0) && row.audioSamples>0,JSON.stringify(row));
    assert.deepEqual(row.selected,{port:mediaPort,protocol:'udp',address:'127.0.0.1'});
  }
  console.log(JSON.stringify({peers:2,observations}));
} finally {
  await radio?.close();
  await browser.close();
  origin.closeAllConnections();
  await new Promise(resolve=>origin.close(resolve));
}
