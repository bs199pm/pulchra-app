import {TestBed} from '@angular/core/testing';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {PROFILE_EVENT_LISTEN, RealtimeService, type RealtimeEvent, type ProfileWatchRequest} from './realtime.service';

const native = {conversation: (_event: {payload: unknown}) => {}, inbox: (_event: {payload: unknown}) => {}, session: (_event: {payload: unknown}) => {}, receive: (_event: {payload: unknown}) => {}, resync: (_event: {payload: unknown}) => {}, stop: vi.fn()};

describe('Account profile event isolation', () => {
  beforeEach(() => {
    TestBed.resetTestingModule(); vi.clearAllMocks();
    TestBed.configureTestingModule({providers: [{provide: PROFILE_EVENT_LISTEN,
      useValue: async (_name: string, receive: typeof native.receive) => {
        if (_name === 'pulchra-conversation-changed') native.conversation = receive;
        if (_name === 'pulchra-inbox-changed') native.inbox = receive;
        if (_name === 'pulchra-notification-session') native.session = receive;
        if (_name === 'pulchra-social-changed') native.receive = receive;
        if (_name === 'pulchra-social-resync') native.resync = receive;
        return native.stop;
      },
    }]});
  });
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); });

  it('reloads the current inbox when login completes after the host session announcement',async()=>{
    const service=TestBed.inject(RealtimeService),reload=vi.fn();
    service.onEvent('profile.notifications.changed').subscribe(reload);
    const refreshDMs=vi.fn();
    service.onEvent('direct.channel.changed').subscribe(refreshDMs);
    native.session({payload:{authenticated:true,generation:'one'}});
    service.setSession('alice');
    native.inbox({payload:null});
    native.conversation({payload:null});
    expect(refreshDMs).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
    service.setSession(null);
    native.conversation({payload:null});
    expect(refreshDMs).toHaveBeenCalledOnce();
    native.inbox({payload:null});
    expect(reload).toHaveBeenCalledOnce();
  });

  it('notifies account readers when the native stream resynchronizes, but not after logout', async()=>{
    const service=TestBed.inject(RealtimeService);
    service.setSession('alice');await Promise.resolve();
    const reload=vi.fn();service.onEvent('profile.resync').subscribe(reload);
    native.session({payload:{generation:'1',authenticated:true}});
    native.resync({payload:null});expect(reload).toHaveBeenCalledOnce();
    service.setSession(null);
    native.resync({payload:null});expect(reload).toHaveBeenCalledOnce();
  });

  it('delivers host profile updates and rejects stale generations and locked sessions', async () => {
    const service = TestBed.inject(RealtimeService);
    service.setSession('browser-instance:alice:2:true');
    await Promise.resolve();
    const profiles = vi.fn();
    service.onEvent('user.updated').subscribe(profiles);
    const events = [{type: 'user.updated', occurredAt: 1, payload: {profile: {userID: 'alice'}}}];
    native.session({payload: {generation: '0', authenticated: true}});
    native.receive({payload: {session: 'control-0', events}});
    expect(profiles).toHaveBeenCalledTimes(1);
    native.session({payload: {generation: '1', authenticated: true}});
    native.receive({payload: {session: 'control-0', events}});
    expect(profiles).toHaveBeenCalledTimes(1);
    service.setSession(null);
    native.receive({payload: {session: 'control-1', events}});
    expect(profiles).toHaveBeenCalledTimes(1);
  });

  it('keeps native private changes distinct from profile updates while admitting their typing events', async () => {
    const service = TestBed.inject(RealtimeService);
    service.setSession('alice');
    await Promise.resolve();
    const privateChanges = vi.fn(); const profiles = vi.fn(); const typing = vi.fn();
    service.onEvent('direct.chat.changed').subscribe(privateChanges);
    service.onEvent('profile.chat.changed').subscribe(profiles);
    service.onEvent('typing.changed').subscribe(typing);
    native.session({payload: {generation: '7', authenticated: true}});
    native.receive({payload:{session:'control-7', events:[{type:'direct.chat.changed', channelID:'private', occurredAt:1,
      payload:{messageIDs:['message'], refresh:false, profileChanged:false,
        typingEvents:[{type:'typing.changed', channelID:'private', occurredAt:1, payload:{active:true}}]}}]}});
    expect(privateChanges).toHaveBeenCalledTimes(1);
    expect(typing).toHaveBeenCalledTimes(1);
    expect(profiles).not.toHaveBeenCalled();
    service.setSession('bob');
    native.session({payload: {generation: '8', authenticated: true}});
    native.receive({payload:{session:'control-7', events:[{type:'direct.chat.changed', channelID:'private', occurredAt:1,
      payload:{messageIDs:['message'], refresh:true}}]}});
    expect(privateChanges).toHaveBeenCalledTimes(1);
  });

  it('coalesces typing behind one request and discards queued hints across account sessions', async () => {
    const service = TestBed.inject(RealtimeService);
    const completions: Array<() => void> = [];
    const typing = vi.fn(() => new Promise<void>(resolve => completions.push(resolve)));
    service.setTransport(async () => '1:true|1');
    service.setTypingTransport(typing);
    service.setSession('alice');
    await Promise.resolve();
    service.send({action: 'channel.watch', channelID: 'chat'});
    expect(service.send({action: 'typing.update', channelID: 'other', active: true, revision: 1})).toBe(false);
    service.send({action: 'typing.update', channelID: 'chat', active: true, revision: 1});
    service.send({action: 'typing.update', channelID: 'chat', active: true, revision: 2});
    service.send({action: 'typing.update', channelID: 'chat', active: false, revision: 3});
    expect(typing).toHaveBeenCalledTimes(1);
    completions.shift()!();
    await Promise.resolve();
    expect(typing).toHaveBeenLastCalledWith(expect.objectContaining({active: false, revision: 3}));
    service.send({action: 'typing.update', channelID: 'chat', active: true, revision: 4});
    service.setSession('bob');
    completions.shift()!();
    await Promise.resolve();
    expect(typing).toHaveBeenCalledTimes(2);
  });

  it('drops a queued active typing hint after leaving its channel', async () => {
    const service = TestBed.inject(RealtimeService);
    let finish!: () => void;
    const typing = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    service.setTransport(async () => '1:true|1');
    service.setTypingTransport(typing);
    service.setSession('alice');
    await Promise.resolve();
    service.send({action: 'channel.watch', channelID: 'chat'});
    service.send({action: 'typing.update', channelID: 'chat', active: true, revision: 1});
    service.send({action: 'typing.update', channelID: 'chat', active: true, revision: 2});
    service.send({action: 'channel.unwatch', channelID: 'chat'});
    finish();
    await Promise.resolve();
    expect(typing).toHaveBeenCalledTimes(1);
  });

  it('delivers admitted typing hints without reloading chat history', async () => {
    const service = TestBed.inject(RealtimeService);
    const typing = vi.fn(), history = vi.fn();
    service.onEvent('typing.changed').subscribe(typing);
    service.onEvent('profile.chat.changed').subscribe(history);
    service.setSession('alice');
    await Promise.resolve();
    native.session({payload: {generation: '7', authenticated: true}});
    native.receive({payload: {session: 'control-7', events: [{type: 'profile.chat.changed', channelID: 'chat', occurredAt: 1,
      payload: {refresh: false, messageIDs: [], typingEvents: [
        {type: 'typing.changed', channelID: 'chat', occurredAt: 1, payload: {active: true}},
        {type: 'typing.changed', channelID: 'other', occurredAt: 1, payload: {active: true}},
      ]}}]}});
    expect(typing).toHaveBeenCalledTimes(1);
    expect(history).not.toHaveBeenCalled();
  });

  it('keeps one profile lease active when leaving its chat tab and releases it on navigation', async () => {
    vi.useFakeTimers();
    const service = TestBed.inject(RealtimeService);
    const transport = vi.fn(async (_request: ProfileWatchRequest) => '1:true|1');
    service.setTransport(transport);
    service.setSession('alice:1:true');
    service.setProfileChannel('profile-chat');
    await vi.advanceTimersByTimeAsync(0);
    expect(transport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({channelID: 'profile-chat', active: true}));
    service.send({action: 'channel.watch', channelID: 'profile-chat'});
    await vi.advanceTimersByTimeAsync(0);
    service.send({action: 'channel.unwatch', channelID: 'profile-chat'});
    await vi.advanceTimersByTimeAsync(30_000);
    expect(transport.mock.calls.every(([request]) => request.active)).toBe(true);
    service.setProfileChannel(undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({channelID: 'profile-chat', active: false}));
    const count = transport.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(transport).toHaveBeenCalledTimes(count);
  });

  it('reconciles profile revisions independently of chat history and retries failed profile reads', async () => {
    vi.useFakeTimers();
    const service = TestBed.inject(RealtimeService);
    const transport = vi.fn(async () => '1:true|4');
    const profiles = vi.fn();
    const chats = vi.fn();
    service.onEvent('profile.account.changed').subscribe(profiles);
    service.onEvent('profile.chat.changed').subscribe(chats);
    service.setTransport(transport);
    service.setSession('alice:1:true');
    await Promise.resolve();
    service.send({action: 'channel.watch', channelID: 'chat'});
    await vi.advanceTimersByTimeAsync(0);
    expect(profiles).toHaveBeenCalledTimes(1);
    transport.mockResolvedValue('1:true|5');
    await vi.advanceTimersByTimeAsync(300_000);
    expect(transport).toHaveBeenCalledTimes(1);
    service.send({action:'channel.watch',channelID:'chat'});
    await vi.advanceTimersByTimeAsync(0);
    expect(profiles).toHaveBeenCalledTimes(2);
    expect(chats).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(profiles).toHaveBeenCalledTimes(2);
    service.reconcileProfileOnNextEvent('chat');
    await vi.advanceTimersByTimeAsync(300_000);
    expect(profiles).toHaveBeenCalledTimes(2);
    service.send({action:'channel.watch',channelID:'chat'});
    await vi.advanceTimersByTimeAsync(0);
    expect(profiles).toHaveBeenCalledTimes(3);
    expect(chats).toHaveBeenCalledTimes(1);
    native.session({payload: {generation: '7', authenticated: true}});
    native.receive({payload: {session: 'control-7', events: [{type: 'profile.chat.changed', channelID: 'chat',
      occurredAt: 123, payload: {profileChanged: true, messageIDs: [], refresh: false}}]}});
    expect(profiles).toHaveBeenCalledTimes(4);
    expect(chats).toHaveBeenCalledTimes(1);
  });

  it('retains shared-post owners without replacing chat typing or leaking background chat events', async () => {
    vi.useFakeTimers();
    const service = TestBed.inject(RealtimeService);
    const transport = vi.fn(async (_request: ProfileWatchRequest) => '1:true|1');
    const typing = vi.fn(async () => {}), profiles = vi.fn(), chats = vi.fn();
    service.setTransport(transport); service.setTypingTransport(typing); service.setSession('alice');
    await Promise.resolve();
    service.setProfileChannel('chat');
    const releaseOne = service.retainProfileChannel('post-owner');
    const releaseTwo = service.retainProfileChannel('post-owner');
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.mock.calls.filter(([request]) => request.channelID === 'post-owner')).toHaveLength(1);
    expect(service.send({action: 'typing.update', channelID: 'chat', active: true, revision: 1})).toBe(true);
    expect(service.send({action: 'typing.update', channelID: 'post-owner', active: true, revision: 2})).toBe(false);
    service.onEvent('profile.account.changed').subscribe(profiles); service.onEvent('profile.chat.changed').subscribe(chats);
    service.publish({type: 'profile.chat.changed', channelID: 'post-owner', occurredAt: 1, payload: {profileChanged: true, refresh: true, messageIDs: []}});
    expect(profiles).toHaveBeenCalledTimes(1); expect(chats).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(transport.mock.calls.filter(([request]) => request.channelID === 'post-owner')).toHaveLength(1);
    releaseOne(); await vi.advanceTimersByTimeAsync(0);
    expect(transport.mock.calls.some(([request]) => request.channelID === 'post-owner' && !request.active)).toBe(false);
    releaseTwo(); await vi.advanceTimersByTimeAsync(0);
    expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({channelID: 'post-owner', active: false}));
  });

  it('bounds retained owners and ignores old-account releases', async () => {
    vi.useFakeTimers();
    const service = TestBed.inject(RealtimeService);
    const transport = vi.fn(async (_request: ProfileWatchRequest) => '1:true|1');
    service.setTransport(transport); service.setSession('alice'); await Promise.resolve();
    const releases = Array.from({length: 16}, (_, index) => service.retainProfileChannel(`owner-${index}`));
    expect(() => service.retainProfileChannel('overflow')).toThrow();
    await vi.advanceTimersByTimeAsync(0);
    service.setSession('bob');
    const release = service.retainProfileChannel('owner-0');
    await vi.advanceTimersByTimeAsync(0);
    transport.mockClear(); releases.forEach(stop => stop()); await vi.advanceTimersByTimeAsync(0);
    expect(transport).not.toHaveBeenCalled();
    release(); await vi.advanceTimersByTimeAsync(0);
    expect(transport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({channelID: 'owner-0', active: false}));
  });

  it('does not queue timed reads while a watched endpoint is unavailable', async () => {
    vi.useFakeTimers();
    const service = TestBed.inject(RealtimeService);
    let completeFirst!: (version: string) => void;
    const first = new Promise<string>(resolve => { completeFirst = resolve; });
    const transport = vi.fn((_request: ProfileWatchRequest) => Promise.resolve('1:true'));
    transport.mockReturnValueOnce(first);
    service.setTransport(transport);
    service.setSession('alice:1:true');
    await Promise.resolve();
    service.send({action: 'channel.watch', channelID: 'chat'});
    await vi.advanceTimersByTimeAsync(120_000);
    expect(transport).toHaveBeenCalledTimes(1);
    completeFirst('1:true');
    await vi.advanceTimersByTimeAsync(0);
    expect(transport).toHaveBeenCalledTimes(1);
    native.resync({payload:null});
    await vi.advanceTimersByTimeAsync(0);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('reads on resync and navigation but never on idle time', async () => {
    vi.useFakeTimers();
    const service = TestBed.inject(RealtimeService);
    const transport = vi.fn(async (_request: ProfileWatchRequest) => '1:true');
    const changed = vi.fn();
    service.onEvent('profile.chat.changed').subscribe(changed);
    service.setTransport(transport);
    service.setSession('alice:1:true');
    await Promise.resolve();
    expect(service.send({action: 'channel.watch', channelID: 'first'})).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({channelID: 'first', active: true}));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledTimes(1);
    transport.mockResolvedValue('2:true');
    native.resync({payload:null});
    await vi.advanceTimersByTimeAsync(0);
    expect(changed).toHaveBeenCalledTimes(2);
    service.send({action: 'channel.watch', channelID: 'second'});
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.mock.calls.slice(-2).map(call => call[0])).toEqual([
      expect.objectContaining({channelID: 'first', active: false}), expect.objectContaining({channelID: 'second', active: true}),
    ]);
    service.setSession(null);
    const sent = transport.mock.calls.length;
    await vi.advanceTimersByTimeAsync(90_000);
    expect(transport).toHaveBeenCalledTimes(sent);
    expect(service.send({action: 'channel.watch', channelID: 'first'})).toBe(false);
  });

  it('rejects queued events from a previous account or locked session', () => {
    const service = TestBed.inject(RealtimeService);
    const received: RealtimeEvent[] = [];
    service.onEvent('user.followed').subscribe(event => received.push(event));
    const event = {type: 'user.followed', payload: {followerUserID: 'peer'}, occurredAt: 123};
    service.setSession('alice:1:true');
    native.session({payload: {generation: '7', authenticated: true}});
    native.receive({payload: {session: 'control-7', events: [event]}});
    service.setSession(null);
    native.session({payload: {generation: '7', authenticated: true}});
    native.receive({payload: {session: 'control-7', events: [event]}});
    service.setSession('bob:2:true');
    native.session({payload: {generation: '7', authenticated: true}});
    native.receive({payload: {session: 'control-7', events: [event]}});
    native.session({payload: {generation: '7', authenticated: true}});
    native.receive({payload: {session: 'bob:2:true', events: [event]}});
    expect(received).toEqual([event, event]);
  });

  it('retries a failed history reconciliation even if the host version has not changed', async () => {
    vi.useFakeTimers();
    const service = TestBed.inject(RealtimeService);
    service.setTransport(async () => '1:true');
    service.setSession('alice:1:true');
    const changed = vi.fn();
    service.onEvent('profile.chat.changed').subscribe(changed);
    await Promise.resolve();
    service.send({action: 'channel.watch', channelID: 'chat'});
    await vi.advanceTimersByTimeAsync(0);
    expect(changed).toHaveBeenCalledTimes(1);
    service.reconcileOnNextEvent('chat');
    await vi.advanceTimersByTimeAsync(300_000);
    expect(changed).toHaveBeenCalledTimes(1);
    native.resync({payload:null});
    await vi.advanceTimersByTimeAsync(0);
    expect(changed).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('rejects oversized native batches and removes its listener on destruction', async () => {
    const service = TestBed.inject(RealtimeService);
    const receive = vi.fn();
    service.onEvent('user.followed').subscribe(receive);
    service.setSession('alice:1:true');
    native.session({payload: {generation: '7', authenticated: true}});
    native.receive({payload: {session: 'control-7', events: Array.from({length: 129}, () => ({type: 'user.followed', payload: {}, occurredAt: 123}))}});
    expect(receive).not.toHaveBeenCalled();
    await Promise.resolve();
    TestBed.resetTestingModule();
    expect(native.stop).toHaveBeenCalledTimes(5);
  });
});
