import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {openRadio, installPeers} from '../../morsbot/modules/music/runtime.mjs';
import {serveFrontend} from './fixtures/legacy-http/static.mjs';
import {onCleanup} from './test-workspace.mjs';

test('listeners search independently and queue songs inside an isolated call activity', {timeout:180000}, async t => {
  let radio, browser, server;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close()); await attempt(() => radio?.close());
    await attempt(() => server?.closeAllConnections());
    if(server?.listening)await attempt(() => new Promise(resolve=>server.close(resolve)));
  });
  const bundle=await build({stdin:{contents:"export {CallActivity} from '@pulchra/standard-library/activities'; export {connectActivityFrame} from './src/core/services/call-activity-frame';",resolveDir:process.cwd()},bundle:true,write:false,platform:'browser',format:'esm'});
  const code=bundle.outputFiles[0].text;
  server=createServer((req,res)=>{
    if(req.url==='/client.js'){res.setHeader('Content-Type','text/javascript');res.end(code);}
    else if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Voice call activity acceptance</title><body>');}
    else void serveFrontend(fileURLToPath(new URL('../public',import.meta.url)),req,res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  radio = await openRadio();
  const songs=await radio.page.evaluate(()=>window.radioPlayer.state().queue);
  const song=songs[2], query=song.title.slice(0,Math.min(40,song.title.length));
  browser = await chromium.launch({channel:'msedge',headless:true});
  const listeners=new Map();
  const errors=[];
  const sender={identity_id:'bot',device_id:'bot'};
  async function listener(name){
    const page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(15000);
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    const participant={identity_id:name,device_id:name};listeners.set(name,{page,participant});
    await page.goto(url);
    await page.exposeFunction('send', signal => radio.page.evaluate(s => window.musicAccept(s), {sender:participant,...signal}));
    await page.evaluate(async () => {
      const {CallActivity,connectActivityFrame}=await import('/client.js');
      const pc=new RTCPeerConnection({iceServers:[]});window.pc=pc;
      const activity=new CallActivity(pc,()=>{});window.activity=activity;
      window.activityTimings=[];
      // Hold artwork indefinitely: UI responsiveness must not depend on images.
      const artworkReady = new Promise(resolve => {window.releaseArtwork = resolve;});
      const resource=activity.resource.bind(activity);
      activity.resource=async path=>{
        const start=performance.now();
        const timing={path,start};window.activityTimings.push(timing);
        try {if(path.startsWith('/archive/')) await artworkReady; const value=await resource(path);Object.assign(timing,{ms:performance.now()-start,bytes:value.size});return value;}
        catch(error){Object.assign(timing,{ms:performance.now()-start,error:error.message});throw error;}
      };
      window.measureArtwork=async path=>{
        const start=performance.now();
        const blob=await resource(path);
        const url=URL.createObjectURL(blob), image=new Image(); image.src=url;
        await image.decode(); URL.revokeObjectURL(url);
        return {bytes:blob.size,transferAndDecodeMs:performance.now()-start};
      };
      window.openActivity=(width=1200,height=800)=>{
        window.activityOpened=performance.now();
        const frame=document.createElement('iframe');frame.title='Music player';frame.setAttribute('sandbox','allow-scripts allow-forms');
        frame.style=`width:${width}px;height:${height}px`;
        frame.src='/call-activity/index.html';
        frame.addEventListener('load',()=>{window.closeActivity=connectActivityFrame(frame,activity);},{once:true});
        document.body.append(frame);
      };
      const pending=[];
      pc.onicecandidate=e=>{if(e.candidate)window.send({signal_kind:'ice_candidate',payload:{candidate:e.candidate.toJSON()}});};
      window.accept=async s=>{
        if(s.signal_kind==='offer'||s.signal_kind==='answer'){
          await pc.setRemoteDescription(s.payload.description);
          for(const c of pending.splice(0))await pc.addIceCandidate(c);
          if(s.signal_kind==='offer'){
            await pc.setLocalDescription(await pc.createAnswer());
            await window.send({signal_kind:'answer',payload:{description:pc.localDescription.toJSON()}});
          }
        }else if(s.signal_kind==='ice_candidate'){
          if(pc.remoteDescription)await pc.addIceCandidate(s.payload.candidate);else pending.push(s.payload.candidate);
        }
      };
    });
    return page;
  }
  const first=await listener('first');
  await installPeers(radio.page,{local_participant:sender,participants:[sender,listeners.get('first').participant],rtc_configuration:{iceServers:[]}},
    s=>listeners.get(s.recipient.identity_id).page.evaluate(s=>window.accept(s),s));
  await first.waitForFunction(()=>window.activity.page?.title==='Music player');
  const initialSong=await radio.page.evaluate(()=>window.radioPlayer.state().current);
  t.diagnostic(JSON.stringify({singleArtwork:await first.evaluate(path=>window.measureArtwork(path),initialSong.albumArt)}));
  await first.evaluate(()=>window.openActivity(600,280));
  const ui=first.frameLocator('iframe');
  // A localhost pass after downloading the entire queue's artwork is not usable
  // startup. Measure from panel open, not from the end of the asset transfers.
  try {
    await first.frames()[1].waitForFunction(()=>[...document.styleSheets].some(sheet=>sheet.href?.startsWith('blob:')),null,{timeout:2000});
    t.diagnostic(JSON.stringify({stylesheetMs:await first.evaluate(()=>performance.now()-window.activityOpened)}));
    await ui.locator('.song-name').filter({hasNotText:'Loading'}).waitFor({timeout:2000});
    const startupMs=await first.evaluate(()=>performance.now()-window.activityOpened);
    t.diagnostic(JSON.stringify({startupMs}));
    assert.ok(startupMs<2000,`Player metadata must render within 2 seconds, took ${startupMs.toFixed(0)} ms`);
  } finally {
    t.diagnostic(JSON.stringify({errors,resources:await first.evaluate(()=>window.activityTimings)}));
  }
  await first.frames()[1].evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,100)))));
  const compactRequests=await first.evaluate(()=>window.activityTimings.filter(item=>item.path.startsWith('/archive/')).map(item=>item.path));
  assert.deepEqual(compactRequests,[initialSong.albumArt],'compact player must fetch only its visible cover, not hidden portrait or queue');
  t.diagnostic(JSON.stringify({compactArtworkRequests:compactRequests.length}));
  await first.locator('iframe').evaluate(frame=>{frame.style.width='1200px';frame.style.height='800px';});
  await first.frames()[1].evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,100)))));
  const visibleQueue=await first.frames()[1].evaluate(()=>[...document.querySelectorAll('.queue-list .queue-song')].filter(row=>{
    const r=row.querySelector('img').getBoundingClientRect();
    return r.width>0 && r.height>0 && r.bottom>0 && r.top<innerHeight && r.right>0 && r.left<innerWidth;
  }).map(row=>row.dataset.song));
  const visibleArtwork=new Set([initialSong.albumArt,initialSong.artistArt,...songs.filter(song=>visibleQueue.includes(song.audioSrc)).map(song=>song.albumArt)]);
  const expandedRequests=await first.evaluate(()=>window.activityTimings.filter(item=>item.path.startsWith('/archive/')).map(item=>item.path));
  assert.deepEqual(new Set(expandedRequests),visibleArtwork,'expanded player fetches visible queue covers only');
  t.diagnostic(JSON.stringify({expandedArtworkRequests:expandedRequests.length,visibleQueueImages:visibleQueue.length,totalQueueSongs:songs.length}));
  const offscreenSong=[...songs].reverse().find(song=>!visibleArtwork.has(song.albumArt));
  assert.ok(offscreenSong,'archive should include a cover outside the visible queue');
  await first.frames()[1].evaluate(()=>{location.hash='#queue';});
  await ui.locator('.queue-page').waitFor({state:'visible'});
  const offscreenRow=ui.locator('.queue-page-list > li[data-song=' + JSON.stringify(offscreenSong.audioSrc) + ']');
  assert.equal(await first.evaluate(path=>window.activityTimings.some(item=>item.path===path),offscreenSong.albumArt),false);
  await offscreenRow.scrollIntoViewIfNeeded();
  await first.waitForFunction(path=>window.activityTimings.some(item=>item.path===path),offscreenSong.albumArt);
  await first.frames()[1].evaluate(()=>{location.hash='';});
  await ui.locator('.current-song').waitFor({state:'visible'});
  // A listener who joins after the bot sends the offer instead of receiving it.
  const second=await listener('second');
  await radio.page.evaluate(participants=>window.musicRoster(participants),[sender,...Array.from(listeners.values(),item=>item.participant)]);
  await second.evaluate(async()=>{
    await window.pc.setLocalDescription(await window.pc.createOffer());
    await window.send({signal_kind:'offer',payload:{description:window.pc.localDescription.toJSON()}});
  });
  await second.waitForFunction(()=>window.activity.page?.title==='Music player');
  await second.evaluate(()=>window.openActivity());
  const other=second.frameLocator('iframe');
  await other.locator('.song-name').filter({hasNotText:'Loading'}).waitFor({timeout:45000});
  await first.evaluate(audioSrc=>window.activity.request('remove',{audioSrc}),song.audioSrc);
  await other.getByRole('searchbox',{name:'Search by artist, album, or song'}).fill('independent draft');
  await ui.getByRole('searchbox',{name:'Search by artist, album, or song'}).fill(query);
  const searchStarted=performance.now();
  await ui.getByRole('searchbox').press('Enter');
  try {
    await ui.locator('button[data-queue-source=' + JSON.stringify(song.audioSrc) + ']').waitFor({timeout:2000});
    assert.ok(performance.now()-searchStarted<2000,'Search results must be usable within 2 seconds');
    await ui.locator('button[data-queue-source=' + JSON.stringify(song.audioSrc) + ']').click();
  }
  catch(error){
    t.diagnostic(JSON.stringify({errors,body:await ui.locator('body').innerText(),
      direct:await first.evaluate(query=>window.activity.request('search',{q:query}),query).catch(error=>error.message)}));
    throw error;
  }
  await ui.locator('.queue-list li').first().filter({hasText:song.title}).waitFor();
  await other.locator('.queue-list li').first().filter({hasText:song.title}).waitFor();
  assert.equal(await other.getByRole('searchbox',{name:'Search by artist, album, or song'}).inputValue(),'independent draft');
  assert.equal(await radio.page.evaluate(()=>window.radioPlayer.state().queue[0].audioSrc),song.audioSrc);
  // Search, queue changes, and playback work while every artwork is stalled.
  const playbackStarted=performance.now();
  await ui.getByRole('button',{name:'Pause',exact:true}).filter({visible:true}).first().click();
  await ui.getByRole('button',{name:'Play',exact:true}).filter({visible:true}).first().waitFor({timeout:2000});
  await ui.getByRole('button',{name:'Play',exact:true}).filter({visible:true}).first().click();
  await ui.getByRole('button',{name:'Pause',exact:true}).filter({visible:true}).first().waitFor({timeout:2000});
  t.diagnostic(JSON.stringify({playbackRoundTripMs:performance.now()-playbackStarted,artwork:'withheld'}));
  assert.ok((await first.evaluate(()=>window.activityTimings.filter(item=>item.path.startsWith('/archive/')))).every(item=>item.ms===undefined));
  await first.evaluate(()=>window.releaseArtwork());
  await second.evaluate(()=>window.releaseArtwork());
  const frame=first.frames()[1];
  await frame.waitForFunction(()=>document.querySelector('.album-art').naturalWidth>0);
  assert.equal(await frame.locator('audio').getAttribute('src'),null,'audio stays in the call mixer');
  // Exercise the actual player at tile and fullscreen sizes without replacing it.
  await first.locator('iframe').evaluate(frame=>{frame.style.width='600px';frame.style.height='340px';});
  await ui.getByRole('searchbox').fill('test search');
  await first.locator('iframe').evaluate(frame=>{frame.style.width='1200px';frame.style.height='800px';});
  assert.equal(await ui.getByRole('searchbox').inputValue(),'test search');
  await ui.getByRole('searchbox').fill('');
  await ui.getByRole('button',{name:'Pause',exact:true}).filter({visible:true}).first().click();
  await radio.page.waitForFunction(()=>window.radioPlayer.state().paused);
  await ui.getByRole('button',{name:'Play',exact:true}).filter({visible:true}).first().click();
  await radio.page.waitForFunction(()=>!window.radioPlayer.state().paused);
  await ui.locator('.artist-name').click();
  await ui.locator('.artist-overview').waitFor();
  await ui.locator('.overview-summary').filter({hasText:'releases'}).waitFor();
  await mkdir(new URL('../test-results/',import.meta.url),{recursive:true});
  await frame.evaluate(()=>Promise.all(document.getAnimations().map(animation=>animation.finished.catch(()=>{}))));
  await first.locator('iframe').screenshot({path:new URL('../test-results/call-player.png',import.meta.url).pathname.replace(/^\/([A-Z]:)/,'$1')});

  assert.equal(await frame.evaluate(()=>{try{return parent.document.body!==null;}catch{return false;}}),false,'page cannot access the frontend');
  assert.equal(await frame.evaluate(async()=>{try{await fetch('/api/account');return true;}catch{return false;}}),false,'page cannot contact the host bridge');
  await assert.rejects(first.evaluate(()=>window.activity.request('enqueue',{id:'forged'})),/Invalid arguments/);
  await radio.page.evaluate(()=>window.musicRoster([]));
  await first.waitForFunction(()=>window.activity.page===null);
  await assert.rejects(first.evaluate(()=>window.activity.request('state',{})),/disconnected/);
  t.diagnostic('Real radio, two WebRTC peers, production activity transport and sandbox: search, queue, pause/resume controls, artist pages, independent inputs, late join, isolation and disconnect passed.');
});
