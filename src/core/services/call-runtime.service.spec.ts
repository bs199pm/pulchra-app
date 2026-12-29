import {signal} from '@angular/core';
import {MessageBoardService} from './message-board.service';
import {CommunitySoundbiteService} from './community-soundbite.service';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {WEBRTC_PLATFORM} from '@core/interfaces/calls-v1';
import {CallRuntimeService, CENTRAL_VOICE} from './call-runtime.service';
import {centralHost} from '@core/runtime/central-host.mjs';
import type {openCentralVoice} from '@core/runtime/central-voice.mjs';

class FakeTrack {
  enabled = true;
  stopped = false;
  readonly listeners = new Map<string, () => void>();

  constructor(readonly kind: 'audio' | 'video') {}

  stop(): void {
    this.stopped = true;
  }

  addEventListener(kind: string, listener: () => void): void {
    this.listeners.set(kind, listener);
  }
}

class FakeStream {
  constructor(readonly tracks: FakeTrack[] = []) {}

  getTracks(): MediaStreamTrack[] {
    return this.tracks as unknown as MediaStreamTrack[];
  }

  getAudioTracks(): MediaStreamTrack[] {
    return this.tracks.filter((track) => track.kind === 'audio') as unknown as MediaStreamTrack[];
  }

  getVideoTracks(): MediaStreamTrack[] {
    return this.tracks.filter((track) => track.kind === 'video') as unknown as MediaStreamTrack[];
  }

  addTrack(track: MediaStreamTrack): void {
    this.tracks.push(track as unknown as FakeTrack);
  }

  removeTrack(track: MediaStreamTrack): void {
    const index = this.tracks.indexOf(track as unknown as FakeTrack);
    if (index >= 0) this.tracks.splice(index, 1);
  }
}


