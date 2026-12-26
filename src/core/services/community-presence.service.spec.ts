import {LoginService} from './login.service';
import {DOCUMENT} from '@angular/common';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {CallRuntimeService} from './call-runtime.service';
import {CommunityPresenceService, COMMUNITY_PRESENCE_LISTEN, PUBLISH_PRESENCE} from './community-presence.service';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {PresenceVisibilityService} from './presence-visibility.service';
const listeners=new Map<string,(event:{payload:unknown})=>void>();

describe('community call presence', () => {
  const updateCommunityPresence=vi.fn<(input:unknown)=>Promise<number|undefined>>();
  const inCall = signal(false);
  const visible = signal<boolean | null>(true);
  const lock = signal({phase: 'unlocked'});
  const switching = signal(false);
  const shielded = signal(false);
  const profile = signal({state: 'ready', identity_id: 'alice', network_id: 'community'});
  const publish = vi.fn(async (_presence: string, ..._channels: string[]) => {});
  let document: Document;
  const flush = async () => { TestBed.tick(); await vi.advanceTimersByTimeAsync(0); };

  beforeEach(() => {
    vi.useFakeTimers();
    inCall.set(false); lock.set({phase: 'unlocked'});
    switching.set(false);shielded.set(false);
    visible.set(true);
    profile.set({state: 'ready', identity_id: 'alice', network_id: 'community'});
    publish.mockReset(); publish.mockResolvedValue(undefined);
    listeners.clear();
    vi.mocked(updateCommunityPresence).mockReset().mockImplementation(async input=>{
      const value=input as {presence:string;channelID?:string};await publish(value.presence,...(value.channelID?[value.channelID]:[]));return undefined;
    });
    TestBed.configureTestingModule({providers: [
      {provide:PUBLISH_PRESENCE,useValue:updateCommunityPresence},
      {provide:COMMUNITY_PRESENCE_LISTEN,useValue:async(name:string,receive:(event:{payload:unknown})=>void)=>{
        listeners.set(name,receive);
        if(name==='pulchra-notification-session')receive({payload:{clientID:'window',generation:'one',authenticated:true}});
        return ()=>listeners.delete(name);
      }},
      {provide: LoginService, useValue: {authenticated: () => !shielded() && lock().phase === 'unlocked'}},
      {provide: CallRuntimeService, useValue: {inCall}},
      {provide: PresenceVisibilityService, useValue: {visible}},
      {provide: PrototypeCoordinator, useValue: {profile,communities:()=>[],activeCommunity:()=>({community_id:'community'})}},
      {provide: UiCoordinator, useValue: {view: {lock},changingCommunity:switching}},
    ]});
    document = TestBed.inject(DOCUMENT);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  });
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('keeps online presence throughout a shielded community switch', async () => {
    const presence=TestBed.inject(CommunityPresenceService);
    document.dispatchEvent(new Event('pointerdown'));await flush();
    expect(presence.localStatus()).toBe('online');
    publish.mockClear();
    switching.set(true);shielded.set(true);await flush();
    profile.set({...profile(),network_id:'another-community'});await flush();
    expect(presence.localStatus()).toBe('online');
    shielded.set(false);switching.set(false);await flush();
    expect(publish.mock.calls.some(([status])=>status==='offline')).toBe(false);
    shielded.set(true);await flush();
    expect(presence.localStatus()).toBe('offline');
  });

  it('publishes account activity on the hub without an open community profile', async () => {
    profile.set({state: 'missing', identity_id: '', network_id: ''});
    const presence = TestBed.inject(CommunityPresenceService);
    document.dispatchEvent(new Event('pointerdown')); await flush();
    expect(presence.localStatus()).toBe('online');
    expect(publish).toHaveBeenLastCalledWith('online');
  });

  it('backs off failed updates, then stops retrying after recovery', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    publish.mockRejectedValueOnce({status:503}).mockRejectedValueOnce({code:'transport'});
    TestBed.inject(CommunityPresenceService); await flush();
    for (const [i, delay] of [1000, 2000].entries()) {
      await vi.advanceTimersByTimeAsync(delay - 1); await flush();
      expect(publish).toHaveBeenCalledTimes(i + 1);
      await vi.advanceTimersByTimeAsync(1); await flush();
      expect(publish).toHaveBeenCalledTimes(i + 2);
    }
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(31_000); await flush();
    expect(publish).toHaveBeenCalledTimes(3);
  });

  it('retries on reconnect and cancels outstanding retries when sharing stops', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    publish.mockRejectedValueOnce({code:'unavailable'}).mockRejectedValueOnce({status:503});
    TestBed.inject(CommunityPresenceService); await flush();
    window.dispatchEvent(new Event('online')); await flush();
    expect(publish).toHaveBeenCalledTimes(2);
    visible.set(false); await flush();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(31_000); await flush();
    expect(publish).toHaveBeenCalledTimes(3);
    expect(publish).toHaveBeenLastCalledWith('offline');
  });

  it('waits for the published lease expiry before renewing an unchanged status',async()=>{
    updateCommunityPresence.mockImplementation(async()=>Date.now()+30_000);
    TestBed.inject(CommunityPresenceService);await flush();
    expect(updateCommunityPresence).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(29_999);await flush();
    expect(updateCommunityPresence).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);await flush();
    expect(updateCommunityPresence).toHaveBeenCalledTimes(2);
  });

  it('records interaction independently of presence and never advances from idle, hidden, unfocused or locked events', async () => {
    visible.set(false);
    TestBed.inject(CommunityPresenceService); await flush();
    const activity = () => (vi.mocked(updateCommunityPresence).mock.calls.at(-1)![0] as {lastActiveAt:number|null}).lastActiveAt;
    expect(activity()).toBeNull();
    document.dispatchEvent(new Event('keydown')); await flush();
    const first = activity(); expect(first).toBe(Date.now());
    expect(publish).toHaveBeenLastCalledWith('offline');
    await vi.advanceTimersByTimeAsync(6 * 60_000); await flush();
    expect(activity()).toBe(first);
    vi.mocked(document.hasFocus).mockReturnValue(false);
    document.dispatchEvent(new Event('wheel')); await vi.advanceTimersByTimeAsync(5000); await flush();
    expect(activity()).toBe(first);
    vi.mocked(document.hasFocus).mockReturnValue(true);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('pointerdown')); await vi.advanceTimersByTimeAsync(5000); await flush();
    expect(activity()).toBe(first);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    lock.set({phase: 'locked'}); await flush();
    document.dispatchEvent(new Event('keydown')); await vi.advanceTimersByTimeAsync(5000); await flush();
    expect(activity()).toBe(first);
    lock.set({phase: 'unlocked'}); document.dispatchEvent(new Event('wheel')); await flush();
    expect(activity()).toBe(Date.now());
  });

  it('publishes the current status again when a new client connection replaces the closed stream', async()=>{
    TestBed.inject(CommunityPresenceService); document.dispatchEvent(new Event('pointerdown'));await flush();
    listeners.get('pulchra-native-disconnected')!({payload:null});await flush();
    const count=publish.mock.calls.length;
    listeners.get('pulchra-notification-session')!({payload:{clientID:'reopened',generation:'one',authenticated:true}});await flush();
    expect(publish.mock.calls.length).toBe(count+1);
    expect(publish).toHaveBeenLastCalledWith('online');
    expect((vi.mocked(updateCommunityPresence).mock.calls.at(-1)![0] as {clientID:string}).clientID).toBe('reopened');
  });

  it('waits for the saved profile and keeps activity and call status private until sharing is enabled', async () => {
    visible.set(null);
    const presence = TestBed.inject(CommunityPresenceService); document.dispatchEvent(new Event('pointerdown'));
    await flush();
    expect(publish).not.toHaveBeenCalled();
    visible.set(false); await flush();
    expect(publish).toHaveBeenLastCalledWith('offline');
    inCall.set(true); await flush();
    document.dispatchEvent(new Event('pointerdown')); await flush();
    await vi.advanceTimersByTimeAsync(6 * 60_000); await flush();
    expect(presence.localStatus()).toBe('offline');
    expect(publish).toHaveBeenCalledTimes(1);
    visible.set(true); await flush();
    expect(publish).toHaveBeenLastCalledWith('busy');
    visible.set(false); await flush();
    expect(publish).toHaveBeenLastCalledWith('offline');
  });

  it('publishes channel switches, ignores stale cleanup and clears location when hidden or leaving', async () => {
    const presence = TestBed.inject(CommunityPresenceService); document.dispatchEvent(new Event('pointerdown'));
    const leaveFirst = presence.viewChannel('channel05_first');
    await flush();
    expect(publish).toHaveBeenLastCalledWith('online', 'channel05_first');
    const leaveSecond = presence.viewChannel('channel05_second');
    leaveFirst(); await flush();
    expect(publish).toHaveBeenLastCalledWith('online', 'channel05_second');
    visible.set(false); await flush();
    expect(publish).toHaveBeenLastCalledWith('offline');
    visible.set(true); await flush();
    expect(publish).toHaveBeenLastCalledWith('online', 'channel05_second');
    leaveSecond(); await flush();
    expect(publish).toHaveBeenLastCalledWith('online');
    presence.viewChannel('channel05_first'); await flush();
    profile.set({state: 'ready', identity_id: 'alice', network_id: 'other-community'});
    await flush();
    expect(publish).toHaveBeenLastCalledWith('online');
  });

  it('publishes Busy throughout a call, including inactivity and hidden windows, then restores Away', async () => {
    const presence = TestBed.inject(CommunityPresenceService); document.dispatchEvent(new Event('pointerdown'));
    await flush();
    expect(publish).toHaveBeenLastCalledWith('online');
    inCall.set(true); await flush();
    expect(presence.localStatus()).toBe('busy');
    expect(publish).toHaveBeenLastCalledWith('busy');
    await vi.advanceTimersByTimeAsync(6 * 60_000); await flush();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange')); await flush();
    expect(presence.localStatus()).toBe('busy');
    expect(publish.mock.calls.length).toBeGreaterThanOrEqual(2);
    inCall.set(false); await flush();
    expect(presence.localStatus()).toBe('away');
    expect(publish).toHaveBeenLastCalledWith('away');
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange')); document.dispatchEvent(new Event('pointerdown')); await flush();
    expect(presence.localStatus()).toBe('online');
    expect(publish).toHaveBeenLastCalledWith('online');
  });

  it('returns Online after an active call and republishes for a new community, while lock wins over Busy', async () => {
    const presence = TestBed.inject(CommunityPresenceService); document.dispatchEvent(new Event('pointerdown'));
    await flush();
    inCall.set(true); await flush();
    inCall.set(false); await flush();
    expect(publish).toHaveBeenLastCalledWith('online');
    const previous = publish.mock.calls.length;
    profile.update(value => ({...value, network_id: 'other'})); await flush();
    expect(publish).toHaveBeenCalledTimes(previous + 1);
    inCall.set(true); await flush();
    lock.set({phase: 'locked'}); await flush();
    expect(presence.localStatus()).toBe('offline');
    const lockedCalls = publish.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000); await flush();
    expect(publish).toHaveBeenCalledTimes(lockedCalls);
    inCall.set(false); lock.set({phase: 'unlocked'}); await flush();
    expect(publish).toHaveBeenLastCalledWith('online');
  });

  it('serializes publication so an unfinished Busy update cannot overwrite leaving the call', async () => {
    TestBed.inject(CommunityPresenceService); document.dispatchEvent(new Event('pointerdown')); await flush();
    let finish!: () => void;
    publish.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    inCall.set(true); await flush();
    inCall.set(false); await flush();
    expect(publish).toHaveBeenLastCalledWith('busy');
    finish();
    await vi.advanceTimersByTimeAsync(0); await flush();
    expect(publish).toHaveBeenLastCalledWith('online');
  });
});
