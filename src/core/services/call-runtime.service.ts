import {openCentralVoice} from '@core/runtime/central-voice.mjs';
import {centralHost} from '@core/runtime/central-host.mjs';
import {CentralHostError, newRequestId} from '@pulchra/standard-library/browser';
import {CallOutgoingAudio} from './call-outgoing-audio';
import {MessageBoardService} from './message-board.service';
import {CallVolumePreferencesService} from './call-volume-preferences.service';
import {CallSoundboardChannel} from './call-soundboard';
import {CommunitySoundbiteService} from './community-soundbite.service';
import {CallReactionChannel, validCallEmoji} from './call-reactions';
import {CallViewState} from './call-view-state.service';
import type {CallActivity} from '@core/interfaces/call-activity-view';
import {reportError} from '@core/services/report-error';
import {CallAudioPlaybackService} from './call-audio-playback.service';
import {computed, inject, Injectable, InjectionToken, Injector, OnDestroy, signal} from '@angular/core';
import {
  WEBRTC_PLATFORM,
  type CallLifecycleUpdate,
  type CallModerationAction,
  type CallParticipant,
  type CallParticipantState,
  type CallPeerView,
  type CallPhase,
  type CallSessionDescriptor,
  type CallSignal,
} from '@core/interfaces/calls-v1';

interface PeerRuntime {
  reactions: CallReactionChannel;
  soundboard: CallSoundboardChannel;
  activity: CallActivity;
  readonly participant: CallParticipant;
  readonly connection: RTCPeerConnection;
  videoSender: RTCRtpSender;
  audioSender: RTCRtpSender;
  readonly pendingIceCandidates: RTCIceCandidateInit[];
  remoteDescriptionSet: boolean;
  relayInUse: boolean | null;
  speaking: boolean;
  audioLevel: number;
  stopAudioObserver: (() => void) | null;
  microphoneEnabled: boolean;
  cameraEnabled: boolean;
  screenSharing: boolean;
  connectionPoor: boolean;
  remoteStream: MediaStream | null;
}

const MAX_PENDING_ICE_CANDIDATES = 64;
const CALL_STATS_SAMPLE_MS = 1_000;
// Authenticated signaling refreshes the native short-lived participant lease.
const CALL_MEDIA_STATE_REFRESH_MS = 30_000;

function callInitializationFailure(error: unknown): string {
  const details = error !== null && typeof error === 'object' ? error as {code?: unknown; message?: unknown; status?: unknown; name?: unknown} : {};
  const code = details.code ?? details.message;
  if (code === 'calls_client_missing' || code === 'integration_missing') return 'Call support is missing from this app installation (calls_client_missing).';
  if (code === 'calls_protocol_mismatch') return 'The host and app disagree on the call protocol (calls_protocol_mismatch).';
  if (code === 'calls_v1_response_rejected') return 'The host returned an invalid call handshake response (calls_v1_response_rejected).';
  if (details.status === 503) return 'The host could not complete call negotiation with community peers (HTTP 503).';
  if (details.status === 401 || code === 'session_required') return 'Call negotiation needs an authenticated community session (session_required).';
  if (details.status === 403) return 'The host denied access to call negotiation (HTTP 403).';
  if (code === 'community_mismatch') return 'The call request belongs to a different community session (community_mismatch).';
  if (details.name === 'TimeoutError' || details.name === 'AbortError' || details.status === 504) return 'The call handshake timed out (calls_handshake_timeout).';
  if (details.name === 'TypeError' && details.message === 'Failed to fetch') return 'The app could not reach its local call service (calls_service_unreachable).';
  if (typeof details.status === 'number' && Number.isInteger(details.status) && details.status >= 400 && details.status <= 599) return `The host rejected the call handshake (HTTP ${details.status}).`;
  return 'The call handshake failed (calls_handshake_failed). See background.log for the underlying error.';
}

export const CENTRAL_VOICE = new InjectionToken<typeof openCentralVoice>('Central voice transport', {
  providedIn:'root', factory:()=>openCentralVoice,
});

@Injectable({providedIn: 'root'})
export class CallRuntimeService implements OnDestroy {
  // Boards depend on call lifecycle through UiCoordinator; resolve access after construction.
  private readonly injector = inject(Injector);
  readonly canReact = computed(() => this.inCall() && this.injector.get(MessageBoardService).hasChannelPermission(this.activeChannelID(), 2048));
  readonly canUseSoundboard = computed(() => this.inCall() && this.injector.get(MessageBoardService).hasChannelPermission(this.activeChannelID(), 4096));
  // Central media transport is a separate track. Never bind the legacy peer client.
  private readonly openVoice = inject(CENTRAL_VOICE);
  private voice:Awaited<ReturnType<typeof openCentralVoice>>|null=null;
  private readonly musicStreams=new Map<string,MediaStream>();
  private readonly activityPeers=signal<readonly CallPeerView[]>([]);
  private callAttempt=0;
  private callTransport: AbortController | null = null;
  private heldCall: {channel: string; identity: string; callId: string; microphone: boolean; camera: boolean} | null = null;
  private readonly client: import('@core/interfaces/calls-v1').CallsV1Client | null = null;
  private readonly platform = inject(WEBRTC_PLATFORM);
  private readonly soundbiteVolumes = inject(CallVolumePreferencesService);
  private readonly soundbites = inject(CommunitySoundbiteService);
  private lastSoundbiteSent = 0;
  private readonly playback = inject(CallAudioPlaybackService);
  private readonly viewState = inject(CallViewState);

  private readonly phaseValue = signal<CallPhase>('idle');
  private readonly peersValue = signal<readonly CallPeerView[]>(Object.freeze([]));
  private readonly microphoneEnabledValue = signal(true);
  private readonly cameraEnabledValue = signal(false);
  private readonly screenSharingValue = signal(false);
  readonly screenAudioEnabled = signal(false);
  private outgoingAudio: CallOutgoingAudio | null = null;
  private readonly errorValue = signal<string | null>(null);
  private readonly relayInUseValue = signal<boolean | null>(null);
  private readonly negotiatedValue = signal(false);
  private readonly activeChannelIDValue = signal<string | null>(null);
  private readonly localStreamValue = signal<MediaStream | null>(null);
  private readonly localSpeakingValue = signal(false);
  private readonly localAudioLevelValue = signal(0);
  readonly localAudioLevel = computed(() => this.microphoneEnabledValue() ? this.localAudioLevelValue() : 0);
  private stopSpeakingObserver: (() => void) | null = null;
  readonly localSpeaking = computed(() => this.microphoneEnabledValue() && this.localSpeakingValue());
  private readonly canEndCallValue = signal(false);
  private readonly canModerateValue = signal(false);
  private readonly startedAtValue = signal<number | null>(null);
  private readonly nowValue = signal(Date.now());
  private readonly connectionPoorValue = signal(false);