describe('CallRuntimeService',()=>{
  let callbacks:Parameters<typeof openCentralVoice>[3];
  const session=vi.fn(async()=>true);
  const publishMedia=vi.fn(async()=>{});
  const close=vi.fn(async()=>{});
  const control=vi.fn(async()=>{});
  const senders=new Map<string,{track:MediaStreamTrack|null}>();
  const connect=vi.fn(async (...args:Parameters<typeof openCentralVoice>)=>{
    const [,,tracks,events]=args;
    callbacks=events;
    for(const kind of ['audio','video'] as const)senders.set(kind,{track:tracks(kind)});
    return {identity:{identityId:'local',deviceId:'local-device'},generation:1,
      startedAtUnixMs:Date.now(),callId:'call',publishMedia,close,
      sender:(kind:string)=>({replaceTrack:async(track:MediaStreamTrack|null)=>{senders.set(kind,{track});}})};
  });
  let host:ReturnType<typeof centralHost>;
  beforeEach(()=>{
    vi.clearAllMocks();
    vi.stubGlobal('MediaStream',FakeStream);
    vi.stubGlobal('pulchraDesktop',{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)});
    host=centralHost();
    Object.assign(host.server,{session});
    Object.assign(host.media,{control});
    TestBed.configureTestingModule({providers:[
      {provide: CENTRAL_VOICE,useValue:connect},
      {provide: MessageBoardService,useValue:{hasChannelPermission:()=>true}},
    ]});
  });
  afterEach(()=>{
    TestBed.resetTestingModule();
    host.disconnect();
    vi.unstubAllGlobals();
  });
  it('blocks denied VC reactions and soundboard playback before sending or fetching media', async () => {
    const granted = signal(0);
    const refresh = vi.fn();
    TestBed.configureTestingModule({providers: [
      {provide: MessageBoardService, useValue: {hasChannelPermission: (_id: string, bits: number) => (granted() & bits) === bits}},
      {provide: CommunitySoundbiteService, useValue: {refresh}},
      {provide: WEBRTC_PLATFORM, useValue: {
        getUserMedia: async () => new FakeStream([new FakeTrack('audio')]),
      }},
    ]});
    const runtime = TestBed.inject(CallRuntimeService);
    await runtime.initialize();
    await runtime.joinCall('channel-1', false);
    runtime.sendReaction('\u{1f600}');
    await runtime.playSoundbite('sound');
    expect(runtime.reactions()).toHaveLength(0);
    expect(refresh).not.toHaveBeenCalled();
    granted.set(2048);
    runtime.sendReaction('\u{1f600}');
    expect(runtime.reactions()).toHaveLength(1);
    expect(runtime.canUseSoundboard()).toBe(false);
    granted.set(4096);
    expect(runtime.canReact()).toBe(false);
    expect(runtime.canUseSoundboard()).toBe(true);
    await runtime.leaveCall();
  });
  it('retains the failed handshake status and clears it after recovery without requesting media', async () => {
    const failure = Object.assign(new Error('host_request_failed'), {status: 503});
    const negotiate = session.mockRejectedValueOnce(failure).mockResolvedValue(true);
    const media = vi.fn();
    TestBed.configureTestingModule({providers: [
      {provide: WEBRTC_PLATFORM, useValue: {getUserMedia: media}},
    ]});
    const runtime = TestBed.inject(CallRuntimeService);
    expect(await runtime.initialize()).toBe(false);
    expect(runtime.phase()).toBe('unavailable');
    expect(runtime.initializationFailure()).toContain('HTTP 503');
    expect(await runtime.initialize()).toBe(true);
    expect(runtime.initializationFailure()).toBeNull();
    expect(runtime.phase()).toBe('idle');
    expect(negotiate).toHaveBeenCalledTimes(2);
    expect(media).not.toHaveBeenCalled();
  });
  it('applies noise suppression to a muted live track and preserves it on microphone replacement and rejoin', async () => {
    vi.stubGlobal('MediaStream', FakeStream);
    vi.stubGlobal('navigator', {mediaDevices: {getSupportedConstraints: () => ({noiseSuppression: true})}});
    const audio = new FakeTrack('audio');
    const apply = vi.fn(async (_constraints: MediaTrackConstraints) => {});
    Object.assign(audio, {applyConstraints: apply, getConstraints: () => ({echoCancellation: true})});
    const replacement = new FakeTrack('audio');
    const media = vi.fn().mockResolvedValueOnce(new FakeStream([audio])).mockResolvedValue(new FakeStream([replacement]));
    TestBed.configureTestingModule({providers: [
      {provide: WEBRTC_PLATFORM, useValue: {getUserMedia: media}},
    ]});
    const runtime = TestBed.inject(CallRuntimeService);
    try {
      await runtime.initialize(); await runtime.joinCall('channel-1');
      expect(media).toHaveBeenCalledWith({audio: {noiseSuppression: {exact: true}}, video: false});
      runtime.setMicrophoneEnabled(false);
      await runtime.setNoiseSuppression(false);
      expect(apply).toHaveBeenCalledWith({echoCancellation: true, noiseSuppression: {exact: false}});
      expect(runtime.noiseSuppression()).toBe(false);
      expect(audio.enabled).toBe(false);
      expect([...senders.values()].map(sender=>sender.track)).toContain(audio);
      apply.mockRejectedValueOnce(new Error('Unsupported setting'));
      await runtime.setNoiseSuppression(true);
      expect(runtime.noiseSuppression()).toBe(false);
      expect(runtime.error()).toBe('noise_suppression_failed');
      expect(runtime.devicePending()).toBe(false);
      await runtime.selectDevice('audioinput', 'mic-b');
      expect(media).toHaveBeenLastCalledWith({audio: {deviceId: {exact: 'mic-b'}, noiseSuppression: {exact: false}}, video: false});
      expect(replacement.enabled).toBe(false);
      expect([...senders.values()].map(sender=>sender.track)).toContain(replacement);
      await runtime.leaveCall();
      await runtime.joinCall('channel-1');
      expect(media).toHaveBeenLastCalledWith({audio: {deviceId: {exact: 'mic-b'}, noiseSuppression: {exact: false}}, video: false});
    } finally { await runtime.leaveCall(); }
  });

  it('switches muted microphones and cameras without interrupting screen sharing', async () => {
    vi.stubGlobal('MediaStream', FakeStream);
    const audio = new FakeTrack('audio'), video = new FakeTrack('video');
    const nextAudio = new FakeTrack('audio'), nextVideo = new FakeTrack('video'), screen = new FakeTrack('video');
    const media = vi.fn().mockResolvedValueOnce(new FakeStream([audio, video]))
      .mockResolvedValueOnce(new FakeStream([nextAudio])).mockResolvedValueOnce(new FakeStream([nextVideo]));
    TestBed.configureTestingModule({providers: [
      {provide: WEBRTC_PLATFORM, useValue: {getUserMedia: media, getDisplayMedia: async () => new FakeStream([screen])}},
    ]});
    const runtime = TestBed.inject(CallRuntimeService);
    try {
      await runtime.initialize(); await runtime.joinCall('channel-1', true);
      runtime.setMicrophoneEnabled(false);
      await runtime.selectDevice('audioinput', 'mic-b');
      expect(media).toHaveBeenLastCalledWith({audio: {deviceId: {exact: 'mic-b'}}, video: false});
      expect([...senders.values()].find(sender => sender.track?.kind === 'audio')?.track).toBe(nextAudio);
      expect(nextAudio.enabled).toBe(false); expect(audio.stopped).toBe(true);
      expect(runtime.microphoneDevice()).toBe('mic-b');
      await runtime.startScreenShare();
      expect(runtime.localScreenStream()?.getVideoTracks()[0]).toBe(screen);
      await runtime.selectDevice('videoinput', 'cam-b');
      expect(runtime.cameraDevice()).toBe('cam-b'); expect(video.stopped).toBe(true);
      expect([...senders.values()].map(sender=>sender.track)).toContain(screen);
      await runtime.stopScreenShare();
      expect(runtime.localScreenStream()).toBeNull();
      expect(screen.stopped).toBe(true);
      expect([...senders.values()].map(sender=>sender.track)).toContain(nextVideo);
      await runtime.setCameraEnabled(false);
      expect(runtime.localStream()?.getVideoTracks()).toHaveLength(0);
      const requests = media.mock.calls.length;
      await runtime.selectDevice('videoinput', 'cam-c');
      expect(media).toHaveBeenCalledTimes(requests); expect(runtime.cameraEnabled()).toBe(false);
      expect(runtime.cameraDevice()).toBe('cam-c');
    } finally { await runtime.leaveCall(); }
  });

  async function start(media:()=>Promise<FakeStream>){
    TestBed.configureTestingModule({providers:[{provide:WEBRTC_PLATFORM,useValue:{getUserMedia:media}}]});
    const runtime=TestBed.inject(CallRuntimeService);
    expect(await runtime.initialize()).toBe(true);
    expect(await runtime.startCall('channel-1')).toBe(true);
    return runtime;
  }

  it('publishes muted media and closes the session and tracks on end',async()=>{
    const audio=new FakeTrack('audio');
    const runtime=await start(async()=>new FakeStream([audio]));
    runtime.setMicrophoneEnabled(false);
    expect(publishMedia).toHaveBeenLastCalledWith(expect.objectContaining({microphoneEnabled:false}));
    await runtime.endCall();
    expect(control).toHaveBeenCalledWith(expect.objectContaining({scopeId:'channel-1',action:'close'}));
    expect(close).toHaveBeenCalledOnce();
    expect(audio.stopped).toBe(true);
    expect(runtime.localStream()).toBeNull();
  });

  it('joins muted after microphone denial',async()=>{
    const runtime=await start(async()=>{throw Error('Permission denied');});
    expect(runtime.microphoneEnabled()).toBe(false);
    expect(senders.get('audio')?.track).toBeNull();
    await runtime.leaveCall();
  });

  it('reconciles remote tracks, peer departure and transport shutdown',async()=>{
    const audio=new FakeTrack('audio');
    const runtime=await start(async()=>new FakeStream([audio]));
    const participant={identityID:'other',deviceID:'remote'};
    const stream=new FakeStream([new FakeTrack('audio')]);
    const peer={participant,remoteStream:stream as unknown as MediaStream};
    callbacks.onPeers([peer]);
    expect(runtime.peerViews()[0]).toMatchObject({microphoneEnabled:true,cameraEnabled:false});
    stream.tracks.push(new FakeTrack('video'));
    callbacks.onPeers([peer]);
    expect(runtime.peerViews()[0]).toMatchObject({microphoneEnabled:true,cameraEnabled:true});
    callbacks.onPeers([]);
    expect(runtime.peerViews()).toEqual([]);
    callbacks.onEnd(Error('Closed'));
    await vi.waitFor(()=>expect(runtime.phase()).toBe('idle'));
    expect(audio.stopped).toBe(true);
    callbacks.onPeers([peer]);
    expect(runtime.peerViews()).toEqual([]);
  });

  it('acquires and releases a camera after a voice-only start',async()=>{
    const camera=new FakeTrack('video');
    const media=vi.fn().mockResolvedValueOnce(new FakeStream([new FakeTrack('audio')]))
      .mockResolvedValueOnce(new FakeStream([camera]));
    const runtime=await start(media);
    await runtime.setCameraEnabled(true);
    expect(senders.get('video')?.track).toBe(camera);
    await runtime.setCameraEnabled(false);
    expect(senders.get('video')?.track).toBeNull();
    expect(camera.stopped).toBe(true);
    await runtime.leaveCall();
  });
});
