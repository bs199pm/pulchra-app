import {enterMediaRoom} from '@pulchra/standard-library/call-membership';
import {hostCredentials} from './central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/browser';
import {pipeCallFrames} from '@pulchra/standard-library/call-frames';
import {callRosterSounds} from './ui-sounds.mjs';
import {connectCallActivity} from '@pulchra/standard-library/call-activity';
import {createVoiceFrameWorker} from './central-voice-worker';

// Each key generation uses one connection to the server. A music subscription
// has only the bot's receiving transceiver and a separate host handle.
async function connect(host,room,tracks,source,onTrack,onError,signal,onActivity){
  signal?.throwIfAborted();
  const pc=new RTCPeerConnection({iceServers:[],encodedInsertableStreams:true});
  let activity;
  const workers=[];
  const close=()=>{signal?.removeEventListener('abort',close);activity?.close();pc.close();for(const worker of workers)worker.terminate();};
  signal?.addEventListener('abort',close,{once:true});
  const rows=[],senders=new Map(),streams=new Map();
  pc.ontrack=event=>{
    const row=rows.find(r=>r.t===event.transceiver);
    if(!row)return;
    const stream=streams.get(row.deviceId)??new MediaStream();
    streams.set(row.deviceId,stream);stream.addTrack(event.track);
    onTrack(row.deviceId,stream);
  };
  try {
    if(source){
      activity=connectCallActivity(pc.createDataChannel('pulchra.activity.v1',{ordered:true}),{
        deviceId:room.deviceId,sourceDevice:source,participants:room.roster.participants,
        seal:async data=>(await host.media.frame(room.callId,{handle:room.handle,generation:room.generation,sourceDevice:room.deviceId,kind:'activity',action:'seal',data})).data,
        open:async(sourceDevice,data)=>(await host.media.frame(room.callId,{handle:room.handle,generation:room.generation,sourceDevice,kind:'activity',action:'open',data})).data,
        onActivity,onError,
      });
    }
    for(const p of room.roster.participants){
      if(source && p.deviceId!==source)continue;
      const send=p.deviceId===room.deviceId;
      if(source && send)throw Error('Invalid music source.');
      for(const kind of source?['audio']:['audio','video']){
        const track=send?tracks(kind):null;
        const t=pc.addTransceiver(track??kind,{direction:send?'sendonly':'recvonly'});
        // Music can absorb brief native-sealing/bridge stalls without a gap.
        // Conversational audio keeps the browser's low-latency default.
        if(source && kind==='audio')t.receiver.jitterBufferTarget=500;
        const codec=kind==='audio'?'opus':'vp8';
        t.setCodecPreferences(RTCRtpSender.getCapabilities(kind).codecs.filter(c=>c.mimeType.toLowerCase()===kind+'/'+codec));
        if(send)senders.set(kind,t.sender);
        rows.push({t,kind,deviceId:p.deviceId});
        const frameOptions={handle:room.handle,generation:room.generation,sourceDevice:p.deviceId,kind:codec,action:send?'seal':'open'};
        if(source){
          // Keep music decryption independent of layout, navigation and painting.
          const worker=createVoiceFrameWorker();
          workers.push(worker);
          worker.onerror=event=>{if(pc.connectionState!=='closed')onError(Error(event.message));};
          worker.onmessage=event=>{if(pc.connectionState!=='closed')onError(Error(event.data.error));};
          t.receiver.transform=new RTCRtpScriptTransform(worker,{
            ...hostCredentials(),callId:room.callId,frameOptions,
          });
        }else{
          pipeCallFrames(send?t.sender:t.receiver,async data=>(await host.media.frame(room.callId,{...frameOptions,data})).data)
            .catch(error=>{if(pc.connectionState!=='closed')onError(error);});
        }
      }
    }
    const offer=await pc.createOffer();await pc.setLocalDescription(offer);
    const answer=await host.media.transport(room.callId,{generation:room.generation,handle:room.handle,offer,
      tracks:rows.map(({t,kind,deviceId})=>({mid:t.mid,kind,sourceDevice:deviceId}))});
    await pc.setRemoteDescription(answer);
    return {senders,close};
  }catch(error){close();throw error;}
}