  readonly reactions = signal<readonly {id: number; emoji: string; left: number; height: number; rise: number; hold: number; fade: number; drift: number; tilt: number; scale: number}[]>([]);
  private reactionID = 0;
  private lastReactionSent = 0;
  private readonly reactionTimers = new Set<ReturnType<typeof setTimeout>>();

  async playSoundbite(id: string): Promise<void> {
    if (!this.canUseSoundboard() || Date.now() - this.lastSoundbiteSent < 1000) return;
    this.lastSoundbiteSent = Date.now(); this.playback.prepare();
    const session = this.session;
    try {
      await this.soundbites.refresh();
      if (this.session !== session || !this.soundbites.entries().some(entry => entry.id === id)) return;
      const media = await this.soundbites.getMedia(id);
      if (this.session !== session || !this.canUseSoundboard()) return;
      await this.playback.playSoundbite(media.audio, () => this.session === session && this.canUseSoundboard());
      if (this.session === session && this.canUseSoundboard()) for (const peer of this.peers.values()) peer.soundboard.send(id);
    } catch (error) {reportError(error, 'call soundboard'); if (this.session === session) this.errorValue.set('Could not play this soundbite. Try again.');}
  }

  sendReaction(emoji: string): void {
    if (!this.canReact() || !validCallEmoji(emoji) || Date.now() - this.lastReactionSent < 150) return;
    this.lastReactionSent = Date.now();
    this.showReaction(emoji);
    for (const peer of this.peers.values()) peer.reactions.send(emoji);
  }

  private showReaction(emoji: string): void {
    const id = ++this.reactionID;
    const reaction = {id, emoji, left: 6 + Math.random() * 88,
      height: 34 + Math.random() * 28, rise: 450 + Math.random() * 500,
      hold: 550 + Math.random() * 1100, fade: 500 + Math.random() * 400,
      drift: (Math.random() - .5) * 48, tilt: (Math.random() - .5) * 24,
      scale: 1 + Math.random() * .35};
    this.reactions.update(items => [...items.slice(-39), reaction]);
    const timer = setTimeout(() => {
      this.reactions.update(items => items.filter(item => item.id !== id));
      this.reactionTimers.delete(timer);
    }, reaction.rise + reaction.hold + reaction.fade);
    this.reactionTimers.add(timer);
  }

  private readonly peers = new Map<string, PeerRuntime>();
  private session: CallSessionDescriptor | null = null;
  private localMediaStream: MediaStream | null = null;
  private cameraTrack: MediaStreamTrack | null = null;
  private readonly screenStreamValue = signal<MediaStream | null>(null);
  readonly localScreenStream = this.screenStreamValue.asReadonly();
  private get screenStream(): MediaStream | null { return this.screenStreamValue(); }
  private set screenStream(value: MediaStream | null) { this.screenStreamValue.set(value); }
  private stopScreenCapture(stream: MediaStream): void {
    stopStream(stream);
    this.platform.stopDisplayMedia?.();
  }
  private unsubscribeSignals: (() => void) | null = null;
  private unsubscribeLifecycle: (() => void) | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private mediaStateTimer: ReturnType<typeof setInterval> | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;

  readonly phase = this.phaseValue.asReadonly();
  private readonly initializationFailureValue = signal<string | null>(null);
  readonly initializationFailure = this.initializationFailureValue.asReadonly();
  private readonly localParticipantValue = signal<CallParticipant | null>(null);
  readonly localParticipant = this.localParticipantValue.asReadonly();
  readonly peerViews = computed(()=>[...this.peersValue(),...this.activityPeers()]);
  readonly microphoneEnabled = this.microphoneEnabledValue.asReadonly();
  readonly cameraEnabled = this.cameraEnabledValue.asReadonly();
  readonly screenSharing = this.screenSharingValue.asReadonly();
  readonly error = this.errorValue.asReadonly();
  readonly relayInUse = this.relayInUseValue.asReadonly();
  readonly activeChannelID = this.activeChannelIDValue.asReadonly();
  readonly localStream = this.localStreamValue.asReadonly();
  readonly microphoneDevice = signal('');
  private readonly noiseSuppressionValue = signal(true);
  readonly noiseSuppression = this.noiseSuppressionValue.asReadonly();

  noiseSuppressionSupported(): boolean {
    return navigator.mediaDevices?.getSupportedConstraints?.().noiseSuppression === true;
  }

  microphoneConstraints(deviceId = this.microphoneDevice()): MediaTrackConstraints {
    return {
      ...(deviceId ? {deviceId: {exact: deviceId}} : {}),
      ...(this.noiseSuppressionSupported() ? {noiseSuppression: {exact: this.noiseSuppression()}} : {}),
    };
  }

  async setNoiseSuppression(enabled: boolean): Promise<void> {
    if (this.devicePending() || !this.inCall() || !this.noiseSuppressionSupported()) return;
    const track = this.localMediaStream?.getAudioTracks()[0];
    if (!track) return;
    this.devicePending.set(true);
    try {
      await track.applyConstraints({...track.getConstraints(), noiseSuppression: {exact: enabled}});
      if (this.localMediaStream?.getAudioTracks()[0] === track) this.noiseSuppressionValue.set(enabled);
    } catch (error) {
      reportError(error, 'call.noise-suppression');
      this.errorValue.set('noise_suppression_failed');
    } finally { this.devicePending.set(false); }
  }
  readonly cameraDevice = signal('');
  readonly speakerDevice = this.playback.outputDevice.asReadonly();
  readonly devicePending = signal(false);

