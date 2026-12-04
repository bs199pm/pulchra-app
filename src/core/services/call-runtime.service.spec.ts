import {signal} from '@angular/core';
import {MessageBoardService} from './message-board.service';
import {CommunitySoundbiteService} from './community-soundbite.service';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {
  CALLS_V1_CLIENT,
  WEBRTC_PLATFORM,
  type CallLifecycleUpdate,
  type CallParticipant,
  type CallSessionDescriptor,
  type CallSignal,
  type CallsV1Client,
  type WebRtcPlatform,
} from '@core/interfaces/calls-v1';
import {CallRuntimeService} from './call-runtime.service';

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

class FakePeerConnection {
  createDataChannel(): RTCDataChannel {
    return {addEventListener: () => {}, close: () => {}} as unknown as RTCDataChannel;
  }
  readonly transceivers: RTCRtpTransceiver[] = [];
  readonly senders: Array<{track: FakeTrack | null; replaceTrack: (track: MediaStreamTrack | null) => Promise<void>}> = [];
  readonly listeners = new Map<string, (event: unknown) => void>();
  readonly remoteDescriptions: RTCSessionDescriptionInit[] = [];
  readonly candidates: RTCIceCandidateInit[] = [];
  readonly operations: string[] = [];
  connectionState: RTCPeerConnectionState = 'new';
  stats = new Map<string, Record<string, unknown>>();
  closed = false;

  addTrack(track: MediaStreamTrack): RTCRtpSender {
    const sender: {
      track: FakeTrack | null;
      replaceTrack: (track: MediaStreamTrack | null) => Promise<void>;
    } = {
      track: track as unknown as FakeTrack,
      replaceTrack: async (replacement: MediaStreamTrack | null) => {
        sender.track = replacement as unknown as FakeTrack | null;
      },
    };
    this.senders.push(sender);
    return sender as unknown as RTCRtpSender;
  }

  getSenders(): RTCRtpSender[] {
    return this.senders as unknown as RTCRtpSender[];
  }

  addTransceiver(kind: string): RTCRtpTransceiver {
    const sender: {
      track: FakeTrack | null;
      replaceTrack: (track: MediaStreamTrack | null) => Promise<void>;
    } = {
      track: null,
      replaceTrack: async (replacement: MediaStreamTrack | null) => {
        sender.track = replacement as unknown as FakeTrack | null;
      },
    };
    this.senders.push(sender);
    const transceiver = {
      mid: null,
      direction: 'sendrecv',
      sender: sender as unknown as RTCRtpSender,
      receiver: {track: new FakeTrack(kind as 'video')} as unknown as RTCRtpReceiver,
    } as RTCRtpTransceiver;
    this.transceivers.push(transceiver);
    return transceiver;
  }

  getTransceivers(): RTCRtpTransceiver[] { return this.transceivers; }

  addEventListener(kind: string, listener: (event: unknown) => void): void {
    this.listeners.set(kind, listener);
  }

  removeEventListener(kind: string): void { this.listeners.delete(kind); }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return {type: 'offer', sdp: 'offer'};
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return {type: 'answer', sdp: 'answer'};
  }

  async setLocalDescription(_description: RTCSessionDescriptionInit): Promise<void> {}

  async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.operations.push('remote_description');
    this.remoteDescriptions.push(description);
    if (description.type === 'offer') {
      // The browser creates a separate transceiver for an offered video section;
      // it cannot associate the one reserved with addTransceiver().
      const offered = this.addTransceiver('video');
      Object.assign(offered, {mid: 'video', direction: 'recvonly'});
    }
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    this.operations.push('ice_candidate');
    this.candidates.push(candidate);
  }

  async getStats(): Promise<RTCStatsReport> {
    return this.stats as unknown as RTCStatsReport;
  }

  close(): void {
    this.closed = true;
    this.connectionState = 'closed';
  }
}

class FakeCallsClient implements CallsV1Client {
  negotiated = true;
  readonly sent: CallSignal[] = [];
  readonly starts: string[] = [];
  readonly leaves: string[] = [];
  readonly ends: string[] = [];
  listener: ((signal: CallSignal) => void) | null = null;
  lifecycleListener: ((update: CallLifecycleUpdate) => void) | null = null;