export async function openCentralVoice(host,scopeId,tracks,{onPeers,onMusic,onMusicParticipant,onActivity,onEnd,onError},resume,signal){
  const identity=await host.server.session();
  const rosterSounds=callRosterSounds(identity.identityId);
  if(resume && identity.identityId!==resume.identity)throw Error('Call account changed.');
  let active=await host.media.active(scopeId);
  if(resume && active.callId===resume.callId){
    // A host-initiated lock can revoke signing access before leave commits.
    // An authenticated roster read succeeds only for a current participant.
    const roster=await host.media.roster(active.callId).catch(error=>{
      if(error.status===403)return null;
      throw error;
    });
    if(roster?.participants.some(p=>p.deviceId===identity.deviceId && p.identityId===identity.identityId)){
      signal?.throwIfAborted();
      await host.media.control({scopeId,callId:active.callId,requestId:newRequestId(),generation:Number(roster.generation),action:'leave'});
      active=await host.media.active(scopeId);
    }
  }
  if(resume && active.callId && active.callId!==resume.callId)throw Error('The original call ended.');
  signal?.throwIfAborted();
  const music=new Map();
  let connection,key,latest,closed=false,initialRoster=true,rosterReady=false;
  function updateRosterSounds(){
    if(closed || !rosterReady)return;
    // Joining a music room can return while its keys are still pending.
    if(initialRoster && [...music.values()].some(state=>!state.member))return;
    initialRoster=false;
    rosterSounds([...(latest?.roster.participants??[]),...[...music.values()].flatMap(state=>state.member?[state.member]:[])]);
  }
  async function stopMusic(id){
    const state=music.get(id);
    if(!state)return;
    music.delete(id);state.ready?.reject(Error('Activity closed'));state.detach?.();state.listeners.clear();state.connection?.close();onMusic(state.source,null);
    onActivity?.(state.source,null);
    onMusicParticipant?.(state.source,null);
    updateRosterSounds();
    await state.room?.close();
  }
  async function reconcileMusic(streams){
    for(const id of music.keys())if(!streams.some(s=>s.callId===id))await stopMusic(id);
    for(const stream of streams){
      if(music.has(stream.callId))continue;
      const state={source:stream.sourceDevice,listeners:new Set()};
      music.set(stream.callId,state);
      try {
        state.room=await enterMediaRoom(host,{scopeId,deviceId:identity.deviceId,callId:stream.callId,generation:Number(stream.generation),
          async onReady(room){
            const member=room.roster.participants.find(p=>p.deviceId===state.source);
            state.member=member;updateRosterSounds();
            if(member)onMusicParticipant?.(state.source,{identityID:member.identityId,deviceID:member.deviceId});
            if(state.key===room.handle)return;
            state.ready?.reject(Error('Activity connection changed'));
            state.ready=Promise.withResolvers();state.ready.promise.catch(()=>{});
            state.detach?.();
            state.connection?.close();
            state.connection=await connect(host,room,tracks,state.source,onMusic,error=>{state.ready.reject(error);onError(error);},signal,activity=>{
              if(!music.has(stream.callId))return;
              state.ready.resolve(activity);
              state.detach=activity.onEvent((name,value)=>{for(const listener of state.listeners)listener(name,value);});
              if(state.activity)return;
              // Keep the document and its local navigation alive across roster rekeys.
              // New requests wait for the replacement authenticated connection.
              const metadata=activity.page?.metadata;
              const validMetadata=metadata && typeof metadata.name==='string' && metadata.name.trim()
                && metadata.name.length<=128 && !/[\u0000-\u001f\u007f-\u009f]/u.test(metadata.name)
                && typeof metadata.icon==='string' && metadata.icon.length<=2048
                && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(metadata.icon);
              state.activity={page:{...activity.page,metadata:validMetadata?{name:metadata.name,icon:metadata.icon}:undefined},
                request:async(...args)=>(await state.ready.promise).request(...args),
                resource:async(...args)=>{
                  for(let attempt=0;;attempt++){
                    const ready=state.ready;
                    try{return await(await ready.promise).resource(...args);}
                    catch(error){if(attempt>=2||ready===state.ready||!music.has(stream.callId))throw error;}
                  }
                },
                onEvent:listener=>{state.listeners.add(listener);return()=>state.listeners.delete(listener);},close(){}};
              const participant=room.roster.participants.find(p=>p.deviceId===state.source);
              if(participant)onActivity?.(state.source,{activity:state.activity,participant:{identityID:participant.identityId,deviceID:participant.deviceId}});
            });state.key=room.handle;
          },onEnd(){void stopMusic(stream.callId).catch(onError);}
        });
      }catch(error){await stopMusic(stream.callId);onError(error);}
    }
  }
  const room=await enterMediaRoom(host,{scopeId,deviceId:identity.deviceId,...(active.callId?{callId:active.callId,generation:Number(active.generation)}:{}),
    async onReady(next){
      latest=next;
      if(closed)return;
      if(key!==next.handle){
        connection?.close();const peers=new Map();
        const emit=()=>onPeers(next.roster.participants.filter(p=>p.deviceId!==identity.deviceId).map(p=>({participant:{identityID:p.identityId,deviceID:p.deviceId},remoteStream:peers.get(p.deviceId)??null})));
        connection=await connect(host,next,tracks,null,(id,stream)=>{peers.set(id,stream);emit();},onError,signal);
        key=next.handle;emit();
      }
      await reconcileMusic(next.roster.musicStreams??[]);
      rosterReady=true;updateRosterSounds();
    },onEnd
  });
  let shared;
  try{
    shared=await host.media.active(scopeId);
    if(shared.callId!==room.callId || !shared.startedAtUnixMs)throw Error('The original call ended.');
  }catch(error){await room.close().catch(()=>{});throw error;}
  let mediaState, leaseTimer, publication=Promise.resolve();
  function publishMedia(state){
    mediaState=state;
    clearTimeout(leaseTimer);
    publication=publication.then(async()=>{
      if(closed || mediaState!==state)return;
      try {
        await host.signals.publish({kind:'call',scopeId,active:true,callMedia:state});
      } catch(error){if(!closed)onError(error);}
      // Call hints expire after 30 seconds, including while the media is unchanged.
      if(!closed && mediaState===state)leaseTimer=setTimeout(()=>publishMedia(state),25000);
    });
    return publication;
  }
  return {callId:room.callId,identity,startedAtUnixMs:Number(shared.startedAtUnixMs),get generation(){return Number(latest?.generation??active.generation)||1;},
    publishMedia,
    sender:kind=>connection?.senders.get(kind),
    async close(){
      closed=true;
      clearTimeout(leaseTimer);
      connection?.close();
      const stoppingMusic=Promise.allSettled([...music.keys()].map(stopMusic));
      try{await room.close();}finally{
        connection?.close();await stoppingMusic;await publication;
        await host.signals.publish({kind:'call',scopeId,active:false}).catch(onError);
      }
    }};
}