  async selectDevice(kind: MediaDeviceKind, deviceId: string): Promise<void> {
    if (this.devicePending() || !this.inCall()) return;
    this.devicePending.set(true);
    const session = this.session;
    let replacement: MediaStream | null = null;
    try {
      if (kind === 'audiooutput') { await this.playback.selectOutput(deviceId); return; }
      const selected = kind === 'audioinput' ? this.microphoneDevice : this.cameraDevice;
      if (kind === 'videoinput' && !this.cameraEnabled()) { selected.set(deviceId); return; }
      const constraint = deviceId ? {deviceId: {exact: deviceId}} : true;
      replacement = await this.platform.getUserMedia(kind === 'audioinput'
        ? {audio: this.microphoneConstraints(deviceId), video: false} : {audio: false, video: constraint});
      if (this.session !== session || !this.localMediaStream) return;
      const track = (kind === 'audioinput' ? replacement.getAudioTracks() : replacement.getVideoTracks())[0];
      if (!track) throw new Error('device_track_missing');
      const old = kind === 'audioinput' ? this.localMediaStream.getAudioTracks()[0] : this.cameraTrack;
      track.enabled = kind === 'audioinput' ? this.microphoneEnabled() : this.cameraEnabled();
      const senders = [...this.peers.values()].flatMap(peer => kind === 'audioinput'
        ? this.outgoingAudio ? [] : [peer.audioSender]
        : this.screenSharing() ? [] : [peer.videoSender]);
      const centralSender=this.voice?.sender(kind==='audioinput'?'audio':'video');
      if(centralSender && (kind==='audioinput'?!this.outgoingAudio:!this.screenSharing()))senders.push(centralSender);
      try { for (const sender of senders) await sender.replaceTrack(track); }
      catch (error) { await Promise.allSettled(senders.map(sender => sender.replaceTrack(old ?? null))); throw error; }
      if (this.session !== session) return;
      if (old) { this.localMediaStream.removeTrack(old); old.stop(); }
      this.localMediaStream.addTrack(track);
      replacement.removeTrack(track);
      if (kind === 'audioinput') this.outgoingAudio?.setMicrophone(track);
      if (kind === 'videoinput') { this.cameraTrack = track; this.watchCameraTrack(track); }
      else {
        this.stopSpeakingObserver?.();
        try { this.stopSpeakingObserver = this.playback.observeSpeaking(this.localMediaStream, (speaking, level) => {
          this.localSpeakingValue.set(speaking); this.localAudioLevelValue.set(level);
        }); } catch (error) { reportError(error, 'call.local-speaking'); }
      }
      this.localMediaStream = new MediaStream(this.localMediaStream.getTracks());
      this.localStreamValue.set(this.localMediaStream);
      selected.set(deviceId);
      this.errorValue.set(null);
    } catch (error) {
      reportError(error, 'call.select-device');
      this.errorValue.set(kind === 'audiooutput' ? 'speaker_selection_failed' : 'input_selection_failed');
    } finally {
      if (replacement) stopStream(replacement);
      this.devicePending.set(false);
    }
  }
  readonly canEndCall = this.canEndCallValue.asReadonly();
  readonly canModerate = this.canModerateValue.asReadonly();
  readonly connectionPoor = this.connectionPoorValue.asReadonly();
  readonly inCall = computed(() => this.phaseValue() === 'connecting' || this.phaseValue() === 'active');
  readonly durationSeconds = computed(() => {
    const startedAt = this.startedAtValue();
    return startedAt === null ? 0 : Math.max(0, Math.floor((this.nowValue() - startedAt) / 1_000));
  });
  readonly canStart = computed(
    () => this.phaseValue() === 'idle' && this.negotiatedValue(),
  );

  async initialize(): Promise<boolean> {
    if (this.inCall()) return true;
    try {
      await centralHost().server.session();
    } catch (error) {
      reportError(error, 'call.initialize.handshake');
      this.initializationFailureValue.set(callInitializationFailure(error));
      this.negotiatedValue.set(false);
      this.phaseValue.set('unavailable');
      return false;
    }
    this.initializationFailureValue.set(null);
    this.negotiatedValue.set(true);
    if (this.phaseValue() === 'unavailable') this.phaseValue.set('idle');
    return true;
  }

  async startCall(channelID: string, withVideo = false): Promise<boolean> {
    return this.enterCall('start', channelID, withVideo);
  }

  observeCall(channelID: string, listener: (update: CallLifecycleUpdate) => void): () => void {
    const controller=new AbortController();
    const {signal}=controller;
    const host = centralHost();
    const failed = (error:unknown) => {
      if(signal.aborted)return;
      if(!this.inCall()){
        this.initializationFailureValue.set(callInitializationFailure(error));
        this.negotiatedValue.set(false);this.phaseValue.set('unavailable');
      }
      listener({events:[],resyncRequired:true,activeCall:null});
      reportError(error,'call.lobby');
    };
    const watch = async () => {
      for await (const page of host.signals.watch({scopeId:channelID,kind:'call',after:''},{signal,onError:failed})) {
        let recoveryDelay=500,recovering=false;
        while(!signal.aborted){
        try {
        const snapshot=recovering?await host.signals.list({scopeId:channelID,kind:'call',after:''},{signal}):page;
        const {callId,generation,startedAtUnixMs} = await host.media.active(channelID,{signal});
        const participants: CallParticipant[] = [];
        const participantStates: CallParticipantState[] = [];
        if (callId) {
          let batch = snapshot;
          while (true) {
            for (const row of batch.items) {
              const participant = {identityID:row.identityId,deviceID:row.deviceId};
              participants.push(participant);
              if (row.callMedia) participantStates.push({participant,...row.callMedia});
            }
            if (!batch.next || !batch.items.length) break;
            batch = await host.signals.list({scopeId:channelID,kind:'call',after:batch.next},{signal});
          }
        }
        if(signal.aborted)return;
        // The authorized roster and active-call reads establish availability.
        this.initializationFailureValue.set(null);this.negotiatedValue.set(true);
        if(this.phaseValue()==='unavailable')this.phaseValue.set('idle');
        listener({events:[],resyncRequired:false,activeCall:callId ? {
          callID:callId,channelID,generation,startedBy:null,participants,participantStates,
          ...(startedAtUnixMs ? {startedAtUnixMs:Number(startedAtUnixMs)} : {}),
        } : null});
        break;
        } catch(error) {
          failed(error);
          if(signal.aborted)return;
          if(!(error instanceof CentralHostError) || (!['transport','unavailable'].includes(error.code)
            && ![429,502,503,504].includes(error.status ?? 0)))break;
          await new Promise<void>(resolve=>{
            const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
            const timer=setTimeout(done,recoveryDelay);signal.addEventListener('abort',done,{once:true});
            if(signal.aborted)done();
          });
          recovering=true;recoveryDelay=Math.min(recoveryDelay*2,30000);
        }
        }
      }
    };
    void watch().catch(failed);
    return ()=>controller.abort();
  }

