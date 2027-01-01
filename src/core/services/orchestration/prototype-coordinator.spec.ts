import {AccountPresenceService} from '../account-presence.service';
import {CentralHostError} from '@pulchra/standard-library/browser';
import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {PROTOTYPE_CLIENT, type CommunitySummary, type PrototypeProfileState, type PublicCommunitySearch} from '@core/interfaces/prototype-api';
import {PrototypeCoordinator} from './prototype-coordinator';
import {UiCoordinator} from './ui-coordinator';
import {PrototypeBoundaryError} from '@core/services/sdk-prototype-client';
import {Subject} from 'rxjs';
import {LOCAL_DELETION_CHANGES, MESSAGE_BOARD_NATIVE_CHANGES, NATIVE_PRESENCE_CHANGES, NATIVE_CATALOG_CHANGES} from '../message-board-native-changes';

describe('PrototypeCoordinator community switching', () => {
  let nativeChanges: Subject<void>;
  let presenceChanges: Subject<void>;
  let catalogChanges: Subject<readonly string[] | null>;
  beforeEach(()=>{
    nativeChanges=new Subject<void>();
    presenceChanges=new Subject<void>();
    catalogChanges=new Subject<readonly string[] | null>();
    // Presence is supplied by its account-scoped owner, not roster snapshots.
    TestBed.configureTestingModule({providers:[{provide:AccountPresenceService,useValue:{retain:()=>()=>{},status:()=> 'online'}}]});
    TestBed.configureTestingModule({providers:[{provide:NATIVE_CATALOG_CHANGES,useValue:catalogChanges},{provide:MESSAGE_BOARD_NATIVE_CHANGES,useValue:nativeChanges},{provide:NATIVE_PRESENCE_CHANGES,useValue:presenceChanges}]});
  });
  const profile: PrototypeProfileState = {
    state: 'ready', disposable: true, community_name: 'Second community',
    network_id: 'network_second', identity_id: 'identity_second', device_id: 'device_second',
    default_channel_id: 'channel_second', relay_configured: false, relay_setup: 'not_configured',
  };

  it('reuses the login refresh when the community view initializes', async () => {
    const {coordinator, client} = setup(true, true);
    await coordinator.refresh();
    const reads = client.profileState.mock.calls.length;
    await coordinator.initialize();
    expect(client.profileState).toHaveBeenCalledTimes(reads);
  });

  it('automatically recovers a transient profile failure without reloading successful metadata', async () => {
    const {coordinator, client} = setup(true, true);
    client.profileState.mockRejectedValueOnce(new CentralHostError('transport'));
    await coordinator.initialize();
    expect(coordinator.profile()).toEqual(profile);
    expect(coordinator.error()).toBeNull();
    expect(client.profileState).toHaveBeenCalledTimes(2);
    expect(client.listCommunities).toHaveBeenCalledOnce();
    expect(client.nodeStatus).toHaveBeenCalledOnce();
    await coordinator.initialize();
    expect(client.profileState).toHaveBeenCalledTimes(2);
  });

  it('does not permanently memoize failed initialization and recovers on a catalog event', async () => {
    const {coordinator, client} = setup(true, true);
    client.profileState.mockRejectedValueOnce(new CentralHostError('rejected'));
    await coordinator.initialize();
    expect(coordinator.profile()).toBeNull();
    expect(client.profileState).toHaveBeenCalledOnce();
    TestBed.tick();
    catalogChanges.next(null);
    await vi.waitFor(() => expect(coordinator.profile()).toEqual(profile));
    expect(client.profileState).toHaveBeenCalledTimes(2);
  });

  it('bounds transient recovery and stops retrying after protected state is cleared', async () => {
    const {coordinator, client} = setup(true, true);
    vi.useFakeTimers();
    try {
      client.profileState.mockRejectedValue(new CentralHostError('transport'));
      const load = coordinator.initialize();
      await vi.runAllTimersAsync();
      await load;
      expect(client.profileState).toHaveBeenCalledTimes(4);
      await vi.advanceTimersByTimeAsync(60000);
      expect(client.profileState).toHaveBeenCalledTimes(4);
      const retry = coordinator.initialize();
      await vi.advanceTimersByTimeAsync(0);
      coordinator.clearProtectedState();
      await vi.runAllTimersAsync();
      await retry;
      expect(client.profileState).toHaveBeenCalledTimes(5);
      expect(coordinator.profile()).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('keeps hub controls enabled while refreshing read-only metadata', async () => {
    const {coordinator, client} = setup(true, true);
    let finish!: () => void;
    client.listCommunities.mockImplementationOnce(async () => {
      await new Promise<void>(resolve => {finish = resolve;});
      return [];
    });
    const refresh = coordinator.refresh();
    expect(coordinator.busy()).toBe(false);
    finish();
    await refresh;
    expect(coordinator.busy()).toBe(false);
  });

  it('does not reload the catalog for presence-only changes', async () => {
    const {coordinator, client} = setup(true, true);
    client.listCommunities.mockResolvedValue([{community_id:'joined',admission_state:'active'} as CommunitySummary]);
    await coordinator.refresh();
    TestBed.tick();
    await Promise.resolve();
    expect(client.listCommunities).toHaveBeenCalledOnce();
    presenceChanges.next();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(client.listCommunities).toHaveBeenCalledOnce();
    nativeChanges.next();
    await vi.waitFor(() => expect(client.listCommunities).toHaveBeenCalledTimes(2));
  });

  function setup(unlockSucceeds = true, initiallyUnlocked = false) {
    const steps: string[] = [];
    const unlocked = signal(initiallyUnlocked);
    const client = {
      listCommunityInvites: vi.fn(async () => []),
      connect: vi.fn(async () => null),
      updateCommunityBranding: vi.fn(async (_update: unknown) => {}),
      selectCommunity: vi.fn(async () => { steps.push('select'); }),
      cancelSetup: vi.fn(async () => { steps.push('cancel'); return profile; }),
      leaveCommunity: vi.fn(async (_id: string): Promise<CommunitySummary[]> => []),
      profileState: vi.fn(async () => {
        expect(unlocked()).toBe(true);
        steps.push('read');
        return profile;
      }),
      nodeStatus: vi.fn(async () => null),
      connectionDiagnostics: vi.fn(async () => null),
      pollAutomaticSetup: vi.fn(async () => ({phase: 'unavailable'})),
      listJoinRequests: vi.fn(async (): Promise<import('@core/interfaces/prototype-api').CommunityJoinRequest[]> => []),
      cancelJoinRequest: vi.fn(async (requestId: string) => ({cancelled: requestId})),
      listCommunities: vi.fn(async (): Promise<CommunitySummary[]> => []),
      communityRealtimeSnapshot: vi.fn(async (): Promise<import('@core/interfaces/prototype-api').CommunityRealtimeProfile[]> => []),
      communityImage: vi.fn(async (): Promise<import('@core/interfaces/prototype-api').CommunityImageContent> => ({kind: 'unavailable'})),
    };
    const ui = {
      unlockReceipt: signal(null),
      changeCommunity: vi.fn(async (select: () => Promise<unknown>, prepareView?: () => Promise<void>) => {
        steps.push('prepare');
        await select();
        steps.push('snapshot');
        await prepareView?.();
      }),
      unlocked: unlocked.asReadonly(),
      unlock: vi.fn(async () => {
        steps.push('unlock');
        unlocked.set(unlockSucceeds);
        return unlocked();
      }),
    };
    TestBed.configureTestingModule({providers: [
      {provide: PROTOTYPE_CLIENT, useValue: client},
      {provide: UiCoordinator, useValue: ui},
    ]});
    return {coordinator: TestBed.inject(PrototypeCoordinator), client, ui, steps, unlocked};
  }

  const realtimeProfile = {identity_id:'a'.repeat(64),username:'Alice',presence:'online' as const,
    departed:false,typing_channel_ids:[],account_profile_id:null,profile_revision:null};

  it('leaves an unavailable request date unknown instead of showing the Unix epoch', async () => {
    const {coordinator, client} = setup(true, true);
    client.listJoinRequests.mockResolvedValue([{request_id: 'unknown', state: null}]);
    await coordinator.refreshPendingRequests();
    expect(coordinator.pendingCommunities()[0]).toMatchObject({
      request_id: 'unknown', unavailable: true, created_at_unix_ms: null,
    });
  });

  it('retains every saved request through failed reads and cancels only the selected request', async () => {
    const {coordinator, client} = setup(true, true);
    const request = (id: string, name: string): import('@core/interfaces/prototype-api').CommunityJoinRequest => ({
      request_id: id, state: {phase: 'waiting_for_approval', invite_uri: null, expires_at_unix_ms: null,
        pending_request: null, preview: {community_id: id, community_name: name, description: '',
          approval_required: true, created_at_unix_ms: 1, approximate_member_count: null,
          avatar_data_url: null, banner_data_url: null}},
    });
    const first = request('first', 'First'), second = request('second', 'Second');
    client.listJoinRequests.mockResolvedValue([first, second]);
    await coordinator.refreshPendingRequests();
    client.listJoinRequests.mockResolvedValue([{request_id: 'first', state: null}, second]);
    await coordinator.refreshPendingRequests();
    expect(coordinator.pendingCommunities().map(row => row.community_name)).toEqual(['First', 'Second']);
    client.listJoinRequests.mockRejectedValueOnce(new Error('temporarily unavailable'));
    await coordinator.refreshPendingRequests();
    expect(coordinator.pendingCommunities()).toHaveLength(2);
    client.listJoinRequests.mockResolvedValue([second]);
    await coordinator.cancelJoinRequest('first');
    expect(client.cancelJoinRequest).toHaveBeenCalledExactlyOnceWith('first');
    expect(coordinator.pendingCommunities().map(row => row.request_id)).toEqual(['second']);
  });

  it('reloads members after a same-community status refresh without waiting for a peer event', async () => {
    const {coordinator, client} = setup(true, true);
    client.communityRealtimeSnapshot.mockResolvedValue([realtimeProfile]);
    await coordinator.selectCommunity('community_second');
    TestBed.tick();
    await vi.waitFor(() => expect(coordinator.communityRealtime()).toEqual([realtimeProfile]));
    client.communityRealtimeSnapshot.mockClear();
    client.profileState.mockResolvedValue({...profile});
    let finish!: (rows: typeof realtimeProfile[]) => void;
    client.communityRealtimeSnapshot.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    await coordinator.refresh();
    TestBed.tick();
    expect(coordinator.communityRealtime()).toEqual([realtimeProfile]);
    expect(coordinator.communityRealtimeReady()).toBe(true);
    finish([{...realtimeProfile, presence: 'online', username: 'Updated Alice'}]);
    await vi.waitFor(() => expect(coordinator.communityRealtime()[0]?.username).toBe('Updated Alice'));
    expect(client.communityRealtimeSnapshot).toHaveBeenCalledTimes(1);
  });

  it('loads invitations while an unrelated branding save is pending', async () => {
    const {coordinator, client} = setup(true, true);
    await coordinator.selectCommunity('community_second');
    let finish!: () => void;
    client.updateCommunityBranding.mockImplementationOnce(() => new Promise<void>(resolve => {finish = resolve;}));
    const saving = coordinator.saveCommunityBranding({community_id: 'community_second', expected_revision: '0',
      name: 'Changed', description: '', avatar: null, banner: null, keep_avatar: true, keep_banner: true});
    try {
      await coordinator.loadCommunityInvites('community_second');
      expect(client.listCommunityInvites).toHaveBeenCalledExactlyOnceWith('community_second');
    } finally {finish(); await saving;}
  });

  it('invalidates caches before leave and after native cleanup without signing out', async () => {
    const {coordinator, client, ui, unlocked} = setup(true, true);
    const invalidated = vi.fn();
    TestBed.inject(LOCAL_DELETION_CHANGES).subscribe(invalidated);
    let finish!: (communities: CommunitySummary[]) => void;
    client.leaveCommunity.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const pending = coordinator.leaveCommunity('community_second');
    expect(invalidated).toHaveBeenCalledTimes(1);
    expect(ui.changeCommunity).toHaveBeenCalledOnce();
    finish([]);
    expect(await pending).toBe(true);
    expect(invalidated).toHaveBeenCalledTimes(3);
    expect(coordinator.communities()).toEqual([]);
    expect(unlocked()).toBe(true);
  });

  it('reconciles the account hub when leave commits but file cleanup fails', async () => {
    const {coordinator, client, unlocked} = setup(true, true);
    await coordinator.selectCommunity('community_second');
    client.leaveCommunity.mockRejectedValueOnce(new Error('File is in use'));
    client.profileState.mockResolvedValue({...profile, state: 'missing', community_name: null,
      network_id: null, identity_id: null, device_id: null, default_channel_id: null});
    expect(await coordinator.leaveCommunity('community_second')).toBe(false);
    expect(coordinator.profile()?.state).toBe('missing');
    expect(coordinator.communities()).toEqual([]);
    expect(unlocked()).toBe(true);
  });

  it('queues a second selection until the first finishes instead of dropping it', async () => {
    const {coordinator, client} = setup(true, true);
    let finish!: () => void;
    client.selectCommunity.mockImplementationOnce(() => new Promise<void>(resolve => {finish = resolve;}));
    const first = coordinator.selectCommunity('first');
    const second = coordinator.selectCommunity('second');
    expect(client.selectCommunity).toHaveBeenCalledTimes(1);
    expect(coordinator.busy()).toBe(true);
    finish();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(client.selectCommunity.mock.calls).toEqual([['first'], ['second']]);
    expect(coordinator.busy()).toBe(false);
  });

  it('keeps a branding conflict visible when an independent invitation load succeeds', async () => {
    const {coordinator, client} = setup(true, true);
    await coordinator.selectCommunity('community_second');
    client.updateCommunityBranding.mockRejectedValueOnce(new PrototypeBoundaryError('conflict'));
    await coordinator.saveCommunityBranding({community_id: 'community_second', expected_revision: '0',
      name: 'My draft', description: '', avatar: null, banner: null, keep_avatar: true, keep_banner: true});
    await coordinator.loadCommunityInvites('community_second');
    expect(coordinator.branding.errorState()).toContain('Discard your changes');
    expect(coordinator.invitations.error()).toBeNull();
  });

  it('discards an invitation failure that arrives after the session is cleared', async () => {
    const {coordinator, client} = setup(true, true);
    let fail!: (reason: Error) => void;
    client.listCommunityInvites.mockImplementationOnce(() => new Promise((_resolve, reject) => {fail = reject;}));
    const pending = coordinator.loadCommunityInvites('community_second');
    coordinator.clearProtectedState();
    fail(new Error('Previous session expired'));
    await pending;
    expect(coordinator.communityInvites()).toEqual([]);
    expect(coordinator.invitations.error()).toBeNull();
    expect(coordinator.invitations.busy()).toBe(false);
  });

  it('keeps invitations available during connection work and discards its failure after locking', async () => {
    const {coordinator, client} = setup(true, true);
    let fail!: (reason: Error) => void;
    client.connect.mockImplementationOnce(() => new Promise((_resolve, reject) => {fail = reject;}));
    const pending = coordinator.connect();
    expect(coordinator.connection.busy()).toBe(true);
    expect(coordinator.busy()).toBe(false);
    await coordinator.loadCommunityInvites('community_second');
    expect(client.listCommunityInvites).toHaveBeenCalledExactlyOnceWith('community_second');
    coordinator.clearProtectedState();
    fail(new Error('Previous connection expired'));
    await pending;
    expect(coordinator.connection.error()).toBeNull();
    expect(coordinator.connection.busy()).toBe(false);
  });

  it('retains selected-community presence without visible member rows and releases on lock', async () => {
    const releases=new Map<string,ReturnType<typeof vi.fn>>();
    const retain=vi.fn((identity:string)=>{const release=vi.fn();releases.set(identity,release);return release;});
    TestBed.overrideProvider(AccountPresenceService,{useValue:{retain,status:()=> 'offline'}});
    const {coordinator,client,unlocked}=setup(true,true);
    client.communityRealtimeSnapshot.mockResolvedValue([realtimeProfile]);
    await coordinator.selectCommunity('community_second');TestBed.tick();
    await vi.waitFor(()=>{TestBed.tick();expect(retain).toHaveBeenCalledWith(realtimeProfile.identity_id);});
    expect(coordinator.communityRealtime()[0]?.presence).toBe('offline');
    await coordinator.refreshCommunityRealtime();TestBed.tick();
    expect(retain).toHaveBeenCalledTimes(1);
    expect(releases.get(realtimeProfile.identity_id)).not.toHaveBeenCalled();
    unlocked.set(false);TestBed.tick();
    expect(releases.get(realtimeProfile.identity_id)).toHaveBeenCalledOnce();
  });

  it('reloads the visible roster on membership commits without a presence change', async () => {
    const {coordinator, client} = setup(true, true);
    client.communityRealtimeSnapshot.mockResolvedValue([realtimeProfile]);
    await coordinator.selectCommunity('community_second');
    TestBed.tick();
    await vi.waitFor(() => expect(coordinator.communityRealtime()).toEqual([expect.objectContaining({identity_id:realtimeProfile.identity_id})]));
    client.communityRealtimeSnapshot.mockClear();
    const bot={...realtimeProfile,identity_id:'bot',username:'Morsbot',is_bot:true};
    client.communityRealtimeSnapshot.mockResolvedValue([realtimeProfile,bot]);
    catalogChanges.next(['unrelated']);
    expect(client.communityRealtimeSnapshot).not.toHaveBeenCalled();
    catalogChanges.next([profile.network_id!]);
    await vi.waitFor(() => expect(coordinator.communityRealtime()).toEqual([expect.objectContaining({identity_id:realtimeProfile.identity_id}),expect.objectContaining({identity_id:bot.identity_id})]));
  });

  it('coalesces presence wakes and refreshes the final change without reloading community lists', async () => {
    const {coordinator, client} = setup(true, true);
    client.communityRealtimeSnapshot.mockResolvedValueOnce([realtimeProfile]);
    await coordinator.selectCommunity('community_second');
    TestBed.tick();
    await vi.waitFor(() => expect(coordinator.communityRealtime()).toEqual([realtimeProfile]));
    client.listCommunities.mockClear();
    client.communityRealtimeSnapshot.mockClear();
    let finish!: (rows: typeof realtimeProfile[]) => void;
    client.communityRealtimeSnapshot.mockImplementationOnce(() => new Promise(resolve => {finish=resolve;}));
    presenceChanges.next();
    presenceChanges.next();
    presenceChanges.next();
    expect(client.communityRealtimeSnapshot).toHaveBeenCalledTimes(1);
    client.communityRealtimeSnapshot.mockResolvedValueOnce([{...realtimeProfile, username:'Latest'}]);
    finish([realtimeProfile]);
    await vi.waitFor(() => expect(coordinator.communityRealtime()[0]?.username).toBe('Latest'));
    expect(client.communityRealtimeSnapshot).toHaveBeenCalledTimes(2);
    expect(client.listCommunities).not.toHaveBeenCalled();
  });

  it('clears realtime profiles when authorization or the connection fails', async () => {
    const {coordinator, client} = setup(true, true);
    await coordinator.selectCommunity('community_second');
    client.communityRealtimeSnapshot.mockResolvedValueOnce([realtimeProfile]);
    await coordinator.refreshCommunityRealtime();
    expect(coordinator.communityRealtime()).toEqual([realtimeProfile]);
    client.communityRealtimeSnapshot.mockRejectedValueOnce(new Error('Unavailable'));
    await coordinator.refreshCommunityRealtime();
    expect(coordinator.communityRealtime()).toEqual([]);
  });

  it('hides realtime profiles on lock and discards a read completed after clearing the session', async () => {
    const {coordinator, client, unlocked} = setup(true, true);
    await coordinator.selectCommunity('community_second');
    client.communityRealtimeSnapshot.mockResolvedValueOnce([realtimeProfile]);
    await coordinator.refreshCommunityRealtime();
    unlocked.set(false);
    expect(coordinator.communityRealtime()).toEqual([]);
    unlocked.set(true);
    let finish!: (rows: typeof realtimeProfile[]) => void;
    client.communityRealtimeSnapshot.mockImplementationOnce(() => new Promise(resolve => {finish=resolve;}));
    const reading=coordinator.refreshCommunityRealtime();
    coordinator.clearProtectedState();
    finish([realtimeProfile]);
    await reading;
    expect(coordinator.communityRealtime()).toEqual([]);
  });

  it('does not reload protected branding after a save completes in a locked session', async () => {
    const {coordinator, client, unlocked} = setup(true, true);
    await coordinator.selectCommunity('community_second');
    client.listCommunities.mockClear();
    let finish!: () => void;
    client.updateCommunityBranding.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const saving = coordinator.saveCommunityBranding({community_id: 'community_second', expected_revision: '0', name: 'Changed', description: '',
      avatar: null, banner: null, keep_avatar: true, keep_banner: true});
    unlocked.set(false);
    finish();
    expect(await saving).toBe(false);
    expect(client.listCommunities).not.toHaveBeenCalled();
  });

  it('refreshes the saved profile on a revision conflict so Discard can recover', async () => {
    const {coordinator, client} = setup(true, true);
    await coordinator.selectCommunity('community_second');
    const latest = {...community, community_name: 'Remote edit', branding_revision: 'a'.repeat(64)};
    client.listCommunities.mockResolvedValue([latest]);
    client.updateCommunityBranding.mockRejectedValueOnce(new PrototypeBoundaryError('conflict'));
    expect(await coordinator.saveCommunityBranding({community_id: 'community_second', expected_revision: '0',
      name: 'My draft', description: '', avatar: null, banner: null, keep_avatar: true, keep_banner: true})).toBe(false);
    expect(coordinator.communities()[0].community_name).toBe('Remote edit');
    expect(coordinator.error()).toContain('Discard your changes');
  });

  it('refreshes branding without a mounted sheet and stops when the account locks', async () => {
    vi.useFakeTimers();
    try {
      const {coordinator, unlocked} = setup(true, true);
      const refresh = vi.spyOn(coordinator, 'refreshCommunityUnreadCounts').mockResolvedValue();
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(refresh).not.toHaveBeenCalled();
      nativeChanges.next();
      expect(refresh).toHaveBeenCalledOnce();
      unlocked.set(false);
      TestBed.tick();
      nativeChanges.next();
      await vi.advanceTimersByTimeAsync(4_000);
      expect(refresh).toHaveBeenCalledOnce();
    } finally {
      TestBed.resetTestingModule();
      vi.useRealTimers();
    }
  });

  it('reads counts again when a presence change arrives during a catalog read', async () => {
    const {coordinator, client} = setup(true, true);
    const rows = [{community_id:'joined',admission_state:'active'} as CommunitySummary];
    client.listCommunities.mockResolvedValue(rows);
    await coordinator.refresh();
    TestBed.tick();
    await vi.waitFor(() => expect(coordinator.communities()).toHaveLength(1));
    await Promise.resolve();
    let finish!: (rows: CommunitySummary[]) => void;
    client.listCommunities.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const reading = coordinator.refreshCommunityUnreadCounts();
    await coordinator.refreshCommunityUnreadCounts();
    const before = client.listCommunities.mock.calls.length;
    finish(rows);
    await reading;
    await vi.waitFor(() => expect(client.listCommunities.mock.calls.length).toBeGreaterThan(before));
  });

  it('keeps hub counts live without an unlocked community and stops after protected state is cleared', async () => {
    const {coordinator, client, unlocked} = setup(true, true);
    client.listCommunities.mockResolvedValue([{community_id:'joined',admission_state:'active'} as CommunitySummary]);
    await coordinator.refresh();
    unlocked.set(false);
    const refresh = vi.spyOn(coordinator, 'refreshCommunityUnreadCounts').mockResolvedValue();
    TestBed.tick();
    refresh.mockClear();
    catalogChanges.next(['unrelated-channel']);
    expect(refresh).not.toHaveBeenCalled();
    catalogChanges.next(['joined']);
    expect(refresh).toHaveBeenCalledOnce();
    coordinator.clearProtectedState();
    TestBed.tick();
    catalogChanges.next(null);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('unlocks a selected locked Core before requesting its protected data', async () => {
    const {coordinator, steps} = setup();
    expect(await coordinator.selectCommunity('community_second')).toBe(true);
    expect(steps).toEqual(['prepare', 'select', 'snapshot', 'unlock', 'read']);
    expect(coordinator.profile()).toEqual(profile);
  });

  it.each([false,true])('retains an invitation event during a decision read (failure=%s)',async failure=>{
    const {coordinator,client}=setup(true,true);
    let finish!:(value:{phase:string})=>void;
    client.pollAutomaticSetup.mockImplementationOnce(()=>new Promise((resolve,reject)=>{finish=value=>failure?reject(new Error('Transient decision read failure')):resolve(value);}));
    const first=coordinator.pollAutomaticSetup(true);
    await coordinator.pollAutomaticSetup(true);
    expect(client.pollAutomaticSetup).toHaveBeenCalledTimes(1);
    finish({phase:'unavailable'});await first;
    expect(client.pollAutomaticSetup).toHaveBeenCalledTimes(2);
    vi.useFakeTimers();
    try{await vi.advanceTimersByTimeAsync(300000);expect(client.pollAutomaticSetup).toHaveBeenCalledTimes(2);}
    finally{vi.useRealTimers();}
  });

  it('preserves a submitted join while opening another community', async () => {
    const {coordinator, client} = setup(true, true);
    client.profileState.mockResolvedValueOnce({...profile, state: 'missing', community_name: null,
      network_id: null, identity_id: null, device_id: null, default_channel_id: null});
    client.pollAutomaticSetup.mockResolvedValueOnce({phase: 'waiting_for_approval'});
    await coordinator.refresh();
    expect(await coordinator.selectCommunity('community_second')).toBe(true);
    expect(client.cancelSetup).not.toHaveBeenCalled();
    expect(coordinator.automatic()?.phase).toBe('waiting_for_approval');
    expect(coordinator.profile()?.state).toBe('ready');
  });

  it('opens an existing community without cancelling setup', async () => {
    const {coordinator, client, steps} = setup(true, true);
    client.profileState.mockResolvedValueOnce({...profile, state: 'missing', community_name: null,
      network_id: null, identity_id: null, device_id: null, default_channel_id: null});
    await coordinator.refresh();
    steps.length = 0;
    client.selectCommunity.mockImplementationOnce(async () => {
      expect(client.cancelSetup).not.toHaveBeenCalled();
      steps.push('select');
    });
    expect(await coordinator.selectCommunity('community_second')).toBe(true);
    expect(steps).toEqual(['prepare', 'select', 'snapshot', 'read']);
    expect(coordinator.profile()?.state).toBe('ready');
  });

  it('does not load protected data or claim rollback after a failed unlock', async () => {
    const {coordinator, client} = setup(false);
    expect(await coordinator.selectCommunity('community_second')).toBe(false);
    expect(client.profileState).not.toHaveBeenCalled();
    expect(client.nodeStatus).not.toHaveBeenCalled();
    expect(coordinator.error()).toContain('could not finish opening');
    expect(coordinator.error()).not.toContain('Nothing was changed');
  });

  it('does not unlock again when the selected Core is already unlocked', async () => {
    const {coordinator, ui} = setup(true, true);
    expect(await coordinator.selectCommunity('community_second')).toBe(true);
    expect(ui.unlock).not.toHaveBeenCalled();
  });

  it('retains the authenticated identity after an authorized community selection', async () => {
    const {coordinator, client} = setup(true, true);
    client.listCommunities.mockResolvedValue([
      {...community, community_id:'first', active:true},
      {...community, active:false},
    ]);
    await coordinator.refresh();
    client.profileState.mockClear();
    expect(await coordinator.selectCommunity(community.community_id)).toBe(true);
    expect(client.selectCommunity).toHaveBeenCalledWith(community.community_id, expect.objectContaining({community_id:community.community_id}));
    expect(client.profileState).not.toHaveBeenCalled();
    expect(coordinator.profile()).toEqual(expect.objectContaining({
      identity_id:profile.identity_id, device_id:profile.device_id,
      network_id:community.community_id, community_name:community.community_name, default_channel_id:null,
    }));
  });

  const community: CommunitySummary = {
    community_id: 'community_second', community_name: 'Second community', description: '',
    created_at_unix_ms: 1, has_avatar: false, has_banner: false, active: true,
    member_count: 2, admission_state: 'active' as const, unread_count: 8,
  };

  it('opens the selected membership with the identity verified by this login', async () => {
    const {coordinator,client}=setup();
    client.listCommunities.mockResolvedValue([community]);
    Object.assign(client,{nodeStatus:vi.fn(async()=>({phase:'authenticated',server:{identity_id:'verified',device_id:'device'}}))});
    await coordinator.refresh(true);
    expect(coordinator.profile()).toMatchObject({identity_id:'verified',device_id:'device',network_id:community.community_id});
    expect(client.profileState).not.toHaveBeenCalled();
  });

  it('unlocks the active community again when only its persisted profile is ready', async () => {
    const {coordinator, client, ui, steps} = setup();
    client.listCommunities.mockResolvedValue([community]);
    await coordinator.selectCommunity(community.community_id);
    vi.spyOn(ui, 'unlocked').mockReturnValue(false);
    steps.length = 0;
    expect(await coordinator.selectCommunity(community.community_id)).toBe(true);
    expect(steps).toEqual(['prepare', 'select', 'snapshot', 'unlock', 'read']);
  });

  it('refreshes unread totals without replacing selection or reloading images', async () => {
    const {coordinator, client} = setup();
    client.listCommunities.mockResolvedValue([community]);
    await coordinator.selectCommunity(community.community_id);
    const previous = coordinator.communities()[0];
    client.communityImage.mockClear();
    client.listCommunities.mockResolvedValue([{...community, active: false, unread_count: 3}]);
    await coordinator.refreshCommunityUnreadCounts();
    expect(coordinator.communities()).toEqual([{...previous, unread_count: 3}]);
    expect(client.communityImage).not.toHaveBeenCalled();
    client.listCommunities.mockRejectedValue(new Error('temporarily unavailable'));
    await coordinator.refreshCommunityUnreadCounts();
    expect(coordinator.communities()[0].unread_count).toBe(3);
  });

  it('coalesces pending refreshes and discards results after account state is cleared', async () => {
    const {coordinator, client} = setup();
    client.listCommunities.mockResolvedValue([community]);
    await coordinator.selectCommunity(community.community_id);
    let resolve!: (value: CommunitySummary[]) => void;
    client.listCommunities.mockClear();
    client.listCommunities.mockReturnValue(new Promise(done => { resolve = done; }));
    const pending = coordinator.refreshCommunityUnreadCounts();
    await coordinator.refreshCommunityUnreadCounts();
    expect(client.listCommunities).toHaveBeenCalledOnce();
    coordinator.clearProtectedState();
    resolve([{...community, unread_count: 10}]);
    await pending;
    expect(coordinator.communities()).toEqual([]);
  });

  it('keeps the selected community artwork and color through partial catalog refreshes during sync', async () => {
    const {coordinator, client} = setup();
    const original = {...community, branding_revision:'1', has_avatar:true, has_banner:true,
      theme_color:'#771111', can_edit_branding:true};
    const avatar = 'data:image/png;base64,YQ==';
    const banner = 'data:image/png;base64,Yg==';
    client.listCommunities.mockResolvedValue([original]);
    client.communityImage.mockResolvedValueOnce({kind:'available', data_url:avatar})
      .mockResolvedValueOnce({kind:'available', data_url:banner});
    await coordinator.selectCommunity(community.community_id);
    client.listCommunities.mockResolvedValue([{...community, unread_count:9}]);
    await coordinator.refreshCommunityUnreadCounts();
    await coordinator.refreshCommunityUnreadCounts();
    expect(coordinator.activeCommunity()).toMatchObject({avatar_url:avatar, banner_url:banner,
      theme_color:original.theme_color, unread_count:9});
    expect(coordinator.activeCommunity()?.can_edit_branding).toBeFalsy();
    client.listCommunities.mockResolvedValue([{...community, branding_revision:'2', theme_color:null}]);
    await coordinator.refreshCommunityUnreadCounts();
    expect(coordinator.activeCommunity()).toMatchObject({avatar_url:null, banner_url:null, theme_color:null});
  });

  it('refreshes changed branding, retries arriving image bytes, and clears removed images', async () => {
    const {coordinator, client} = setup();
    const original = {...community, branding_revision:'a'.repeat(64), has_avatar:true};
    client.listCommunities.mockResolvedValue([original]);
    client.communityImage.mockResolvedValue({kind:'available',data_url:'data:image/png;base64,b2xk'});
    await coordinator.selectCommunity(community.community_id);
    client.communityImage.mockClear();
    await coordinator.refreshCommunityUnreadCounts();
    expect(client.communityImage).not.toHaveBeenCalled();
    const changed = {...original,branding_revision:'b'.repeat(64),community_name:'Updated community',
      description:'Updated description',theme_color:'#ea3434',has_banner:true};
    client.listCommunities.mockResolvedValue([changed]);
    client.communityImage.mockResolvedValue({kind:'unavailable'});
    TestBed.tick();
    catalogChanges.next([community.community_id]);
    await vi.waitFor(() => expect(coordinator.activeCommunity()?.community_name).toBe('Updated community'));
    expect(coordinator.communities()[0].avatar_url).toBeNull();
    expect(coordinator.activeCommunity()).toMatchObject({description:'Updated description',theme_color:'#ea3434'});
    client.communityImage.mockResolvedValue({kind:'available',data_url:'data:image/png;base64,bmV3'});
    await coordinator.refreshCommunityUnreadCounts();
    expect(coordinator.communities()[0].avatar_url).toBe('data:image/png;base64,bmV3');
    expect(coordinator.communities()[0].banner_url).toBe('data:image/png;base64,bmV3');
    client.listCommunities.mockResolvedValue([{...changed,branding_revision:'c'.repeat(64),has_avatar:false,has_banner:false}]);
    client.communityImage.mockClear();
    await coordinator.refreshCommunityUnreadCounts();
    expect(coordinator.communities()[0].avatar_url).toBeNull();
    expect(client.communityImage).not.toHaveBeenCalled();
  });
});

describe('PrototypeCoordinator public discovery session boundary', () => {
  it('runs the latest search while the previous search is pending and ignores its stale response', async () => {
    const responses: ((value: PublicCommunitySearch) => void)[] = [];
    const search = vi.fn(() => new Promise<PublicCommunitySearch>(resolve => responses.push(resolve)));
    TestBed.configureTestingModule({providers: [
      {provide: PROTOTYPE_CLIENT, useValue: {searchPublicCommunities: search}},
      {provide: UiCoordinator, useValue: {}},
    ]});
    const coordinator = TestBed.inject(PrototypeCoordinator);
    const first = coordinator.searchPublicCommunities('old');
    const second = coordinator.searchPublicCommunities('new');
    expect(search.mock.calls).toEqual([['old'], ['new']]);
    const listing = {listing_id:'a'.repeat(64),community_name:'New result',description:'',member_count:1,created_at_unix_ms:1};
    responses[1]({listings: [listing]});
    await second;
    responses[0]({listings: []});
    await first;
    expect(coordinator.publicListings()).toEqual([listing]);
    expect(coordinator.publicSearchBusy()).toBe(false);
  });

  it('drops a discovery response after protected state is cleared', async () => {
    let finish!: (value: PublicCommunitySearch) => void;
    TestBed.configureTestingModule({providers: [
      {provide: PROTOTYPE_CLIENT, useValue: {searchPublicCommunities: () => new Promise(resolve => {finish = resolve;})}},
      {provide: UiCoordinator, useValue: {}},
    ]});
    const coordinator = TestBed.inject(PrototypeCoordinator);
    const pending = coordinator.searchPublicCommunities('Garden');
    coordinator.clearProtectedState();
    finish({listings: [{listing_id:'a'.repeat(64),community_name:'Late result',description:'',member_count:1,created_at_unix_ms:1}]});
    await pending;
    expect(coordinator.publicListings()).toEqual([]);
    expect(coordinator.publicSearchBusy()).toBe(false);
    expect(coordinator.publicSearchError()).toBeNull();
  });
});
