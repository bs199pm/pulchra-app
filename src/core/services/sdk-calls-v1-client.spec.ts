import {Subject} from 'rxjs';
import {NATIVE_CALL_CHANGES} from './message-board-native-changes';
import {TestBed} from '@angular/core/testing';
import {CALLS_V1_CLIENT, type CallLifecycleUpdate, type CallSignal} from '@core/interfaces/calls-v1';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';

import {provideSdkCallsV1Client} from '@core/services/sdk-calls-v1-client';

describe('SdkCallsV1Client', () => {
  const changes=new Subject<void>();
  beforeEach(()=>TestBed.configureTestingModule({providers:[{provide:NATIVE_CALL_CHANGES,useValue:changes}]}));
  afterEach(() => TestBed.resetTestingModule());

  it('keeps detail completions and failed retries scoped to their channel', async () => {
    vi.useFakeTimers();
    const reads: string[] = [];
    let failing = true;
    const response = (kind: string, value: unknown) => ({contract:'calls_v1',message:{kind,args:{value}}});
    TestBed.configureTestingModule({providers:[...provideSdkCallsV1Client(),{provide:SDK_REQUEST,useValue:async (_: string, body: {message:{kind:string;args:{value:{channel_id:string}}}}) => {
      const {kind,args}=body.message;
      if (kind==='handshake_request') return response('handshake_response',{extension:'pulchra.calls.v1',controls:true});
      reads.push(`${kind}:${args.value.channel_id}`);
      if (kind==='details_request') {
        if (args.value.channel_id==='channel-0' && failing) throw Object.assign(new Error('unavailable'),{status:503});
        return response('details_response',null);
      }
      return response('events_response',{events:[],next_revision:'0',resync_required:false,active_call:null});
    }}]});
    const stops: (()=>void)[]=[];
    try {
      const client=TestBed.inject(CALLS_V1_CLIENT);await client.negotiate();
      for(let i=0;i<12;i++)stops.push(client.subscribeLifecycle(`channel-${i}`,()=>{}));
      await vi.advanceTimersByTimeAsync(0);
      expect(reads.filter(read=>read.startsWith('events_request:')).length).toBeLessThanOrEqual(24);
      reads.length=0;failing=false;
      await vi.advanceTimersByTimeAsync(250);
      expect(reads).toContain('details_request:channel-0');
      expect(reads.every(read=>read.endsWith(':channel-0'))).toBe(true);
      reads.length=0;await vi.advanceTimersByTimeAsync(30000);
      expect(reads).toEqual([]);
      changes.next();await vi.advanceTimersByTimeAsync(0);
      expect(reads.filter(read=>read.startsWith('details_request:'))).toHaveLength(12);
      expect(reads.filter(read=>read.startsWith('events_request:')).length).toBeLessThanOrEqual(24);
    } finally {stops.forEach(stop=>stop());vi.useRealTimers();}
  });

  it('delivers native membership and media without a second read while unrelated discovery is stalled', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'22'.repeat(32)}`;
    const person = {identity_id:`profile_${'33'.repeat(32)}`,device_id:`device_${'44'.repeat(32)}`};
    let joined = false;
    let release!: () => void;
    const held = new Promise<void>(resolve => {release=resolve;});
    const seen = vi.fn();
    const detailChannels: string[] = [];
    const response = (kind: string,value: unknown) => ({contract:'calls_v1',message:{kind,args:{value}}});
    TestBed.configureTestingModule({providers:[...provideSdkCallsV1Client(),{provide:SDK_REQUEST,useValue:async (_command: string,body: {message:{kind:string;args:{value:{channel_id:string}}}}) => {
      const {kind,args}=body.message;
      if (kind==='handshake_request') return response('handshake_response',{extension:'pulchra.calls.v1',controls:true});
      if (kind==='details_request') {detailChannels.push(args.value.channel_id);await held;return response('details_response',null);}
      return response('events_response',{events:[],next_revision:joined?'1':'0',resync_required:false,
        active_call:joined && args.value.channel_id===channelID ? {call_id:`call_${'11'.repeat(32)}`,channel_id:channelID,generation:'1',started_by:person,participants:[person],
          participant_states:[{participant:person,joined_at_unix_ms:'1',microphone_enabled:true,camera_enabled:false,screen_sharing:false}]}:null});
    }}]});
    const client=TestBed.inject(CALLS_V1_CLIENT);
    await client.negotiate();
    const stops=[client.subscribeLifecycle('channel05_slow1',()=>{}),client.subscribeLifecycle('channel05_slow2',()=>{}),client.subscribeLifecycle(channelID,seen)];
    try {
      await vi.advanceTimersByTimeAsync(0);
      joined=true;changes.next();
      await vi.advanceTimersByTimeAsync(100);
      expect(seen.mock.calls.some(([update])=>update.activeCall?.participants.length===1)).toBe(true);
      expect(seen.mock.lastCall?.[0].activeCall.participantStates[0].microphoneEnabled).toBe(true);
      release();await vi.advanceTimersByTimeAsync(0);
      expect(detailChannels).not.toContain(channelID);
    } finally {
      stops.forEach(stop=>stop());release();await vi.advanceTimersByTimeAsync(0);vi.useRealTimers();
    }
  });

  it('makes no idle queries and resumes on a native event',async()=>{
    vi.useFakeTimers();
    const invoke=vi.fn(async()=>({contract:'calls_v1',message:{kind:'events_response',args:{value:{events:[],next_revision:'0',resync_required:false,active_call:null}}}}));
    TestBed.configureTestingModule({providers:[...provideSdkCallsV1Client(),{provide:SDK_REQUEST,useValue:invoke}]});
    const stop=TestBed.inject(CALLS_V1_CLIENT).subscribeLifecycle('channel05_idle',()=>{});
    try {
      await vi.advanceTimersByTimeAsync(30000);expect(invoke).toHaveBeenCalledTimes(1);
      changes.next();await vi.advanceTimersByTimeAsync(0);expect(invoke).toHaveBeenCalledTimes(2);
      stop();changes.next();await vi.advanceTimersByTimeAsync(30000);expect(invoke).toHaveBeenCalledTimes(2);
    } finally {stop();vi.useRealTimers();}
  });

  it('does not retry denied sidebar details until a native access change', async () => {
    vi.useFakeTimers();
    let detailRequests = 0;
    TestBed.configureTestingModule({providers: [
      ...provideSdkCallsV1Client(),
      {provide: SDK_REQUEST, useValue: async (_command: string, bytes: {message: {kind: string; args: {value: {channel_id: string}}}}) => {
        const {kind} = (bytes).message;
        if (kind === 'handshake_request') return ({contract: 'calls_v1', message: {
          kind: 'handshake_response', args: {value: {extension: 'pulchra.calls.v1', controls: true}},
        }});
        if (kind === 'details_request') {
          detailRequests++;
          throw Object.assign(new Error('host_request_failed'), {status: 403});
        }
        return ({contract: 'calls_v1', message: {kind: 'events_response', args: {
          value: {events: [], next_revision: '0', resync_required: false, active_call: null},
        }}});
      }},
    ]});
    const stops: (() => void)[] = [];
    try {
      const client = TestBed.inject(CALLS_V1_CLIENT);
      await client.negotiate();
      for (let index = 0; index < 51; index++) stops.push(client.subscribeLifecycle(`channel-${index}`, () => {}));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(detailRequests).toBe(51);
      changes.next();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(detailRequests).toBe(102);
    } finally {
      stops.forEach(stop => stop());
      vi.useRealTimers();
    }
  });

  it('bounds sidebar reads across many channels and backs off failed detail reads', async () => {
    vi.useFakeTimers();
    let active = 0, peak = 0, remoteActive = 0, remotePeak = 0;
    const details = new Map<string, number>();
    TestBed.configureTestingModule({providers: [
      ...provideSdkCallsV1Client(),
      {provide: SDK_REQUEST, useValue: async (_command: string, bytes: {message: {kind: string; args: {value: {channel_id: string}}}}) => {
        const {kind, args} = (bytes).message;
        if (kind === 'handshake_request') return ({contract: 'calls_v1', message: {
          kind: 'handshake_response', args: {value: {extension: 'pulchra.calls.v1', controls: true}},
        }});
        active++; peak = Math.max(peak, active);
        if (kind === 'details_request') {remoteActive++;remotePeak=Math.max(remotePeak,remoteActive);}
        await new Promise(resolve => setTimeout(resolve, 20));
        active--;
        if (kind === 'details_request') {
          remoteActive--;
          details.set(args.value.channel_id, (details.get(args.value.channel_id) ?? 0) + 1);
          throw new Error('temporarily unavailable');
        }
        return ({contract: 'calls_v1', message: {kind: 'events_response', args: {
          value: {events: [], next_revision: '0', resync_required: false, active_call: null},
        }}});
      }},
    ]});
    const stops: (() => void)[] = [];
    try {
      const client = TestBed.inject(CALLS_V1_CLIENT);
      await client.negotiate();
      for (let index = 0; index < 20; index++) stops.push(client.subscribeLifecycle(`channel-${index}`, () => {}));
      await vi.advanceTimersByTimeAsync(1500);
      expect(peak).toBeLessThanOrEqual(4);
      expect(remotePeak).toBeLessThanOrEqual(2);
      expect(details.size).toBe(20);
      expect([...details.values()].every(count => count >= 1 && count <= 3)).toBe(true);
    } finally {
      stops.forEach(stop => stop());
      await vi.advanceTimersByTimeAsync(1000);
      vi.useRealTimers();
    }
  });

  it('discovers a live lobby after its local lease expires, and shares event-driven metadata reads across subscribers', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'22'.repeat(32)}`;
    const person = {identity_id: `profile_${'33'.repeat(32)}`, device_id: `device_${'44'.repeat(32)}`};
    let ended = false;
    let microphone = true;
    let detailRequests = 0;
    TestBed.configureTestingModule({providers: [
      ...provideSdkCallsV1Client(),
      {provide: SDK_REQUEST, useValue: async (_command: string, bytes: {message: {kind: string; args: {value: {channel_id: string; microphone?: boolean}}}}) => {
        const kind = (bytes).message.kind;
        if (kind === 'local_media_request') {
          microphone = bytes.message.args.value.microphone!;
          return {contract:'calls_v1',message:{kind:'ack_response',args:{value:{}}}};
        }
        const response = kind === 'handshake_request' ? ['handshake_response', {extension: 'pulchra.calls.v1', controls: true}]
          : kind === 'details_request' ? ['details_response', ended ? null : {
            call_id: `call_${'11'.repeat(32)}`, channel_id: channelID, generation: '1', started_by: person,
            participants: [person], started_at_unix_ms: String(Date.now() - 120_000), can_moderate: false,
            participant_states: [{participant: person, joined_at_unix_ms: String(Date.now() - 60_000),
              microphone_enabled: microphone, camera_enabled: false, screen_sharing: true}],
          }] : ['events_response', {events: [], next_revision: '0', resync_required: false, active_call: null}];
        if (kind === 'details_request') detailRequests++;
        return ({contract: 'calls_v1', message: {kind: response[0], args: {value: response[1]}}});
      }},
    ]});
    const client = TestBed.inject(CALLS_V1_CLIENT);
    try {
      await client.negotiate();
      const first = vi.fn(); const second = vi.fn();
      const stopFirst = client.subscribeLifecycle(channelID, first);
      const stopSecond = client.subscribeLifecycle(channelID, second);
      await vi.advanceTimersByTimeAsync(500);
      expect(first.mock.lastCall?.[0].activeCall.participantStates[0]).toMatchObject({microphoneEnabled: true, screenSharing: true});
      expect(second.mock.lastCall?.[0].activeCall.participants).toHaveLength(1);
      expect(detailRequests).toBe(1);
      // Remote media notifications refresh both subscribers without navigation.
      microphone = false; changes.next();
      await vi.advanceTimersByTimeAsync(0);
      expect(first.mock.lastCall?.[0].activeCall.participantStates[0].microphoneEnabled).toBe(false);
      expect(second.mock.lastCall?.[0].activeCall.participantStates[0].microphoneEnabled).toBe(false);
      microphone = true; changes.next();
      await vi.advanceTimersByTimeAsync(0);
      expect(first.mock.lastCall?.[0].activeCall.participantStates[0].microphoneEnabled).toBe(true);
      // A local mutation must refresh subscribers even without a native event.
      await client.publishLocalMedia!(`call_${'11'.repeat(32)}`, '1', false, false, true);
      await vi.advanceTimersByTimeAsync(0);
      expect(first.mock.lastCall?.[0].activeCall.participantStates[0].microphoneEnabled).toBe(false);
      expect(second.mock.lastCall?.[0].activeCall.participantStates[0].microphoneEnabled).toBe(false);
      ended = true; changes.next();
      await vi.advanceTimersByTimeAsync(2000);
      expect(first.mock.lastCall?.[0].activeCall).toBeNull();
      stopFirst(); stopSecond();
      const count = detailRequests;
      await vi.advanceTimersByTimeAsync(5000);
      expect(detailRequests).toBe(count);
    } finally { vi.useRealTimers(); }
  });

  it('delivers concurrent WebRTC signals to native in acknowledgement order', async () => {
    const requests: unknown[] = [];
    let acknowledge!: () => void;
    const first = new Promise<void>(resolve => { acknowledge = resolve; });
    TestBed.configureTestingModule({providers: [
      ...provideSdkCallsV1Client(),
      {provide: SDK_REQUEST, useValue: async <T>(_command: string, bytes: {message: {kind: string; args: {value: {channel_id: string}}}}): Promise<T> => {
        requests.push((bytes));
        if (requests.length === 1) await first;
        return ({contract: 'calls_v1', message: {kind: 'ack_response', args: {value: {}}}}) as T;
      }},
    ]});
    const client = TestBed.inject(CALLS_V1_CLIENT);
    const value: CallSignal = {
      callID: `call_${'11'.repeat(32)}`, channelID: `channel05_${'22'.repeat(32)}`, generation: '1',
      sender: {identityID: `profile_${'33'.repeat(32)}`, deviceID: `device_${'44'.repeat(32)}`},
      recipient: {identityID: `profile_${'55'.repeat(32)}`, deviceID: `device_${'66'.repeat(32)}`},
      kind: 'ice_candidate', candidate: {candidate: 'candidate:bounded'},
    };
    const pending = [client.sendSignal(value), client.sendSignal({...value, kind: 'offer', description: {type: 'offer', sdp: 'bounded'}})];
    await Promise.resolve();
    expect(requests).toHaveLength(1);
    acknowledge();
    await Promise.all(pending);
    expect(requests).toHaveLength(2);
  });

  it('fails closed unless the exact calls_v1 extension is negotiated', async () => {
    const requests: unknown[] = [];
    TestBed.configureTestingModule({providers: [
      ...provideSdkCallsV1Client(),
      {provide: SDK_REQUEST, useValue: async <T>(_command: string, bytes: {message: {kind: string; args: {value: {channel_id: string}}}}): Promise<T> => {
        requests.push((bytes));
        return ({
          contract: 'calls_v1',
          message: {kind: 'handshake_response', args: {value: {extension: 'pulchra.calls.v1'}}},
        }) as T;
      }},
    ]});

    expect(await TestBed.inject(CALLS_V1_CLIENT).negotiate()).toBe(true);
    expect(requests).toEqual([{
      contract: 'calls_v1',
      message: {kind: 'handshake_request', args: {value: {extension: 'pulchra.calls.v1'}}},
    }]);
  });

  it('preserves host failures and diagnoses an incompatible handshake', async () => {
    const failure = Object.assign(new Error('host_request_failed'), {status: 503});
    const invoke = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue({
      contract: 'calls_v1', message: {kind: 'handshake_response', args: {value: {extension: 'wrong'}}},
    });
    TestBed.configureTestingModule({providers: [...provideSdkCallsV1Client(), {provide: SDK_REQUEST, useValue: invoke}]});
    const client = TestBed.inject(CALLS_V1_CLIENT);
    await expect(client.negotiate()).rejects.toBe(failure);
    await expect(client.negotiate()).rejects.toMatchObject({code: 'calls_protocol_mismatch'});
  });

  it('starts signaling at the native head before joining after an earlier session purge', async () => {
    const kinds: string[] = [], cursors: string[] = [];
    const channelID = `channel05_${'22'.repeat(32)}`;
    TestBed.configureTestingModule({providers: [
      ...provideSdkCallsV1Client(),
      {provide: SDK_REQUEST, useValue: async (_: string, body: {message: {kind: string; args: {value: {after_revision?: string}}}}) => {
        const {kind, args} = body.message; kinds.push(kind);
        const response = (kind: string, value: unknown) => ({contract:'calls_v1',message:{kind,args:{value}}});
        if (kind === 'events_request') {
          expect(args.value.after_revision).toBe('18446744073709551615');
          return response('events_response',{events:[],next_revision:'42',resync_required:true,active_call:null});
        }
        if (kind === 'signals_request') {
          cursors.push(args.value.after_revision!);
          if (args.value.after_revision === '0') throw Object.assign(new Error('ResyncRequired'), {status:503});
          return response('signals_response',{signals:[],next_revision:'42'});
        }
        return response('session_response',{call_id:`call_${'11'.repeat(32)}`,channel_id:channelID,generation:'7',
          local_participant:{identity_id:`profile_${'33'.repeat(32)}`,device_id:`device_${'44'.repeat(32)}`},
          participants:[{identity_id:`profile_${'33'.repeat(32)}`,device_id:`device_${'44'.repeat(32)}`}],rtc_configuration:{iceServers:[]}});
      }},
    ]});
    const client=TestBed.inject(CALLS_V1_CLIENT);
    await client.join(channelID);
    const stop=client.subscribeSignals(()=>{});
    try {
      await new Promise(resolve=>setTimeout(resolve,0));
      expect(kinds.slice(0,2)).toEqual(['events_request','join_request']);
      expect(cursors).toEqual(['42']);
    } finally {stop();}
  });

  it('maps native session descriptors and sends bounded typed signaling', async () => {
    const requests: {command: string; body: Record<string, unknown>}[] = [];
    TestBed.configureTestingModule({providers: [
      ...provideSdkCallsV1Client(),
      {provide: SDK_REQUEST, useValue: async <T>(command: string, bytes: {message: {kind: string; args: {value: {channel_id: string}}}}): Promise<T> => {
        const body = (bytes) as Record<string, unknown>;
        requests.push({command, body});
        const kind = ((body['message'] as Record<string, unknown>)['kind']);
        const response = kind === 'join_request'
          ? {
              contract: 'calls_v1',
              message: {kind: 'session_response', args: {value: {
                call_id: `call_${'11'.repeat(32)}`,
                channel_id: `channel05_${'22'.repeat(32)}`,
                generation: '7',
                local_participant: {identity_id: `profile_${'33'.repeat(32)}`, device_id: `device_${'44'.repeat(32)}`},
                participants: [{identity_id: `profile_${'55'.repeat(32)}`, device_id: `device_${'66'.repeat(32)}`}],
                rtc_configuration: {iceServers: []},
              }}},
            }
          : kind === 'events_request'
            ? {contract:'calls_v1',message:{kind:'events_response',args:{value:{events:[],next_revision:'0',resync_required:true,active_call:null}}}}
            : {contract: 'calls_v1', message: {kind: 'ack_response', args: {value: {}}}};
        return (response) as T;
      }},
    ]});
    const client = TestBed.inject(CALLS_V1_CLIENT);
    const descriptor = await client.join(`channel05_${'22'.repeat(32)}`);
    expect(descriptor.generation).toBe('7');
    expect(descriptor.channelID).toBe(`channel05_${'22'.repeat(32)}`);
    expect(descriptor.localParticipant.identityID).toBe(`profile_${'33'.repeat(32)}`);

    const outbound: CallSignal = {
      callID: descriptor.callID,
      channelID: descriptor.channelID,
      generation: descriptor.generation,
      sender: descriptor.localParticipant,
      recipient: descriptor.participants[0],
      kind: 'offer',
      description: {type: 'offer', sdp: 'bounded'},
    };
    await client.sendSignal(outbound);
    expect(requests.map(({command}) => command)).toEqual(['call.request', 'call.request', 'call.request']);
    expect(requests[2].body).toMatchObject({
      contract: 'calls_v1',
      message: {kind: 'signal_request'},
    });
  });

  it('accepts only bounded STUN or credentialed TURN configuration from native', async () => {
    const response = (rtcConfiguration: unknown) => ({
      contract: 'calls_v1',
      message: {kind: 'session_response', args: {value: {
        call_id: `call_${'11'.repeat(32)}`,
        channel_id: `channel05_${'22'.repeat(32)}`,
        generation: '7',
        local_participant: {
          identity_id: `profile_${'33'.repeat(32)}`,
          device_id: `device_${'44'.repeat(32)}`,
        },
        participants: [{
          identity_id: `profile_${'55'.repeat(32)}`,
          device_id: `device_${'66'.repeat(32)}`,
        }],
        rtc_configuration: rtcConfiguration,
      }}},
    });
    const configure = (rtcConfiguration: unknown) => {
      TestBed.configureTestingModule({providers: [
        ...provideSdkCallsV1Client(),
        {provide: SDK_REQUEST, useValue: async <T>(_: string, body: {message: {kind: string}}): Promise<T> =>
          (body.message.kind === 'events_request'
            ? {contract:'calls_v1',message:{kind:'events_response',args:{value:{events:[],next_revision:'0',resync_required:true,active_call:null}}}}
            : response(rtcConfiguration)) as T},
      ]});
      return TestBed.inject(CALLS_V1_CLIENT);
    };

    const accepted = configure({
      iceServers: [{
        urls: ['turn:relay.example.invalid:3478?transport=udp', 'turns:relay.example.invalid:5349'],
        username: 'short-lived-audience',
        credential: 'opaque-short-lived-capability',
      }],
      iceTransportPolicy: 'relay',
    });
    await expect(accepted.join(`channel05_${'22'.repeat(32)}`)).resolves.toMatchObject({
      rtcConfiguration: {iceTransportPolicy: 'relay'},
    });

    for (const hostile of [
      {iceServers: [{urls: 'https://relay.example.invalid'}]},
      {iceServers: [{urls: 'turn:relay.example.invalid'}]},
      {iceServers: [{urls: 'stun:relay.example.invalid', credential: 'confused'}]},
      {iceServers: [], iceCandidatePoolSize: 255},
      {iceServers: [{urls: `turn:${'a'.repeat(1024)}`, username: 'u', credential: 'c'}]},
    ]) {
      TestBed.resetTestingModule();
      await expect(configure(hostile).join(`channel05_${'22'.repeat(32)}`)).rejects.toThrow(
        'calls_v1_rtc_configuration_rejected',
      );
    }
  });

  it('projects bounded lifecycle events with authoritative resynchronization state', async () => {
    const channelID = `channel05_${'22'.repeat(32)}`;
    const callID = `call_${'11'.repeat(32)}`;
    const local = {identity_id: `profile_${'33'.repeat(32)}`, device_id: `device_${'44'.repeat(32)}`};
    const remote = {identity_id: `profile_${'55'.repeat(32)}`, device_id: `device_${'66'.repeat(32)}`};
    const requests: unknown[] = [];
    TestBed.configureTestingModule({providers: [
      ...provideSdkCallsV1Client(),
      {provide: SDK_REQUEST, useValue: async <T>(_command: string, bytes: {message: {kind: string; args: {value: {channel_id: string}}}}): Promise<T> => {
        requests.push((bytes));
        return ({
          contract: 'calls_v1',
          message: {kind: 'events_response', args: {value: {
            events: [{
              revision: '3',
              call_id: callID,
              channel_id: channelID,
              generation: '7',
              participant: remote,
              event_kind: 'joined',
            }],
            next_revision: '3',
            resync_required: true,
            active_call: {
              call_id: callID,
              channel_id: channelID,
              generation: '7',
              started_by: local,
              participants: [local, remote],
            },
          }}},
        }) as T;
      }},
    ]});
    const client = TestBed.inject(CALLS_V1_CLIENT);
    let unsubscribe: () => void = () => undefined;
    const update = await new Promise<CallLifecycleUpdate>((resolve) => {
      unsubscribe = client.subscribeLifecycle(channelID, resolve);
    });
    unsubscribe();

    expect(update.resyncRequired).toBe(true);
    expect(update.events[0]).toMatchObject({kind: 'joined', participant: {
      identityID: remote.identity_id,
      deviceID: remote.device_id,
    }});
    expect(update.activeCall?.participants).toHaveLength(2);
    expect(requests[0]).toMatchObject({
      contract: 'calls_v1',
      message: {kind: 'events_request', args: {value: {after_revision: '0', channel_id: channelID}}},
    });
  });
});