  constructor(readonly descriptor: CallSessionDescriptor) {}

  async negotiate(): Promise<boolean> {
    return this.negotiated;
  }

  async start(channelID: string): Promise<CallSessionDescriptor> {
    this.starts.push(channelID);
    return this.descriptor;
  }

  async join(_channelID: string): Promise<CallSessionDescriptor> {
    return this.descriptor;
  }

  async leave(callID: string): Promise<void> {
    this.leaves.push(callID);
  }

  async end(callID: string): Promise<void> {
    this.ends.push(callID);
  }

  async sendSignal(signal: CallSignal): Promise<void> {
    this.sent.push(signal);
  }

  subscribeSignals(listener: (signal: CallSignal) => void): () => void {
    this.listener = listener;
    return () => {
      this.listener = null;
    };
  }

  subscribeLifecycle(_channelID: string, listener: (update: CallLifecycleUpdate) => void): () => void {
    this.lifecycleListener = listener;
    return () => {
      this.lifecycleListener = null;
    };
  }
}

const local: CallParticipant = {identityID: 'local', deviceID: 'local-device'};
const remote: CallParticipant = {identityID: 'remote', deviceID: 'remote-device'};

function descriptor(): CallSessionDescriptor {
  return {
    callID: 'call-1',
    channelID: 'channel-1',
    generation: '1',
    localParticipant: local,
    participants: [local, remote],
    rtcConfiguration: {iceServers: [{urls: 'stun:example.invalid'}]},
  };
}