  async moderate(participant: CallParticipant, action: CallModerationAction): Promise<void> {
    const session = this.session;
    if (session === null || !this.canModerate() || !this.client?.moderate) return;
    try {
      await this.client.moderate(session.callID, session.generation, participant, action);
    } catch (caughtError) {reportError(caughtError,'call-runtime.service.ts:124');
      this.errorValue.set('moderation_failed');
    }
  }

  async joinCall(channelID: string, withVideo = false): Promise<boolean> {
    return this.enterCall('join', channelID, withVideo);
  }

  private async enterCall(
    action: 'start' | 'join',
    channelID: string,
    withVideo: boolean,
    microphone = true,
    resume?: {identity: string; callId: string},
  ): Promise<boolean> {
    if (!this.canStart() || channelID.length === 0) return false;
    this.playback.prepare();
    this.phaseValue.set('requesting_media');
    this.errorValue.set(null);
    const attempt = this.callAttempt;
    const transport = new AbortController();
    this.callTransport = transport;
    let stream: MediaStream;
    try {
      stream = await this.platform.getUserMedia({audio: this.microphoneConstraints(),
        video: withVideo ? (this.cameraDevice() ? {deviceId: {exact: this.cameraDevice()}} : true) : false});
    } catch (caughtError) {reportError(caughtError,'call-runtime.service.ts:145');
      stream = new MediaStream();
      if (withVideo) {
        this.errorValue.set('call_media_unavailable');
        try {
          stream = await this.platform.getUserMedia({audio: this.microphoneConstraints(), video: false});
          this.errorValue.set('camera_permission_denied');
        } catch (error) { reportError(error, 'call.microphone-fallback'); }
      }
    }
    try {
      if (attempt !== this.callAttempt) { stopStream(stream); return false; }
      if (!microphone) for (const track of stream.getAudioTracks()) track.enabled = false;
      const voice=await this.openVoice(centralHost(),channelID,kind=>kind==='audio'
        ? this.outgoingAudio?.track??stream.getAudioTracks()[0]??null
        : this.screenStream?.getVideoTracks()[0]??stream.getVideoTracks()[0]??null,{
        onPeers:rows=>{
          if(attempt!==this.callAttempt)return;
          this.peersValue.set(rows.map(row=>({...row,connectionState:'connected',relayInUse:true,speaking:false,
            microphoneEnabled:!!row.remoteStream?.getAudioTracks().length,cameraEnabled:!!row.remoteStream?.getVideoTracks().length,
            screenSharing:false,connectionPoor:false})));
        },
        onMusicParticipant:(id,participant)=>{
          if(attempt!==this.callAttempt)return;
          this.activityPeers.update(peers=>participant
            ? peers.some(peer=>peer.participant.deviceID===id)?peers:[...peers,{
              participant,remoteStream:null,connectionState:'connecting',relayInUse:true,speaking:false,
              microphoneEnabled:true,cameraEnabled:false,screenSharing:false,connectionPoor:false,
            }]
            : peers.filter(peer=>peer.participant.deviceID!==id));
        },
        onMusic:(id,remote)=>{
          if(attempt!==this.callAttempt)return;
          if(remote)this.musicStreams.set(id,remote);else this.musicStreams.delete(id);
          this.activityPeers.update(peers=>peers.map(peer=>peer.participant.deviceID===id?{...peer,remoteStream:remote,connectionState:remote?'connected':'connecting'}:peer));
        },
        onActivity:(id,value)=>{
          if(attempt!==this.callAttempt)return;
          this.activityPeers.update(peers=>[...peers.filter(peer=>peer.participant.deviceID!==id),...(value?[{
            participant:value.participant,activity:value.activity,remoteStream:this.musicStreams.get(id)??null,
            connectionState:'connected' as const,relayInUse:true,speaking:false,microphoneEnabled:true,
            cameraEnabled:false,screenSharing:false,connectionPoor:false,
          }]:[])]);
        },
        onEnd:error=>{if(attempt===this.callAttempt){reportError(error,'call.ended');void this.cleanup('idle');}},
        onError:error=>reportError(error,'call.transport')
      }, resume, transport.signal);
      if(attempt!==this.callAttempt){await voice.close();stopStream(stream);return false;}
      this.voice=voice;
      const session:CallSessionDescriptor={callID:voice.callId,channelID,generation:String(voice.generation),participants:[],
        localParticipant:{identityID:voice.identity.identityId,deviceID:voice.identity.deviceId},rtcConfiguration:{iceServers:[]}};
      this.localMediaStream = stream;
      this.localStreamValue.set(stream);
      try {
        this.stopSpeakingObserver = this.playback.observeSpeaking(stream, (speaking, level) => { this.localSpeakingValue.set(speaking); this.localAudioLevelValue.set(level); });
      } catch (error) { reportError(error, 'call.local-speaking'); }
      this.cameraTrack = stream.getVideoTracks()[0] ?? null;
      if (this.cameraTrack !== null) this.watchCameraTrack(this.cameraTrack);
      this.session = session;
      this.localParticipantValue.set(session.localParticipant);
      this.activeChannelIDValue.set(session.channelID);
      this.canEndCallValue.set(action === 'start');
      this.startedAtValue.set(voice.startedAtUnixMs);
      this.nowValue.set(Date.now());
      this.startClock();
      this.microphoneEnabledValue.set(stream.getAudioTracks().some((track) => track.enabled));
      this.cameraEnabledValue.set(stream.getVideoTracks().some((track) => track.enabled));
      this.phaseValue.set('connecting');
      this.phaseValue.set('active');
      void this.sendMediaState();
      return true;
    } catch (caughtError) {reportError(caughtError,'call-runtime.service.ts:183');
      stopStream(stream);
      if (attempt !== this.callAttempt) return false;
      await this.cleanup('idle');
      this.errorValue.set('call_start_failed');
      return false;
    }
  }

