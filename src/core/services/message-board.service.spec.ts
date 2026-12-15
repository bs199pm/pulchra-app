import {CommunityPresenceService} from './community-presence.service';
import {CommunityCapabilitiesClient} from './community-capabilities-client';
import {VERIFIED_POSTS} from './verified-posts';
import {CommunityAdminClient} from './community-admin-client';
import {CommunityAccessEvents} from './community-access-events';
import {CommunityProfileService} from './community-profile.service';
import {UserService} from './user.service';
import {UsersTyping} from '../../shared/components/users-typing/users-typing.component';
import {provideRouter} from '@angular/router';
import {PresenceService} from './presence.service';
import {BlockService} from './block.service';
import {BotCommandsService} from './bot-commands.service';
import {signal} from '@angular/core';
import {Subject} from 'rxjs';
import {LOCAL_DELETION_CHANGES, MESSAGE_BOARD_NATIVE_CHANGES, MESSAGE_BOARD_READINESS_CHANGES} from './message-board-native-changes';
import {TestBed} from '@angular/core/testing';
import type {CommunityRealtimeProfile} from '@core/interfaces/prototype-api';
import type {AttachmentId, PostId} from '@core/interfaces/app-api-0.5';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {AttachmentImportError, MessageBoardService, type ChannelCreationOptions, type ChannelCreationProgress} from './message-board.service';
import {AnonymousBoardService} from './anonymous-board.service';
import {CommunityEmojiService} from './community-emoji.service';
import {synthetic} from './synthetic';
import {PULCHRA_V05_APP_CLIENT, SdkMessageBoardClient, V05_EXACT_HANDSHAKE, V05ClientError} from '@core/testing/sdk-message-board-client';

