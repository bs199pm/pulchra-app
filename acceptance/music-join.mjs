import test from 'node:test';
import {createServer, request as httpRequest} from 'node:http';
import assert from 'node:assert/strict';
import {randomUUID, randomBytes} from 'node:crypto';
import {chromium} from 'playwright-core';
import {chromium as radioChromium} from '../../morsbot/node_modules/playwright-core/index.mjs';
import {startAccountHost, startHost} from '@pulchra/standard-library';
import {setTimeout as delay} from 'node:timers/promises';
import {writeJson} from '@pulchra/standard-library/storage';
import {runClient, channelClient} from '@pulchra/standard-library';
import {slashCommands} from '../../morsbot/node_modules/@pulchra/standard-library/src/command.mjs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {MusicModule} from '../../morsbot/dist/modules/music.js';
import {startRadioCall} from '../../morsbot/dist/modules/music/runtime.mjs';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {SDK_BINDING} from '../src/core/interfaces/sdk-binding.ts';
import {testDirectory, onCleanup} from './test-workspace.mjs';
import {cleanupCredentials} from './cleanup-credentials.mjs';

// Run while Angular is served on 4200; all host traffic uses an isolated bridge.
test(`/music join shows its activity identity within the frontend (${process.env.MUSIC_ACCEPTANCE_OBSERVER === '1' ? 'observer' : 'existing call'})`, {timeout:180000}, async t=>{
  const dataRoot=await testDirectory(t,'music-join-');
  const credentialService=`pulchra-account-acceptance-${randomUUID()}`;
  const peerRoot=await testDirectory(t,'music-join-peer-');
  let host,bridge,browser,peer,proxy,module,botClient,runner;
  const stop=new AbortController();
  onCleanup(t,async attempt=>{
    stop.abort();
    await attempt(()=>runner);
    await attempt(()=>module?.leave({client:botClient,channelId:botClient.channelId,replyPrivate:async()=>{}}));
    await attempt(()=>browser?.close());
    await attempt(()=>proxy?.closeAllConnections());
    if(proxy?.listening)await attempt(()=>new Promise(resolve=>proxy.close(resolve)));
    await attempt(()=>peer?.stop());
    await attempt(()=>bridge?.stop());
    await attempt(()=>host?.stop());
    await attempt(()=>bridge?.server.closeAllConnections());
    if(bridge?.server.listening)await attempt(()=>new Promise(resolve=>bridge.server.close(resolve)));
    await attempt(()=>cleanupCredentials(credentialService));
    await attempt(()=>cleanupCredentials(credentialService+'-peer'));
  });
  host=await startAccountHost({consent:true},{dataRoot,credentialService,listenerPort:58861,signal:t.signal,...(process.env.PULCHRA_TEST_HOST?{binary:process.env.PULCHRA_TEST_HOST}:{})});
  const username='MusicJoinAcceptance',passphrase=`Acceptance!7${randomBytes(24).toString('hex')}`;
  await host.request('account.enroll',{username,passphrase,enable_mfa:false,enable_windows_hello:false,focus_pin:'2468'});
  await host.request('community.create',{display_name:'Music join acceptance',description:'',visibility:'private'});
  await host.request('core.handshake',SDK_BINDING);
  let owner=await host.connectCommunity();
  const invites=await owner.client.community.invites({kind:'create',use_limit:1,approval_mode:'approval_required'});
  const pending=Promise.withResolvers();
  const joining=startHost({authentication:{kind:'bot',username:'CallPeer',passphrase:`Test!9${randomBytes(24).toString('hex')}`},
    consent:true,community_access:true,invite_uri:invites.items[0].invite_uri,requested_permissions:'195'},
    {dataRoot:peerRoot,credentialService:credentialService+'-peer',listenerPort:58862,signal:t.signal,onPending:pending.resolve,...(process.env.PULCHRA_TEST_HOST?{binary:process.env.PULCHRA_TEST_HOST}:{})});
  joining.catch(pending.reject);
  await pending.promise;
  let admission;const deadline=Date.now()+20000;
  while(!admission){
    admission=(await owner.client.community.joins({kind:'list'})).rows.find(row=>row.username==='CallPeer');
    if(!admission){assert.ok(Date.now()<deadline,'Peer admission');await delay(100);}
  }
  await owner.client.community.joins({kind:'review',host_device:admission.host_device,request_id:admission.request_id,
    identity_id:admission.identity_id,device_id:admission.device_id,approve:true});
  peer=await joining;
  await owner.renewCredential();
  // Admission completion precedes authorization synchronization. Establish
  // call readiness before opening the UI; do not replay a call-start mutation.
  const negotiationDeadline=Date.now()+30000;
  for(;;){
    try{
      await owner.client.call.request({contract:'calls_v1',message:{kind:'handshake_request',args:{value:{extension:'pulchra.calls.v1'}}}});
      break;
    }catch(error){if(Date.now()>=negotiationDeadline)throw error;await delay(500);}
  }
  await owner.client.message.handshake({contract:'app-api/0.5',message:{kind:'handshake_request',args:{value:SDK_BINDING}}});
  const channels=await owner.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'channels',args:{page:{cursor:null,limit:100}}}}}}});
  const channel=channels.message.args.value.args.value.rows.find(row=>row.channel_id==='channel05_'+admission.bot_channel);
  assert.ok(channel);
  const request=async(client,kind,value)=>(await client.call.request({contract:'calls_v1',message:{kind,args:{value}}})).message.args.value;
  await request(peer.client,'handshake_request',{extension:'pulchra.calls.v1'});
  await peer.client.message.handshake({contract:'app-api/0.5',message:{kind:'handshake_request',args:{value:SDK_BINDING}}});
  const readyDeadline=Date.now()+30000;
  for(;;){
    await peer.renewCredential();
    const result=await peer.client.message.query({contract:'app-api/0.5',message:{kind:'query_request',args:{value:{query:{kind:'channels',args:{page:{cursor:null,limit:100}}}}}}});
    const ready=result.message.args.value.args.value.rows.find(row=>row.channel_id===channel.channel_id);
    if(ready && (Number(ready.permissions)&64))break;
    assert.ok(Date.now()<readyDeadline,JSON.stringify({ready}));await delay(500);
  }

  bridge=createBridge({launch:async()=>host,frontendRoot:fileURLToPath(new URL('../public/',import.meta.url))});
  await new Promise((resolve,reject)=>{bridge.server.once('error',reject);bridge.server.listen(0,'127.0.0.1',resolve);});
  proxy=createServer((req,res)=>{
    const upstream=httpRequest({hostname:'127.0.0.1',port:req.url.startsWith('/api/') || req.url.startsWith('/call-activity/')?bridge.server.address().port:4200,
      path:req.url,method:req.method,headers:{...req.headers,host:'127.0.0.1:4200',origin:'http://127.0.0.1:4200'}},reply=>{
      res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);
    });
    upstream.on('error',()=>res.destroy());res.on('close',()=>upstream.destroy());req.pipe(upstream);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  const page=await browser.newPage();
  const openChannelPage = async name => {
    const tab=page.getByRole('tab',{name,exact:true});
    if (await tab.isVisible()) await tab.click();
    else {
      await page.getByRole('button',{name:'Open channel views menu',exact:true}).click();
      await page.getByRole('menuitem',{name,exact:true}).click();
    }
  };
  await page.addInitScript(() => {
    window.musicAcceptanceMeters=[];
    const connect=AudioNode.prototype.connect;
    AudioNode.prototype.connect=function(destination,...args) {
      if(destination===this.context.destination) {
        const meter=this.context.createAnalyser();meter.fftSize=1024;
        connect.call(this,meter);
        window.musicAcceptanceMeters.push(meter);
      }
      return connect.call(this,destination,...args);
    };
    const NativeAudio = window.AudioContext;
    window.musicAcceptanceContexts=[];
    window.AudioContext=class extends NativeAudio {
      constructor(...args) {super(...args);window.musicAcceptanceContexts.push(this);}
    };
    const NativePeer = window.RTCPeerConnection;
    window.musicAcceptancePeers = [];
    window.RTCPeerConnection = class extends NativePeer {
      constructor(...args) {super(...args); window.musicAcceptancePeers.push(this);}
    };
  });
  await page.goto(`http://127.0.0.1:${proxy.address().port}`);
  await page.locator('focus-lock-screen').waitFor({timeout:20000});
  await page.getByLabel('Pulchra PIN',{exact:true}).fill('2468');
  await page.getByRole('button',{name:'Unlock',exact:true}).click();
  await page.waitForURL('**/message-boards');
  owner=await host.connectCommunity();
  botClient=channelClient(peer.client,channel.channel_id.replace('channel05_',''));
  const settingsRoot=await testDirectory(t,'music-settings-');
  const settingsURL=pathToFileURL(settingsRoot+'/');
  await writeJson(new URL(`${botClient.communityId}/settings.json`,settingsURL),{enabled:true,channelId:botClient.channelId});
  const timings=[];
  let radioBrowser;
  const launchRadioBrowser=radioChromium.launch.bind(radioChromium);
  radioChromium.launch=async options=>radioBrowser=await launchRadioBrowser(options);
  t.after(()=>{radioChromium.launch=launchRadioBrowser;});
  module=new MusicModule(settingsURL,async(...args)=>{
    timings.push({stage:'handler',ms:performance.now()});
    const client=args[0];
    const original=client.call.request.bind(client.call);
    // Instrument this call without altering the transport or its return values.
    const traced={...client,call:{request:async body=>{
      const start=performance.now();
      try{return await original(body);}finally{timings.push({stage:body.message.kind,signal:body.message.args.value.signal_kind,ms:performance.now(),durationMs:performance.now()-start});}
    }}};
    return startRadioCall(traced,args[1]);
  });
  assert.equal(slashCommands(module).length,3,'Read decorators using the same SDK instance as Morsbot');
  const ready=Promise.withResolvers();
  runner=runClient(peer.client,{commands:slashCommands(module),onReady:()=>ready.resolve()},{signal:stop.signal,log:message=>t.diagnostic(message)});
  runner.catch(ready.reject);
  await ready.promise;
  const catalogRevision=(await peer.client.command.request({kind:'own_catalog'})).record.id;
  let catalog;
  for(let n=0;n<100;n++){
    catalog=(await owner.client.command.request({kind:'catalog',channel_id:botClient.channelId})).rows.find(row=>row.id===catalogRevision);
    if(catalog)break;
    await delay(100);
  }
  assert.ok(catalog,'Music command catalog reaches frontend owner');
  if (process.env.MUSIC_ACCEPTANCE_OBSERVER !== '1') {
    await openChannelPage('Voice Chat');
    await page.getByRole('button',{name:'Join call',exact:true}).click();
    await page.getByRole('button',{name:'Leave call',exact:true}).waitFor();
  }
  await openChannelPage('Channel Messages');
  await page.locator('send-message [contenteditable="true"]').fill('/music join');
  await page.getByRole('option',{name:/^\/music join:/}).click();
  const started=performance.now();
  const sending=page.getByRole('button',{name:'Send message',exact:true}).press('Enter',{timeout:5000}).then(()=>null,error=>({message:error.message}));
  try {
    await page.locator('channel-list .voice-participant').filter({hasText:'CallPeer'}).waitFor({timeout:20000});
    const visibleMs=performance.now()-started;
    t.diagnostic(JSON.stringify({visibleMs}));
    const bot = page.locator('channel-list .voice-participant').filter({hasText:'CallPeer'});
    const icon = bot.getByRole('img', {name:'Pulchra Radio', exact:true});
    await icon.waitFor({timeout:Math.max(1,20000-(performance.now()-started))});
    const activityMs=performance.now()-started;
    let audioMs;
    t.diagnostic(JSON.stringify({activityMs}));
    if (process.env.MUSIC_ACCEPTANCE_OBSERVER !== '1') {
      while (!await page.evaluate(async () => {
        for (const pc of window.musicAcceptancePeers) {
          const stats = [...(await pc.getStats()).values()];
          if (stats.some(row => row.type === 'inbound-rtp' && row.kind === 'audio' && row.bytesReceived > 0)
            && window.musicAcceptanceMeters.some(meter=>{
              const samples=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(samples);
              return samples.some(sample=>Math.abs(sample)>0.001);
            })) return true;
        }
        return false;
      })) {
        assert.ok(performance.now()-started<20000,'Listener did not receive audio; diagnostic deadline exceeded');
        await delay(50);
      }
      audioMs=performance.now()-started;
      t.diagnostic(JSON.stringify({audioMs}));
    }
    assert.ok(visibleMs<5000 && activityMs<5000 && (audioMs===undefined || audioMs<5000),
      `Music must be visible and streaming within five seconds: ${JSON.stringify({visibleMs,activityMs,audioMs})}`);
    assert.equal(await icon.evaluate(image => image.tagName === 'IMG' && image.complete && image.naturalWidth > 0), true);
    assert.equal(await bot.getByRole('img', {name:'Sharing screen', exact:true}).count(), 0);
    await icon.hover();
    await page.getByRole('tooltip').filter({hasText:'Pulchra Radio'}).waitFor();
    await page.screenshot({path:'test-results/activity-identity.png'});
    const details = await request(owner.client,'details_request',{channel_id:channel.channel_id});
    const activity = details.participant_states.find(row => row.activity?.name === 'Pulchra Radio');
    assert.ok(activity, 'Native call details register the activity for observers');
    assert.equal(activity.screen_sharing, false);
    if (process.env.MUSIC_ACCEPTANCE_OBSERVER !== '1') {
      await openChannelPage('Voice Chat');
      const nameplate = page.locator('.call-tile--activity .call-nameplate');
      await nameplate.waitFor({timeout:20000});
      const tileIcon = nameplate.getByRole('img',{name:'Pulchra Radio',exact:true});
      await tileIcon.waitFor({timeout:5000});
      assert.equal(await tileIcon.evaluate(image=>image.complete && image.naturalWidth>0),true);
      assert.equal(await nameplate.getByRole('img',{name:'Sharing screen',exact:true}).count(),0);
      await tileIcon.hover();
      await page.getByRole('tooltip').filter({hasText:'Pulchra Radio'}).waitFor();
      await page.screenshot({path:'test-results/activity-tile-identity.png'});
    }
    await module.leave({client:botClient,channelId:botClient.channelId,replyPrivate:async()=>{}});
    await bot.waitFor({state:'detached',timeout:5000});
  } finally {
    const sendError=await sending;
    t.diagnostic(JSON.stringify({sendError,stages:timings.map(item=>({...item,ms:item.ms-started}))}));
    t.diagnostic(JSON.stringify({receiverAudio:await page.evaluate(()=>({contexts:window.musicAcceptanceContexts.map(c=>({state:c.state,time:c.currentTime})),elements:[...document.querySelectorAll('audio')].map(a=>({muted:a.muted,paused:a.paused,time:a.currentTime,volume:a.volume,tracks:a.srcObject?.getAudioTracks().map(t=>({enabled:t.enabled,muted:t.muted}))}))})),received:await page.evaluate(async () => Promise.all(window.musicAcceptancePeers.map(async pc => ({state:pc.connectionState,stats:[...(await pc.getStats()).values()].filter(row=>row.type==='inbound-rtp')}))))}));
    const radioPage=radioBrowser?.contexts()[0]?.pages()[0];
    if(radioPage && !radioPage.isClosed())t.diagnostic(JSON.stringify({sender:await radioPage.evaluate(async()=>({
      context:window.musicAudio?.context.state,time:document.querySelector('audio')?.currentTime,
      paused:document.querySelector('audio')?.paused,volume:document.querySelector('audio')?.volume,
      muted:document.querySelector('audio')?.muted,
      tracks:window.musicStream?.getAudioTracks().map(track=>({enabled:track.enabled,muted:track.muted,state:track.readyState})),
      stats:await Promise.all([...window.musicPeers.values()].map(async({pc})=>[...(await pc.getStats()).values()].filter(row=>row.type==='media-source')))
    }))}));
  }
});
