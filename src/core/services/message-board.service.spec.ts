import {provideRouter} from '@angular/router';
import {signal} from '@angular/core';
import type {AttachmentId, PostId} from '@core/interfaces/app-api-0.5';
import {boardHost, boardId, boardMessage, communityId, closeBoardHost} from '@core/testing/board-host';
import {NsfwWarningPreferencesService} from './nsfw-warning-preferences.service';
import {CommunityPresenceService} from './community-presence.service';
import {CommunityCapabilitiesClient} from './community-capabilities-client';
import {CommunityAdminClient} from './community-admin-client';
import {CommunityProfileService} from './community-profile.service';
import {UserService} from './user.service';
import {UsersTyping} from '../../shared/components/users-typing/users-typing.component';
import {PresenceService} from './presence.service';
import {BlockService} from './block.service';
import {Subject} from 'rxjs';
import {communityCatalogChanges, MESSAGE_BOARD_NATIVE_CHANGES, MESSAGE_BOARD_READINESS_CHANGES, NATIVE_CATALOG_CHANGES} from './message-board-native-changes';
import {TestBed} from '@angular/core/testing';
import type {CommunityRealtimeProfile} from '@core/interfaces/prototype-api';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {AttachmentImportError, MessageBoardService} from './message-board.service';

it('refreshes the active catalog immediately and retains the final hint in a burst', () => {
  const hints = new Subject<readonly string[] | null>();
  TestBed.configureTestingModule({providers: [{provide: NATIVE_CATALOG_CHANGES, useValue: hints}]});
  vi.useFakeTimers();
  const refresh = vi.fn();
  const subscription = TestBed.runInInjectionContext(() => communityCatalogChanges(() => 'active').subscribe(refresh));
  try {
    hints.next(['other']);
    hints.next(['active']);
    expect(refresh).toHaveBeenCalledExactlyOnceWith(['active']);
    hints.next(['active']);
    hints.next(null);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenLastCalledWith(null);
  } finally {
    subscription.unsubscribe();
    vi.useRealTimers();
  }
});