describe('MessageBoardService local identity presentation', () => {
  it('renders verified posts before save, reconciles once, and discards transient content on disconnect and lock', async () => {
    const channelID = `channel05_${'b'.repeat(64)}`;
    const post = {post_id:`post05_${'c'.repeat(64)}`, channel_id:channelID, author_profile_id:profileID,
      reply_to_post_id:null, body:'Verified incoming', content_warning:null, attachments:[],
      revision:'1', created_at_ms:'1001', updated_at_ms:'1001', replicated:false};
    let rows: unknown[] = [];
    let receive!: (post: unknown) => void;
    let disconnect!: () => void;
    let streamSignal!: AbortSignal;
    TestBed.overrideProvider(VERIFIED_POSTS, {useValue: async (_community: string, _channel: string,
      signal: AbortSignal, next: typeof receive, closed: () => void) => {receive=next; disconnect=closed; streamSignal=signal;}});
    TestBed.overrideProvider(UiCoordinator, {useValue: {view:{lock}, initialize:async () => {}, unlocked:() => lock().phase === 'unlocked'}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity:() => ({community_id:'a'.repeat(64)}), profile:signal({state:'ready',identity_id:identity}),
      isAuthenticated:signal(true), communityRealtime:realtime, initialize:async () => {}, refreshCommunityRealtime:async () => {},
    }});
    TestBed.configureTestingModule({providers:[{provide:PULCHRA_V05_APP_CLIENT,useValue:{
      handshake:async () => ({binding:V05_EXACT_HANDSHAKE,state_revision:'0',platform_capabilities:['create_post']}),
      cancel:async () => 'cancelled', events:async () => ({events:[]}),
      query:async ({query}:{query:{kind:string}}) => ({kind:query.kind,args:{value:{revision:'1',next_cursor:null,unread_count:'0',
        rows:query.kind === 'channels' ? [{channel_id:channelID,name:'general',position:'0',revision:'1',permissions:1027}]
          : query.kind === 'posts' ? rows : []}}}),
    }}]});
    const boards = TestBed.inject(MessageBoardService);
    await boards.initialize(); TestBed.tick();
    receive(post);
    expect(boards.messages()).toEqual([expect.objectContaining({message:'Verified incoming',state:'pending',validationState:'verified'})]);
    rows=[post]; await boards.refreshMessages(false,false,false);
    expect(boards.messages()).toEqual([expect.objectContaining({message:'Verified incoming',state:'ready'})]);
    receive({...post,post_id:`post05_${'d'.repeat(64)}`});
    expect(boards.messages()).toHaveLength(2);
    disconnect(); expect(boards.messages()).toHaveLength(1);
    lock.set({phase:'locked'}); TestBed.tick();
    expect(streamSignal.aborted).toBe(true);
    receive({...post,post_id:`post05_${'e'.repeat(64)}`});
    expect(boards.messages().some(message => message.validationState === 'verified')).toBe(false);
  });
  let nativeChanges = new Subject<void>();
  let readinessChanges = new Subject<void>();
  it('loads the boards when startup hydration supplies the active community', async () => {
    const community = signal<string | null>(null);
    const channelID = `channel05_${'b'.repeat(64)}`;
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => community() ? {community_id: community()} : null,
      profile: signal({state: 'ready', identity_id: identity, network_id: 'network'}), isAuthenticated: signal(true),
      communityRealtime: realtime, initialize: async () => {community.set('test');}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['create_post']}),
      events: async () => ({events: []}), cancel: async () => 'cancelled',
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {
        rows: query.kind === 'channels' ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679}] : [],
        unread_count: '0', next_cursor: null,
      }}}),
    }}]});
    const boards = TestBed.inject(MessageBoardService);
    await boards.initialize();
    expect(boards.channelLoadState()).toBe('ready');
    expect(boards.selectedChannel()?.channelID).toBe(channelID);
    expect(boards.messageLoadState()).toBe('ready');
    expect(boards.canSendMessages()).toBe(true);
  });
  it.each(['return', 'core opening', 'stale refresh', 'lock', 'eviction', 'identity', 'deletion'] as const)(
    'restores only eligible community views before background reads: %s', async scenario => {
    vi.useFakeTimers();
    const profile = signal({state: 'ready', identity_id: identity, network_id: 'A'});
    const navigating = signal(false);
    const channelID = `channel05_${'b'.repeat(64)}`;
    const postID = `post05_${'c'.repeat(64)}`;
    let blocked: Promise<void> | null = null;
    let release = () => {};
    let updated = false;
    const handshake = vi.fn(async () => {
      if (blocked) await blocked;
      return {binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['create_post']};
    });
    const query = vi.fn(async ({query: request}: {query: {kind: string}}) => ({kind: request.kind, args: {value: {
      rows: request.kind === 'channels' ? [{channel_id: channelID, name: profile().network_id, position: '0', revision: '1', permissions: 7679}]
        : request.kind === 'posts' ? [{post_id: postID, channel_id: channelID, author_profile_id: profileID,
          body: `${profile().network_id}${updated ? ' updated' : ''}`, reply_to_post_id: null, content_warning: null,
          attachments: [], revision: '1', created_at_ms: '1000', updated_at_ms: '1000'}] : [], unread_count: '0', next_cursor: null,
    }}}));
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, changingCommunity: navigating,
      initialize: async () => {}, unlocked: () => lock().phase === 'unlocked'}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: profile().network_id}), profile, isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake, query, events: async () => ({events: []}), cancel: async () => 'cancelled',
    }}]});
    let pending: Promise<void> | undefined;
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize(); TestBed.tick();
      const position = {followedLatest: false, anchor: {id: postID, offset: 250}};
      boards.rememberReadingPosition(channelID, position);
      for (const name of scenario === 'eviction' ? ['B', 'C', 'D', 'E', 'F'] : ['B']) {
        if (scenario === 'core opening') {navigating.set(true); lock.set({phase: 'locked'}); TestBed.tick();}
        profile.set({...profile(), network_id: name}); TestBed.tick();
        if (scenario === 'core opening') {lock.set({phase: 'unlocked'}); navigating.set(false); TestBed.tick();}
        await boards.initialize();
        expect(boards.messages().map(row => row.message)).toEqual([name]);
        expect(boards.readingPosition(channelID)).toBeNull();
      }
      if (scenario === 'lock') {lock.set({phase: 'locked'}); TestBed.tick(); lock.set({phase: 'unlocked'}); TestBed.tick();}
      if (scenario === 'deletion') TestBed.inject(LOCAL_DELETION_CHANGES).next();
      profile.set({...profile(), network_id: 'A', ...(scenario === 'identity' ? {identity_id: 'd'.repeat(64)} : {})}); TestBed.tick();
      blocked = new Promise(resolve => {release = resolve;});
      updated = true; query.mockClear();
      pending = boards.initialize();
      if (scenario === 'return') expect(boards.messages().map(row => row.message)).toEqual(['A']);
      await vi.advanceTimersByTimeAsync(0);
      if (scenario === 'return' || scenario === 'core opening' || scenario === 'stale refresh') {
        expect(boards.messages().map(row => row.message)).toEqual(['A']);
        expect(boards.boardChannels()[0]?.name).toBe('A');
        expect(boards.readingPosition(channelID)).toEqual(position);
        expect(query).not.toHaveBeenCalled();
        await pending;
        if (scenario === 'stale refresh') {
          profile.set({...profile(), network_id: 'B'}); TestBed.tick();
          await boards.initialize();
          expect(boards.messages().map(row => row.message)).toEqual(['B']);
        }
      } else {
        expect(boards.messages()).toEqual([]);
      }
      release(); blocked = null;
      await pending; await vi.advanceTimersByTimeAsync(0);
      expect(boards.messages().map(row => row.message)).toEqual([`${profile().network_id} updated`]);
    } finally {release(); await pending; TestBed.resetTestingModule(); vi.clearAllTimers(); vi.useRealTimers();}
  });
  it('retains ten previous history windows, evicts by visit order, and revalidates changes and lock', async () => {
    vi.useFakeTimers();
    const channels = Array.from({length:12}, (_, i) => ({channel_id:`channel05_${i.toString(16).padStart(64,'0')}`,
      name:`Channel ${i}`,position:String(i),revision:'1',permissions:7679}));
    const profile = signal({state:'ready',identity_id:identity,network_id:'one'});
    let resolvePresentation!: (value: Map<string, never>) => void;
    const presentation = {promise: new Promise<Map<string, never>>(resolve => {resolvePresentation = resolve;}),
      resolve: (value: Map<string, never>) => resolvePresentation(value)};
    const attributions = vi.fn().mockReturnValueOnce(presentation.promise).mockResolvedValue(new Map());
    const post = (id:string, n:number) => ({post_id:`post05_${id.slice(-2)}${n.toString(16).padStart(62,'0')}`,
      channel_id:id,author_profile_id:profileID,reply_to_post_id:null,body:`${id}:${n}`,content_warning:null,
      revision:'1',created_at_ms:String(n),updated_at_ms:null,deleted_at_ms:null,attachments:[],replicated:true});
    let changed = false;
    const events = vi.fn(async () => ({events:changed ? [{revision:'2',event:{kind:'projection_changed',args:{resources:[{domain:4,entity_id:'post'}]}}}] : []}));
    const query = vi.fn(async ({query:q}: {query:{kind:string;args:{channel_id:string;page:{cursor:string|null}}}}) => ({kind:q.kind,
      args:{value:{rows:q.kind==='channels' ? channels : q.kind==='posts'
        ? q.args.page.cursor ? [post(q.args.channel_id,0)] : Array.from({length:100},(_,i)=>post(q.args.channel_id,i+1)) : [],
        next_cursor:q.kind==='posts' && !q.args.page.cursor ? 'older' : null,unread_count:'0'}}}));
    TestBed.overrideProvider(UiCoordinator,{useValue:{view:{lock},initialize:async()=>{},unlocked:()=>lock().phase==='unlocked'}});
    TestBed.overrideProvider(PrototypeCoordinator,{useValue:{activeCommunity:()=>({community_id:profile().network_id}),profile,
      isAuthenticated:signal(true),communityRealtime:realtime,initialize:async()=>{},refreshCommunityRealtime:async()=>{}}});
    TestBed.configureTestingModule({providers:[{provide:PULCHRA_V05_APP_CLIENT,useValue:{
      handshake:async()=>({binding:V05_EXACT_HANDSHAKE,state_revision:'0',platform_capabilities:[]}),query,events,cancel:async()=> 'cancelled',
    }}, {provide:BotCommandsService,useValue:{attributions,embeds:async()=>new Map()}}]});
    try {
      const boards=TestBed.inject(MessageBoardService);
      await boards.initialize();
      await vi.advanceTimersByTimeAsync(0);
      const visit=async(i:number)=>{boards.selectChannel(boards.boardChannels().find(c=>c.channelID===channels[i].channel_id)!);await boards.ensureMessages();};
      await visit(1);
      query.mockClear();
      await visit(0);
      expect(query.mock.calls.some(([call])=>call.query.kind==='posts')).toBe(false);
      presentation.resolve(new Map<string, never>());
      await vi.advanceTimersByTimeAsync(0);
      await boards.loadOlderMessages();
      expect(boards.messages()).toHaveLength(101);
      for(let i=1;i<=10;i++)await visit(i);
      query.mockClear();
      for(let i=0;i<=10;i++) {
        await visit(i);
        expect(boards.messages()).toHaveLength(i === 0 ? 101 : 100);
        expect(boards.hasOlderMessages()).toBe(i !== 0);
      }
      expect(query).not.toHaveBeenCalled();
      await visit(0); // Touch the oldest entry so channel 1 becomes least recently used.
      await visit(11);
      query.mockClear();
      await visit(0);
      expect(query).not.toHaveBeenCalled();
      await visit(1);
      expect(query.mock.calls.some(([call])=>call.query.kind==='posts')).toBe(true);
      query.mockClear();
      changed=true;nativeChanges.next();await vi.advanceTimersByTimeAsync(1);changed=false;
      query.mockClear();
      boards.selectChannel(boards.boardChannels().find(c=>c.channelID===channels[0].channel_id)!);
      expect(boards.messageLoadState()).toBe('ready');
      expect(boards.messages()).toHaveLength(101);
      await boards.ensureMessages();
      expect(boards.messages()).toHaveLength(101);
      expect(query.mock.calls.some(([call])=>call.query.kind==='posts')).toBe(true);
      await boards.loadOlderMessages();
      expect(boards.messages()).toHaveLength(101);
      lock.set({phase:'locked'});TestBed.tick();lock.set({phase:'unlocked'});TestBed.tick();
      boards.selectChannel(boards.boardChannels().find(c=>c.channelID===channels[1].channel_id)!);
      expect(boards.messageLoadState()).toBe('loading');
      await boards.ensureMessages();
      await visit(0);
      profile.set({...profile(),network_id:'two'});TestBed.tick();
      query.mockClear();
      await boards.initialize();
      expect(query.mock.calls.some(([call])=>call.query.kind==='posts')).toBe(true);
    } finally {presentation.resolve(new Map<string, never>());TestBed.resetTestingModule();vi.clearAllTimers();vi.useRealTimers();}
  });
  it('loads the catalog alongside preferences and waits for preferences before initial message loading', async () => {
    vi.useFakeTimers();
    let finish!: (ready: boolean) => void;
    const preferences = new Promise<boolean>(resolve => finish = resolve);
    const query = vi.fn(async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: query.kind === 'channels'
      ? [{channel_id: `channel05_${'b'.repeat(64)}`, name: 'general', position: '0', revision: '1', permissions: 7679}] : []}}}));
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}),
      isAuthenticated: signal(true), communityRealtime: realtime, initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}),
      query, events: async () => ({events: []}), cancel: async () => 'cancelled',
    }}]});
    let initialization: Promise<void> | undefined;
    try {
      const boards = TestBed.inject(MessageBoardService);
      vi.spyOn(boards.warningPreferences, 'load').mockReturnValue(preferences);
      initialization = boards.initialize();
      await vi.advanceTimersByTimeAsync(0);
      expect(query.mock.calls.some(([request]) => request.query.kind === 'channels')).toBe(true);
      expect(query.mock.calls.some(([request]) => request.query.kind === 'posts')).toBe(false);
      finish(true); await initialization;
      expect(query.mock.calls.some(([request]) => request.query.kind === 'posts')).toBe(true);
    } finally { finish(true); await initialization; TestBed.resetTestingModule(); vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('reuses the management subscription and ready boards but reloads a different community', async () => {
    const profile = signal({state: 'ready', identity_id: identity, network_id: 'one'});
    let finish!: () => void;
    const pending = new Promise<void>(resolve => finish = resolve);
    const handshake = vi.fn(async () => {await pending; return {binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []};});
    const refreshCommunityRealtime = vi.fn(async () => {});
    const query = vi.fn(async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: query.kind === 'channels'
      ? [{channel_id: `channel05_${'b'.repeat(64)}`, name: 'general', position: '0', revision: '1', permissions: 7679}] : []}}}));
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: profile().network_id}), profile, isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime,
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake, query, events: async () => ({events: []}), cancel: async () => 'cancelled',
    }}]});
    const boards = TestBed.inject(MessageBoardService);
    const release = boards.watchManagementAccess();
    const loading = boards.initialize();
    await vi.waitFor(() => expect(refreshCommunityRealtime).toHaveBeenCalledTimes(1));
    release();
    finish();
    await loading;
    expect(handshake).toHaveBeenCalledTimes(1);
    expect(boards.messageLoadState()).toBe('ready');
    query.mockClear();
    await boards.initialize();
    expect(handshake).toHaveBeenCalledTimes(1);
    expect(refreshCommunityRealtime).toHaveBeenCalledTimes(1);
    expect(query).not.toHaveBeenCalled();
    profile.set({...profile(), network_id: 'two'});
    await boards.initialize();
    expect(handshake).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenCalled();
  });

  it('recovers a failed startup on a native wake without navigation or idle polling', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    const handshake = vi.fn().mockRejectedValueOnce(new Error('Community authorization policy unavailable'))
      .mockResolvedValue({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []});
    const events = vi.fn().mockResolvedValue({events: []});
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake, events, cancel: async () => 'cancelled',
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: query.kind === 'channels'
        ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679}] : []}}}),
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(boards.channelLoadState()).toBe('unavailable');
      await vi.advanceTimersByTimeAsync(60000);
      expect(handshake).toHaveBeenCalledTimes(1);
      for (let index = 0; index < 100; ++index) {
        nativeChanges.next();
        await vi.advanceTimersByTimeAsync(1);
      }
      expect(handshake).toHaveBeenCalledTimes(1);
      readinessChanges.next();
      await vi.advanceTimersByTimeAsync(1);
      expect(boards.channelLoadState()).toBe('ready');
      expect(boards.selectedChannel()?.channelID).toBe(channelID);
      expect(boards.messageLoadState()).toBe('ready');
      expect(handshake).toHaveBeenCalledTimes(2);
      const reads = events.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60000);
      expect(handshake).toHaveBeenCalledTimes(2);
      expect(events).toHaveBeenCalledTimes(reads);
    } finally { TestBed.resetTestingModule(); vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it.each(['lock', 'community', 'destroy', 'management released'] as const)(
    'does not recover obsolete startup after %s', async reason => {
      vi.useFakeTimers();
      const profile = signal({state: 'ready', identity_id: identity, network_id: 'one'});
      const handshake = vi.fn().mockRejectedValue(new Error('Community authorization policy unavailable'));
      TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
      TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
        activeCommunity: () => ({community_id: 'test'}), profile, isAuthenticated: signal(true), communityRealtime: realtime,
        initialize: async () => {}, refreshCommunityRealtime: async () => {},
      }});
      TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
        events: async () => ({events: []}),handshake}}]});
      try {
        const boards = TestBed.inject(MessageBoardService);
        let release: (() => void) | undefined;
        if (reason === 'management released') { release = boards.watchManagementAccess(); await vi.advanceTimersByTimeAsync(1); }
        else await boards.initialize();
        expect(handshake).toHaveBeenCalledTimes(1);
        if (reason === 'lock') lock.set({phase: 'locked'});
        if (reason === 'community') profile.set({...profile(), network_id: 'two'});
        if (reason === 'destroy') TestBed.resetTestingModule();
        release?.();
        readinessChanges.next();
        await vi.advanceTimersByTimeAsync(60000);
        expect(handshake).toHaveBeenCalledTimes(1);
      } finally { TestBed.resetTestingModule(); vi.clearAllTimers(); vi.useRealTimers(); }
    });

  it('retains a readiness wake during a failed handshake and coalesces the burst', async () => {
    vi.useFakeTimers();
    let fail!: (error: Error) => void;
    const handshake = vi.fn().mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }))
      .mockResolvedValue({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []});
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake, events: async () => ({events: []}), cancel: async () => 'cancelled',
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: []}}}),
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      const initializing = boards.initialize();
      await vi.advanceTimersByTimeAsync(1);
      for (let index = 0; index < 100; ++index) readinessChanges.next();
      expect(handshake).toHaveBeenCalledTimes(1);
      fail(new Error('Community authorization policy unavailable'));
      await initializing;
      await vi.advanceTimersByTimeAsync(1);
      expect(boards.channelLoadState()).toBe('ready');
      expect(handshake).toHaveBeenCalledTimes(2);
    } finally { TestBed.resetTestingModule(); vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('drains native changes immediately and coalesces changes received during an active read', async () => {
    vi.useFakeTimers();
    const changes = new Subject<void>();
    let finish!: (value: {events: []}) => void;
    const events = vi.fn().mockResolvedValueOnce({events:[]}).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue({events: []});
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [
      {provide: MESSAGE_BOARD_NATIVE_CHANGES, useValue: changes},
      {provide: PULCHRA_V05_APP_CLIENT, useValue: {
        handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '900', platform_capabilities: []}),
        cancel: async () => 'cancelled', events,
        query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: []}}}),
      }},
    ]});
    try {
      await TestBed.inject(MessageBoardService).initialize();
      await vi.advanceTimersByTimeAsync(1);
      changes.next();
      await vi.advanceTimersByTimeAsync(1);
      expect(events).toHaveBeenCalledTimes(2);
      expect(events.mock.calls[0][0].after_revision).toBe('900');
      changes.next(); changes.next();
      await vi.advanceTimersByTimeAsync(1);
      expect(events).toHaveBeenCalledTimes(2);
      finish({events: []});
      await vi.advanceTimersByTimeAsync(1);
      expect(events).toHaveBeenCalledTimes(3);
      TestBed.resetTestingModule();
      changes.next();
      await vi.advanceTimersByTimeAsync(1000);
      expect(events).toHaveBeenCalledTimes(3);
    } finally { vi.useRealTimers(); }
  });

  it('publishes authorized reply text before unrelated message metadata finishes', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    const postID = `post05_${'c'.repeat(64)}`;
    const profile = signal({state: 'ready', identity_id: identity, network_id: 'first'});
    let replyAvailable = false;
    let finishMetadata!: (value: unknown) => void;
    const metadata = new Promise(resolve => { finishMetadata = resolve; });
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile, isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}),
      cancel: async () => 'cancelled', events: async () => ({events: []}),
      query: async ({query}: {query: {kind: string}}) => replyAvailable && query.kind === 'pins' ? metadata
        : ({kind: query.kind, args: {value: {revision: '1', next_cursor: null, unread_count: '0',
          rows: query.kind === 'channels'
            ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679},
                {channel_id: `channel05_${'d'.repeat(64)}`, name: 'other', position: '1', revision: '1', permissions: 7679}]
            : query.kind === 'posts' && replyAvailable ? [{post_id: postID, channel_id: channelID,
              author_profile_id: profileID, reply_to_post_id: null, body: 'Committed bot reply', content_warning: null,
              revision: '1', created_at_ms: '1000', updated_at_ms: null, deleted_at_ms: null, attachments: []}] : [],
        }}}),
    }}]});
    let refresh: Promise<void> | undefined;
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      replyAvailable = true;
      refresh = boards.refreshMessages(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(boards.messages().map(row => row.message)).toContain('Committed bot reply');
      // Switching channels clears the published rows; late metadata must not restore them.
      boards.selectChannel(boards.boardChannels()[1]);
      finishMetadata({kind: 'pins', args: {value: {rows: []}}});
      await refresh;
      expect(boards.messages()).toHaveLength(0);
    } finally {
      finishMetadata(null);
      await refresh;
      vi.clearAllTimers(); vi.useRealTimers();
    }
  });

  it('releases a committed send while follow-up message reads are pending', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    let delayed = false;
    let commit!: (value: {kind: string}) => void;
    let finish!: (value: unknown) => void;
    const committed = new Promise(resolve => {commit = resolve;});
    const pending = new Promise(resolve => {finish = resolve;});
    const command = vi.fn(async () => committed);
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['create_post', 'manage_media']}), command,
      cancel: async () => 'cancelled', events: async () => ({events: []}),
      query: async ({query}: {query: {kind: string}}) => delayed && query.kind !== 'channels' ? pending
        : ({kind: query.kind, args: {value: {revision: '1', next_cursor: null, unread_count: '0', rows: query.kind === 'channels'
          ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 1027}] : []}}}),
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      delayed = true;
      let result: boolean | undefined;
      void boards.sendMessage('first').then(value => {result = value;});
      expect(boards.messages()).toEqual([expect.objectContaining({message: 'first', state: 'pending', replicated: false})]);
      await vi.advanceTimersByTimeAsync(0);
      expect(result).toBeUndefined();
      commit({kind: 'committed'});
      await vi.advanceTimersByTimeAsync(0);
      expect(result).toBe(true);
      await expect(boards.sendMessage('second')).resolves.toBe(true);
      expect(command).toHaveBeenCalledTimes(2);
      expect(boards.messages().map(row => row.message)).toEqual(['first', 'second']);
      command.mockRejectedValueOnce(new Error('Native save failed'));
      await expect(boards.sendMessage('rejected')).resolves.toBe(false);
      const failed = boards.messages().find(row => row.message === 'rejected')!;
      expect(failed).toMatchObject({state: 'failed', sendError: 'Could not send message.'});
      const original = command.mock.calls.at(-1);
      void boards.retryMessage(failed);
      await vi.advanceTimersByTimeAsync(0);
      expect(command.mock.calls.at(-1)).toEqual(original);
      expect(boards.messages().find(row => row.messageID === failed.messageID)?.state).toBe('pending');
      const firstID = boards.messages()[0].messageID;
      finish({kind: 'posts', args: {value: {rows: [{post_id: firstID, channel_id: channelID,
        author_profile_id: profileID, body: 'first', reply_to_post_id: null, content_warning: null,
        attachments: [], revision: '1', created_at_ms: '1001', updated_at_ms: '1001', replicated: false}], next_cursor: null}}});
      await vi.advanceTimersByTimeAsync(0);
      expect(boards.messages().filter(row => row.messageID === firstID)).toEqual([
        expect.objectContaining({message: 'first', state: 'ready', replicated: false}),
      ]);
    } finally {
      commit({kind: 'committed'});
      finish({kind: 'posts', args: {value: {rows: [], next_cursor: null}}});
      await vi.advanceTimersByTimeAsync(0);
      vi.clearAllTimers(); vi.useRealTimers();
    }
  });

  it('finishes message refreshes while one coalesced bot presentation read is pending', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    let delayed = false;
    let finish!: (value: Map<string, never>) => void;
    const pending = new Promise<Map<string, never>>(resolve => {finish = resolve;});
    const embeds = vi.fn(async () => delayed ? pending : new Map());
    TestBed.overrideProvider(BotCommandsService, {useValue: {embeds, attributions: async () => new Map()}});
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}),
      cancel: async () => 'cancelled', events: async () => ({events: []}),
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {
        revision: '1', next_cursor: null, unread_count: '0', rows: query.kind === 'channels'
          ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679}]
          : query.kind === 'posts' ? [{post_id: `post05_${'c'.repeat(64)}`, channel_id: channelID,
            author_profile_id: profileID, body: 'Incoming text', reply_to_post_id: null, content_warning: null,
            revision: '1', created_at_ms: '1000', updated_at_ms: null, deleted_at_ms: null, attachments: []}] : [],
      }}}),
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      await vi.advanceTimersByTimeAsync(0);
      embeds.mockClear(); delayed = true;
      let completed = 0;
      void boards.refreshMessages(false).then(() => completed++);
      await vi.advanceTimersByTimeAsync(0);
      expect(completed).toBe(1);
      void boards.refreshMessages(false).then(() => completed++);
      void boards.refreshMessages(false).then(() => completed++);
      await vi.advanceTimersByTimeAsync(0);
      expect(completed).toBe(3);
      expect(embeds).toHaveBeenCalledTimes(1);
      expect(boards.messages()[0].message).toBe('Incoming text');
      finish(new Map<string, never>());
      await vi.advanceTimersByTimeAsync(0);
      expect(embeds).toHaveBeenCalledTimes(2);
    } finally {finish(new Map<string, never>()); await vi.advanceTimersByTimeAsync(0); vi.clearAllTimers(); vi.useRealTimers();}
  });

  it('renders structural message changes while sidebar unread reads remain pending', async () => {
    vi.useFakeTimers();
    const changes = new Subject<void>();
    const channelID = `channel05_${'b'.repeat(64)}`;
    const postID = `post05_${'c'.repeat(64)}`;
    let updated = false;
    let finishUnread!: (value: unknown) => void;
    const unread = new Promise(resolve => {finishUnread = resolve;});
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [
      {provide: MESSAGE_BOARD_NATIVE_CHANGES, useValue: changes},
      {provide: PULCHRA_V05_APP_CLIENT, useValue: {
        handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}), cancel: async () => 'cancelled',
        events: async () => ({events: updated ? [{revision: '2', event: {kind: 'projection_changed',
          args: {resources: [{domain: 1, entity_id: channelID, change_kind: 1}, {domain: 4, entity_id: postID, change_kind: 1}]}}}] : []}),
        query: async ({query}: {query: {kind: string}}) => updated && query.kind === 'unread_state' ? unread
          : ({kind: query.kind, args: {value: {revision: '2', next_cursor: null, unread_count: '0',
            rows: query.kind === 'channels' ? [{channel_id: channelID, name: 'general', position: '0', revision: '2', permissions: 7679}]
              : query.kind === 'posts' && updated ? [{post_id: postID, channel_id: channelID, author_profile_id: profileID,
                reply_to_post_id: null, body: 'Visible during sidebar refresh', content_warning: null,
                revision: '1', created_at_ms: '1000', updated_at_ms: null, deleted_at_ms: null, attachments: []}] : [],
          }}}),
      }},
    ]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      updated = true; changes.next();
      await vi.advanceTimersByTimeAsync(1);
      expect(boards.channelLoadState()).toBe('ready');
      expect(boards.messages().map(row => row.message)).toContain('Visible during sidebar refresh');
    } finally {
      finishUnread({kind: 'unread_state', args: {value: {unread_count: '0'}}});
      await vi.advanceTimersByTimeAsync(0);
      TestBed.resetTestingModule(); vi.useRealTimers();
    }
  });

  it('renders native message changes while community realtime refresh remains pending', async () => {
    vi.useFakeTimers();
    const changes = new Subject<void>();
    const channelID = `channel05_${'b'.repeat(64)}`;
    const postID = `post05_${'c'.repeat(64)}`;
    let replyAvailable = false;
    const refresh = vi.fn(async () => {});
    const events = vi.fn(async () => ({events: [{revision: '1', event: {kind: 'projection_changed',
      args: {resources: [{domain: 4, entity_id: postID, change_kind: 1}]}}}]}));
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: refresh,
    }});
    TestBed.configureTestingModule({providers: [
      {provide: MESSAGE_BOARD_NATIVE_CHANGES, useValue: changes},
      {provide: PULCHRA_V05_APP_CLIENT, useValue: {
        handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}), cancel: async () => 'cancelled', events,
        query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {
          revision: '1', next_cursor: null, unread_count: '0', rows: query.kind === 'channels'
            ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679}]
            : query.kind === 'posts' && replyAvailable ? [{post_id: postID, channel_id: channelID,
              author_profile_id: profileID, reply_to_post_id: null, body: 'Immediate bot reply', content_warning: null,
              revision: '1', created_at_ms: '1000', updated_at_ms: null, deleted_at_ms: null, attachments: []}] : [],
        }}}),
      }},
    ]});
    let finish!: () => void;
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      refresh.mockClear();
      refresh.mockImplementation(() => new Promise<void>(resolve => {finish = resolve;}));
      replyAvailable = true;
      changes.next();
      await vi.advanceTimersByTimeAsync(1);
      expect(refresh).not.toHaveBeenCalled();
      expect(boards.messages().map(row => row.message)).toContain('Immediate bot reply');
      changes.next();
      await vi.advanceTimersByTimeAsync(1);
      expect(events).toHaveBeenCalledTimes(3); // Establishment plus the two native wakes.
      expect(refresh).not.toHaveBeenCalled();
    } finally { finish?.(); TestBed.resetTestingModule(); vi.useRealTimers(); }
  });

  it('keeps internal channels available to reports but excludes them from normal navigation', async () => {
    const internalID = `channel05_${'a'.repeat(64)}`;
    const regularID = `channel05_${'b'.repeat(64)}`;
    const previousID = `channel05_${'c'.repeat(64)}`;
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    const rows = [
      {channel_id: internalID, name: 'Private case', internal: true, permissions: 7679},
      {channel_id: regularID, name: 'Report discussion club', internal: false, permissions: 7679},
      {channel_id: previousID, name: 'Previously selected', internal: false, permissions: 7679},
    ];
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
        events: async () => ({events: []}),
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['create_post']}),
      cancel: async () => 'cancelled',
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: query.kind === 'channels' ? rows : []}}}),
    }}]});
    const boards = TestBed.inject(MessageBoardService);
    await boards.initialize();
    expect(boards.communityChannels().map(channel => channel.channelID)).toEqual([regularID, previousID]);
    expect(boards.forwardChannels().map(channel => channel.channelID)).toEqual([regularID, previousID]);
    expect(boards.selectedChannel()?.channelID).toBe(regularID);
    expect(boards.selectChannel(boards.boardChannels()[2])).toBe(true);
    expect(boards.selectChannel(boards.boardChannels()[0])).toBe(true);
    await boards.refreshChannels();
    expect(boards.selectedChannel()?.channelID).toBe(internalID);
    const returning = boards.initialize();
    expect(boards.selectedChannel()?.channelID).toBe(previousID);
    await returning;
    expect(boards.selectedChannel()?.channelID).toBe(previousID);
    rows.pop(); rows.pop();
    await boards.refreshChannels();
    expect(boards.communityChannels()).toEqual([]);
    expect(boards.selectedChannel()).toBeNull();
  });

  it.each(['unauthorized', 'locked'] as const)('clears the community cache and stops polling after native %s', async category => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    const events = vi.fn().mockResolvedValueOnce({events:[]}).mockRejectedValue(new V05ClientError({category, retry: 'never'}));
    const cancel = vi.fn().mockResolvedValue('cancelled');
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['manage_channel']}), events, cancel,
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: query.kind === 'channels'
        ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679}]
        : query.kind === 'posts' ? [{post_id: `post05_${'c'.repeat(64)}`, channel_id: channelID, author_profile_id: profileID,
          body: 'Private content', reply_to_post_id: null, content_warning: null, attachments: [], revision: '1',
          created_at_ms: '1001', updated_at_ms: '1001'}] : []}}}),
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      const changes = vi.fn();
      TestBed.inject(CommunityAccessEvents).changes.subscribe(changes);
      expect(boards.messages()).toHaveLength(1);
      expect(boards.canManageChannels()).toBe(true);
      await vi.advanceTimersByTimeAsync(1); nativeChanges.next();
      await vi.advanceTimersByTimeAsync(2250);
      expect(boards.messages()).toHaveLength(0);
      expect(boards.boardChannels()).toHaveLength(0);
      expect(boards.channelLoadState()).toBe('unavailable');
      expect(boards.messageLoadState()).toBe('unavailable');
      expect(boards.canManageChannels()).toBe(false);
      expect(events).toHaveBeenCalledTimes(2);
      expect(changes).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({identity, reason: category}));
      expect(cancel).toHaveBeenCalledTimes(1);
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('shares direct-management updates without loading messages and stops after the last release', async () => {
    vi.useFakeTimers();
    const handshake = vi.fn().mockResolvedValue({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []});
    const events = vi.fn().mockResolvedValueOnce({events: []}).mockResolvedValueOnce({events: [{revision: '5', event: {kind: 'resync_required', args: {earliest_available: '0'}}}]}).mockResolvedValueOnce({events: [{revision: '6', event: {kind: 'projection_changed', args: {resources: [{domain: 19}]}}}]}).mockResolvedValue({events: []});
    const refreshEmojis = vi.fn().mockResolvedValue(undefined);
    TestBed.overrideProvider(CommunityEmojiService, {useValue: {setScope: () => {}, refreshAfterChange: refreshEmojis}});
    const query = vi.fn(); const command = vi.fn(); const cancel = vi.fn().mockResolvedValue('cancelled');
    const refreshCommunityRealtime = vi.fn(async () => {realtime.set([
      {identity_id: identity, username: 'Owner', presence: 'online', typing_channel_ids: [], departed:false},
      {identity_id: 'b'.repeat(64), username: 'Member', presence: 'offline', typing_channel_ids: [], departed:false},
    ]);});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity, device_id: 'device', network_id: 'network'}),
      isAuthenticated: signal(true), communityRealtime: realtime, refreshCommunityRealtime,
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {handshake, events, query, command, cancel}}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      const changes = vi.fn(); TestBed.inject(CommunityAccessEvents).changes.subscribe(changes);
      const releaseOne = boards.watchManagementAccess(); const releaseTwo = boards.watchManagementAccess();
      await vi.advanceTimersByTimeAsync(1);
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(handshake).toHaveBeenCalledTimes(1); expect(events).toHaveBeenCalledTimes(3);
      expect(changes).toHaveBeenCalledTimes(1); // Only the actual native resync invalidates access.
      expect(query).not.toHaveBeenCalled(); expect(command).not.toHaveBeenCalled();
      expect(refreshCommunityRealtime).not.toHaveBeenCalled(); // Presence is maintained by its own subscription.
      releaseOne(); releaseOne(); nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(events).toHaveBeenCalledTimes(4);
      expect(refreshEmojis).toHaveBeenCalledTimes(2); // Resync plus emoji domain hint without a mounted board.
      expect(changes).toHaveBeenCalledTimes(1); // Replacing a subscription does not invent a policy change.
      const cancellations = cancel.mock.calls.length;
      const profileReads = refreshCommunityRealtime.mock.calls.length;
      releaseTwo(); await vi.advanceTimersByTimeAsync(1500);
      expect(events).toHaveBeenCalledTimes(4); expect(cancel).toHaveBeenCalledTimes(cancellations + 1);
      expect(refreshCommunityRealtime).toHaveBeenCalledTimes(profileReads);
    } finally {vi.clearAllTimers(); vi.useRealTimers();}
  });

  it.each([false,true])('waits for subscription establishment and retains the first batch (changed=%s)', async changed => {
    vi.useFakeTimers();
    let finish!:(value:unknown)=>void;
    const events=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>finish=resolve)).mockResolvedValue({events:[]});
    const query=vi.fn(),cancel=vi.fn().mockResolvedValue('cancelled');
    TestBed.overrideProvider(PrototypeCoordinator,{useValue:{
      activeCommunity:()=>({community_id:'test'}),profile:signal({state:'ready',identity_id:identity,device_id:'device',network_id:'network'}),
      isAuthenticated:signal(true),communityRealtime:realtime,refreshCommunityRealtime:async()=>{},
    }});
    TestBed.configureTestingModule({providers:[{provide:PULCHRA_V05_APP_CLIENT,useValue:{
      handshake:async()=>({binding:V05_EXACT_HANDSHAKE,state_revision:'4',platform_capabilities:[]}),events,query,cancel,
    }}]});
    try {
      const boards=TestBed.inject(MessageBoardService),changes=vi.fn();
      TestBed.inject(CommunityAccessEvents).changes.subscribe(changes);
      const release=boards.watchManagementAccess();
      let ready=false;
      const started=boards.ensureManagementAccess().then(value=>{ready=value;});
      await vi.advanceTimersByTimeAsync(1);
      expect(ready).toBe(false);expect(events).toHaveBeenCalledTimes(1);
      nativeChanges.next();await vi.advanceTimersByTimeAsync(1);
      expect(events).toHaveBeenCalledTimes(1);
      expect(changes).not.toHaveBeenCalled();
      finish({events:changed?[{revision:'5',event:{kind:'resync_required',args:{earliest_available:'0'}}}]:[]});
      await started;expect(ready).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(changes).toHaveBeenCalledTimes(changed?1:0);
      expect(query).not.toHaveBeenCalled();
      release();
    } finally {vi.clearAllTimers();vi.useRealTimers();}
  });

  it('does not activate a delayed management handshake after release or a device switch', async () => {
    vi.useFakeTimers();
    const profile = signal({state: 'ready', identity_id: identity, device_id: 'one', network_id: 'network'});
    let finish!: (value: unknown) => void;
    const handshake = vi.fn().mockImplementationOnce(() => new Promise(done => finish = done))
      .mockResolvedValue({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []});
    const events = vi.fn().mockResolvedValue({events: []}); const cancel = vi.fn().mockResolvedValue('cancelled');
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {activeCommunity: () => ({community_id: 'test'}), profile, isAuthenticated: signal(true), communityRealtime: realtime, refreshCommunityRealtime: async () => {}}});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {handshake, events, cancel}}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      const release = boards.watchManagementAccess(); release();
      profile.set({...profile(), device_id: 'two'});
      const releaseCurrent = boards.watchManagementAccess();
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      const current = events.mock.calls[0][0].subscription_id;
      finish({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []});
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(events.mock.calls[1][0].subscription_id).toBe(current);
      expect(cancel).not.toHaveBeenCalled();
      releaseCurrent();
    } finally {vi.clearAllTimers(); vi.useRealTimers();}
  });

  it('restarts sticky subscriptions after resync even when the revision repeats or decreases', async () => {
    vi.useFakeTimers();
    const resync = {events: [{revision: '5', event: {kind: 'resync_required', args: {earliest_available: '0'}}}]};
    const events = vi.fn().mockResolvedValueOnce({events: [{revision: '100', event: {
      kind: 'projection_changed', args: {resources: [{domain: 3, entity_id: 'b'.repeat(64), change_kind: 1}]},
    }}]}).mockResolvedValueOnce(resync).mockResolvedValueOnce(resync).mockResolvedValue({events: []});
    const cancel = vi.fn().mockResolvedValue('cancelled');
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity, network_id: 'network'}),
      isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.overrideProvider(CommunityEmojiService, {useValue: {setScope: () => {}, refreshAfterChange: async () => {}}});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}), events, cancel,
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: []}}}),
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      const changes = vi.fn();
      TestBed.inject(CommunityAccessEvents).changes.subscribe(changes);
      await boards.initialize();
      await vi.advanceTimersByTimeAsync(1);
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(10);
      const requests = events.mock.calls.map(([request]) => request);
      expect(requests.map(request => request.after_revision)).toEqual(['0', '100', '5', '5']);
      expect(changes).toHaveBeenCalledTimes(2);
      expect(changes).toHaveBeenLastCalledWith(expect.objectContaining({identity, network: 'network', reason: 'resync'}));
      expect(requests[0].subscription_id).toBe(requests[1].subscription_id);
      expect(new Set(requests.map(request => request.subscription_id)).size).toBe(3);
      expect(cancel.mock.calls.map(([request]) => request.target.args.subscription_id))
        .toEqual([requests[1].subscription_id, requests[2].subscription_id]);
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('keeps the event revision unacknowledged when refreshing the channel projection fails', async () => {
    vi.useFakeTimers();
    const change = {events: [{revision: '10', event: {kind: 'projection_changed',
      args: {resources: [{domain: 3, entity_id: 'b'.repeat(64), change_kind: 1}]}}}]};
    const events = vi.fn().mockResolvedValueOnce(change).mockResolvedValueOnce(change).mockResolvedValue({events: []});
    let channelQueries = 0;
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}), events,
      cancel: async () => 'cancelled',
      query: async ({query}: {query: {kind: string}}) => {
        if (query.kind === 'channels' && ++channelQueries === 2) throw new Error('offline');
        return {kind: query.kind, args: {value: {rows: []}}};
      },
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      await vi.advanceTimersByTimeAsync(300);
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(events.mock.calls.map(([request]) => request.after_revision)).toEqual(['0', '0', '10']);
      expect(new Set(events.mock.calls.map(([request]) => request.subscription_id)).size).toBe(1);
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('hides channels and posts when a resync access check removes the channel', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    const postID = `post05_${'c'.repeat(64)}`;
    let visible = true;
    let finishEmoji!: () => void;
    const emoji = new Promise<void>(resolve => { finishEmoji = resolve; });
    const events = vi.fn().mockResolvedValueOnce({events: [{revision: '5', event: {kind: 'resync_required', args: {earliest_available: '0'}}}]}).mockResolvedValue({events: []});
    const cancel = vi.fn().mockResolvedValue('cancelled');
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.overrideProvider(CommunityEmojiService, {useValue: {setScope: () => {}, refreshAfterChange: () => emoji}});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}), events, cancel,
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: visible && query.kind === 'channels'
        ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679}]
        : visible && query.kind === 'posts' ? [{post_id: postID, channel_id: channelID, author_profile_id: profileID,
          body: 'Private content', reply_to_post_id: null, content_warning: null, attachments: [], revision: '1',
          created_at_ms: '1001', updated_at_ms: '1001'}] : []}}}),
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(boards.messages()).toHaveLength(1);
      visible = false;
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(boards.messages()).toHaveLength(0);
      expect(boards.boardChannels()).toHaveLength(0);
      expect(cancel).not.toHaveBeenCalled();
      finishEmoji();
      await vi.advanceTimersByTimeAsync(0);
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(boards.messages()).toHaveLength(0);
    } finally { finishEmoji(); vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('does not acknowledge an event when an existing message view could not refresh', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    let postQueries = 0;
    const events = vi.fn().mockResolvedValueOnce({events: [{revision: '10', event: {kind: 'projection_changed',
      args: {resources: [{domain: 4, entity_id: 'c'.repeat(64), change_kind: 1}]}}}]})
      .mockResolvedValueOnce({events: [{revision: '10', event: {kind: 'projection_changed',
        args: {resources: [{domain: 4, entity_id: 'c'.repeat(64), change_kind: 1}]}}}]}).mockResolvedValue({events: []});
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}), events,
      cancel: async () => 'cancelled',
      query: async ({query}: {query: {kind: string}}) => {
        if (query.kind === 'posts' && [2, 3].includes(++postQueries)) throw new Error('offline');
        return {kind: query.kind, args: {value: {rows: query.kind === 'channels'
          ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679}] : []}}};
      },
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(boards.messageLoadState()).toBe('ready');
      expect(boards.olderMessagesError()).not.toBeNull();
      await vi.advanceTimersByTimeAsync(300);
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(events.mock.calls.map(([request]) => request.after_revision)).toEqual(['0', '0', '10']);
      expect(boards.olderMessagesError()).toBeNull();
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('does not acknowledge or cancel a replacement session after a delayed resync refresh', async () => {
    vi.useFakeTimers();
    const profile = signal({state: 'ready', identity_id: identity, network_id: 'first'});
    let finishEmoji!: () => void;
    const emoji = new Promise<void>(resolve => { finishEmoji = resolve; });
    const events = vi.fn().mockResolvedValueOnce({events: [{revision: '99', event: {kind: 'resync_required', args: {earliest_available: '0'}}}]})
      .mockResolvedValue({events: []});
    const cancel = vi.fn().mockResolvedValue('cancelled');
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile, isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.overrideProvider(CommunityEmojiService, {useValue: {setScope: () => {}, refreshAfterChange: () => emoji}});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}), events, cancel,
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: []}}}),
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      profile.set({...profile(), network_id: 'second'});
      await boards.initialize();
      finishEmoji();
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(events.mock.calls.map(([request]) => request.after_revision)).toEqual(['0', '0']);
      expect(events.mock.calls[0][0].subscription_id).not.toBe(events.mock.calls[1][0].subscription_id);
      expect(cancel).toHaveBeenCalledExactlyOnceWith({target: {kind: 'subscription', args: {subscription_id: events.mock.calls[0][0].subscription_id}}});
    } finally { finishEmoji(); vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('keeps the board mounted during resync but hides it immediately on a community change', async () => {
    vi.useFakeTimers();
    const profile = signal({state: 'ready', identity_id: identity, network_id: 'first'});
    const rows = [{channel_id: `channel05_${'b'.repeat(64)}`, name: 'private', position: '0', revision: '1', permissions: 7679}];
    const groups = [{channel_group_id: `channel_group05_${'c'.repeat(64)}`, name: 'Existing category', position: '0', revision: '1'}];
    const posts = [{post_id: `post05_${'d'.repeat(64)}`, channel_id: rows[0].channel_id, author_profile_id: profileID,
      body: 'Keep this message mounted', reply_to_post_id: null, content_warning: null, attachments: [],
      revision: '1', created_at_ms: '1001', updated_at_ms: '1001'}];
    let block = false;
    let finishChannels!: (value: unknown) => void;
    const pendingChannels = new Promise(resolve => { finishChannels = resolve; });
    const events = vi.fn().mockResolvedValue({events: [{revision: '99', event: {kind: 'resync_required', args: {earliest_available: '0'}}}]});
    const cancel = vi.fn().mockResolvedValue('cancelled');
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile, isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.overrideProvider(CommunityEmojiService, {useValue: {setScope: () => {}, refreshAfterChange: async () => {}}});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['create_post', 'manage_media']}), events, cancel,
      query: async ({query}: {query: {kind: string}}) => block && query.kind === 'channels' ? pendingChannels
        : {kind: query.kind, args: {value: {rows: query.kind === 'channels' ? rows : query.kind === 'channel_groups' ? groups : query.kind === 'posts' ? posts : []}}},
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(boards.boardChannels()).toHaveLength(1);
      block = true;
      expect(boards.canSendMessages()).toBe(true);
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(boards.boardChannels()).toHaveLength(1);
      expect(boards.channelGroups()).toHaveLength(1);
      expect(boards.selectedChannel()?.channelID).toBe(rows[0].channel_id);
      expect(boards.canSendMessages()).toBe(true);
      expect(boards.messageLoadState()).toBe('ready');
      expect(boards.messages().map(row => row.message)).toEqual(['Keep this message mounted']);
      profile.set({...profile(), network_id: 'second'});
      expect(boards.canSendMessages()).toBe(false);
      expect(boards.boardChannels()).toHaveLength(0);
      expect(boards.channelGroups()).toHaveLength(0);
      expect(boards.messages()).toHaveLength(0);
      finishChannels({kind: 'channels', args: {value: {rows}}});
      await vi.advanceTimersByTimeAsync(0);
      expect(boards.boardChannels()).toHaveLength(0);
      expect(cancel).not.toHaveBeenCalled();
    } finally { finishChannels(null); vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('clears retained messages if their read cannot be authorized after resync', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    let deny = false;
    const cancel = vi.fn().mockResolvedValue('cancelled');
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.overrideProvider(CommunityEmojiService, {useValue: {setScope: () => {}, refreshAfterChange: async () => {}}});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}), cancel,
      events: async () => ({events: [{revision: '5', event: {kind: 'resync_required', args: {earliest_available: '0'}}}]}),
      query: async ({query}: {query: {kind: string}}) => {
        if (deny && query.kind === 'posts') throw new V05ClientError({category: 'unauthorized'} as never);
        return {kind: query.kind, args: {value: {rows: query.kind === 'channels'
          ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679}]
          : query.kind === 'posts' ? [{post_id: `post05_${'c'.repeat(64)}`, channel_id: channelID,
            author_profile_id: profileID, body: 'Previously authorized', reply_to_post_id: null,
            content_warning: null, attachments: [], revision: '1', created_at_ms: '1001', updated_at_ms: '1001'}] : []}}};
      },
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(boards.messages()).toHaveLength(1);
      deny = true;
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(boards.messages()).toHaveLength(0);
      expect(boards.messageLoadState()).toBe('unavailable');
      expect(cancel).not.toHaveBeenCalled();
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('loads a shared channel catalog for DM forwards without fetching or reading messages', async () => {
    vi.useFakeTimers();
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity, network_id: 'network'}),
      isAuthenticated: signal(true), communityRealtime: realtime, initialize: async () => {},
    }});
    const handshake = vi.fn().mockResolvedValue({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []});
    const query = vi.fn(async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: []}}}));
    const command = vi.fn();
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
        events: async () => ({events: []}),handshake, query, command, cancel: async () => 'cancelled'}}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await Promise.all([boards.ensureChannelCatalog(), boards.ensureChannelCatalog()]);
      await boards.ensureChannelCatalog();
      expect(handshake).toHaveBeenCalledTimes(1);
      expect(query.mock.calls.map(([request]) => request.query.kind).sort()).toEqual(['channel_groups', 'channels']);
      expect(command).not.toHaveBeenCalled();
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('exposes only recognized attachment failure reasons, never native error details', () => {
    expect(new AttachmentImportError('storage_unavailable').message).toContain('local storage is unavailable');
    expect(new AttachmentImportError('locked').message).toContain('your account is locked');
    for (const value of ['C:\\private\\file', 'constructor', '__proto__', {category: 'locked'}]) {
      expect(new AttachmentImportError(value).message).toBe('Pulchra could not import that file.');
    }
  });
  const identity = 'a'.repeat(64);
  const profileID = `profile05_${identity}`;
  const lock = signal({phase: 'unlocked'});
  const realtime = signal<readonly CommunityRealtimeProfile[]>([]);

  it('opens the first accessible sidebar channel on a fresh catalog and retains a chosen channel', async () => {
    const boards = TestBed.inject(MessageBoardService);
    const row = (scopeId: string, groupId: string | null, position: number, permissions = 1) =>
      ({scopeId, name: scopeId, groupId, position, permissions, keyStatus: 'available', revision: '1'});
    const channels = [row('last-group', 'last', 0), row('later', 'first', 3), row('first-in-group', 'first', 1),
      row('stats', null, 0, 0), row('welcome', null, 2)];
    Object.assign(boards, {
      readHost: () => ({channel: {capabilities: async () => ({permissions: 1}), list: async () => ({channels, hasMore: false})}}),
      readChannelGroups: async () => ({revision: 1, groups: ['last', 'first'].map((id, index) =>
        ({channel_group_id: id, name: id, position: 1 - index, revision: '1'}))}),
      refreshChannelPostingBadges: vi.fn(), refreshUnreadCounts: vi.fn(),
    });
    await boards.refreshChannels();
    expect(boards.selectedChannel()?.name).toBe('welcome');
    channels.pop();
    await boards.refreshChannels();
    expect(boards.selectedChannel()?.name).toBe('first-in-group');
    expect(boards.selectChannel(boards.communityChannels().find(channel => channel.name === 'later')!)).toBe(true);
    await boards.refreshChannels();
    expect(boards.selectedChannel()?.name).toBe('later');
  });

  beforeEach(() => {
    nativeChanges = new Subject<void>();
    readinessChanges = new Subject<void>();
    lock.set({phase: 'unlocked'});
    realtime.set([]);
    TestBed.configureTestingModule({providers: [
      {provide: CommunityCapabilitiesClient, useValue: {read: async () => ({kind: 'capabilities', effective_permissions: '1099503239167'})}},
      {provide: CommunityAdminClient, useValue: {roles: async () => ({kind: 'roles', delegable_permissions: '511'})}},
      {provide: MESSAGE_BOARD_NATIVE_CHANGES, useValue: nativeChanges},
      {provide: MESSAGE_BOARD_READINESS_CHANGES, useValue: readinessChanges},
      {provide: UiCoordinator, useValue: {view: {lock}, unlocked: () => lock().phase === 'unlocked'}},
      {provide: PrototypeCoordinator, useValue: {
        activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}),
        isAuthenticated: signal(false),
        communityRealtime: realtime,
      }},
    ]});
  });

  it('shows the unlocked local user online without an authenticated peer', () => {
    const boards = TestBed.inject(MessageBoardService);
    boards.accountUsername.set('Alice');
    expect(boards.currentUser()?.displayName).toBe('Alice');
    expect(boards.currentUser()?.status).toBe('online');
    expect(boards.userByID(profileID)).toEqual(boards.currentUser());
    lock.set({phase: 'locked'});
    expect(boards.currentUser()?.status).toBe('offline');
  });

  it('reuses image bytes across community switches after authorization and discards them across lock', async () => {
    const channelID = `channel05_${'b'.repeat(64)}`, attachmentID = `attachment05_${'c'.repeat(64)}`;
    const profile = signal({state: 'ready', identity_id: identity, network_id: 'A'});
    let allowed = true;
    const readMedia = vi.fn(async () => new Uint8Array([1]));
    const query = vi.fn(async ({query}: {query: {kind: string}}) => ({kind: query.kind === 'media_presentation' && !allowed ? 'denied' : query.kind,
      args: {value: query.kind === 'media_presentation' ? {presentation_handle:'handle',byte_length:'1',media_type:'image/png'} : {rows:[]}}}));
    TestBed.overrideProvider(UiCoordinator, {useValue: {view:{lock},initialize:async()=>{},unlocked:()=>lock().phase === 'unlocked'}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue:{activeCommunity:()=>({community_id:'test'}),
      profile,isAuthenticated:signal(true),communityRealtime:realtime,
      initialize:async()=>{},refreshCommunityRealtime:async()=>{}}});
    TestBed.configureTestingModule({providers:[
      {provide:PULCHRA_V05_APP_CLIENT,useValue:{handshake:async()=>({binding:V05_EXACT_HANDSHAKE,platform_capabilities:[]}),
        query,events:async()=>({events:[]}),cancel:async()=> 'cancelled'}},
      {provide:SdkMessageBoardClient,useValue:{readMedia,channelSidebar:async()=>[]}},
    ]});
    const boards=TestBed.inject(MessageBoardService);
    await boards.initialize();
    TestBed.tick();
    expect((await boards.loadMedia(channelID,attachmentID))?.bytes).toEqual(new Uint8Array([1]));
    expect((await boards.loadMedia(channelID,attachmentID))?.bytes).toEqual(new Uint8Array([1]));
    expect(readMedia).toHaveBeenCalledTimes(1);
    expect(query.mock.calls.filter(([value])=>value.query.kind==='media_presentation')).toHaveLength(2);
    profile.set({...profile(), network_id: 'B'}); TestBed.tick(); await boards.initialize();
    profile.set({...profile(), network_id: 'A'}); TestBed.tick(); await boards.initialize();
    expect((await boards.loadMedia(channelID,attachmentID))?.bytes).toEqual(new Uint8Array([1]));
    expect(readMedia).toHaveBeenCalledTimes(1);
    allowed = false;
    expect(await boards.loadMedia(channelID,attachmentID)).toBeNull();
    lock.set({phase:'locked'}); TestBed.tick();
    lock.set({phase:'unlocked'}); TestBed.tick(); allowed = true;
    expect((await boards.loadMedia(channelID,attachmentID))?.bytes).toEqual(new Uint8Array([1]));
    expect(readMedia).toHaveBeenCalledTimes(2);
  });

  it.each(['lock', 'deletion'] as const)('shares media reads but rejects late delivery after %s', async boundary => {
    const channelID = `channel05_${'b'.repeat(64)}`, attachmentID = `attachment05_${'c'.repeat(64)}`;
    let deliver!: (bytes: Uint8Array) => void;
    let dimensions!: (ratio: number) => void;
    const readMedia = vi.fn((_handle: string, _embedImage: boolean, onAspectRatio: (ratio: number) => void) => {
      dimensions = onAspectRatio;
      return new Promise<Uint8Array>(resolve => { deliver = resolve; });
    });
    const query = vi.fn(async ({query}: {query: {kind: string}}) => ({kind: query.kind,
      args: {value: query.kind === 'media_presentation' ? {presentation_handle:'handle',byte_length:'1',media_type:'application/pdf'} : {rows:[]}}}));
    TestBed.overrideProvider(UiCoordinator, {useValue: {view:{lock},initialize:async()=>{},unlocked:()=>true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue:{activeCommunity:()=>({community_id:'test'}),
      profile:signal({state:'ready',identity_id:identity}),isAuthenticated:signal(true),communityRealtime:realtime,
      initialize:async()=>{},refreshCommunityRealtime:async()=>{}}});
    TestBed.configureTestingModule({providers:[
      {provide:PULCHRA_V05_APP_CLIENT,useValue:{handshake:async()=>({binding:V05_EXACT_HANDSHAKE,platform_capabilities:[]}),
        query,events:async()=>({events:[]}),cancel:async()=> 'cancelled'}},
      {provide:SdkMessageBoardClient,useValue:{readMedia,channelSidebar:async()=>[]}},
    ]});
    const boards=TestBed.inject(MessageBoardService);
    await boards.initialize();
    const type = vi.fn();
    const first=boards.loadMedia(channelID,attachmentID,false,undefined,false,type), second=boards.loadMedia(channelID,attachmentID);
    expect(second).toBe(first);
    await vi.waitFor(()=>expect(readMedia).toHaveBeenCalledTimes(1));
    expect(type).toHaveBeenCalledExactlyOnceWith('application/pdf');
    const sharedType = vi.fn();
    expect(boards.loadMedia(channelID,attachmentID,false,undefined,false,sharedType)).toBe(first);
    expect(sharedType).toHaveBeenCalledExactlyOnceWith('application/pdf');
    dimensions(0.5);
    const receive = vi.fn();
    expect(boards.loadMedia(channelID, attachmentID, false, receive)).toBe(first);
    expect(receive).toHaveBeenCalledExactlyOnceWith(0.5);
    deliver(new Uint8Array([1]));
    expect((await first)?.bytes).toEqual(new Uint8Array([1]));
    receive.mockClear();
    const later=boards.loadMedia(channelID,attachmentID,false,receive);
    await vi.waitFor(()=>expect(readMedia).toHaveBeenCalledTimes(2));
    expect(query.mock.calls.filter(([value])=>value.query.kind==='media_presentation')).toHaveLength(2);
    if (boundary === 'lock') lock.set({phase:'locked'});
    else TestBed.inject(LOCAL_DELETION_CHANGES).next();
    dimensions(2);
    expect(receive).not.toHaveBeenCalled();
    const discarded = new Uint8Array([1]);
    deliver(discarded);
    expect(await later).toBeNull();
    expect(discarded).toEqual(new Uint8Array([0]));
  });

  it('keeps inactive channel read state current without refetching it for unrelated events', async () => {
    vi.useFakeTimers();
    const channelIDs = ['b', 'c', 'd'].map(id => `channel05_${id.repeat(64)}`);
    const counts = new Map([[channelIDs[0], 0], [channelIDs[1], 3]]);
    const profile = signal({state: 'ready', identity_id: identity, network_id: 'one'});
    const events = vi.fn().mockResolvedValue({events: []});
    const query = vi.fn(async ({query}: {query: {kind: string; args?: {channel_id?: string}}}) => {
      if (query.kind === 'unread_state') {
        const count = counts.get(query.args!.channel_id!);
        if (count === undefined) throw new Error('Unavailable');
        return {kind: query.kind, args: {value: {unread_count: String(count)}}};
      }
      return {kind: query.kind, args: {value: {rows: query.kind === 'channels'
        ? channelIDs.map(channel_id => ({channel_id, name: channel_id, position: '0', revision: '1', permissions: 7679})) : []}}};
    });
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile, isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}), events, query,
      cancel: async () => 'cancelled',
      command: async () => ({kind: 'committed'}),
    }}]});
    const change = (domain: number, revision: number) => ({events: [{revision: String(revision), event: {
      kind: 'projection_changed', args: {resources: [{domain, change_kind: 1, entity_id: channelIDs[1]}]},
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(boards.isChannelRead(channelIDs[0])).toBe(true);
      expect(boards.unreadCountForChannel(channelIDs[1])).toBe(3);
      expect(boards.isChannelRead(channelIDs[2])).toBe(false);
      expect(boards.selectedChannel()?.channelID).toBe(channelIDs[0]);
      query.mockClear();
      events.mockResolvedValueOnce(change(6, 1));
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(query.mock.calls.some(([request]) => request.query.kind === 'unread_state'
        && request.query.args?.channel_id === channelIDs[1])).toBe(false);
      counts.set(channelIDs[1], 0);
      query.mockClear();
      events.mockResolvedValueOnce(change(9, 2));
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(boards.isChannelRead(channelIDs[1])).toBe(true);
      expect(query.mock.calls.some(([request]) => ['channels', 'channel_groups'].includes(request.query.kind))).toBe(false);
      counts.set(channelIDs[1], 1);
      events.mockResolvedValueOnce(change(4, 3));
      nativeChanges.next(); await vi.advanceTimersByTimeAsync(1);
      expect(boards.isChannelRead(channelIDs[1])).toBe(false);
      expect(boards.unreadCountForChannel(channelIDs[1])).toBe(1);
      await boards.markChannelRead(channelIDs[1], `post05_${'e'.repeat(64)}`);
      expect(boards.isChannelRead(channelIDs[1])).toBe(true);
      profile.set({...profile(), network_id: 'two'});
      expect(boards.isChannelRead(channelIDs[1])).toBe(false);
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('publishes empty channel read state without waiting for a slow channel and preserves a completed read over stale metadata', async () => {
    vi.useFakeTimers();
    const ids = ['b', 'c', 'd'].map(id => `channel05_${id.repeat(64)}`);
    let finishSlow!: (value: unknown) => void;
    const slow = new Promise(resolve => {finishSlow = resolve;});
    let delayMetadata = false, finishMetadata!: (value: unknown) => void;
    const metadata = new Promise(resolve => {finishMetadata = resolve;});
    const query = vi.fn(async ({query}: {query: {kind: string; args?: {channel_id?: string}}}) => {
      if (query.kind === 'unread_state') {
        if (query.args?.channel_id === ids[2]) return slow;
        if (delayMetadata && query.args?.channel_id === ids[0]) return metadata;
        return {kind: 'unread_state', args: {value: {unread_count: query.args?.channel_id === ids[0] ? '1' : '0'}}};
      }
      return {kind: query.kind, args: {value: {rows: query.kind === 'channels'
        ? ids.map(channel_id => ({channel_id, name: channel_id, position: '0', revision: '1', permissions: 7679})) : []}}};
    });
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}),
      isAuthenticated: signal(true), communityRealtime: realtime, initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: []}),
      events: async () => ({events: []}), query, cancel: async () => 'cancelled', command: async () => ({kind: 'committed'}),
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(boards.isChannelRead(ids[1])).toBe(true);
      // A refresh of the remaining unknown channel must not discard other results.
      await boards.refreshChannels(false);
      finishSlow({kind: 'unread_state', args: {value: {unread_count: '0'}}});
      await vi.advanceTimersByTimeAsync(1);
      expect(boards.isChannelRead(ids[2])).toBe(true);
      delayMetadata = true;
      const refreshing = boards.refreshMessages();
      await boards.markChannelRead(ids[0], `post05_${'e'.repeat(64)}`);
      expect(boards.isChannelRead(ids[0])).toBe(true);
      finishMetadata({kind: 'unread_state', args: {value: {unread_count: '1'}}});
      await refreshing;
      expect(boards.isChannelRead(ids[0])).toBe(true);
    } finally {
      finishSlow({kind: 'unread_state', args: {value: {unread_count: '0'}}});
      finishMetadata({kind: 'unread_state', args: {value: {unread_count: '1'}}});
      vi.clearAllTimers();vi.useRealTimers();
    }
  });

  it('moves the other viewer between readable sidebar channels when their viewing lease changes', async () => {
    TestBed.overrideProvider(CommunityPresenceService,{useValue:{localStatus:signal('online')}});
    const boards=TestBed.inject(MessageBoardService);
    const channels=signal(['general','random','anon','locked'].map(channelID=>({
      channelID,kind:'board' as const,name:channelID,description:null,nsfw:false,
      permissions:channelID==='locked'?0:1,anonymousEnabled:channelID==='anon',
    })));
    const listeners=new Map<string,(ids:string[])=>void>();
    Object.assign(boards,{communityChannels:channels,readHost:()=>({signals:{
      async *watch({scopeId}:{scopeId:string},{signal}:{signal:AbortSignal}){
        while(!signal.aborted){
          const ids=await new Promise<string[]>(resolve=>{
            listeners.set(scopeId,resolve);
            signal.addEventListener('abort',()=>resolve([]),{once:true});
          });
          yield {items:ids.map(identityId=>({identityId,remainingSeconds:30})),next:null};
        }
      },
    }})});
    TestBed.tick();
    expect([...listeners.keys()]).toEqual(['general','random']);
    listeners.get('general')!([identity,'peer','peer']);
    await new Promise(resolve=>setTimeout(resolve,0));
    expect(boards.channelViewers().get('general')).toEqual(['peer']);
    listeners.get('general')!([]);
    listeners.get('random')!(['peer']);
    await new Promise(resolve=>setTimeout(resolve,0));
    expect([...boards.channelViewers()]).toEqual([['random',['peer']]]);
    channels.set([]);
    TestBed.tick();
    expect(boards.channelViewers().size).toBe(0);
  });

  it('uses live account display names for typing and loads profiles for users who have not posted', async () => {
    TestBed.configureTestingModule({providers: [provideRouter([])]});
    TestBed.overrideProvider(PresenceService, {useValue: {}});
    TestBed.overrideProvider(BlockService, {useValue: {}});
    const channel = '1'.repeat(64), remote = 'b'.repeat(64), account = 'c'.repeat(64);
    const displayName = signal('Helpful Bot');
    const release = vi.fn();
    const retain = vi.fn(() => release);
    TestBed.overrideProvider(CommunityProfileService, {useValue: {retain, accountID: () => account}});
    TestBed.overrideProvider(UserService, {useValue: {
      getUserByID: () => ({displayName: displayName()}),
    }});
    const boards = TestBed.inject(MessageBoardService);
    boards.selectChannel({channelID: `channel05_${channel}`, kind: 'board', name: 'general', description: null, nsfw: false, permissions: 1025});
    const row = {identity_id: remote, username: 'helpful_bot', presence: 'online' as const,
      typing_channel_ids: [channel], departed: false};
    realtime.set([row, {...row, identity_id: identity}, {...row, identity_id: 'd'.repeat(64), departed: true}]);
    const fixture = TestBed.createComponent(UsersTyping);
    fixture.componentRef.setInput('users', boards.typingUsers());
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Helpful Bot is typing…');
    expect(retain).toHaveBeenCalledExactlyOnceWith(remote);
    displayName.set('Renamed Bot');
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Renamed Bot is typing…');
    realtime.set([{...row, typing_channel_ids: []}]);
    fixture.componentRef.setInput('users', boards.typingUsers());
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toBe('');
    expect(release).toHaveBeenCalledOnce();
  });

  it('counts community presence independently of channel members and excludes departed identities', () => {
    const boards = TestBed.inject(MessageBoardService);
    expect(boards.communityPresenceCounts()).toEqual([{status: 'online', count: 1}]);
    realtime.set([
      {identity_id: identity, username: 'Alice', presence: 'busy', typing_channel_ids: [], departed: false},
      {identity_id: 'b'.repeat(64), username: 'Bob', presence: 'online', typing_channel_ids: [], departed: false},
      {identity_id: 'c'.repeat(64), username: 'Carol', presence: 'away', typing_channel_ids: [], departed: false},
      {identity_id: 'd'.repeat(64), username: 'Dan', presence: 'offline', typing_channel_ids: [], departed: false},
      {identity_id: 'e'.repeat(64), username: 'Former member', presence: 'online', typing_channel_ids: [], departed: true},
    ]);
    expect(boards.communityPresenceCounts()).toEqual([
      {status: 'online', count: 1}, {status: 'away', count: 1},
      {status: 'busy', count: 1}, {status: 'offline', count: 1},
    ]);
    lock.set({phase: 'locked'});
    expect(boards.communityPresenceCounts()).toEqual([
      {status: 'online', count: 1}, {status: 'away', count: 1}, {status: 'offline', count: 2},
    ]);
    realtime.set([]);
    expect(boards.communityPresenceCounts()).toEqual([{status: 'offline', count: 1}]);
  });

  it('previews reactions across refreshes, orders quick toggles, and removes rejected changes', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`, postID = `post05_${'c'.repeat(64)}`;
    const post = {post_id: postID, channel_id: channelID, author_profile_id: profileID,
      reply_to_post_id: null, body: 'React here', content_warning: null, attachments: [],
      revision: '1', created_at_ms: '1001', updated_at_ms: '1001'};
    let rows: {post_id: string; profile_id: string; emoji: string; created_at_ms: string}[] = [];
    const gates: Array<(succeeded: boolean) => void> = [];
    const command = vi.fn(async ({command}: {command: {args: {emoji: string; present: boolean}}}) => {
      const succeeded = await new Promise<boolean>(resolve => gates.push(resolve));
      if (!succeeded) return {kind: 'rejected'};
      rows = rows.filter(row => row.emoji !== command.args.emoji);
      if (command.args.present) rows.push({post_id: postID, profile_id: profileID, emoji: command.args.emoji, created_at_ms: '1002'});
      return {kind: 'committed'};
    });
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => lock().phase === 'unlocked'}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}),
      isAuthenticated: signal(true), communityRealtime: realtime, initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['react']}),
      command, events: async () => ({events: []}), cancel: async () => 'cancelled',
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {
        rows: query.kind === 'channels' ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679}]
          : query.kind === 'posts' ? [post] : query.kind === 'reactions' ? [...rows] : [], unread_count: '0',
      }}}),
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      const added = boards.setReaction(postID, '👍', true);
      expect(boards.reactionSummaries(postID)).toEqual([{emoji: '👍', count: 1, own: true}]);
      expect(boards.reactionUsers(postID, '👍')).toEqual([{userID: profileID, own: true}]);
      await boards.refreshMessages(false);
      expect(boards.hasOwnReaction(postID, '👍')).toBe(true);
      gates.shift()!(true);
      expect(await added).toBe(true);
      expect(boards.reactionCount(postID, '👍')).toBe(1);
      const removed = boards.setReaction(postID, '👍', false);
      expect(boards.reactionCount(postID, '👍')).toBe(0);
      await Promise.resolve();
      gates.shift()!(true);
      await removed;
      const first = boards.setReaction(postID, '👍', true);
      const second = boards.setReaction(postID, '👍', false);
      expect(boards.hasOwnReaction(postID, '👍')).toBe(false);
      await Promise.resolve();
      expect(gates).toHaveLength(1);
      gates.shift()!(true);
      await first;
      await Promise.resolve();
      expect(boards.hasOwnReaction(postID, '👍')).toBe(false);
      gates.shift()!(false);
      expect(await second).toBe(false);
      expect(boards.hasOwnReaction(postID, '👍')).toBe(true);
      const failed = boards.setReaction(postID, '❤️', true);
      expect(boards.hasOwnReaction(postID, '❤️')).toBe(true);
      await Promise.resolve();
      gates.shift()!(false);
      await failed;
      expect(boards.hasOwnReaction(postID, '❤️')).toBe(false);
      const locked = boards.setReaction(postID, '❤️', true);
      await Promise.resolve();
      lock.set({phase: 'locked'}); TestBed.tick();
      gates.shift()!(true);
      await locked;
      expect(boards.reactionSummaries(postID)).toEqual([]);
    } finally {TestBed.resetTestingModule(); vi.clearAllTimers(); vi.useRealTimers();}
  });

  it('loads older cursor pages without losing newer posts and refreshes the complete visible window', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    let rows = Array.from({length: 105}, (_, i) => ({
      post_id: `post05_${i.toString(16).padStart(64, '0')}`, channel_id: channelID,
      author_profile_id: profileID, reply_to_post_id: null, body: `Post ${i}`,
      content_warning: null, revision: '1', created_at_ms: String(i + 1), updated_at_ms: String(i + 1), attachments: [],
    }));
    const commandInvocation = {userID: profileID, name: 'tag'};
    const embed = {tag: 'div', text: '', styles: {}, command: null, arguments: {}, children: []};
    TestBed.overrideProvider(BotCommandsService, {useValue: {embeds: async (_channel: string, ids: string[]) =>
      new Map(ids.filter(id => id === rows.at(-1)?.post_id).map(id => [id, embed])), attributions: async (_channel: string, ids: string[]) =>
      new Map(ids.filter(id => id === rows.at(-1)?.post_id).map(id => [id, commandInvocation]))}});
    const queriedCursors: (string | null)[] = [];
    const reactionCursors: (string | null)[] = [];
    const reactionRows = Array.from({length: 105}, (_, i) => ({post_id: rows[104].post_id,
      profile_id: i === 104 ? profileID : `profile05_${i.toString(16).padStart(64, '0')}`,
      emoji: '👍', created_at_ms: String(i)}));
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
        events: async () => ({events: []}),
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['create_post', 'manage_media']}),
      cancel: async () => 'cancelled',
      query: async ({query}: {query: {kind: string; args?: {page?: {cursor: string | null}}}}) => {
        if (query.kind === 'posts') {
          const cursor = query.args?.page?.cursor ?? null;
          queriedCursors.push(cursor);
          const offset = Number(cursor ?? 0);
          return {kind: 'posts', args: {value: {revision: '1', rows: rows.slice(Math.max(0, rows.length - offset - 100), rows.length - offset),
            next_cursor: rows.length > offset + 100 ? String(offset + 100) : null}}};
        }
        if (query.kind === 'reactions') {
          const cursor = query.args?.page?.cursor ?? null;
          reactionCursors.push(cursor);
          const offset = Number(cursor ?? 0);
          return {kind: 'reactions', args: {value: {revision: '1', rows: reactionRows.slice(offset, offset + 100),
            next_cursor: offset + 100 < reactionRows.length ? String(offset + 100) : null}}};
        }
        return {kind: query.kind, args: {value: {rows: query.kind === 'channels'
          ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679}] : [], unread_count: '0'}}};
      },
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(reactionCursors).toEqual([null, '100']);
      expect(boards.reactionSummaries(rows[104].post_id)).toEqual([{emoji: '👍', count: 105, own: true}]);
      expect(boards.reactionUsers(rows[104].post_id, '👍')).toHaveLength(105);
      expect(boards.reactionUsers(rows[104].post_id, '👍')[0]).toEqual({userID: profileID, own: true});
      expect(boards.reactionUsers('another-post', '👍')).toEqual([]);
      expect(boards.reactionUsers(rows[104].post_id, '❤️')).toEqual([]);
      expect(boards.messages().length).toBe(100);
      expect(boards.messages().at(-1)?.message).toBe('Post 104');
      expect(boards.messages().at(-1)?.commandInvocation).toEqual(commandInvocation);
      expect(boards.messages()[0].commandInvocation).toBeUndefined();
      expect(boards.messages().at(-1)?.embed).toEqual(embed);
      expect(boards.hasOlderMessages()).toBe(true);
      await boards.loadOlderMessages();
      expect(boards.messages().length).toBe(105);
      expect(boards.messages()[0].message).toBe('Post 0');
      expect(boards.messages().at(-1)?.message).toBe('Post 104');
      expect(boards.messages().at(-1)?.embed).toEqual(embed);
      expect(queriedCursors).toContain('100');
      expect(boards.hasOlderMessages()).toBe(false);
      rows = rows.slice(1);
      await boards.refreshMessages();
      expect(boards.messages().length).toBe(104);
      expect(boards.messages()[0].message).toBe('Post 1');
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('preserves native registration failures through the attachment import service', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    let failure: unknown = new V05ClientError({category: 'storage_unavailable', retry: 'retry_after'});
    const command = vi.fn(async () => { throw failure; });
    TestBed.overrideProvider(UiCoordinator, {useValue: {
      view: {lock}, initialize: async () => {}, unlocked: () => true,
    }});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}),
      isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
        events: async () => ({events: []}),
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['create_post', 'manage_media']}),
      cancel: async () => 'cancelled',
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: query.kind === 'channels'
        ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679}] : []}}}),
      command,
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      await expect(boards.importAttachment(`media_source05_${'c'.repeat(64)}`, '126', 'image.webp', 'image/webp'))
        .rejects.toThrow('local storage is unavailable');
      expect(command).toHaveBeenCalledTimes(1);
      failure = {code: 'invalid_input', path: 'C:\\private\\never-show'};
      await expect(boards.importAttachment(`media_source05_${'d'.repeat(64)}`, '357', 'image.apng', 'image/apng'))
        .rejects.toThrow('the selected file or its metadata was rejected');
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('publishes image-only posts and replies but rejects drafts with no content', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    const attachment = synthetic<AttachmentId>(`attachment05_${'c'.repeat(64)}`);
    const parent = synthetic<PostId>(`post05_${'d'.repeat(64)}`);
    const command = vi.fn(async () => ({kind: 'committed'}));
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
        events: async () => ({events: []}),
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['create_post', 'manage_media']}), command,
      cancel: async () => 'cancelled',
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: query.kind === 'channels'
        ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 1155}] : []}}}),
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(await boards.sendMessage('  ')).toBe(false);
      expect(command).not.toHaveBeenCalled();
      expect(await boards.sendMessage('', null, [attachment], [attachment])).toBe(true);
      expect(command).toHaveBeenLastCalledWith(expect.objectContaining({command: {kind: 'create_post', args: expect.objectContaining({
        body: '', attachments: [attachment], reply_to_post_id: null, content_warning: 'spoiler:attachments:v1:0',
      })}}));
      expect(await boards.sendMessage('  ', parent, [attachment])).toBe(true);
      expect(command).toHaveBeenLastCalledWith(expect.objectContaining({command: {kind: 'create_post', args: expect.objectContaining({
        body: '', attachments: [attachment], reply_to_post_id: parent,
      })}}));
      const mention = `<@profile05_${'e'.repeat(64)}> <@&member>`;
      expect(await boards.sendMessage(mention, null, [attachment], [attachment], true)).toBe(true);
      expect(command).toHaveBeenLastCalledWith(expect.objectContaining({command: {kind: 'create_post', args: expect.objectContaining({
        body: mention, mention_profile_ids: [], content_warning: 'silent:mentions:v1:spoiler:attachments:v1:0',
      })}}));
      expect(await boards.sendMessage(mention)).toBe(true);
      expect(command).toHaveBeenLastCalledWith(expect.objectContaining({command: {kind: 'create_post', args: expect.objectContaining({
        mention_profile_ids: [`profile05_${'e'.repeat(64)}`], content_warning: null,
      })}}));
      const preview = {url:'https://example.org', title:'Preview', description:'Snapshot', image_attachment_index:0};
      expect(await boards.sendMessage(preview.url, null, [attachment], [], false, preview)).toBe(true);
      expect(command).toHaveBeenLastCalledWith(expect.objectContaining({command:{kind:'create_post',args:expect.objectContaining({body:preview.url,render_links:false,attachments:[]})}}));
      expect(command).not.toHaveBeenLastCalledWith(expect.objectContaining({command:{args:expect.objectContaining({link_preview:expect.anything()})}}));
      vi.spyOn(boards, 'canRenderLinks').mockReturnValue(true);
      expect(await boards.sendMessage(preview.url, null, [attachment], [], false, preview)).toBe(true);
      expect(command).toHaveBeenLastCalledWith(expect.objectContaining({command: {kind:'create_post', args:expect.objectContaining({
        render_links:true, attachments:[attachment], link_preview:preview,
      })}}));
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('does not present a synthetic post author as a resolved user', () => {
    const boards = TestBed.inject(MessageBoardService);
    const remoteID = `profile05_${'b'.repeat(64)}`;
    vi.spyOn(boards, 'users').mockReturnValue([{userID: remoteID, username: 'bbbbbbbb', displayName: 'bbbbbbbb', status: 'offline'}]);
    expect(boards.userByID(remoteID)).toBeNull();
    realtime.set([{identity_id: 'b'.repeat(64), username: 'Bob', presence: 'online', typing_channel_ids: [], departed: false}]);
    expect(boards.userByID(remoteID)).not.toBeNull();
    realtime.set([]);
    expect(boards.userByID(remoteID)).toBeNull();
  });

  it('uses the local native profile and preserves explicit presence choices', () => {
    const boards = TestBed.inject(MessageBoardService);
    for (const presence of ['online', 'away', 'busy', 'offline'] as const) {
      realtime.set([{identity_id: identity, username: 'Alice', presence,
        typing_channel_ids: [], departed: false}]);
      expect(boards.currentUser()?.displayName).toBe('Alice');
      expect(boards.userByID(profileID)).toEqual(boards.currentUser());
      expect(boards.userByID(profileID)?.status).toBe(presence);
    }
  });

  it('resolves call identity IDs to the same shared local avatar and presence', () => {
    const boards = TestBed.inject(MessageBoardService);
    boards.accountUsername.set('Alice');
    expect(boards.userByID(`profile_${identity}`)).toBe(boards.currentUser());
    expect(boards.userByID(`profile_${identity}`)).toBe(boards.userByID(profileID));
    lock.set({phase: 'locked'});
    expect(boards.userByID(`profile_${identity}`)?.status).toBe('offline');
    expect(boards.userByID('profile_not-an-identity')).toBeNull();
  });

  it('preserves the ready message view during refresh and discards responses for a previous channel', async () => {
    vi.useFakeTimers();
    const channelIDs = ['b', 'c'].map(value => `channel05_${value.repeat(64)}`);
    const pending: ((value: unknown) => void)[] = [];
    let deferPosts = false;
    TestBed.overrideProvider(UiCoordinator, {useValue: {
      view: {lock}, initialize: async () => {}, unlocked: () => true,
    }});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}),
      isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
        events: async () => ({events: []}),
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['create_post', 'manage_media']}),
      cancel: async () => 'cancelled',
      query: async ({query}: {query: {kind: string}}) => {
        if (query.kind === 'posts' && deferPosts) return new Promise(resolve => pending.push(resolve));
        const rows = query.kind === 'channels'
          ? channelIDs.map(channel_id => ({channel_id, name: channel_id, position: '0', revision: '1', permissions: 1027}))
          : query.kind === 'posts' ? [{post_id: `post05_${'d'.repeat(64)}`, channel_id: channelIDs[0],
              author_profile_id: profileID, body: 'Earlier post', reply_to_post_id: null,
              content_warning: null, attachments: [], created_at_ms: '1788964200123', updated_at_ms: '1788964260123'}] : [];
        return {kind: query.kind, args: {value: {rows}}};
      },
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(boards.messageLoadState()).toBe('ready');
      expect(boards.messages()[0]).toMatchObject({createdAtMs: 1788964200123, isEdited: true});
      deferPosts = true;
      const background = boards.refreshMessages(false);
      expect(boards.messageLoadState()).toBe('ready');
      boards.selectChannel(boards.boardChannels()[1]);
      const nextChannel = boards.refreshMessages(false);
      expect(boards.messageLoadState()).toBe('loading');
      pending[0]({kind: 'unavailable'});
      await background;
      expect(boards.messageLoadState()).toBe('loading');
      pending[1]({kind: 'posts', args: {value: {rows: []}}});
      await nextChannel;
      expect(boards.messageLoadState()).toBe('ready');
      boards.selectChannel(boards.boardChannels()[1]);
      expect(boards.messageLoadState()).toBe('ready');
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('uses effective grants rather than supported operations and blocks stale message actions', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    const postID = `post05_${'d'.repeat(64)}` as PostId;
    let permissions = 3;
    const command = vi.fn(async () => ({kind: 'committed'}));
    const access = vi.fn(async () => ({kind: 'roles', delegable_permissions: '3'}));
    TestBed.overrideProvider(CommunityAdminClient, {useValue: {roles: access}});
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => lock().phase === 'unlocked'}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}),
      isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
        events: async () => ({events: []}),
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0',
        platform_capabilities: ['create_post', 'manage_channel', 'manage_pins', 'manage_media']}),
      cancel: async () => 'cancelled', command,
      query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows:
        query.kind === 'channels' ? [{channel_id: channelID, name: 'general', permissions: permissions | 1024, position: '0', revision: '1'}]
        : query.kind === 'posts' ? [{post_id: postID, channel_id: channelID, author_profile_id: profileID,
          body: 'Own message', revision: '1', attachments: [], created_at_ms: '1', updated_at_ms: '1'}] : []}}}),
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      const message = boards.messages()[0];
      expect(boards.canCreateChannels()).toBe(false);
      expect(boards.canPinMessage(message)).toBe(false);
      expect(boards.canReactToMessage(message)).toBe(false);
      expect(boards.canEditMessage(message)).toBe(true);
      expect(boards.canDeleteMessage(message)).toBe(true);
      expect(boards.canDeleteMessage({...message, isOwnMessage: false})).toBe(false);
      permissions = 511;
      access.mockResolvedValue({kind: 'roles', delegable_permissions: '511'});
      TestBed.inject(CommunityAccessEvents).publish(TestBed.inject(PrototypeCoordinator).profile(), 'resync');
      await boards.refreshChannels();
      expect(boards.canCreateChannels()).toBe(true);
      expect(boards.canPinMessage(message)).toBe(true);
      expect(boards.canReactToMessage(message)).toBe(true);
      expect(boards.canShareMedia(channelID)).toBe(true);
      expect(boards.canPinMessage({...message, channelID: 'unknown'})).toBe(false);
      permissions = 1;
      await boards.refreshChannels();
      expect(boards.canReplyToMessage(message)).toBe(false);
      expect(boards.canEditMessage(message)).toBe(false);
      expect(await boards.setPinned(postID, true)).toBe(false);
      expect(await boards.setReaction(postID, '??', true)).toBe(false);
      expect(await boards.editMessage(postID, 'Denied')).toBe(false);
      expect(command).not.toHaveBeenCalled();
      lock.set({phase: 'locked'});
      expect(boards.canCreateChannels()).toBe(false);
      expect(boards.canDeleteMessage(message)).toBe(false);
    } finally { TestBed.resetTestingModule(); vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('updates posting availability when the selected channel membership is revoked or restored', async () => {
    vi.useFakeTimers();
    let permissions = 3;
    const channelID = `channel05_${'b'.repeat(64)}`;
    const secondChannelID = `channel05_${'c'.repeat(64)}`;
    TestBed.overrideProvider(UiCoordinator, {useValue: {
      view: {lock}, initialize: async () => {}, unlocked: () => true,
    }});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}),
      isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [{provide: PULCHRA_V05_APP_CLIENT, useValue: {
        events: async () => ({events: []}),
      handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['create_post', 'manage_media']}),
      cancel: async () => 'cancelled',
      query: async ({query}: {query: {kind: string; args?: {channel_id?: string}}}) => {
        if (query.kind === 'channel_members') throw new Error('Administrator permission required');
        const rows = query.kind === 'channels'
          ? [channelID, secondChannelID].map(channel_id => ({channel_id, name: channel_id, position: '0', revision: '1', permissions: channel_id === channelID ? permissions | 1024 : 1025}))
          : [];
        return {kind: query.kind, args: {value: {rows}}};
      },
    }}]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(boards.canSendMessages()).toBe(true);
      permissions = 1;
      await boards.refreshChannels();
      expect(boards.canSendMessages()).toBe(false);
      permissions = 3;
      await boards.refreshChannels();
      expect(boards.canSendMessages()).toBe(true);
      boards.selectChannel(boards.boardChannels()[1]);
      expect(boards.canSendMessages()).toBe(false);
      await boards.refreshMessages();
      expect(boards.canSendMessages()).toBe(false);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('retries incomplete creation without duplicating the board or selecting it before settings finish', async () => {
    vi.useFakeTimers();
    const oldID = `channel05_${'b'.repeat(64)}`;
    const rows = [{channel_id: oldID, name: 'general', position: '0', revision: '1', permissions: 7679, minimum_role: 'member'}];
    const command = vi.fn(async ({command}: {command: {kind: string; args: Record<string, unknown>}}) => {
      if (command.kind === 'create_channel') rows.push({...rows[0], channel_id: command.args['channel_id'] as string});
      return {kind: 'committed'};
    });
    const save = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const enable = vi.fn().mockResolvedValue(undefined);
    const profile = signal({state: 'ready', identity_id: identity, network_id: 'network_first'});
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {activeCommunity: () => ({community_id: 'test'}), profile, isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {}}});
    TestBed.configureTestingModule({providers: [
      {provide: AnonymousBoardService, useValue: {enableForChannel: enable}},
      {provide: PULCHRA_V05_APP_CLIENT, useValue: {
        events: async () => ({events: []}),
        handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['manage_channel', 'register_media']}), command,
        cancel: async () => 'cancelled',
        query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: query.kind === 'channels' ? rows : []}}}),
      }},
      {provide: SdkMessageBoardClient, useValue: {
        channelSidebar: async () => rows.map(row => ({channel_id: row.channel_id, icon: null, calling_enabled: true, unread_count: '0', icon_presentation: null})),
        updateChannelSettings: save,
        uploadChannelIcon: async () => ({icon:`attachment05_${'c'.repeat(64)}`,still:null}),
      }},
    ]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      const options: ChannelCreationOptions = {nsfw: true, callingEnabled: false, anonymous: true,
        icon: {kind: 'selected', handle: synthetic(`media_source05_${'c'.repeat(64)}`), declaredSize: synthetic('120'), displayName: 'icon.webp', mediaType: 'image/webp',sourceFile:new File(['icon'],'icon.webp',{type:'image/webp'})}};
      const progress: ChannelCreationProgress = {};
      expect(await boards.createChannel('New board', 'Description', null, options, progress)).toBe(false);
      expect(progress.created).toBe(true);
      expect(boards.selectedChannel()?.channelID).toBe(oldID);
      expect(await boards.createChannel('New board', 'Description', null, options, progress)).toBe(true);
      expect(command.mock.calls.map(([request]) => request.command.kind)).toEqual(['create_channel']);
      expect(command.mock.calls[0][0].command.args['nsfw']).toBe(true);
      expect(enable).toHaveBeenCalledExactlyOnceWith(progress.channelID);
      expect(save).toHaveBeenLastCalledWith(expect.objectContaining({icon: progress.iconID, calling_enabled: false, nsfw: true}));
      expect(boards.selectedChannel()?.channelID).toBe(progress.channelID);
      profile.set({...profile(), network_id: 'network_other'});
      expect(await boards.createChannel('New board', 'Description', null, options, progress)).toBe(false);
      expect(command).toHaveBeenCalledTimes(1);
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('finishes animated icon setup when a background refresh clears the channel cache between uploads', async () => {
    vi.useFakeTimers();
    const rows = [{channel_id: `channel05_${'b'.repeat(64)}`, name: 'general', position: '0', revision: '1', permissions: 7679, minimum_role: 'member'}];
    let hideRows = false;
    let boards!: MessageBoardService;
    const command = vi.fn(async ({command}: {command: {kind: string; args: Record<string, unknown>}}) => {
      if (command.kind === 'create_channel') rows.push({...rows[0], channel_id: command.args['channel_id'] as string});
      if (command.kind === 'register_media') {
        hideRows = true;
        await boards.refreshChannels();
        hideRows = false;
      }
      return {kind: 'committed'};
    });
    const save = vi.fn().mockResolvedValue(true);
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity, network_id: 'network'}),
      isAuthenticated: signal(true), communityRealtime: realtime, initialize: async () => {}, refreshCommunityRealtime: async () => {}}});
    TestBed.configureTestingModule({providers: [
      {provide: PULCHRA_V05_APP_CLIENT, useValue: {
        events: async () => ({events: []}),
        handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['manage_channel', 'register_media']}), command,
        cancel: async () => 'cancelled',
        query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: query.kind === 'channels' && !hideRows ? rows : []}}}),
      }},
      {provide: SdkMessageBoardClient, useValue: {
        channelSidebar: async () => hideRows ? [] : rows.map(row => ({channel_id: row.channel_id, icon: null, calling_enabled: true, unread_count: '0', icon_presentation: null})),
        uploadChannelIcon: async () => {
          hideRows=true; await boards.refreshChannels(); hideRows=false;
          return {icon:`attachment05_${'c'.repeat(64)}`,still:`attachment05_${'d'.repeat(64)}`};
        },
        updateChannelSettings: save,
      }},
    ]});
    try {
      boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      const progress: ChannelCreationProgress = {};
      expect(await boards.createChannel('Animated board', '', null, {nsfw: false, callingEnabled: true, anonymous: false,
        icon: {kind: 'selected', handle: synthetic(`media_source05_${'c'.repeat(64)}`), declaredSize: synthetic('120'),
          displayName: 'icon.apng', mediaType: 'image/apng', sourceFile:new File(['icon'],'icon.apng',{type:'image/apng'}), still: {handle: synthetic(`media_source05_${'d'.repeat(64)}`),
            declaredSize: synthetic('40'), displayName: 'icon.webp', mediaType: 'image/webp'}}}, progress)).toBe(true);
      expect(command.mock.calls.map(([request]) => request.command.kind)).toEqual(['create_channel']);
      expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({channel_id: progress.channelID,
        icon: progress.iconID, icon_still: progress.iconStillID, expected_revision: '1'}));
      expect(boards.selectedChannel()?.channelID).toBe(progress.channelID);
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });

  it('discards an older channel refresh while its extended settings request is pending', async () => {
    vi.useFakeTimers();
    const channelID = `channel05_${'b'.repeat(64)}`;
    const pending: ((value: unknown) => void)[] = [];
    let deferSettings = false;
    TestBed.overrideProvider(UiCoordinator, {useValue: {view: {lock}, initialize: async () => {}, unlocked: () => true}});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {
      activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}), isAuthenticated: signal(true), communityRealtime: realtime,
      initialize: async () => {}, refreshCommunityRealtime: async () => {},
    }});
    TestBed.configureTestingModule({providers: [
      {provide: PULCHRA_V05_APP_CLIENT, useValue: {
        handshake: async () => ({binding: V05_EXACT_HANDSHAKE, state_revision: '0', platform_capabilities: ['manage_channel']}),
        events: async () => ({events: []}),
        cancel: async () => 'cancelled',
        query: async ({query}: {query: {kind: string}}) => ({kind: query.kind, args: {value: {rows: query.kind === 'channels'
          ? [{channel_id: channelID, name: 'general', position: '0', revision: '1', permissions: 7679}] : []}}}),
      }},
      {provide: SdkMessageBoardClient, useValue: {channelSidebar: async () => deferSettings
        ? new Promise(resolve => pending.push(resolve)) : [{channel_id: channelID, icon: null, calling_enabled: true, unread_count: '0', icon_presentation: null}]}},
    ]});
    try {
      const boards = TestBed.inject(MessageBoardService);
      await boards.initialize();
      deferSettings = true;
      const first = boards.refreshChannels();
      await vi.waitFor(() => expect(pending.length).toBe(1));
      const second = boards.refreshChannels();
      await vi.waitFor(() => expect(pending.length).toBe(2));
      pending[1]([{channel_id: channelID, icon: null, calling_enabled: false}]);
      await second;
      pending[0]([{channel_id: channelID, icon: null, calling_enabled: true, unread_count: '0', icon_presentation: null}]);
      await first;
      expect(boards.boardChannels()[0].callingEnabled).toBe(false);
      expect(boards.channelLoadState()).toBe('ready');
    } finally { vi.clearAllTimers(); vi.useRealTimers(); }
  });
});
