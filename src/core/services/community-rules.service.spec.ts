import {CentralHostError} from '@pulchra/standard-library';
import {Subject} from 'rxjs';
import {NATIVE_CATALOG_CHANGES} from './message-board-native-changes';
import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {COMMUNITY_RULES_API, CommunityRules, CommunityRulesService} from './community-rules.service';

import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {CommunityAccessEvents} from './community-access-events';
import {MessageBoardService} from './message-board.service';
import {CallRuntimeService} from './call-runtime.service';

describe('Community rules acceptance', () => {
  const revision = 'op_' + 'a'.repeat(52);
  const wire=(value:CommunityRules)=>({scopeId:community().community_id,revision:value.revision,enabled:value.enabled,markdown:value.markdown,accepted:value.accepted,canManage:value.can_manage,communityRevision:value.policy_revision,publishedAtUnixMs:value.published_at_ms==null?null:Number(value.published_at_ms)});
  const initial: CommunityRules = {kind: 'rules', enabled: false, markdown: '', revision: null, accepted: true, can_manage: true, policy_revision: '1',published_at_ms:null};
  let catalog: Subject<readonly string[] | null>;
  let state: unknown, service: CommunityRulesService;
  let community: ReturnType<typeof signal<{community_id: string}>>;
  let invoke: ReturnType<typeof vi.fn>;
  let inCall: ReturnType<typeof signal<boolean>>;
  let stopCall: ReturnType<typeof vi.fn>;
  let unlocked: ReturnType<typeof signal<boolean>>;
  let refreshBranding: ReturnType<typeof vi.fn>;
  const operations: Record<string, unknown>[] = [];
  beforeEach(() => {
    catalog = new Subject();
    state = {...initial}; operations.length = 0; community = signal({community_id: 'first'});
    inCall = signal(false); stopCall = vi.fn(async () => {inCall.set(false);});
    unlocked = signal(true);
    refreshBranding = vi.fn(async () => undefined);
    invoke = vi.fn(async () => {
      operations.push({kind:'read_rules'});
      if((state as {kind:string}).kind==='error')throw Object.assign(new CentralHostError('unavailable'),{status:503});
      return wire(state as CommunityRules);
    });
    TestBed.configureTestingModule({providers: [
      {provide:NATIVE_CATALOG_CHANGES,useValue:catalog},
      {provide: COMMUNITY_RULES_API, useValue: {read:invoke,change:async (input:{change:{kind:string;publicationRevision?:string}})=>{
        operations.push({kind:input.change.kind,revision:input.change.publicationRevision});
        if(input.change.kind==='accept')state={...initial,enabled:true,revision,markdown:'# Rules',accepted:true};
        return {};
      }}},
      {provide: PrototypeCoordinator, useValue: {activeCommunity: community, refreshCommunityUnreadCounts: refreshBranding, profile: () => ({state: 'ready', identity_id: 'me', device_id: 'device', network_id: 'network'})}},
      {provide: UiCoordinator, useValue: {unlocked, unlockReceipt: () => 'session'}},
      {provide: MessageBoardService, useValue: {ensureManagementAccess: async () => true, watchManagementAccess: () => () => undefined}},
      {provide: CallRuntimeService, useValue: {inCall, handleNativeLock: stopCall}},
    ]});
    service = TestBed.inject(CommunityRulesService);
  });
  afterEach(() => vi.useRealTimers());
  it('keeps the login gate blocked until access is checked and refreshes subsequent policy changes', async () => {
    state={...initial,enabled:true,revision,markdown:'# Rules',accepted:false};
    service.prepareLogin('first',new Promise<void>(()=>{}));
    expect(service.blocked()).toBe(true);
    TestBed.tick();
    await vi.waitFor(()=>expect(service.rules()?.revision).toBe(revision));
    expect(service.blocked()).toBe(true);
    expect(invoke).toHaveBeenCalledOnce();
    state={...initial};
    await service.refresh();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(service.blocked()).toBe(false);
  });
  it('does not retry a permission denial on a timer',async()=>{
    vi.useFakeTimers();
    invoke.mockRejectedValue(Object.assign(new CentralHostError('rejected'),{status:403}));
    TestBed.tick();await service.refresh();TestBed.tick();
    const reads=invoke.mock.calls.length;
    await vi.advanceTimersByTimeAsync(300000);TestBed.tick();
    expect(invoke).toHaveBeenCalledTimes(reads);
    expect(service.result()).toEqual({kind:'error',code:'unauthorized'});
    expect(service.blocked()).toBe(true);
  });
  it('waits for the restored identity before opening a community rules subscription', async () => {
    const profile = signal({state: 'ready', identity_id: null as string | null, device_id: null as string | null, network_id: null as string | null});
    Object.assign(TestBed.inject(PrototypeCoordinator), {profile});
    TestBed.tick();
    expect(invoke).not.toHaveBeenCalled();
    profile.set({state: 'ready', identity_id: 'me', device_id: 'device', network_id: 'network'});
    TestBed.tick();
    await service.refresh();
    expect(service.blocked()).toBe(false);
  });
  it('recovers the rules gate without another event and stays quiet after success', async () => {
    vi.useFakeTimers();
    state = {kind:'error',code:'unavailable'};
    TestBed.tick(); await service.refresh(); TestBed.tick();
    expect(service.blocked()).toBe(true);
    expect(refreshBranding).not.toHaveBeenCalled();
    const failedReads = invoke.mock.calls.length;
    state = {...initial};
    catalog.next(['unrelated']);
    await vi.advanceTimersByTimeAsync(100);
    expect(invoke).toHaveBeenCalledTimes(failedReads);
    await vi.advanceTimersByTimeAsync(1000); TestBed.tick();
    expect(service.blocked()).toBe(false);
    expect(refreshBranding).toHaveBeenCalledTimes(1);
    expect(operations.every(operation => operation['kind'] === 'read_rules')).toBe(true);
    const reads = invoke.mock.calls.length;
    await vi.advanceTimersByTimeAsync(4000);
    expect(invoke).toHaveBeenCalledTimes(reads);
    await service.refresh();
    expect(refreshBranding).toHaveBeenCalledTimes(1);
  });
  it('ignores rules events when the account locks', async () => {
    vi.useFakeTimers();
    state = {kind:'error',code:'unavailable'};
    TestBed.tick(); await service.refresh(); TestBed.tick();
    unlocked.set(false); TestBed.tick();
    const reads = invoke.mock.calls.length;
    catalog.next(['first']);
    await vi.advanceTimersByTimeAsync(300000);
    expect(invoke).toHaveBeenCalledTimes(reads);
    expect(service.rules()).toBeNull();
  });
  it('blocks initial access until native state is available and leaves opt-out communities usable', async () => {
    expect(service.blocked()).toBe(true);
    await service.refresh(); expect(service.blocked()).toBe(false);
  });
  it('updates the gate locally when a new published version requires acceptance', async () => {
    await service.refresh();
    state = {...initial, enabled: true, accepted: false, revision, markdown: '# Rules'};
    TestBed.inject(CommunityAccessEvents).publish({identity_id: 'me', device_id: 'device', network_id: 'network'} as never, 'resync');
    await service.refresh(); expect(service.blocked()).toBe(true);
    expect(service.rules()?.markdown).toBe('# Rules');
    await service.accept(revision); expect(service.blocked()).toBe(false);
    expect(operations.find(o => o['kind'] === 'accept')?.['revision']).toBe(revision);
  });
  it('fails closed on malformed or unavailable native state', async () => {
    for (const value of [{...initial, enabled: true}, {...initial, markdown: 'x'.repeat(16385)}, {kind: 'error', code: 'unavailable'}]) {
      state = value; await service.refresh(); expect(service.blocked()).toBe(true);
    }
  });
  it('preserves the signed publication date',async()=>{
    state={...initial,revision,markdown:'Rules',published_at_ms:'1790784000000'};
    await service.refresh();expect(service.rules()?.published_at_ms).toBe('1790784000000');
  });
  it('does not carry an acceptance into another community', async () => {
    await service.refresh(); expect(service.blocked()).toBe(false);
    community.set({community_id: 'second'}); expect(service.blocked()).toBe(true); expect(service.rules()).toBeNull();
  });
  it('restores known rules on return and applies a changed policy after refresh', async () => {
    await service.refresh();
    community.set({community_id: 'second'}); await service.refresh();
    community.set({community_id: 'first'});
    expect(service.blocked()).toBe(false);
    let finish!: (value: unknown) => void;
    invoke.mockImplementation(() => new Promise(resolve => {finish = resolve;}));
    const checking = service.refresh(); await Promise.resolve();
    expect(service.blocked()).toBe(false);
    finish(wire({...initial, enabled:true,accepted:false,revision,markdown:'Updated rules'}));
    await checking;
    expect(service.blocked()).toBe(true);
    expect(service.rules()?.markdown).toBe('Updated rules');
  });
  it('ignores a rules read invalidated during community selection', async () => {
    const changing = signal(false);
    Object.assign(TestBed.inject(UiCoordinator), {changingCommunity: changing});
    await service.refresh();
    let finish!: (value: unknown) => void;
    invoke.mockImplementation(() => new Promise(resolve => {finish = resolve;}));
    const reading = service.refresh(); await Promise.resolve();
    changing.set(true);
    finish(wire({...initial,enabled:true,accepted:false,revision}));
    await reading;
    expect(service.blocked()).toBe(false);
    expect(service.rules()).toEqual(initial);
    invoke.mockResolvedValue(wire(initial));
    changing.set(false);
  });
  it('evicts old communities and clears cached rules when the account locks', async () => {
    await service.refresh();
    for (const name of ['second', 'third', 'fourth', 'fifth', 'sixth']) {
      community.set({community_id: name}); await service.refresh();
    }
    community.set({community_id: 'first'});
    expect(service.blocked()).toBe(true);
    await service.refresh();
    unlocked.set(false); TestBed.tick();
    unlocked.set(true);
    expect(service.rules()).toBeNull();
    expect(service.blocked()).toBe(true);
  });
  it('does not let a delayed acceptance response overwrite newer rules', async()=>{
    state={...initial,enabled:true,revision,accepted:false};
    TestBed.tick();await service.refresh();
    let finish!:()=>void;
    const api=TestBed.inject(COMMUNITY_RULES_API);
    api.change=vi.fn(()=>new Promise<Awaited<ReturnType<typeof api.change>>>(resolve=>{finish=()=>resolve({} as never);}));
    const accepting=service.accept(revision);
    state={...initial,enabled:true,revision:'op_'+'b'.repeat(52),markdown:'New rules',accepted:false};
    await service.refresh();finish();await accepting;
    expect(service.blocked()).toBe(true);expect(service.rules()?.markdown).toBe('New rules');
  });
  it('stops an active community call when updated rules require acceptance', async () => {
    state = {...initial, enabled: true, accepted: false, revision, markdown: '# Rules'};
    inCall.set(true); await service.refresh(); TestBed.tick();
    expect(stopCall).toHaveBeenCalledTimes(1);
  });
  it('does not treat obsolete activation errors as absence of rules', async () => {
    state = {kind: 'error', code: 'activation_required'}; await service.refresh(); expect(service.blocked()).toBe(true);
  });
});