  async leaveCall(): Promise<void> {
    this.heldCall = null;
    const session = this.session;
    if (session === null || this.client === null) {
      await this.cleanup('idle');
      return;
    }
    this.phaseValue.set('ending');
    try {
      await this.client.leave(session.callID, session.generation);
    } finally {
      await this.cleanup('idle');
    }
  }

  async endCall(): Promise<void> {
    if(this.voice && this.session) {
      await centralHost().media.control({requestId:newRequestId(),scopeId:this.session.channelID,callId:this.voice.callId,
        generation:this.voice.generation,action:'close'});
    }
    await this.cleanup('idle');
  }

  async handleNativeLock(): Promise<void> {
    this.heldCall = null;
    const session = this.session;
    if (session !== null && this.client !== null) {
      await this.client.leave(session.callID, session.generation).catch((caughtError) => {reportError(caughtError,'call-runtime.service.ts:222');return undefined;});
    }
    await this.cleanup('idle');
  }

  async holdForFocus(): Promise<void> {
    if (this.session && this.voice) {
      this.heldCall = {channel: this.session.channelID, identity: this.voice.identity.identityId, callId: this.voice.callId,
        microphone: this.microphoneEnabled(), camera: this.cameraEnabled()};
    }
    if (this.session || this.phaseValue() === 'requesting_media') await this.cleanup(this.heldCall ? 'held' : 'idle');
    else if (this.phaseValue() === 'held') ++this.callAttempt;
  }