describe('CallRuntimeService', () => {
  beforeEach(() => TestBed.configureTestingModule({providers: [
    {provide: MessageBoardService, useValue: {hasChannelPermission: () => true}},
  ]}));
  it('blocks denied VC reactions and soundboard playback before sending or fetching media', async () => {
    const granted = signal(0);
    const refresh = vi.fn();
    TestBed.configureTestingModule({providers: [
      {provide: MessageBoardService, useValue: {hasChannelPermission: (_id: string, bits: number) => (granted() & bits) === bits}},
      {provide: CommunitySoundbiteService, useValue: {refresh}},
      {provide: CALLS_V1_CLIENT, useValue: new FakeCallsClient(descriptor())},
      {provide: WEBRTC_PLATFORM, useValue: {
        getUserMedia: async () => new FakeStream([new FakeTrack('audio')]),
        createPeerConnection: () => new FakePeerConnection(),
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
    const client = new FakeCallsClient(descriptor());
    const failure = Object.assign(new Error('host_request_failed'), {status: 503});
    const negotiate = vi.spyOn(client, 'negotiate').mockRejectedValueOnce(failure).mockResolvedValue(true);
    const media = vi.fn();
    TestBed.configureTestingModule({providers: [
      {provide: CALLS_V1_CLIENT, useValue: client},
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
  it('applies native moderator controls after resync and stops every track when removed', async () => {
    const audio = new FakeTrack('audio');
    const video = new FakeTrack('video');
    const peer = new FakePeerConnection();
    const client = new FakeCallsClient(descriptor());
    const moderate = vi.fn(async () => undefined);
    Object.assign(client, {moderate});
    TestBed.configureTestingModule({providers: [
      {provide: CALLS_V1_CLIENT, useValue: client},
      {provide: WEBRTC_PLATFORM, useValue: {
        getUserMedia: async () => new FakeStream([audio, video]),
        createPeerConnection: () => peer,
      }},
    ]});
    const runtime = TestBed.inject(CallRuntimeService);
    await runtime.initialize();
    await runtime.joinCall('channel-1', true);
    await runtime.moderate(remote, 'mute');
    expect(moderate).not.toHaveBeenCalled();
    const active = {...descriptor(), startedBy: local, canModerate: true};
    client.lifecycleListener?.({events: [], resyncRequired: true, activeCall: {
      ...active, participantStates: [{participant: local, microphoneEnabled: true, cameraEnabled: true,
        screenSharing: false, muteRequested: true, cameraOffRequested: true}],
    }});
    await vi.waitFor(() => expect(runtime.cameraEnabled()).toBe(false));
    expect(audio.enabled).toBe(false);
    expect(video.stopped).toBe(true);
    await vi.waitFor(() => expect(runtime.canModerate()).toBe(true));
    await runtime.moderate(remote, 'remove');
    expect(moderate).toHaveBeenCalledWith('call-1', '1', remote, 'remove');
    client.lifecycleListener?.({events: [], resyncRequired: true, activeCall: {...active, participants: [remote]}});
    await vi.waitFor(() => expect(runtime.phase()).toBe('idle'));
    expect(audio.stopped).toBe(true);
    expect(peer.closed).toBe(true);
    expect(runtime.error()).toBe('removed_from_call');
    TestBed.resetTestingModule();
  });

  it('refreshes authenticated media state while active and stops after leaving', async () => {
    vi.useFakeTimers();
    try {
      const client = new FakeCallsClient(descriptor());
      TestBed.configureTestingModule({providers: [
        {provide: CALLS_V1_CLIENT, useValue: client},
        {provide: WEBRTC_PLATFORM, useValue: {
          getUserMedia: async () => new FakeStream([new FakeTrack('audio')]),
          createPeerConnection: () => new FakePeerConnection(),
        }},
      ]});
      const runtime = TestBed.inject(CallRuntimeService);
      await runtime.initialize();
      await runtime.joinCall('channel-1');
      const count = () => client.sent.filter(signal => signal.kind === 'media_state').length;
      expect(count()).toBe(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(count()).toBe(3);
      await runtime.leaveCall();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(count()).toBe(3);
    } finally {
      TestBed.resetTestingModule();
      vi.useRealTimers();
    }
  });

  it('retains received audio when a streamless video transceiver arrives later', async () => {
    vi.stubGlobal('MediaStream', FakeStream);
    try {
      const peer = new FakePeerConnection();
      const client = new FakeCallsClient(descriptor());
      TestBed.configureTestingModule({providers: [
        {provide: CALLS_V1_CLIENT, useValue: client},
        {provide: WEBRTC_PLATFORM, useValue: {
          getUserMedia: async () => new FakeStream([new FakeTrack('audio')]),
          createPeerConnection: () => peer,
        }},
      ]});
      const runtime = TestBed.inject(CallRuntimeService);
      await runtime.initialize();
      expect(await runtime.joinCall('channel-1')).toBe(true);
      const audio = new FakeTrack('audio');
      const video = new FakeTrack('video');
      peer.listeners.get('track')?.({track: audio, streams: [new FakeStream([audio])]});
      peer.listeners.get('track')?.({track: video, streams: []});
      peer.listeners.get('track')?.({track: video, streams: []});
      const received = runtime.peerViews()[0].remoteStream;
      expect(received?.getAudioTracks()).toEqual([audio]);
      expect(received?.getVideoTracks()).toEqual([video]);
      await runtime.leaveCall();
    } finally {
      TestBed.resetTestingModule();
      vi.unstubAllGlobals();
    }
  });

  it('applies noise suppression to a muted live track and preserves it on microphone replacement and rejoin', async () => {
    vi.stubGlobal('MediaStream', FakeStream);
    vi.stubGlobal('navigator', {mediaDevices: {getSupportedConstraints: () => ({noiseSuppression: true})}});
    const audio = new FakeTrack('audio');
    const apply = vi.fn(async (_constraints: MediaTrackConstraints) => {});
    Object.assign(audio, {applyConstraints: apply, getConstraints: () => ({echoCancellation: true})});
    const replacement = new FakeTrack('audio');
    const media = vi.fn().mockResolvedValueOnce(new FakeStream([audio])).mockResolvedValue(new FakeStream([replacement]));
    const peer = new FakePeerConnection();
    TestBed.configureTestingModule({providers: [
      {provide: CALLS_V1_CLIENT, useValue: new FakeCallsClient(descriptor())},
      {provide: WEBRTC_PLATFORM, useValue: {getUserMedia: media, createPeerConnection: () => peer}},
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
      expect(peer.senders.some(sender => sender.track === audio)).toBe(true);
      apply.mockRejectedValueOnce(new Error('Unsupported setting'));
      await runtime.setNoiseSuppression(true);
      expect(runtime.noiseSuppression()).toBe(false);
      expect(runtime.error()).toBe('noise_suppression_failed');
      expect(runtime.devicePending()).toBe(false);
      await runtime.selectDevice('audioinput', 'mic-b');
      expect(media).toHaveBeenLastCalledWith({audio: {deviceId: {exact: 'mic-b'}, noiseSuppression: {exact: false}}, video: false});
      expect(replacement.enabled).toBe(false);
      expect(peer.senders.some(sender => sender.track === replacement)).toBe(true);
      await runtime.leaveCall();
      await runtime.joinCall('channel-1');
      expect(media).toHaveBeenLastCalledWith({audio: {deviceId: {exact: 'mic-b'}, noiseSuppression: {exact: false}}, video: false});
    } finally { await runtime.leaveCall(); TestBed.resetTestingModule(); vi.unstubAllGlobals(); }
  });

  it('switches muted microphones and cameras without interrupting screen sharing', async () => {
    vi.stubGlobal('MediaStream', FakeStream);
    const audio = new FakeTrack('audio'), video = new FakeTrack('video');
    const nextAudio = new FakeTrack('audio'), nextVideo = new FakeTrack('video'), screen = new FakeTrack('video');
    const peer = new FakePeerConnection();
    const media = vi.fn().mockResolvedValueOnce(new FakeStream([audio, video]))
      .mockResolvedValueOnce(new FakeStream([nextAudio])).mockResolvedValueOnce(new FakeStream([nextVideo]));
    TestBed.configureTestingModule({providers: [
      {provide: CALLS_V1_CLIENT, useValue: new FakeCallsClient(descriptor())},
      {provide: WEBRTC_PLATFORM, useValue: {getUserMedia: media, getDisplayMedia: async () => new FakeStream([screen]), createPeerConnection: () => peer}},
    ]});
    const runtime = TestBed.inject(CallRuntimeService);
    try {
      await runtime.initialize(); await runtime.joinCall('channel-1', true);
      runtime.setMicrophoneEnabled(false);
      await runtime.selectDevice('audioinput', 'mic-b');
      expect(media).toHaveBeenLastCalledWith({audio: {deviceId: {exact: 'mic-b'}}, video: false});
      expect(peer.senders.find(sender => sender.track?.kind === 'audio')?.track).toBe(nextAudio);
      expect(nextAudio.enabled).toBe(false); expect(audio.stopped).toBe(true);
      expect(runtime.microphoneDevice()).toBe('mic-b');
      await runtime.startScreenShare();
      expect(runtime.localScreenStream()?.getVideoTracks()[0]).toBe(screen);
      await runtime.selectDevice('videoinput', 'cam-b');
      expect(runtime.cameraDevice()).toBe('cam-b'); expect(video.stopped).toBe(true);
      expect(peer.senders.some(sender => sender.track === screen)).toBe(true);
      await runtime.stopScreenShare();
      expect(runtime.localScreenStream()).toBeNull();
      expect(screen.stopped).toBe(true);
      expect(peer.senders.some(sender => sender.track === nextVideo)).toBe(true);
      await runtime.setCameraEnabled(false);
      expect(runtime.localStream()?.getVideoTracks()).toHaveLength(0);
      const requests = media.mock.calls.length;
      await runtime.selectDevice('videoinput', 'cam-c');
      expect(media).toHaveBeenCalledTimes(requests); expect(runtime.cameraEnabled()).toBe(false);
      expect(runtime.cameraDevice()).toBe('cam-c');
    } finally { await runtime.leaveCall(); TestBed.resetTestingModule(); vi.unstubAllGlobals(); }
  });
  it('negotiates, lets the joiner create an offer, and purges every media resource on end', async () => {
    const clearInterval = vi.spyOn(globalThis, 'clearInterval');
    const audio = new FakeTrack('audio');
    const video = new FakeTrack('video');
    const stream = new FakeStream([audio, video]);
    const peer = new FakePeerConnection();
    const client = new FakeCallsClient(descriptor());
    const platform: WebRtcPlatform = {
      getUserMedia: async () => stream as unknown as MediaStream,
      getDisplayMedia: async () => new FakeStream([]) as unknown as MediaStream,
      createPeerConnection: () => peer as unknown as RTCPeerConnection,
    };
    TestBed.configureTestingModule({
      providers: [
        {provide: CALLS_V1_CLIENT, useValue: client},
        {provide: WEBRTC_PLATFORM, useValue: platform},
      ],
    });
    const runtime = TestBed.inject(CallRuntimeService);

    expect(await runtime.initialize()).toBe(true);
    expect(await runtime.joinCall('channel-1', true)).toBe(true);
    expect(runtime.phase()).toBe('active');
    expect(runtime.activeChannelID()).toBe('channel-1');
    expect(runtime.canEndCall()).toBe(false);
    expect(client.sent[0]).toMatchObject({kind: 'offer', recipient: remote});
    expect(peer.senders).toHaveLength(2);

    await runtime.endCall();
    expect(client.ends).toEqual(['call-1']);
    expect(audio.stopped).toBe(true);
    expect(video.stopped).toBe(true);
    expect(peer.closed).toBe(true);
    expect(runtime.phase()).toBe('idle');
    expect(clearInterval).toHaveBeenCalled();
  });

  it('joins muted after microphone failure, retries without rejoining, and answers only exact scoped signals', async () => {
    vi.stubGlobal('MediaStream', FakeStream);
    const audio = new FakeTrack('audio');
    const screen = new FakeTrack('video');
    const peer = new FakePeerConnection();
    const client = new FakeCallsClient(descriptor());
    let denyMedia = true;
    const platform: WebRtcPlatform = {
      getUserMedia: async () => {
        if (denyMedia) throw new DOMException('Could not start audio source', 'NotReadableError');
        return new FakeStream([audio]) as unknown as MediaStream;
      },
      getDisplayMedia: async () => new FakeStream([screen]) as unknown as MediaStream,
      createPeerConnection: () => peer as unknown as RTCPeerConnection,
    };
    TestBed.configureTestingModule({
      providers: [
        {provide: CALLS_V1_CLIENT, useValue: client},
        {provide: WEBRTC_PLATFORM, useValue: platform},
      ],
    });
    const runtime = TestBed.inject(CallRuntimeService);

    await runtime.initialize();
    expect(await runtime.startCall('channel-1')).toBe(true);
    expect(client.starts).toEqual(['channel-1']);
    expect(runtime.inCall()).toBe(true);
    expect(runtime.microphoneEnabled()).toBe(false);
    expect(runtime.error()).toBeNull();
    expect(peer.getTransceivers().some(value => value.receiver.track.kind === 'audio')).toBe(true);

    denyMedia = false;
    await runtime.setMicrophoneEnabled(true);
    expect(runtime.microphoneEnabled()).toBe(true);
    expect(peer.senders.some(sender => sender.track === audio)).toBe(true);
    expect(client.starts).toEqual(['channel-1']);
    expect(runtime.error()).toBeNull();
    client.listener?.({
      callID: 'call-1',
      channelID: 'channel-1',
      generation: '1',
      sender: remote,
      recipient: local,
      kind: 'ice_candidate',
      candidate: {candidate: 'early-candidate'},
    });
    await Promise.resolve();
    expect(peer.candidates).toEqual([]);
    client.listener?.({
      callID: 'wrong-call',
      channelID: 'channel-1',
      generation: '1',
      sender: remote,
      recipient: local,
      kind: 'offer',
      description: {type: 'offer', sdp: 'wrong'},
    });
    await Promise.resolve();
    expect(peer.remoteDescriptions).toEqual([]);

    client.listener?.({
      callID: 'call-1',
      channelID: 'channel-1',
      generation: '1',
      sender: remote,
      recipient: local,
      kind: 'offer',
      description: {type: 'offer', sdp: 'exact'},
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(peer.remoteDescriptions).toEqual([{type: 'offer', sdp: 'exact'}]);
    expect(peer.candidates).toEqual([{candidate: 'early-candidate'}]);
    expect(peer.operations).toEqual(['remote_description', 'ice_candidate']);
    expect(client.sent.some((value) => value.kind === 'answer'
      && value.recipient.identityID === remote.identityID)).toBe(true);
    expect(client.sent.at(-1)).toMatchObject({kind: 'media_state', recipient: remote});

    client.listener?.({
      callID: 'call-1',
      channelID: 'channel-1',
      generation: '1',
      sender: remote,
      recipient: local,
      kind: 'media_state',
      microphoneEnabled: true,
      cameraEnabled: false,
      screenSharing: true,
    });
    await Promise.resolve();
    expect(runtime.peerViews()[0]).toMatchObject({
      microphoneEnabled: true,
      cameraEnabled: false,
      screenSharing: true,
    });

    expect(await runtime.startScreenShare()).toBe(true);
    expect(peer.senders.find((sender) => sender.track?.kind === 'video')?.track).toBe(screen);
    expect(peer.transceivers.find(value => value.mid === 'video')?.sender.track).toBe(screen);
    expect(peer.transceivers.find(value => value.mid === 'video')?.direction).toBe('sendrecv');
    expect(peer.transceivers.find(value => value.mid === null && value.receiver.track.kind === 'video')?.sender.track).toBeNull();
    peer.stats = new Map([
      ['transport-1', {id: 'transport-1', type: 'transport', selectedCandidatePairId: 'pair-1'}],
      ['pair-1', {id: 'pair-1', type: 'candidate-pair', localCandidateId: 'local-1', remoteCandidateId: 'remote-1'}],
      ['local-1', {id: 'local-1', type: 'local-candidate', candidateType: 'relay'}],
      ['remote-1', {id: 'remote-1', type: 'remote-candidate', candidateType: 'srflx'}],
      ['audio-1', {id: 'audio-1', type: 'inbound-rtp', kind: 'audio', audioLevel: 0.2}],
    ]);
    peer.listeners.get('connectionstatechange')?.({});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runtime.relayInUse()).toBe(true);
    expect(runtime.peerViews()[0]?.relayInUse).toBe(true);
    expect(runtime.peerViews()[0]?.speaking).toBe(true);

    await runtime.handleNativeLock();
    expect(client.leaves).toEqual(['call-1']);
    expect(audio.stopped).toBe(true);
    expect(screen.stopped).toBe(true);
    expect(peer.closed).toBe(true);
  });

  it('bounds pre-description ICE candidates and rejects the first excess candidate', async () => {
    const audio = new FakeTrack('audio');
    const peer = new FakePeerConnection();
    const client = new FakeCallsClient(descriptor());
    const platform: WebRtcPlatform = {
      getUserMedia: async () => new FakeStream([audio]) as unknown as MediaStream,
      getDisplayMedia: async () => new FakeStream([]) as unknown as MediaStream,
      createPeerConnection: () => peer as unknown as RTCPeerConnection,
    };
    TestBed.configureTestingModule({providers: [
      {provide: CALLS_V1_CLIENT, useValue: client},
      {provide: WEBRTC_PLATFORM, useValue: platform},
    ]});
    const runtime = TestBed.inject(CallRuntimeService);

    await runtime.initialize();
    expect(await runtime.startCall('channel-1')).toBe(true);
    for (let index = 0; index < 65; index += 1) {
      client.listener?.({
        callID: 'call-1',
        channelID: 'channel-1',
        generation: '1',
        sender: remote,
        recipient: local,
        kind: 'ice_candidate',
        candidate: {candidate: `candidate-${index}`},
      });
    }
    await Promise.resolve();
    expect(runtime.error()).toBe('signal_rejected');
    expect(peer.candidates).toEqual([]);

    client.listener?.({
      callID: 'call-1',
      channelID: 'channel-1',
      generation: '1',
      sender: remote,
      recipient: local,
      kind: 'offer',
      description: {type: 'offer', sdp: 'bounded-candidate-flush'},
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(peer.candidates).toHaveLength(64);
    expect(peer.candidates[0]).toEqual({candidate: 'candidate-0'});
    expect(peer.candidates.at(-1)).toEqual({candidate: 'candidate-63'});

    await runtime.leaveCall();
  });

  it('acquires and releases a camera after a voice-only call without disturbing the video transceiver', async () => {
    const audio = new FakeTrack('audio');
    const camera = new FakeTrack('video');
    const voiceStream = new FakeStream([audio]);
    const cameraStream = new FakeStream([camera]);
    const peer = new FakePeerConnection();
    const client = new FakeCallsClient(descriptor());
    let mediaRequest = 0;
    const platform: WebRtcPlatform = {
      getUserMedia: async () => {
        mediaRequest += 1;
        return (mediaRequest === 1 ? voiceStream : cameraStream) as unknown as MediaStream;
      },
      getDisplayMedia: async () => new FakeStream([]) as unknown as MediaStream,
      createPeerConnection: () => peer as unknown as RTCPeerConnection,
    };
    TestBed.configureTestingModule({
      providers: [
        {provide: CALLS_V1_CLIENT, useValue: client},
        {provide: WEBRTC_PLATFORM, useValue: platform},
      ],
    });
    const runtime = TestBed.inject(CallRuntimeService);

    await runtime.initialize();
    expect(await runtime.startCall('channel-1')).toBe(true);
    expect(runtime.canEndCall()).toBe(true);
    expect(runtime.cameraEnabled()).toBe(false);

    expect(await runtime.setCameraEnabled(true)).toBe(true);
    expect(runtime.cameraEnabled()).toBe(true);
    expect(voiceStream.tracks).toContain(camera);
    expect(peer.senders.find((sender) => sender.track?.kind === 'video')?.track).toBe(camera);
    expect(client.sent.at(-1)).toMatchObject({
      kind: 'media_state',
      cameraEnabled: true,
      recipient: remote,
    });

    expect(await runtime.setCameraEnabled(false)).toBe(true);
    expect(runtime.cameraEnabled()).toBe(false);
    expect(camera.stopped).toBe(true);
    expect(voiceStream.tracks).not.toContain(camera);
    expect(peer.senders.find((sender) => sender.track === null)).toBeDefined();

    await runtime.leaveCall();
    expect(runtime.activeChannelID()).toBeNull();
    expect(runtime.canEndCall()).toBe(false);
  });

  it('reconciles authenticated remote leave and end lifecycle updates', async () => {
    const audio = new FakeTrack('audio');
    const peer = new FakePeerConnection();
    const client = new FakeCallsClient(descriptor());
    const platform: WebRtcPlatform = {
      getUserMedia: async () => new FakeStream([audio]) as unknown as MediaStream,
      getDisplayMedia: async () => new FakeStream([]) as unknown as MediaStream,
      createPeerConnection: () => peer as unknown as RTCPeerConnection,
    };
    TestBed.configureTestingModule({providers: [
      {provide: CALLS_V1_CLIENT, useValue: client},
      {provide: WEBRTC_PLATFORM, useValue: platform},
    ]});
    const runtime = TestBed.inject(CallRuntimeService);

    await runtime.initialize();
    expect(await runtime.startCall('channel-1')).toBe(true);
    client.lifecycleListener?.({
      events: [{
        revision: '3',
        callID: 'call-1',
        channelID: 'channel-1',
        generation: '1',
        participant: remote,
        kind: 'left',
      }],
      activeCall: {
        callID: 'call-1',
        channelID: 'channel-1',
        generation: '1',
        startedBy: local,
        participants: [local],
      },
      resyncRequired: false,
    });
    await Promise.resolve();
    expect(peer.closed).toBe(true);
    expect(runtime.peerViews()).toEqual([]);
    expect(runtime.canEndCall()).toBe(true);

    client.lifecycleListener?.({events: [], activeCall: null, resyncRequired: true});
    await Promise.resolve();
    expect(runtime.phase()).toBe('idle');
    expect(runtime.error()).toBe('call_ended');
    expect(audio.stopped).toBe(true);
  });
});