describe('MessageBoardService local identity presentation', () => {
  let nativeChanges = new Subject<void>();
  let readinessChanges = new Subject<void>();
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

  beforeEach(() => {
    nativeChanges = new Subject<void>();
    readinessChanges = new Subject<void>();
    lock.set({phase: 'unlocked'});
    realtime.set([]);
    TestBed.configureTestingModule({providers: [
      {provide:CommunityPresenceService,useValue:{localStatus:signal(null)}},
      {provide: CommunityCapabilitiesClient, useValue: {read: async () => ({kind: 'capabilities', effective_permissions: '1099503239167'})}},
      {provide: CommunityAdminClient, useValue: {roles: async () => ({kind: 'roles', delegable_permissions: '511'})}},
      {provide: MESSAGE_BOARD_NATIVE_CHANGES, useValue: nativeChanges},
      {provide: MESSAGE_BOARD_READINESS_CHANGES, useValue: readinessChanges},
      {provide: UiCoordinator, useValue: {initialize:async()=>{}, changingCommunity:signal(false), view: {lock}, unlocked: () => lock().phase === 'unlocked'}},
      {provide: PrototypeCoordinator, useValue: {
        communities:signal([]), initialize:async()=>{}, activeCommunity: () => ({community_id: 'test'}), profile: signal({state: 'ready', identity_id: identity}),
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
      myUser:()=>undefined, getUserByID: () => ({displayName: displayName(),typingIndicator:'typing'}),
    }});
    const boards = TestBed.inject(MessageBoardService);
    boards.selectChannel({channelID: `channel05_${channel}`, kind: 'board', name: 'general', description: null, nsfw: false, permissions: 1025});
    const typing = signal(new Set([remote,identity,'d'.repeat(64)]));
    Object.assign(boards,{centralTyping:typing});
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
    typing.set(new Set());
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
      realtime.set([{identity_id: identity, username: 'Alice', profile_revision:'1', presence,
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

  describe('central account boards', () => {
    let central:ReturnType<typeof boardHost>;
    const active = signal({community_id:communityId});
    const load = vi.fn(async()=>true);
    beforeEach(()=>{
      central=boardHost();
      active.set({community_id:communityId});
      load.mockClear();
      TestBed.overrideProvider(NsfwWarningPreferencesService,{useValue:{
        load,ready:signal(true),preferences:signal({disableAll:false,channelIDs:[]}),
      }});
      Object.assign(TestBed.inject(PrototypeCoordinator),{activeCommunity:active,isAuthenticated:signal(true)});
    });
    afterEach(closeBoardHost);

    it('keeps category pages across unrelated community changes',async()=>{
      const first={id:'cg_'+'1'.repeat(32),name:'First',description:'',position:0};
      const second={...first,id:'cg_'+'2'.repeat(32),name:'Second',position:1};
      const read=vi.fn().mockResolvedValueOnce({items:[first],next:first.id,communityRevision:'3'})
        .mockResolvedValueOnce({items:[second],next:null,communityRevision:'4'})
        .mockResolvedValueOnce({items:[first],next:first.id,communityRevision:'4'});
      Object.assign(central.host.groups,{read});
      const boards=TestBed.inject(MessageBoardService);
      await boards.ensureChannelCatalog();
      expect(boards.channelGroups().map(group=>group.name)).toEqual(['First','Second']);
      expect(read).toHaveBeenCalledTimes(3);
    });

    it('shares a catalog for forwards without loading the messages',async()=>{
      const boards=TestBed.inject(MessageBoardService);
      await Promise.all([boards.ensureChannelCatalog(),boards.ensureChannelCatalog()]);
      expect(central.list).toHaveBeenCalledOnce();
      expect(boards.boardChannels().map(row=>row.channelID)).toEqual([boardId]);
      expect(central.history).not.toHaveBeenCalled();
    });

    it('waits for warning preferences before opening history while the catalog loads',async()=>{
      let resolve!: (value:boolean)=>void;
      load.mockImplementationOnce(()=>new Promise<boolean>(done=>resolve=done));
      const boards=TestBed.inject(MessageBoardService);
      const pending=boards.initialize();
      await vi.waitFor(()=>expect(boards.channelLoadState()).toBe('ready'));
      expect(central.history).not.toHaveBeenCalled();
      resolve(true);
      await pending;
      expect(central.history).toHaveBeenCalled();
    });

    it('opens an accessible channel, retains selection and replaces a revoked selection',async()=>{
      const boards=TestBed.inject(MessageBoardService);
      const second={...central.row,name:'other',position:1,scopeId:'scope_'+'e'.repeat(51)+'a'};
      central.list.mockResolvedValue({channels:[central.row,second],hasMore:false});
      await boards.initialize();
      expect(boards.selectedChannel()?.channelID).toBe(boardId);
      expect(boards.selectChannel(boards.boardChannels().find(c=>c.channelID===second.scopeId)!)).toBe(true);
      await boards.refreshChannels();
      expect(boards.selectedChannel()?.channelID).toBe(second.scopeId);
      second.permissions=0;
      await boards.refreshChannels();
      expect(boards.selectedChannel()?.channelID).toBe(boardId);
    });

    it.each(['lock','community','newer refresh'])('discards a late catalog after %s',async change=>{
      const boards=TestBed.inject(MessageBoardService);
      await boards.initialize();
      let finish!:()=>void;
      const delayed=new Promise<void>(done=>finish=done);
      central.list.mockImplementationOnce(async()=>{
        await delayed;
        return {channels:[{...central.row,name:'stale'}],hasMore:false};
      });
      const pending=boards.refreshChannels();
      if(change==='lock')lock.set({phase:'locked'});
      if(change==='community')active.set({community_id:'scope_'+'f'.repeat(51)+'a'});
      if(change==='newer refresh')await boards.refreshChannels();
      finish();
      await pending;
      expect(boards.boardChannels().some(row=>row.name==='stale')).toBe(false);
      if(change==='lock')expect(boards.boardChannels()).toEqual([]);
    });

    it('rechecks send access on refresh and rejects stale writes',async()=>{
      const boards=TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(boards.canSendMessages()).toBe(true);
      central.row.permissions=1;
      await boards.refreshChannels();
      expect(await boards.sendMessage('blocked')).toBe(false);
      expect(central.send).not.toHaveBeenCalled();
      central.row.permissions=3;
      await boards.refreshChannels();
      expect(boards.canSendMessages()).toBe(true);
    });

    it('retries a failed send with the original request and reconciles its verified copy once',async()=>{
      const boards=TestBed.inject(MessageBoardService);
      await boards.initialize();
      central.send.mockRejectedValueOnce(Error('offline'));
      expect(await boards.sendMessage(boardMessage.text)).toBe(false);
      const failed=boards.messages()[0];
      expect(failed.state).toBe('failed');
      await boards.retryMessage(failed);
      expect(central.send.mock.calls[1]).toEqual(central.send.mock.calls[0]);
      expect(boards.messages()[0].state).toBe('ready');
      central.history.mockResolvedValue({messages:[{...boardMessage,operationId:failed.messageID}],localThrough:'1',nextBefore:null});
      await boards.refreshMessages();
      expect(boards.messages()).toEqual([expect.objectContaining({message:boardMessage.text,validationState:'verified'})]);
    });

    it('rejects empty drafts and accepts attachment-only replies',async()=>{
      const boards=TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(await boards.sendMessage('  ')).toBe(false);
      expect(await boards.sendMessage('',boardMessage.operationId as PostId,['image' as AttachmentId])).toBe(true);
      expect(central.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        scopeId:boardId,attachments:['image'],replyTo:boardMessage.operationId,
      }));
    });

    it('keeps newer messages when loading older history',async()=>{
      central.history.mockResolvedValue({messages:[{...boardMessage,sequence:'2',text:'new'}],localThrough:'2',nextBefore:'2'});
      const boards=TestBed.inject(MessageBoardService);
      await boards.initialize();
      expect(boards.hasOlderMessages()).toBe(true);
      central.history.mockResolvedValue({messages:[{...boardMessage,operationId:'2'.repeat(32),text:'old'}],localThrough:'2',nextBefore:null});
      await boards.loadOlderMessages();
      expect(boards.messages().map(m=>m.message)).toEqual(['old','new']);
      expect(boards.hasOlderMessages()).toBe(false);
    });
  });
});