  async resumeFromFocus(): Promise<void> {
    const held = this.heldCall;
    this.heldCall = null;
    const attempt = this.callAttempt;
    if (held && await this.initialize() && attempt === this.callAttempt) {
      this.phaseValue.set('idle');
      await this.enterCall('join', held.channel, held.camera, held.microphone, held);
    }
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<void> {
    const session = this.session;
    if (!session || !this.inCall()) return;
    if (enabled && !(this.localMediaStream?.getAudioTracks().some(track => track.readyState !== 'ended'))) {
      await this.selectDevice('audioinput', this.microphoneDevice());
      if (this.session !== session) return;
    }
    for (const track of this.localMediaStream?.getAudioTracks() ?? []) track.enabled = enabled;
    this.microphoneEnabledValue.set(enabled && (this.localMediaStream?.getAudioTracks().length ?? 0) > 0);
    void this.sendMediaState();
  }

  async setCameraEnabled(enabled: boolean): Promise<boolean> {
    if (this.session === null || this.localMediaStream === null || !this.inCall()) return false;
    this.errorValue.set(null);
    if (!enabled) {
      const track = this.cameraTrack;
      this.cameraTrack = null;
      if (track !== null) {
        this.localMediaStream.removeTrack(track);
        track.stop();
      }
      if (!this.screenSharingValue()) {
        await this.voice?.sender('video')?.replaceTrack(null);
      }
      this.cameraEnabledValue.set(false);
      await this.sendMediaState();
      return true;
    }
    if (this.cameraTrack !== null) {
      this.cameraTrack.enabled = true;
      this.cameraEnabledValue.set(true);
      await this.sendMediaState();
      return true;
    }
    let stream: MediaStream;
    try {
      stream = await this.platform.getUserMedia({audio: false, video: this.cameraDevice() ? {deviceId: {exact: this.cameraDevice()}} : true});
    } catch (caughtError) {reportError(caughtError,'call-runtime.service.ts:259');
      this.errorValue.set('camera_permission_denied');
      return false;
    }
    const track = stream.getVideoTracks()[0];
    if (track === undefined) {
      stopStream(stream);
      this.errorValue.set('camera_unavailable');
      return false;
    }
    for (const extra of stream.getTracks()) {
      if (extra !== track) extra.stop();
    }
    this.cameraTrack = track;
    this.localMediaStream.addTrack(track);
    this.watchCameraTrack(track);
    if (!this.screenSharingValue()) {
      await this.voice?.sender('video')?.replaceTrack(track);
    }
    this.cameraEnabledValue.set(true);
    await this.sendMediaState();
    return true;
  }

  dismissError(): void {
    this.errorValue.set(null);
  }

  async setScreenAudioEnabled(enabled: boolean): Promise<void> {
    if (enabled && this.screenStream && !this.screenStream.getAudioTracks().some(track => track.readyState === 'live')) {
      await this.captureScreenShare(true);
      return;
    }
    this.screenAudioEnabled.set(enabled);
    for (const track of this.screenStream?.getAudioTracks() ?? []) track.enabled = enabled;
  }

  async startScreenShare(): Promise<boolean> {
    if (this.screenStream !== null) return false;
    return this.captureScreenShare(this.screenAudioEnabled());
  }

  private async captureScreenShare(withAudio: boolean): Promise<boolean> {
    if (this.session === null || !this.inCall()) return false;
    const previous = this.screenStream;
    this.errorValue.set(null);
    const session = this.session;
    let stream: MediaStream;
    try {
      stream = await this.platform.getDisplayMedia({video: true, audio: withAudio ? {restrictOwnAudio: true} as MediaTrackConstraints : false});
    } catch (caughtError) {reportError(caughtError,'call-runtime.service.ts:292');
      const name = caughtError instanceof Error ? caughtError.name : '';
      this.errorValue.set(name === 'NotAllowedError' || name === 'AbortError' ? 'screen_permission_denied'
        : name === 'NotFoundError' || name === 'NotReadableError' ? 'screen_capture_unavailable' : 'screen_capture_failed');
      return false;
    }
    if (this.session !== session || !this.inCall()) { this.stopScreenCapture(stream); return false; }
    const screenTrack = stream.getVideoTracks()[0];
    if (screenTrack === undefined) {
      this.errorValue.set('screen_capture_unavailable');
      this.stopScreenCapture(stream);
      return false;
    }
    const audioTrack = stream.getAudioTracks()[0];
    const previousMixer = this.outgoingAudio;
    let mixer = previousMixer;
    try {
      if (audioTrack && !mixer) {
        mixer = new CallOutgoingAudio();
        mixer.setMicrophone(this.localMediaStream?.getAudioTracks()[0] ?? null);
        await mixer.resume();
        if (this.session !== session || this.screenStream !== previous) throw new Error('screen_share_cancelled');
        this.outgoingAudio = mixer;
        await this.voice?.sender('audio')?.replaceTrack(mixer.track);
        for (const peer of this.peers.values()) {
          await peer.audioSender.replaceTrack(mixer.track);
        }
      }
      if (this.session !== session || this.screenStream !== previous) throw new Error('screen_share_cancelled');
      mixer?.setScreen(audioTrack ?? null);
      if (audioTrack) audioTrack.enabled = withAudio;
      await this.voice?.sender('video')?.replaceTrack(screenTrack);
      for (const peer of this.peers.values()) {
        await peer.videoSender.replaceTrack(screenTrack);
      }
    } catch (error) {
      reportError(error, 'call.screen-share.replace-track');
      stopStream(stream);
      if (this.session !== session) {
        if (mixer !== previousMixer) mixer?.close();
        return false;
      }
      mixer?.setScreen(previous?.getAudioTracks()[0] ?? null);
      if (mixer !== previousMixer) {
        await this.voice?.sender('audio')?.replaceTrack(this.localMediaStream?.getAudioTracks()[0]??null).catch(error=>reportError(error,'call.screen-audio-restore'));
        await Promise.allSettled([...this.peers.values()].flatMap(peer => peer.connection.getSenders().filter(sender => sender.track?.kind === 'audio').map(sender => sender.replaceTrack(this.localMediaStream?.getAudioTracks()[0] ?? null))));
        mixer?.close(); this.outgoingAudio = previousMixer;
      }
      await Promise.allSettled([...this.peers.values()].map(peer => peer.videoSender.replaceTrack(previous?.getVideoTracks()[0] ?? this.cameraTrack)));
      await this.voice?.sender('video')?.replaceTrack(previous?.getVideoTracks()[0]??this.cameraTrack).catch(error=>reportError(error,'call.screen-video-restore'));
      this.errorValue.set('screen_capture_failed');
      return false;
    }
    if (this.session !== session || this.screenStream !== previous) { stopStream(stream); return false; }
    this.screenStream = stream;
    if (previous) stopStream(previous);
    this.screenAudioEnabled.set(withAudio && !!audioTrack);
    if (withAudio && !audioTrack) this.errorValue.set('Screen audio was not provided. Choose a source with audio and enable audio in the sharing picker.');
    audioTrack?.addEventListener('ended', () => {
      if (this.screenStream === stream) this.screenAudioEnabled.set(false);
    }, {once: true});
    screenTrack.addEventListener('ended', () => {
      if (this.screenStream === stream) void this.stopScreenShare();
    }, {once: true});
    this.screenSharingValue.set(true);
    await this.sendMediaState();
    return true;
  }

  async stopScreenShare(): Promise<void> {
    const screen = this.screenStream;
    if (screen === null) return;
    this.screenStream = null;
    this.outgoingAudio?.setScreen(null);
    const cameraTrack = this.localMediaStream?.getVideoTracks()[0] ?? null;
    this.stopScreenCapture(screen);
    await this.voice?.sender('video')?.replaceTrack(cameraTrack);
    this.screenSharingValue.set(false);
    await Promise.allSettled([...this.peers.values()].map(peer => peer.videoSender.replaceTrack(cameraTrack)));
    await this.sendMediaState();
  }

  private createPeer(_participant: CallParticipant): PeerRuntime {
    throw Object.assign(new Error('Call client is not registered.'), {code: 'calls_client_missing'});
  }

  private async offer(peer: PeerRuntime): Promise<void> {
    const description = await peer.connection.createOffer();
    await peer.connection.setLocalDescription(description);
    await this.sendSignal({kind: 'offer', description, recipient: peer.participant});
  }

  private async acceptSignal(signal: CallSignal): Promise<void> {
    const session = this.session;
    if (session === null
      || signal.callID !== session.callID
      || signal.channelID !== session.channelID
      || signal.generation !== session.generation
      || !sameParticipant(signal.recipient, session.localParticipant)) return;
    try {
      const peer = this.createPeer(signal.sender);
      switch (signal.kind) {
        case 'offer':
        case 'renegotiate': {
          await peer.connection.setRemoteDescription(signal.description);
          const audio = peer.connection.getTransceivers().find(transceiver =>
            transceiver.mid !== null && transceiver.receiver.track.kind === 'audio');
          if (audio !== undefined) {
            if (peer.audioSender !== audio.sender) await peer.audioSender.replaceTrack(null);
            peer.audioSender = audio.sender;
            audio.direction = 'sendrecv';
            await audio.sender.replaceTrack(this.outgoingAudio?.track ?? this.localMediaStream?.getAudioTracks()[0] ?? null);
          }
          // An incoming offer does not reuse an unassociated addTransceiver()
          // sender. Attach video to the transceiver actually associated with
          // the offered media section before producing a sendrecv answer.
          const video = peer.connection.getTransceivers().find((transceiver) =>
            transceiver.mid !== null && transceiver.receiver.track.kind === 'video');
          if (video !== undefined) {
            if (peer.videoSender !== video.sender) await peer.videoSender.replaceTrack(null);
            peer.videoSender = video.sender;
            video.direction = 'sendrecv';
            await video.sender.replaceTrack(this.screenStream?.getVideoTracks()[0] ?? this.cameraTrack);
          }
          peer.remoteDescriptionSet = true;
          await this.flushIceCandidates(peer);
          const answer = await peer.connection.createAnswer();
          await peer.connection.setLocalDescription(answer);
          await this.sendSignal({kind: 'answer', description: answer, recipient: signal.sender});
          await this.sendMediaStateTo(signal.sender);
          break;
        }
        case 'answer':
          await peer.connection.setRemoteDescription(signal.description);
          peer.remoteDescriptionSet = true;
          await this.flushIceCandidates(peer);
          break;
        case 'ice_candidate': {
          if (peer.remoteDescriptionSet) {
            await peer.connection.addIceCandidate(signal.candidate);
          } else if (peer.pendingIceCandidates.length < MAX_PENDING_ICE_CANDIDATES) {
            peer.pendingIceCandidates.push(signal.candidate);
          } else {
            throw new Error('pending_ice_limit');
          }
          break;
        }
        case 'media_state':
          peer.microphoneEnabled = signal.microphoneEnabled;
          peer.cameraEnabled = signal.cameraEnabled;
          peer.screenSharing = signal.screenSharing;
          this.publishPeers();
          break;
      }
    } catch (caughtError) {reportError(caughtError,'call-runtime.service.ts:444');
      this.errorValue.set('signal_rejected');
    }
  }

  private async acceptLifecycle(update: CallLifecycleUpdate): Promise<void> {
    const session = this.session;
    if (session === null) return;
    const active = update.activeCall;
    if (
      active === null ||
      active.callID !== session.callID ||
      active.channelID !== session.channelID ||
      active.generation !== session.generation
    ) {
      await this.cleanup('idle');
      this.errorValue.set('call_ended');
      return;
    }
    if (!active.participants.some(person => sameParticipant(person, session.localParticipant))) {
      await this.cleanup('idle');
      this.errorValue.set('removed_from_call');
      return;
    }
    for (const event of update.events) {
      if (event.callID !== session.callID || event.channelID !== session.channelID || event.generation !== session.generation || event.participant === null || !sameParticipant(event.participant, session.localParticipant)) continue;
      if (event.kind === 'muted') this.setMicrophoneEnabled(false);
      if (event.kind === 'camera_disabled') await this.setCameraEnabled(false);
    }
    // Native pending actions survive a missed event page until media acknowledges them.
    const localState = active.participantStates?.find(row => sameParticipant(row.participant, session.localParticipant));
    if (localState?.muteRequested && this.microphoneEnabledValue()) this.setMicrophoneEnabled(false);
    if (localState?.cameraOffRequested && this.cameraEnabledValue()) await this.setCameraEnabled(false);
    this.canEndCallValue.set(!!active.startedBy && sameParticipant(active.startedBy, session.localParticipant));
    this.canModerateValue.set(active.canModerate === true);
    if (active.startedAtUnixMs !== undefined) this.startedAtValue.set(active.startedAtUnixMs);
    const activePeers = new Set(
      active.participants
        .filter((participant) => !sameParticipant(participant, session.localParticipant))
        .map(participantKey),
    );
    for (const [key, peer] of this.peers) {
      if (!activePeers.has(key)) {
        peer.soundboard.close(); peer.reactions.close(); peer.activity.close();
        peer.stopAudioObserver?.();
        peer.connection.close();
        this.peers.delete(key);
      }
    }
    for (const participant of active.participants) {
      if (!sameParticipant(participant, session.localParticipant)) this.createPeer(participant);
    }
    this.publishPeers();
    const joined = update.events
      .filter((event) => event.kind === 'joined' && event.participant !== null)
      .map((event) => event.participant as CallParticipant)
      .filter((participant) => activePeers.has(participantKey(participant)));
    await Promise.all(joined.map((participant) => this.sendMediaStateTo(participant)));
  }

  private async flushIceCandidates(peer: PeerRuntime): Promise<void> {
    const pending = peer.pendingIceCandidates.splice(0);
    for (const candidate of pending) await peer.connection.addIceCandidate(candidate);
  }

  private async refreshPeerStats(peer: PeerRuntime): Promise<void> {
    try {
      const report = await peer.connection.getStats();
      peer.relayInUse = selectedPairUsesRelay(report);
      if (!peer.stopAudioObserver) peer.speaking = peer.microphoneEnabled && reportShowsActiveSpeaker(report);
      peer.connectionPoor = reportShowsPoorConnection(report);
    } catch (caughtError) {reportError(caughtError,'call-runtime.service.ts:513');
      peer.relayInUse = null;
      peer.speaking = false;
      peer.connectionPoor = true;
    }
    this.publishPeers();
  }

  private startStatsSampling(): void {
    if (this.statsTimer !== null) return;
    this.statsTimer = setInterval(() => {
      void Promise.all([...this.peers.values()].map((peer) => this.refreshPeerStats(peer)));
    }, CALL_STATS_SAMPLE_MS);
    this.mediaStateTimer = setInterval(() => {
      void this.sendMediaState();
    }, CALL_MEDIA_STATE_REFRESH_MS);
  }

  private async sendSignal(
    value:
      | {kind: 'offer' | 'answer' | 'renegotiate'; description: RTCSessionDescriptionInit; recipient: CallParticipant}
      | {kind: 'ice_candidate'; candidate: RTCIceCandidateInit; recipient: CallParticipant},
  ): Promise<void> {
    const session = this.session;
    if (session === null || this.client === null) return;
    await this.client.sendSignal({
      callID: session.callID,
      channelID: session.channelID,
      generation: session.generation,
      sender: session.localParticipant,
      ...value,
    });
  }

  private async sendMediaState(): Promise<void> {
    if (this.voice) {
      await this.voice.publishMedia({microphoneEnabled:this.microphoneEnabled(),cameraEnabled:this.cameraEnabled(),screenSharing:this.screenSharing()});
      return;
    }
    const session = this.session;
    if (session === null || this.client === null) return;
    await this.client.publishLocalMedia?.(session.callID, session.generation,
      this.microphoneEnabledValue(), this.cameraEnabledValue(), this.screenSharingValue()).catch((caughtError) => {reportError(caughtError,'call-runtime.service.ts:550');return undefined;});
    await Promise.all([...this.peers.values()].map((peer) => this.sendMediaStateTo(peer.participant)));
  }

  private async sendMediaStateTo(recipient: CallParticipant): Promise<void> {
    const session = this.session;
    if (session === null || this.client === null) return;
    await this.client.sendSignal({
      callID: session.callID,
      channelID: session.channelID,
      generation: session.generation,
      sender: session.localParticipant,
      recipient,
      kind: 'media_state',
      microphoneEnabled: this.microphoneEnabledValue(),
      cameraEnabled: this.cameraEnabledValue(),
      screenSharing: this.screenSharingValue(),
    }).catch((caughtError) => {reportError(caughtError,'call-runtime.service.ts:558');return undefined;});
  }

  private publishPeers(): void {
    this.peersValue.set(Object.freeze([...this.peers.values()].map((peer) => ({
      activity: peer.activity.page ? peer.activity : null,
      participant: peer.participant,
      connectionState: peer.connection.connectionState,
      relayInUse: peer.relayInUse,
      speaking: peer.microphoneEnabled && peer.speaking,
      audioLevel: peer.microphoneEnabled ? peer.audioLevel : 0,
      microphoneEnabled: peer.microphoneEnabled,
      cameraEnabled: peer.cameraEnabled,
      screenSharing: peer.screenSharing,
      connectionPoor: peer.connectionPoor,
      remoteStream: peer.remoteStream,
    }))));
    const relayStates = [...this.peers.values()].map((peer) => peer.relayInUse);
    this.relayInUseValue.set(
      relayStates.some((value) => value === true)
        ? true
        : relayStates.length > 0 && relayStates.every((value) => value === false)
          ? false
          : null,
    );
    this.connectionPoorValue.set([...this.peers.values()].some((peer) => peer.connectionPoor));
  }

  private async cleanup(next: CallPhase): Promise<void> {
    const attempt = ++this.callAttempt;
    this.callTransport?.abort();
    this.callTransport = null;
    const voice=this.voice;this.voice=null;
    this.musicStreams.clear();this.activityPeers.set([]);
    const leaving = voice?.close().catch(error=>reportError(error,'call.leave'));
    for (const timer of this.reactionTimers) clearTimeout(timer);
    this.reactionTimers.clear();
    this.reactions.set([]);
    this.playback.stopSoundbite();
    this.lastSoundbiteSent = 0;
    this.lastReactionSent = 0;
    this.unsubscribeLifecycle?.();
    this.unsubscribeLifecycle = null;
    if (this.statsTimer !== null) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.mediaStateTimer !== null) {
      clearInterval(this.mediaStateTimer);
      this.mediaStateTimer = null;
    }
    if (this.clockTimer !== null) {
      clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
    const screen = this.screenStream;
    this.screenStream = null;
    if (screen !== null) this.stopScreenCapture(screen);
    const local = this.localMediaStream;
    this.stopSpeakingObserver?.();
    this.stopSpeakingObserver = null;
    this.localSpeakingValue.set(false);
    this.localAudioLevelValue.set(0);
    this.localMediaStream = null;
    this.localStreamValue.set(null);
    this.cameraTrack = null;
    if (local !== null) stopStream(local);
    for (const peer of this.peers.values()) {peer.stopAudioObserver?.(); peer.soundboard.close(); peer.reactions.close(); peer.activity.close(); peer.connection.close();}
    this.peers.clear();
    this.outgoingAudio?.close(); this.outgoingAudio = null;
    this.screenAudioEnabled.set(false);
    this.playback.close();
    this.session = null;
    this.localParticipantValue.set(null);
    this.viewState.reset();
    this.peersValue.set(Object.freeze([]));
    this.microphoneEnabledValue.set(true);
    this.cameraEnabledValue.set(false);
    this.screenSharingValue.set(false);
    this.relayInUseValue.set(null);
    this.connectionPoorValue.set(false);
    this.activeChannelIDValue.set(null);
    this.canEndCallValue.set(false);
    this.canModerateValue.set(false);
    this.startedAtValue.set(null);
    // A second Join must wait until the previous server seat is released.
    this.phaseValue.set(leaving && next === 'idle' ? 'ending' : next);
    await leaving;
    if (attempt === this.callAttempt) this.phaseValue.set(next);
  }

  ngOnDestroy(): void {
    this.unsubscribeSignals?.();
    this.unsubscribeSignals = null;
    void this.cleanup('idle');
  }

  private startClock(): void {
    if (this.clockTimer !== null) return;
    this.clockTimer = setInterval(() => this.nowValue.set(Date.now()), 1_000);
  }

  private watchCameraTrack(track: MediaStreamTrack): void {
    track.addEventListener('ended', () => {
      if (this.cameraTrack !== track) return;
      this.cameraTrack = null;
      this.localMediaStream?.removeTrack(track);
      this.cameraEnabledValue.set(false);
      if (!this.screenSharingValue()) {
        void Promise.all([...this.peers.values()].map((peer) => peer.videoSender.replaceTrack(null)));
      }
      void this.sendMediaState();
    }, {once: true});
  }
}

function participantKey(value: CallParticipant): string {
  return `${value.identityID}:${value.deviceID}`;
}

function sameParticipant(left: CallParticipant, right: CallParticipant): boolean {
  return left.identityID === right.identityID && left.deviceID === right.deviceID;
}

function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

function selectedPairUsesRelay(report: RTCStatsReport): boolean | null {
  const records = new Map<string, Record<string, unknown>>();
  report.forEach((value) => {
    if (typeof value === 'object' && value !== null && typeof value.id === 'string') {
      records.set(value.id, value as Record<string, unknown>);
    }
  });
  const transport = [...records.values()].find((value) => value['type'] === 'transport');
  const selectedID = typeof transport?.['selectedCandidatePairId'] === 'string'
    ? transport['selectedCandidatePairId']
    : null;
  const pair = selectedID === null
    ? [...records.values()].find((value) => value['type'] === 'candidate-pair'
      && (value['selected'] === true
        || (value['nominated'] === true && value['state'] === 'succeeded')))
    : records.get(selectedID);
  if (pair === undefined) return null;
  const localID = typeof pair['localCandidateId'] === 'string' ? pair['localCandidateId'] : null;
  const remoteID = typeof pair['remoteCandidateId'] === 'string' ? pair['remoteCandidateId'] : null;
  if (localID === null || remoteID === null) return null;
  const local = records.get(localID);
  const remote = records.get(remoteID);
  if (local === undefined || remote === undefined) return null;
  return local['candidateType'] === 'relay' || remote['candidateType'] === 'relay';
}

function reportShowsActiveSpeaker(report: RTCStatsReport): boolean {
  let active = false;
  report.forEach((value) => {
    if (
      value.type === 'inbound-rtp' &&
      (value.kind === 'audio' || value.mediaType === 'audio') &&
      typeof value.audioLevel === 'number' &&
      value.audioLevel >= 0.02
    ) {
      active = true;
    }
  });
  return active;
}

function reportShowsPoorConnection(report: RTCStatsReport): boolean {
  let poor = false;
  report.forEach((value) => {
    if (
      value.type === 'candidate-pair' &&
      value.state === 'succeeded' &&
      (value.selected === true || value.nominated === true) &&
      typeof value.currentRoundTripTime === 'number' &&
      value.currentRoundTripTime > 0.5
    ) {
      poor = true;
    }
    if (
      value.type === 'inbound-rtp' &&
      typeof value.packetsLost === 'number' &&
      typeof value.packetsReceived === 'number' &&
      value.packetsLost > Math.max(2, Math.ceil(value.packetsReceived * 0.05))
    ) {
      poor = true;
    }
  });
  return poor;
}
