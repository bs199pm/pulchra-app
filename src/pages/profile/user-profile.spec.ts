import {AccountPresenceService} from '@core/services/account-presence.service';
import {appConfig} from '@core/providers/app.config';
import {RouterTestingHarness} from '@angular/router/testing';
import {HeaderContent} from '@shared/layout/header/header-content.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {CommunityNavigation} from '@core/services/community-navigation';
import {MessageBoardService} from '@core/services/message-board.service';
import type {CommunityRealtimeProfile} from '@core/interfaces/prototype-api';
import {ApiError, ApiService} from '@core/services/api.service';
import {ContributionService} from '@core/services/contribution.service';
import {LoginService} from '@core/services/login.service';
import {UserSettingsService} from '@core/services/user-settings.service';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { BehaviorSubject, EMPTY, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UserService, type User } from '@core/services/user.service';
import { MediaService } from '@core/services/media.service';
import {
  FollowService,
  type UserFollowRelationshipChange,
} from '@core/services/follow.service';
import { BlockService } from '@core/services/block.service';
import { ChannelService, type Channel } from '@core/services/channel.service';
import { PermissionService } from '@core/services/permission.service';
import { RealtimeService, type RealtimeEvent } from '@core/services/realtime.service';
import { PostService } from '@core/services/posts/post.service';
import { PostDraftService } from '@core/services/posts/post-draft.service';
import { UserProfileComponent } from './user-profile';
import {UserDisplayComponent} from '@shared/components/user-display/user-display';

const USER_ID = '00000000-0000-7000-8000-000000000001';
const FOLLOWER_ID = '00000000-0000-7000-8000-000000000002';
const FOLLOWING_ID = '00000000-0000-7000-8000-000000000003';
const NEW_FOLLOWER_ID = '00000000-0000-7000-8000-000000000004';
const BACKGROUND_MEDIA_ID = '00000000-0000-4000-8000-000000000020';

@Component({template: 'Another tab'})
class Tab {}

@Component({imports:[UserDisplayComponent],template:`
  <user-display class="dm-profile-picture" [userID]="peer" [clickable]="false" />
  <user-display class="dm-author" [userID]="peer" />
`})
class DirectPeer {
  static readonly id = 'pid_' + 'b'.repeat(51) + 'a';
  readonly peer = DirectPeer.id;
}

describe('UserProfileComponent', () => {
  let fixture: ComponentFixture<UserProfileComponent>;
  let routeParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let queryParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let router: Router;
  let getUserByID: ReturnType<typeof vi.fn>;
  let getUserProfile: ReturnType<typeof vi.fn>;
  let loadUserSummaries: ReturnType<typeof vi.fn>;
  let userCreationTimestampToDisplay: ReturnType<typeof vi.fn>;
  let userCreationTimestampToISO: ReturnType<typeof vi.fn>;
  let getMediaAssetByID: ReturnType<typeof vi.fn>;
  let loadMediaAssetByID: ReturnType<typeof vi.fn>;
  let uploadMediaFile: ReturnType<typeof vi.fn>;
  let deleteMediaAsset: ReturnType<typeof vi.fn>;
  let currentUser: ReturnType<typeof signal<User | null>>;
  let permissionRoles: ReturnType<typeof signal<readonly string[]>>;
  let getFollowSummary: ReturnType<typeof vi.fn>;
  let actualFollows: FollowService | undefined;
  let followUser: ReturnType<typeof vi.fn>;
  let unfollowUser: ReturnType<typeof vi.fn>;
  let removeFollower: ReturnType<typeof vi.fn>;
  let listFollowers: ReturnType<typeof vi.fn>;
  let listFollowing: ReturnType<typeof vi.fn>;
  let followRelationshipChanges: Subject<UserFollowRelationshipChange>;
  let createChannelInApi: ReturnType<typeof vi.fn>;
  let profileChatChannels: ReturnType<typeof signal<readonly Channel[]>>;
  let unreadCountForChannel: ReturnType<typeof vi.fn>;
  let markChannelReadInApi: ReturnType<typeof vi.fn>;
  let authenticated: ReturnType<typeof signal<boolean>>;
  let sessionToken: ReturnType<typeof signal<string>>;
  let accountChanges: Subject<RealtimeEvent>;
  let getContributionSummary: ReturnType<typeof vi.fn>;
  let getContributionBreakdown: ReturnType<typeof vi.fn>;
  let communityRealtime: ReturnType<typeof signal<CommunityRealtimeProfile[]>>;

  beforeEach(() => {
    actualFollows = undefined;
    communityRealtime = signal<CommunityRealtimeProfile[]>([]);
    authenticated = signal(true);
    sessionToken = signal('account:1');
    accountChanges = new Subject<RealtimeEvent>();
    getContributionSummary = vi.fn().mockImplementation((_id: string, own: boolean) => Promise.resolve(own
      ? {messages:10,reactions:5,posts:2,total:17,visibility:'all'}
      : {messages:3,reactions:1,posts:2,total:6,visibility:'public'}));
    getContributionBreakdown = vi.fn().mockResolvedValue({
      communities: [{communityId:'community_' + 'b'.repeat(32), name:'Sharps', counts:{messages:7,reactions:3,posts:0,total:10}}],
      other:{messages:3,reactions:2,posts:2,total:7},
      total:{messages:10,reactions:5,posts:2,total:17},
    });
    routeParams = new BehaviorSubject(convertToParamMap({ userID: "ada" }));
    queryParams = new BehaviorSubject(convertToParamMap({}));
    getUserByID = vi.fn();
    getUserProfile = vi.fn().mockResolvedValue({});
    loadUserSummaries = vi.fn().mockResolvedValue([]);
    userCreationTimestampToDisplay = vi.fn().mockReturnValue('January 1970');
    userCreationTimestampToISO = vi.fn().mockReturnValue('1970-01-01T00:00:00.000Z');
    getMediaAssetByID = vi.fn();
    loadMediaAssetByID = vi.fn().mockResolvedValue(undefined);
    uploadMediaFile = vi.fn();
    deleteMediaAsset = vi.fn().mockResolvedValue(undefined);
    currentUser = signal<User | null>({ userID: USER_ID } as User);
    permissionRoles = signal<readonly string[]>([]);
    getFollowSummary = vi.fn().mockResolvedValue({
      userID: USER_ID,
      isFollowing: false,
      followerCount: 12,
      followingCount: 4,
    });
    followUser = vi.fn().mockResolvedValue({
      userID: USER_ID,
      isFollowing: true,
      followerCount: 13,
      followingCount: 4,
    });
    unfollowUser = vi.fn().mockResolvedValue({
      userID: USER_ID,
      isFollowing: false,
      followerCount: 12,
      followingCount: 4,
    });
    removeFollower = vi.fn().mockResolvedValue({
      userID: USER_ID,
      isFollowing: false,
      followerCount: 11,
      followingCount: 4,
    });
    listFollowers = vi.fn().mockResolvedValue({
      items: [{ userID: FOLLOWER_ID, followedAt: 1_700_000_000 }],
      cursor: null,
    });
    listFollowing = vi.fn().mockResolvedValue({
      items: [{ userID: FOLLOWING_ID, followedAt: 1_700_000_100 }],
      cursor: null,
    });
    followRelationshipChanges = new Subject<UserFollowRelationshipChange>();
    createChannelInApi = vi.fn().mockResolvedValue(undefined);
    profileChatChannels = signal<readonly Channel[]>([]);
    unreadCountForChannel = vi.fn().mockReturnValue(0);
    markChannelReadInApi = vi.fn().mockResolvedValue(undefined);

    TestBed.configureTestingModule({
      imports: [UserProfileComponent],
      providers: [
        ...appConfig.providers,
        {provide: CommunityNavigation, useValue: {openCommunity: vi.fn(), previewCommunity: vi.fn()}},
        {provide: ApiService, useValue: {sessionToken, sessionChanged: new Subject<void>(), delete: vi.fn(), get: vi.fn().mockResolvedValue({}), post: vi.fn().mockResolvedValue({})}},
        {provide: LoginService, useValue: {authenticated, authStateChanges: EMPTY}},
        {provide: PrototypeCoordinator, useValue: {communityRealtime, busy: signal(false), publicSearchBusy: signal(false), previewAutomaticInvite:vi.fn().mockResolvedValue(undefined), automatic:signal({phase:'invite_preview'}), communities:signal([{community_id:'community_' + 'b'.repeat(32), avatar_url:'data:image/png;base64,aWNvbg=='}])}},
        {provide: ContributionService, useValue: {getSummary:getContributionSummary, getBreakdown:getContributionBreakdown}},
        {provide: PostDraftService, useValue: {load: vi.fn().mockResolvedValue(null), save: vi.fn().mockResolvedValue(undefined), clear: vi.fn().mockResolvedValue(undefined)}},
        {provide: MessageBoardService, useValue: {
          currentUser: signal(null), selectedChannel: signal(null),
          prototype: {profile: signal(null), activeCommunity: signal(null)},
          ui: {view: {lock: signal({phase:'locked'})}},
        }},
        {provide: UserSettingsService, useValue: {getOwnUserSettings: async () => ({postsPermission: 'anyone'})}},
        {
          provide: ActivatedRoute,
          useValue: { paramMap: routeParams, queryParamMap: queryParams },
        },
        {
          provide: UserService,
          useValue: {
            getUserByID,
            users: signal<User[]>([]),
            resolveProfileUsername: vi.fn(async (value: string) => value === "ada" ? USER_ID : value === "invalid" ? undefined : value),
            getUserProfile,
            loadUserSummaries,
            myUser: currentUser,
            myUserLoading: signal(false),
            myUserError: signal(null),
            loadMyUser: async () => currentUser(),
            userCreationTimestampToDisplay,
            userCreationTimestampToISO,
          },
        },
        {
          provide: MediaService,
          useValue: {
            getMediaAssetByID,
            APILoadMediaAssetByID: loadMediaAssetByID,
            APIUploadMediaFile: uploadMediaFile,
            APIDeleteMediaAsset: deleteMediaAsset,
          },
        },
        {
          provide: FollowService,
          useValue: {
            getFollowSummary,
            ownFollowRevision: () => actualFollows?.ownFollowRevision() ?? 0,
            getCachedFollowSummary: vi.fn().mockReturnValue(undefined),
            followUser,
            unfollowUser,
            removeFollower,
            listFollowers,
            listFollowing,
            listRequests: vi.fn().mockResolvedValue({items: [], cursor: null}),
            resolveRequest: vi.fn().mockResolvedValue(undefined),
            relationshipChanges: followRelationshipChanges,
          },
        },
        {
          provide: RealtimeService,
          useValue: {
            isConnected: signal(false),
            connectionOpened: EMPTY,
            connectionClosed: EMPTY,
            onEvent: vi.fn((type: string) => type === 'profile.account.changed' ? accountChanges : EMPTY),
            setViewedProfile: vi.fn(),
            setProfileChannel: vi.fn(),
            reconcileProfileOnNextRenewal: vi.fn(),
            clearViewedProfile: vi.fn(),
          },
        },
        {
          provide: BlockService,
          useValue: {
            blockedUsers: signal([]), listBlockedUsers: async () => ({cursor:null}),
            isInteractionBlocked: () => false,
            statusFor: vi.fn().mockReturnValue(undefined),
            getBlockStatus: vi.fn().mockResolvedValue({
              userID: USER_ID,
              isBlockedByMe: false,
              interactionBlocked: false,
            }),
            blockUser: vi.fn(),
            unblockUser: vi.fn(),
            isBlockedByMe: vi.fn().mockReturnValue(false),
          },
        },
        {
          provide: PostService,
          useValue: {
            listStories: vi.fn().mockResolvedValue([]),
            invalidateProfilePosts: vi.fn(),
            profilePostsChanged: EMPTY,
            countVisible: vi.fn().mockResolvedValue(0),
            list: vi.fn().mockResolvedValue({
              pinnedItems: [],
              items: [],
              cursor: null,
            }),
            processing: vi.fn().mockResolvedValue(null),
          },
        },
        {
          provide: ChannelService,
          useValue: {
            cacheInvalidated: EMPTY,
            channels: signal([]),
            channelMembers: signal([]),
            profileChatChannels,
            selectedChannel: signal(undefined),
            loadChannelsFromApi: vi.fn().mockResolvedValue([]),
            createChannelInApi,
            unreadCountForChannel,
            markChannelReadInApi,
            setSelectedChannel: vi.fn(),
            clearSelectedChannel: vi.fn(),
          },
        },
        {
          provide: PermissionService,
          useValue: {
            load: vi.fn().mockResolvedValue(undefined),
            roles: permissionRoles,
          },
        },
      ],
    });

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(UserProfileComponent);
  });

  afterEach(() => {
    fixture.destroy();
  });

  it.runIf(typeof document.startViewTransition === 'function')('animates real profile edit and back links without a second navigation', async () => {
    fixture.destroy();
    vi.mocked(router.navigate).mockRestore();
    const {page} = await import('vitest/browser');
    const original = [innerWidth, innerHeight] as const;
    await page.viewport(1440, 900);
    const user = {userID:USER_ID, username:'ada', displayName:'Ada', creationTimestamp:1700000000,
      profilePicture:{backgroundColor:'#9333ea'}} as User;
    currentUser.set(user);
    getUserByID.mockReturnValue(user);
    const list = vi.mocked(TestBed.inject(PostService).list);
    list.mockImplementation(async (_, request) => ({
      pinnedItems: [], cursor: request?.cursor ? null : 'page-two',
      items: Array.from({length:24}, (_, i) => ({
        userID:USER_ID, postID:'post-' + (i + (request?.cursor ? 24 : 0)), media:[], pinned:false,
      })),
    } as never));
    const harness = await RouterTestingHarness.create('/a/u/ada?tab=posts');
    const profile = harness.routeDebugElement!.componentInstance as UserProfileComponent;
    const root = harness.routeNativeElement!;
    root.style.height = '700px';
    await vi.waitFor(() => expect(root.querySelector('.post-tile')).toBeTruthy());
    await profile.profilePosts()!.loadMore();
    await vi.waitFor(() => expect(root.querySelectorAll('.post-tile')).toHaveLength(48));
    const scroller = root.querySelector<HTMLElement>('.profile-page')!;
    scroller.scrollTop = 120;
    expect(scroller.scrollTop).toBe(120);
    const tile = root.querySelectorAll('.post-tile')[32];
    const search = TestBed.inject(HeaderContent).search();
    list.mockClear();
    const start = vi.spyOn(document, 'startViewTransition');
    try {
      for (const entering of [true, false]) {
        const label = entering ? 'Edit profile and appearance' : 'Back to profile';
        const link = await vi.waitFor(() => {
          const element = harness.routeNativeElement?.querySelector<HTMLElement>('[aria-label="' + label + '"]');
          expect(element).toBeTruthy();
          return element!;
        });
        start.mockClear();
        link.click();
        await vi.waitFor(() => expect(start).toHaveBeenCalled(), {timeout: 5000});
        const transition = start.mock.results[0].value as ViewTransition;
        const ready = await transition.ready.then(() => true, () => false);
        expect(start).toHaveBeenCalledTimes(1);
        expect(ready).toBe(true);
        const names = document.getAnimations().filter((a): a is CSSAnimation => a instanceof CSSAnimation).map(a => a.animationName);
        expect(names).toContain(entering ? 'profile-sidebar-in' : 'profile-sidebar-out');
        expect(names).toContain('profile-content-in');
        expect(names).toContain('profile-content-out');
        const slide = document.getAnimations().find(a => a instanceof CSSAnimation && a.animationName.startsWith('profile-sidebar-'))!;
        const effect = slide.effect as KeyframeEffect;
        expect(effect.getKeyframes().map(frame => frame['translate'])).toEqual(entering
          ? ['-100%', '0px'] : ['0px', '-100%']);
        await transition.finished;
        expect(start).toHaveBeenCalledTimes(1);
      }
      expect(list).not.toHaveBeenCalled();
      expect(harness.routeNativeElement!.querySelectorAll('.post-tile')[32]).toBe(tile);
      expect(scroller.scrollTop).toBe(120);
      expect(TestBed.inject(HeaderContent).search()).toBe(search);
    } finally {
      start.mockRestore();
      await page.viewport(...original);
    }
  });

  it.each(['blocked', 'ambiguous'])('withholds the cached header for a %s username', async reason => {
    const user = {userID: DirectPeer.id, username: 'ada'} as User;
    const users = TestBed.inject(UserService);
    vi.spyOn(users, 'users').mockReturnValue(reason === 'blocked' ? [user] : [user, {...user, userID: USER_ID} as User]);
    vi.spyOn(TestBed.inject(BlockService), 'isInteractionBlocked').mockReturnValue(reason === 'blocked');
    let finish!: () => void;
    vi.mocked(users.resolveProfileUsername).mockReturnValue(new Promise(resolve => { finish = () => resolve(undefined); }));
    try {
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('profile-skeleton app-skeleton.avatar')).toBeTruthy();
      expect(getUserProfile).not.toHaveBeenCalled();
    } finally { finish(); }
  });

  it.runIf(typeof ResizeObserver !== 'undefined').each(['a/dm', 'notifications'])(
    'shows the cached avatar and live presence from %s while the username is still resolving', async source => {
    fixture.destroy();
    vi.mocked(router.navigate).mockRestore();
    router.resetConfig([{path:source,component:DirectPeer},...router.config]);
    const peer = DirectPeer.id;
    const user = {userID:peer,username:'ada',displayName:'Ada',creationTimestamp:1700000000,
      profilePicture:{imageMediaID:BACKGROUND_MEDIA_ID}} as User;
    getUserByID.mockImplementation(id => id===peer ? user : undefined);
    vi.spyOn(TestBed.inject(UserService), 'users').mockReturnValue([user]);
    const url='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="16" fill="red"/></svg>');
    getMediaAssetByID.mockReturnValue({mediaID:BACKGROUND_MEDIA_ID,mimeType:'image/svg+xml',url,uploadStatus:'ready'});
    const status=signal<'away'|'online'>('online');
    vi.spyOn(TestBed.inject(AccountPresenceService),'status').mockImplementation(id=>id===peer?status():'unknown');
    let resolve!: (id:string)=>void;
    vi.mocked(TestBed.inject(UserService).resolveProfileUsername).mockReturnValue(new Promise(done=>{resolve=done;}));
    const harness=await RouterTestingHarness.create('/'+source);
    const expectAvatar = (selector:string) => {
      const element=harness.routeNativeElement!.querySelector(selector);
      expect(element?.querySelector<HTMLImageElement>('img')?.naturalWidth).toBe(32);
      expect(element?.querySelector('.status-indicator')?.getAttribute('data-status')).toBe(status());
    };
    await vi.waitFor(()=>expectAvatar('.dm-profile-picture'));
    if (source === 'a/dm') {
      harness.routeNativeElement!.querySelector<HTMLAnchorElement>('.dm-author a.profile-picture-container')!.click();
    } else {
      await router.navigateByUrl('/a/u/ada');
    }
    try {
      await vi.waitFor(()=>expectAvatar('profile-skeleton user-display.avatar'));
      status.set('away');
      await vi.waitFor(()=>expectAvatar('profile-skeleton user-display.avatar'));
      expect(getUserProfile).not.toHaveBeenCalled();
    } finally {resolve(peer);}
    await vi.waitFor(()=>expectAvatar('.profile-avatar'));
    expect(loadMediaAssetByID).not.toHaveBeenCalled();
  });

  it('keeps both pages of my posts through DMs, notifications and feed', async () => {
    fixture.destroy();
    vi.mocked(router.navigate).mockRestore();
    const tabs = ['a/dm', 'notifications', 'my-feed'];
    router.resetConfig([...tabs.map(path => ({path, component: Tab})), ...router.config]);
    const user = {userID:USER_ID, username:'ada', displayName:'Ada', creationTimestamp:1700000000,
      profilePicture:{backgroundColor:'#9333ea'}} as User;
    currentUser.set(user);
    getUserByID.mockReturnValue(user);
    const list = vi.mocked(TestBed.inject(PostService).list);
    list.mockImplementation(async (_, request) => ({
      pinnedItems: [], cursor: request?.cursor ? null : 'page-two',
      items: Array.from({length:24}, (_, i) => ({
        userID:USER_ID, postID:'post-'+(i+(request?.cursor ? 24 : 0)), media:[], pinned:false,
      })),
    } as never));
    const harness = await RouterTestingHarness.create('/a/u/ada');
    const profile = harness.routeDebugElement!.componentInstance as UserProfileComponent;
    const root = harness.routeNativeElement!;
    await vi.waitFor(() => expect(root.querySelector('.post-tile')).toBeTruthy());
    await profile.profilePosts()!.loadMore();
    await vi.waitFor(() => expect(root.querySelectorAll('.post-tile')).toHaveLength(48));
    const tile = root.querySelectorAll('.post-tile')[32];
    list.mockClear();
    for (const tab of tabs) {
      await harness.navigateByUrl('/'+tab);
      await harness.navigateByUrl('/profile');
      await vi.waitFor(() => expect(router.url).toBe('/a/u/ada'));
      expect(harness.routeNativeElement!.querySelectorAll('.post-tile')[32]).toBe(tile);
      expect(list).not.toHaveBeenCalled();
    }
  });

  it('keeps one post grid from loading through the first visible tiles', async () => {
    let showProfile!: () => void, showPosts!: () => void;
    const profile = new Promise<void>(resolve => {showProfile = resolve;});
    const posts = new Promise<void>(resolve => {showPosts = resolve;});
    getUserProfile.mockReturnValue(profile);
    getUserByID.mockReturnValue({userID:USER_ID, username:'ada', displayName:'Ada'});
    const list = vi.mocked(TestBed.inject(PostService).list);
    vi.mocked(TestBed.inject(PostService).countVisible).mockResolvedValue(9);
    list.mockImplementation(async (_userID, request) => {
      await posts;
      if (request?.cursor) return {pinnedItems:[], items:[], cursor:null};
      return {pinnedItems:[], items:[{postID:'first', media:[], pinned:false}], cursor:'first-page'} as never;
    });
    const root: HTMLElement = fixture.nativeElement;
    try {
      await vi.waitFor(() => expect(root.querySelector('profile-skeleton')).toBeTruthy());
      const earlyGrid = root.querySelector('profile-skeleton .posts');
      showProfile();
      await vi.waitFor(() => expect(root.querySelector('.post-grid--loading')).toBeTruthy());
      const grid = root.querySelector('.post-grid')!;
      await vi.waitFor(() => expect(root.querySelector('.profile-tabs-list .tab-count')?.textContent).toBe('9'));
      const placeholder = grid.querySelector('app-skeleton')!;
      const width = placeholder.getBoundingClientRect().width;
      const radius = getComputedStyle(placeholder).borderRadius;
      showPosts();
      await vi.waitFor(() => expect(root.querySelector('.post-tile')).toBeTruthy());
      const tile = root.querySelector('.post-tile')!;
      expect(root.querySelector('.profile-tabs-list .tab-count')?.textContent).toBe('9');
      expect.soft(earlyGrid).toBeNull();
      expect.soft(root.querySelector('.post-grid')).toBe(grid);
      expect.soft(radius).toBe(getComputedStyle(tile).borderRadius);
      expect(tile.getBoundingClientRect().width).toBeCloseTo(width, 0);
    } finally {
      showProfile();
      showPosts();
    }
  });

  it('opens a profile link from the header with a left-hand spinner and no duplicate submissions', async () => {
    await fixture.whenStable();
    const template = TestBed.inject(HeaderContent).search()!;
    const view = template.createEmbeddedView({}); view.detectChanges();
    const form = (view.rootNodes.find(node => node instanceof HTMLElement) as HTMLElement).querySelector('form')!;
    document.body.append(form);
    try {
      const input = form.querySelector('input')!;
      const link = 'https://pulchra.mors/a/u/ada';
      let finish!: (value: boolean) => void;
      const navigate = vi.spyOn(router,'navigateByUrl').mockImplementationOnce(() => new Promise(resolve => {finish=resolve;}));
      input.value = link; input.dispatchEvent(new Event('input'));
      form.dispatchEvent(new Event('submit',{cancelable:true}));
      view.detectChanges();
      expect(input.disabled).toBe(true);
      expect(form.querySelector('hlm-spinner')).not.toBeNull();
      expect(form.querySelector('hlm-spinner')!.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      form.dispatchEvent(new Event('submit',{cancelable:true}));
      expect(navigate).toHaveBeenCalledExactlyOnceWith('/a/u/ada');
      finish(true);
      await fixture.whenStable(); view.detectChanges();
      expect(navigate).toHaveBeenCalledWith('/a/u/ada');
      expect(input.disabled).toBe(false);
      expect(input.value).toBe('');
    } finally { view.destroy(); form.remove(); }
  });

  it('uses discovery search on profiles and opens full public results in the community hub', async () => {
    await fixture.whenStable();
    const view = TestBed.inject(HeaderContent).search()!.createEmbeddedView({});
    try {
      view.detectChanges();
      const search = view.rootNodes.find(node => node instanceof HTMLElement) as HTMLElement;
      expect(search.localName).toBe('app-discovery-search');
      const input = search.querySelector('input')!;
      input.value = 'garden';
      input.dispatchEvent(new Event('input'));
      search.querySelector('form')!.dispatchEvent(new Event('submit', {cancelable:true}));
      expect(router.navigate).toHaveBeenCalledWith(['/community-hub'], {queryParams: {q: 'garden'}});
    } finally { view.destroy(); }
  });

  it('copies a fresh profile discovery link from the host', async () => {
    const link = 'https://pulchra.mors/a/u/ada';
    const get = vi.mocked(TestBed.inject(ApiService).get);
    get.mockResolvedValue({link});
    const writeText = vi.fn().mockResolvedValue(undefined);
    const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}});
    try {
      await fixture.whenStable();
      fixture.detectChanges();
      const buttons = Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
        .filter(element => element.getAttribute('aria-label') === 'Copy profile link');
      expect(buttons).toHaveLength(1);
      for (const button of buttons) {
        expect(button.querySelector('ng-icon')?.getAttribute('name')).toBe('lucideLink');
        expect(button.textContent?.trim()).toBe('');
        writeText.mockClear();
        button.click();
        await fixture.whenStable();
        expect(get).toHaveBeenCalledWith('/users/me/link');
        expect(writeText).toHaveBeenCalledExactlyOnceWith(link);
      }
    } finally {
      if (previous) Object.defineProperty(navigator, 'clipboard', previous);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('computes the user from the route user ID', async () => {
    const user = { userID: USER_ID, username: 'ada', creationTimestamp: 0 } as User;
    getUserByID.mockReturnValue(user);
    await fixture.whenStable();

    expect(fixture.componentInstance.user()).toBe(user);
    expect(getUserByID).toHaveBeenCalledWith(USER_ID);
    expect(fixture.nativeElement.querySelector('.profile-joined').textContent).toContain(
      'Joined January 1970',
    );
  });

  it('shows another user’s registration month even when only the mini profile has the date', async () => {
    currentUser.set({userID: FOLLOWER_ID, username: 'bob'} as User);
    getUserByID.mockReturnValue({userID: USER_ID, username: 'ada', creationTimestamp: null});
    const member: CommunityRealtimeProfile = {
      identity_id: 'c'.repeat(64), account_profile_id: USER_ID, username: 'ada',
      presence: 'offline', departed: false, typing_channel_ids: [], joined_at_ms: 1760000000000,
    };
    communityRealtime.set([member]);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.profile-joined')).toBeNull();
    userCreationTimestampToDisplay.mockReturnValue('November 2023');
    communityRealtime.set([{...member, registered_at_ms: 1700000000123}]);
    await fixture.whenStable();
    expect(userCreationTimestampToDisplay).toHaveBeenCalledWith(1700000000, {month: 'long', year: 'numeric'});
    expect(fixture.nativeElement.querySelector('.profile-joined').textContent).toContain('Joined November 2023');
    communityRealtime.set([{...member, registered_at_ms: 1700000000123, departed: true}]);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.profile-joined')).toBeNull();
  });

  it('renders all profile statistics with ghost hover styling instead of link underlines', async () => {
    await fixture.whenStable();
    const buttons = fixture.nativeElement.querySelectorAll('.profile-stats button') as NodeListOf<HTMLButtonElement>;
    expect(buttons.length).toBe(3);
    for (const button of buttons) {
      expect(button.classList.contains('hover:bg-muted')).toBe(true);
      expect(button.classList.contains('hover:underline')).toBe(false);
    }
  });

  it('opens a lifetime contribution breakdown and displays its sum', async () => {
    await fixture.whenStable();
    const button = fixture.nativeElement.querySelector('[aria-label="View contributions"]') as HTMLButtonElement;
    expect(button.textContent).toContain('17');
    button.click();
    await fixture.whenStable();
    const breakdown = document.querySelector('[aria-label="Contribution breakdown"]') as HTMLElement;
    expect(breakdown.textContent).toContain('Messages10');
    expect(breakdown.textContent).toContain('Reactions5');
    expect(breakdown.textContent).toContain('Posts2');
    expect(breakdown.textContent).not.toContain('Emojis added');
    expect(breakdown.textContent).toContain('Total contributions17');
    expect(document.body.textContent).not.toContain('Contributions include private conversations.');
    expect(document.body.textContent).not.toContain('Activity in anonymous channels is excluded.');
  });

  it('navigates every ghost stat row to current communities, Other and the total, then returns', async () => {
    await fixture.whenStable();
    (fixture.nativeElement.querySelector('[aria-label="View contributions"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    for (const category of fixture.componentInstance.contributionCategories) {
      const button = document.querySelector<HTMLButtonElement>(`[data-contribution-category="${category.id}"]`)!;
      expect(button.classList.contains('hover:bg-muted')).toBe(true);
      button.click();
      await fixture.whenStable();
      const detail = document.querySelector('[aria-label="Community contribution breakdown"]')!;
      const rows = [...detail.querySelectorAll('div')];
      expect(rows.map(row => row.querySelector('dt > span:last-child')?.textContent ?? row.querySelector('dt')?.textContent)).toEqual(['Sharps', 'Other', expect.stringContaining('Total')]);
      const numbers = rows.map(row => Number(row.querySelector('dd')?.textContent));
      expect(numbers[0] + numbers[1]).toBe(numbers[2]);
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Back to contributions');
      (document.querySelector('[aria-label="Back to contributions"]') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(document.activeElement?.getAttribute('data-contribution-category')).toBe(category.id);
    }
    expect(getContributionBreakdown).toHaveBeenCalledTimes(1);
  });

  it('does not display private community details after an account switch during a breakdown read', async () => {
    let finish!: (value: unknown) => void;
    getContributionBreakdown.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    await fixture.whenStable();
    fixture.componentInstance.contributionDialogState.set('open');
    await fixture.whenStable();
    fixture.componentInstance.openContributionCategory('messages');
    currentUser.set({userID:FOLLOWER_ID} as User);
    sessionToken.set('account:viewer');
    await fixture.whenStable();
    finish({communities:[{communityId:'community_' + 'b'.repeat(32),name:'Secret community',counts:{messages:99}}], other:{},total:{}});
    await fixture.whenStable();
    expect(document.body.textContent).not.toContain('Secret community');
    expect(fixture.componentInstance.contributionBreakdown()).toBeUndefined();
  });

  it('uses cached community avatars in the breakdown and falls back to initials on image failure', async () => {
    await fixture.whenStable();
    fixture.componentInstance.contributionDialogState.set('open');
    await fixture.whenStable();
    fixture.componentInstance.openContributionCategory('messages');
    await fixture.whenStable();
    const detail = document.querySelector('[aria-label="Community contribution breakdown"]')!;
    const img = detail.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('data:image/png;base64,aWNvbg==');
    expect(img.parentElement?.classList.contains('bg-muted')).toBe(false);
    img.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(detail.querySelector('img')).toBeNull();
    expect(detail.querySelector('[aria-hidden="true"]')?.textContent?.trim()).toBe('S');
  });

  it('replaces owner-only totals when the account changes and ignores a stale response', async () => {
    await fixture.whenStable();
    let resolve!: (value: unknown) => void;
    getContributionSummary.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    fixture.componentInstance.retryContributions();
    fixture.detectChanges();
    await fixture.whenStable();
    currentUser.set({userID:FOLLOWER_ID} as User);
    sessionToken.set('account:viewer');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.componentInstance.contributionSummary()?.total).toBe(6);
    resolve({messages:999,reactions:999,posts:999,total:2997,visibility:'all'});
    await fixture.whenStable();
    expect(fixture.componentInstance.contributionSummary()?.total).toBe(6);
    expect(fixture.componentInstance.contributionSummary()?.visibility).toBe('public');
  });

  it('reloads the same public profile when the native account session resumes', async () => {
    await fixture.whenStable();
    const loads = getUserProfile.mock.calls.length;
    authenticated.set(false);
    sessionToken.set('account:2');
    await fixture.whenStable();
    expect(getUserProfile).toHaveBeenCalledTimes(loads);
    expect(fixture.componentInstance.profileLoading()).toBe(false);
    authenticated.set(true);
    sessionToken.set('account:3');
    await fixture.whenStable();
    expect(getUserProfile).toHaveBeenCalledTimes(loads + 1);
    expect(fixture.componentInstance.profilePrivate()).toBe(false);
    expect(fixture.componentInstance.profileLoading()).toBe(false);
  });

  it('retains the post editor and draft while focus lock conceals the profile', async () => {
    await fixture.whenStable();
    const posts = fixture.componentInstance.profilePosts()!;
    posts.openComposer();
    posts.onDescriptionInput('Keep this draft');
    posts.setAudience('followers');
    authenticated.set(false);
    await fixture.whenStable();
    expect(fixture.componentInstance.profilePosts()).toBe(posts);
    authenticated.set(true);
    await fixture.whenStable();
    expect(fixture.componentInstance.profilePosts()).toBe(posts);
    expect(posts.composerOpen()).toBe(true);
    expect(posts.composerModel()).toEqual({description:'Keep this draft',audience:'followers'});
  });

  it('does not restart profile access or destroy the composer when cached appearance changes', async () => {
    const profile = signal({userID: USER_ID, username: 'ada', displayName: 'Ada', creationTimestamp: 0} as User);
    getUserByID.mockImplementation(() => profile());
    getUserProfile.mockImplementation(() => Promise.resolve(profile()));
    await fixture.whenStable();
    const posts = fixture.componentInstance.profilePosts();
    expect(posts).toBeDefined();
    posts!.openComposer();
    const calls = getUserProfile.mock.calls.length;
    profile.update(value => ({...value, displayName: 'Updated Ada'} as User));
    await fixture.whenStable();
    expect(getUserProfile).toHaveBeenCalledTimes(calls);
    expect(fixture.componentInstance.profilePosts()).toBe(posts);
    expect(posts!.composerOpen()).toBe(true);
  });

  it('keeps the public identity visible while checking access without showing profile details', async () => {
    currentUser.set({userID: FOLLOWER_ID} as User);
    getUserByID.mockReturnValue({userID: USER_ID, username: 'ada', displayName: 'Ada Lovelace', description: 'Profile details'});
    let allow!: () => void;
    vi.mocked(TestBed.inject(BlockService).getBlockStatus).mockImplementation(() => new Promise(resolve => {
      allow = () => resolve({userID: USER_ID as User['userID'], isBlockedByMe: false, interactionBlocked: false});
    }));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.querySelector('profile-skeleton')?.textContent).toContain('Ada Lovelace');
    });
    expect(root.textContent).not.toContain('Profile details');
    expect(root.querySelector('profile-skeleton user-display.avatar')).toBeTruthy();
    allow();
    await fixture.whenStable();
    expect(root.querySelector('.profile-header')?.textContent).toContain('Ada Lovelace');
  });

  it('uses the profile display name in the document title', async () => {
    getUserByID.mockReturnValue({
      userID: USER_ID,
      username: 'ada',
      displayName: 'Ada Lovelace',
      creationTimestamp: 0,
    } as User);

    await fixture.whenStable();

    expect(TestBed.inject(Title).getTitle()).toBe('Ada Lovelace - Pulchra');
  });

  it('shows a missing user without retrying and clears the page on navigation', async () => {
    vi.mocked(TestBed.inject(UserService).resolveProfileUsername)
      .mockImplementation(async name => name === 'nouser' ? undefined : USER_ID);
    queryParams.next(convertToParamMap({tab: 'posts'}));
    routeParams.next(convertToParamMap({userID: 'nouser'}));
    const page: HTMLElement = fixture.nativeElement;
    await vi.waitFor(() => expect(page.querySelector('h1')?.textContent, page.innerHTML.slice(0, 1200)).toBe('User not found'));
    expect(page.textContent).toContain('@nouser');
    expect(page.querySelector('.missing-user > ng-icon[name="lucideUserQuestionMark"] svg')).toBeTruthy();
    expect(page.textContent).not.toContain('Try again');
    expect(page.querySelector('a[href="/community-hub"]')).toBeTruthy();
    expect(TestBed.inject(Title).getTitle()).toBe('User not found - Pulchra');

    routeParams.next(convertToParamMap({userID: 'ada'}));
    await vi.waitFor(() => expect(page.querySelector('.profile-header')).toBeTruthy());
    expect(page.textContent).not.toContain('User not found');
  });

  it('shows user not found when the profile disappears during loading', async () => {
    await fixture.whenStable();
    getUserProfile.mockRejectedValueOnce(new ApiError('Missing', 404, 'not_found', '', null));
    currentUser.set({userID: FOLLOWER_ID} as User);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('User not found');
    expect(fixture.nativeElement.querySelector('[aria-label="Retry profile"]')).toBeNull();
  });

  it('shows connection failures as unavailable and lets the user retry', async () => {
    await fixture.whenStable();
    getUserProfile.mockRejectedValueOnce(new ApiError('Unavailable', 503, 'unavailable', '', null));
    currentUser.set({userID: FOLLOWER_ID} as User);
    await fixture.whenStable();
    expect(fixture.componentInstance.profilePrivate()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Profile unavailable');
    (fixture.nativeElement.querySelector('[aria-label="Retry profile"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(fixture.componentInstance.profileUnavailable()).toBe(false);
    expect(fixture.nativeElement.querySelector('.profile-header')).toBeTruthy();
  });

  it('keeps explicit access denials private', async () => {
    await fixture.whenStable();
    getUserProfile.mockRejectedValueOnce(new ApiError('Denied', 403, 'forbidden', '', null));
    currentUser.set({userID: FOLLOWER_ID} as User);
    await fixture.whenStable();
    expect(fixture.componentInstance.profilePrivate()).toBe(true);
    expect(fixture.nativeElement.querySelector('[aria-label="Retry profile"]')).toBeNull();
  });

  it('keeps People rows in place and reuses empty request pages across tabs and reopens', async () => {
    const profile = fixture.componentInstance;
    const requests = vi.mocked(TestBed.inject(FollowService).listRequests);
    let finish!: () => void;
    requests.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({items: [], cursor: null});
    }));
    profile.openFollowList('followers');
    await fixture.whenStable();
    const dialog = document.querySelector<HTMLElement>('.follow-dialog-content')!;
    const row = dialog.querySelector<HTMLElement>('.remove-follower-button')!.closest('.follow-list-row')!;
    const rowTop = () => row.getBoundingClientRect().top - dialog.getBoundingClientRect().top;
    const before = rowTop();
    expect(profile.requests().loading).toBe(true);
    expect(dialog.querySelector('[aria-label="Pending requests"], hlm-spinner')).toBeNull();
    finish();
    await fixture.whenStable();
    expect(profile.requests().loaded).toBe(true);
    expect(rowTop()).toBeCloseTo(before, 0);
    profile.setActiveFollowTab('following');
    await fixture.whenStable();
    profile.setActiveFollowTab('followers');
    await fixture.whenStable();
    profile.onFollowDialogStateChanged('closed');
    await fixture.whenStable();
    profile.openFollowList('followers');
    await fixture.whenStable();
    expect(requests.mock.calls.map(call => call[1])).toEqual(['followers', 'following']);
    expect(listFollowers).toHaveBeenCalledTimes(1);
    sessionToken.set('account:2');
    await fixture.whenStable();
    expect(requests).toHaveBeenCalledTimes(3);
  });

  it('keeps pending requests private and separate from the counts in People', async () => {
    const follows = TestBed.inject(FollowService);
    const api = TestBed.inject(ApiService);
    actualFollows = TestBed.runInInjectionContext(() => new FollowService());
    vi.mocked(follows.listRequests).mockImplementation(actualFollows.listRequests.bind(actualFollows));
    vi.mocked(follows.resolveRequest).mockImplementation(actualFollows.resolveRequest.bind(actualFollows));
    const request = {userID: NEW_FOLLOWER_ID};
    const sent = [request], received = [request, {userID:FOLLOWING_ID}];
    vi.mocked(api.get).mockImplementation(async path => ({
      items: path === `/users/${USER_ID}/sentRequests` ? [...sent]
        : path === `/users/${USER_ID}/requests` ? [...received] : [],
      cursor: null,
    }));
    vi.mocked(api.delete).mockImplementation(async () => { sent.shift(); return {}; });
    vi.mocked(api.post).mockImplementation(async () => { received.shift(); return {}; });
    await fixture.whenStable();
    const profile = fixture.componentInstance;
    profile.openFollowList('following');
    await fixture.whenStable();
    const pending = () => document.querySelector<HTMLElement>('.follow-dialog-content section[aria-label="Pending requests"]');
    await vi.waitFor(() => expect(pending()?.textContent).toContain('Cancel request'));
    expect(profile.followSummary()?.followingCount).toBe(4);
    pending()!.querySelector('button')!.click();
    await fixture.whenStable();
    expect(api.delete).toHaveBeenCalledWith(`/users/me/follow-requests/${NEW_FOLLOWER_ID}`);
    await vi.waitFor(() => expect(pending()).toBeNull());
    profile.setActiveFollowTab('followers');
    await fixture.whenStable();
    expect(profile.followSummary()?.followerCount).toBe(12);
    for (const action of ['Approve','Reject']) {
      await vi.waitFor(() => expect(pending()?.textContent).toContain(action));
      const button = Array.from(pending()!.querySelectorAll('button')).find(el => el.textContent.trim() === action);
      button!.click();
      await fixture.whenStable();
      const target = action === 'Approve' ? NEW_FOLLOWER_ID : FOLLOWING_ID;
      expect(api.post).toHaveBeenCalledWith(`/users/me/follow-requests/${target}`, {approve: action === 'Approve'});
    }
    await vi.waitFor(() => expect(pending()).toBeNull());
    vi.mocked(follows.listRequests).mockClear();
    currentUser.set({userID: FOLLOWER_ID} as User);
    await fixture.whenStable();
    expect(pending()).toBeNull();
    expect(follows.listRequests).not.toHaveBeenCalled();
  });

  it('reloads an open follower list and its user labels after the native account session changes', async () => {
    await fixture.whenStable();
    fixture.componentInstance.openFollowList('followers');
    await fixture.whenStable();
    const previousLoads = listFollowers.mock.calls.length;
    expect(previousLoads).toBeGreaterThan(0);
    loadUserSummaries.mockClear();
    sessionToken.set('account:2');
    await fixture.whenStable();
    expect(listFollowers.mock.calls.length).toBeGreaterThan(previousLoads);
    expect(loadUserSummaries).toHaveBeenCalledWith([FOLLOWER_ID]);
  });

  it('refreshes an open People list and invalidates its other tab after an account update', async () => {
    const channelID = '00000000-0000-4000-8000-000000000030';
    profileChatChannels.set([{channelID, kind: 'profile_chat', profileUserID: USER_ID} as Channel]);
    await fixture.whenStable();
    fixture.componentInstance.openFollowList('following');
    await fixture.whenStable();
    fixture.componentInstance.setActiveFollowTab('followers');
    await fixture.whenStable();
    expect(fixture.componentInstance.followList('followers').items).toHaveLength(1);
    listFollowers.mockResolvedValue({items: [], cursor: null});
    listFollowing.mockResolvedValue({items: [], cursor: null});
    accountChanges.next({type: 'profile.account.changed', channelID, payload: {}, occurredAt: 1});
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(fixture.componentInstance.followList('followers').loaded).toBe(true);
      expect(fixture.componentInstance.followList('followers').items).toEqual([]);
    });
    fixture.componentInstance.setActiveFollowTab('following');
    await fixture.whenStable();
    expect(fixture.componentInstance.followList('following').items).toEqual([]);
  });

  it('does not restore a removed person from a page requested before reconciliation', async () => {
    const channelID = '00000000-0000-4000-8000-000000000030';
    profileChatChannels.set([{channelID, kind: 'profile_chat', profileUserID: USER_ID} as Channel]);
    await fixture.whenStable();
    let completeOldPage!: (page: {items: {userID: string; followedAt: number}[]; cursor: null}) => void;
    listFollowers.mockImplementationOnce(() => new Promise(resolve => { completeOldPage = resolve; }));
    fixture.componentInstance.openFollowList('followers');
    await fixture.whenStable();
    expect(fixture.componentInstance.followList('followers').loading).toBe(true);
    listFollowers.mockResolvedValue({items: [], cursor: null});
    accountChanges.next({type: 'profile.account.changed', channelID, payload: {}, occurredAt: 1});
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(fixture.componentInstance.followList('followers').loaded).toBe(true);
    });
    completeOldPage({items: [{userID: FOLLOWER_ID, followedAt: 1}], cursor: null});
    await fixture.whenStable();
    expect(fixture.componentInstance.followList('followers').items).toEqual([]);
  });

  it('allows an owner to enter reorder mode before capabilities finish loading', async () => {
    await fixture.whenStable();
    expect(fixture.componentInstance.canReorderPosts()).toBe(true);

    currentUser.set({ userID: FOLLOWER_ID } as User);

    expect(fixture.componentInstance.canReorderPosts()).toBe(false);
  });

  it('returns undefined for an invalid route user ID', async () => {
    routeParams.next(convertToParamMap({ userID: 'invalid' }));
    await fixture.whenStable();

    expect(fixture.componentInstance.user()).toBeUndefined();
    expect(getUserByID).not.toHaveBeenCalled();
  });

  it('renders the full-page profile summary without an unimplemented level badge', async () => {
    await fixture.whenStable();

    const header = fixture.nativeElement.querySelector('.profile-header') as HTMLElement;
    const stats = fixture.nativeElement.querySelector('.profile-stats') as HTMLElement;
    const profileAvatar = fixture.nativeElement.querySelector(
      'user-display.profile-avatar',
    ) as HTMLElement;

    expect(header).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.profile-banner')).toBeNull();
    expect(profileAvatar).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.avatar-shell')).toBeNull();
    expect(fixture.nativeElement.querySelector('.name-row .username')).toBeNull();
    expect(stats.textContent).toContain('Following');
    expect(stats.textContent).toContain('Followers');
    expect(stats.textContent).toContain('Contributions');
    expect(fixture.nativeElement.querySelector('.level-badge')).toBeNull();
    expect(
      fixture.nativeElement.querySelector('[aria-label="Send a direct message"]'),
    ).toBeNull();
    expect(
      fixture.nativeElement.querySelector('[aria-label="Edit profile and appearance"]'),
    ).toBeTruthy();
    expect(
      fixture.nativeElement.querySelector('[aria-label="Create a post or story"]'),
    ).toBeTruthy();
    expect(
      fixture.nativeElement.querySelector('[aria-label="Block user"]'),
    ).toBeNull();
    expect(fixture.nativeElement.querySelector('.level-card')).toBeNull();
  });

  it('shows account presence and respects profile visibility', async () => {
    const accountID = 'b'.repeat(64);
    const profile = signal({userID: accountID, username: 'user-b', presenceVisible: true} as User);
    getUserByID.mockImplementation(() => profile());
    routeParams.next(convertToParamMap({userID: accountID}));
    const statusFromAccount = signal<'online' | 'away' | 'busy' | 'offline' | 'unknown'>('online');
    vi.spyOn(TestBed.inject(AccountPresenceService), 'status').mockImplementation(id =>
      id === accountID ? statusFromAccount() : 'unknown');
    await fixture.whenStable();
    const status = () => fixture.nativeElement.querySelector('.profile-avatar .status-indicator') as HTMLElement | null;
    expect(status()?.getAttribute('data-status')).toBe('online');

    for (const presence of ['away', 'busy', 'offline', 'online'] as const) {
      statusFromAccount.set(presence);
      await fixture.whenStable();
      expect(status()?.getAttribute('data-status')).toBe(presence);
    }

    profile.update(user => ({...user, presenceVisible: false}));
    await fixture.whenStable();
    expect(status()).toBeNull();
    profile.update(user => ({...user, presenceVisible: true}));
    statusFromAccount.set('unknown');
    await fixture.whenStable();
    expect(status()?.getAttribute('data-status')).toBe('unknown');
  });

  it.runIf(typeof ResizeObserver !== 'undefined')('opens both editors from the profile create menu', async () => {
    const {userEvent} = await import('vitest/browser');
    await fixture.whenStable();
    const trigger = fixture.nativeElement.querySelector('[aria-label="Create a post or story"]');
    const menu = () => document.querySelector<HTMLElement>('.cdk-overlay-container [aria-label="Create"]');
    for (const [index, editor] of ['.post-composer-dialog', 'app-story-picker input[type=file]'].entries()) {
      await userEvent.click(trigger);
      await vi.waitFor(() => expect(menu()).toBeTruthy());
      const options = Array.from(menu()!.querySelectorAll('button'));
      expect(options.map(button => button.textContent?.trim())).toEqual(['New post', 'New story']);
      expect(getComputedStyle(menu()!).backgroundColor).toBe('rgb(23, 23, 23)');
      await userEvent.click(options[index]);
      await vi.waitFor(() => expect(document.querySelector(editor)).toBeTruthy());
      expect(menu()).toBeNull();
      await userEvent.keyboard('{Escape}');
      await vi.waitFor(() => expect(document.querySelector(editor)).toBeNull());
    }
  });

  it('shows edit only on your profile and direct messaging only on other profiles', async () => {
    await fixture.whenStable();

    expect(
      fixture.nativeElement.querySelector('[aria-label="Edit profile and appearance"]'),
    ).toBeTruthy();
    expect(
      fixture.nativeElement.querySelector('[aria-label="Create a post or story"]'),
    ).toBeTruthy();
    expect(
      fixture.nativeElement.querySelector('[aria-label="Send a direct message"]'),
    ).toBeNull();
    expect(
      fixture.nativeElement.querySelector('[aria-label="Block user"]'),
    ).toBeNull();

    currentUser.set({
      userID: '00000000-0000-7000-8000-000000000002',
    } as User);
    await fixture.whenStable();

    expect(
      fixture.nativeElement.querySelector('[aria-label="Edit profile and appearance"]'),
    ).toBeNull();
    expect(
      fixture.nativeElement.querySelector('[aria-label="Create a post or story"]'),
    ).toBeNull();
    expect(
      fixture.nativeElement.querySelector('[aria-label="Send a direct message"]'),
    ).toBeTruthy();
    expect(
      fixture.nativeElement.querySelector('[aria-label="Block user"]'),
    ).toBeTruthy();
    expect(
      fixture.nativeElement
        .querySelector('.profile-actions')
        .classList.contains('profile-actions--own-profile'),
    ).toBe(false);
  });

  it('refreshes my full profile Following count on entry and after a local follow', async () => {
    authenticated.set(false);
    const api = TestBed.inject(ApiService);
    let following = 0;
    vi.mocked(api.get).mockImplementation(async () => ({follow: {
      userID: USER_ID, isFollowing: false, followerCount: 0, followingCount: following,
    }}));
    vi.mocked(api.post).mockImplementation(async () => {
      following++;
      return {follow: {userID: FOLLOWING_ID, isFollowing: true, followerCount: 1, followingCount: 0}};
    });
    const follows = TestBed.runInInjectionContext(() => new FollowService());
    actualFollows = follows;
    getFollowSummary.mockImplementation(follows.getFollowSummary.bind(follows));
    await follows.getFollowSummary(USER_ID);
    following = 1;
    authenticated.set(true);
    await fixture.whenStable();
    const count = () => fixture.nativeElement.querySelector('[aria-label="View following"] .stat-value')?.textContent;
    await vi.waitFor(() => expect(count()).toBe('1'));
    await follows.followUser(FOLLOWING_ID);
    await fixture.whenStable();
    await vi.waitFor(() => expect(count()).toBe('2'));
  });

  it('loads real counts and toggles a follow on another user profile', async () => {
    currentUser.set({
      userID: '00000000-0000-7000-8000-000000000002',
    } as User);
    await fixture.whenStable();
    await fixture.whenStable();
    await fixture.whenStable();

    const stats = fixture.nativeElement.querySelector('.profile-stats') as HTMLElement;
    const followButton = Array.from<HTMLButtonElement>(
      fixture.nativeElement.querySelectorAll('.profile-actions button'),
    ).find((button) => button.textContent?.trim() === 'Follow') as HTMLButtonElement;

    expect(stats.textContent).toContain('12');
    expect(stats.textContent).toContain('4');
    expect(getFollowSummary).toHaveBeenCalledWith(USER_ID);

    followButton.click();
    await fixture.whenStable();
    await fixture.whenStable();

    expect(followUser).toHaveBeenCalledWith(USER_ID);
    expect(fixture.nativeElement.querySelector('.profile-stats').textContent).toContain('13');
    expect(
      Array.from<HTMLButtonElement>(
        fixture.nativeElement.querySelectorAll('.profile-actions button'),
      ).some(
        (button) => button.textContent?.trim() === 'Following',
      ),
    ).toBe(true);
  });

  it('opens either people list and lets the user switch lists in the same dialog', async () => {
    await fixture.whenStable();
    await fixture.whenStable();
    await fixture.whenStable();

    const followingStat = fixture.nativeElement.querySelector(
      '[aria-label="View following"]',
    ) as HTMLButtonElement;
    followingStat.click();
    await fixture.whenStable();
    await fixture.whenStable();
    await fixture.whenStable();

    expect(fixture.componentInstance.followDialogState()).toBe('open');
    expect(fixture.componentInstance.activeFollowTab()).toBe('following');
    expect(listFollowing).toHaveBeenCalledWith(USER_ID, {
      limit: 25,
      cursor: undefined,
    });
    expect(fixture.componentInstance.followList('following').items).toEqual([
      { userID: FOLLOWING_ID, followedAt: 1_700_000_100 },
    ]);

    fixture.componentInstance.setActiveFollowTab('followers');
    await fixture.whenStable();

    expect(fixture.componentInstance.activeFollowTab()).toBe('followers');
    expect(listFollowers).toHaveBeenCalledWith(USER_ID, {
      limit: 25,
      cursor: undefined,
    });
    expect(loadUserSummaries).toHaveBeenCalledWith([FOLLOWING_ID]);
    expect(loadUserSummaries).toHaveBeenCalledWith([FOLLOWER_ID]);
  });

  it('unfollows from my Following tab and refreshes my count without closing People', async () => {
    authenticated.set(false);
    const api = TestBed.inject(ApiService);
    let following = 1;
    vi.mocked(api.get).mockImplementation(async () => ({follow: {
      userID: USER_ID, isFollowing: false, followerCount: 12, followingCount: following,
    }}));
    vi.mocked(api.delete).mockImplementation(async () => {
      following = 0;
      return {follow: {userID: FOLLOWING_ID, isFollowing: false, followerCount: 0, followingCount: 9}};
    });
    listFollowing.mockImplementation(async () => ({items: following ? [{userID: FOLLOWING_ID}] : [], cursor: null}));
    actualFollows = TestBed.runInInjectionContext(() => new FollowService());
    getFollowSummary.mockImplementation(actualFollows.getFollowSummary.bind(actualFollows));
    unfollowUser.mockImplementation(actualFollows.unfollowUser.bind(actualFollows));
    authenticated.set(true);
    await fixture.whenStable();
    fixture.componentInstance.openFollowList('following');
    await fixture.whenStable();
    const dialog = document.querySelector<HTMLElement>('.follow-dialog-content')!;
    const button = dialog.querySelector<HTMLButtonElement>('.follow-list-row button.remove-follower-button')!;
    expect(button.textContent.trim()).toBe('Unfollow');
    button.click();
    await fixture.whenStable();
    expect(api.delete).toHaveBeenCalledWith(`/users/${FOLLOWING_ID}/follow`);
    expect(removeFollower).not.toHaveBeenCalled();
    expect(fixture.componentInstance.profileDetails().following).toBe(0);
    expect(fixture.componentInstance.followDialogState()).toBe('open');
    expect(dialog.textContent).toContain('Not following anyone yet');
  });

  it('hides Unfollow when viewing someone else?s Following tab', async () => {
    currentUser.set({userID: FOLLOWER_ID} as User);
    await fixture.whenStable();
    fixture.componentInstance.openFollowList('following');
    await fixture.whenStable();
    const row = document.querySelector('.follow-dialog-content .follow-list-row')!;
    expect(row.querySelector('.remove-follower-button')).toBeNull();
  });

  it('lets profile owners remove a follower and updates the list and count', async () => {
    fixture.componentInstance.openFollowList('followers');
    await fixture.whenStable();

    const dialog = document.body.querySelector('.follow-dialog-content') as HTMLElement;
    const removeButton = dialog.querySelector(
      `[aria-label="Remove follower ${FOLLOWER_ID}"]`,
    ) as HTMLButtonElement;
    expect(removeButton).toBeTruthy();

    removeButton.click();
    await fixture.whenStable();

    expect(removeFollower).toHaveBeenCalledWith(FOLLOWER_ID);
    expect(fixture.componentInstance.followList('followers').items).toEqual([]);
    expect(fixture.componentInstance.profileDetails().followers).toBe(11);
    expect(dialog.querySelector(`[aria-label="Remove follower ${FOLLOWER_ID}"]`)).toBeNull();
  });

  it('reconciles incoming follow and unfollow events on an open own profile', async () => {
    fixture.componentInstance.openFollowList('followers');
    await fixture.whenStable();

    followRelationshipChanges.next({
      type: 'followed',
      occurredAt: 1_700_000_200,
      followerUserID: NEW_FOLLOWER_ID,
      followedUserID: USER_ID,
      followedAt: 1_700_000_200,
      followedUserFollowerCount: 13,
      followerUserFollowingCount: 5,
    } as UserFollowRelationshipChange);
    await fixture.whenStable();

    expect(fixture.componentInstance.profileDetails().followers).toBe(13);
    expect(fixture.componentInstance.followList('followers').items).toContainEqual({
      userID: NEW_FOLLOWER_ID,
      followedAt: 1_700_000_200,
    });
    expect(loadUserSummaries).toHaveBeenCalledWith([NEW_FOLLOWER_ID]);

    followRelationshipChanges.next({
      type: 'unfollowed',
      occurredAt: 1_700_000_201,
      followerUserID: NEW_FOLLOWER_ID,
      followedUserID: USER_ID,
      followedUserFollowerCount: 12,
      followerUserFollowingCount: 4,
    } as UserFollowRelationshipChange);
    await fixture.whenStable();

    expect(fixture.componentInstance.profileDetails().followers).toBe(12);
    expect(
      fixture.componentInstance.followList('followers').items.some(
        (item) => item.userID === NEW_FOLLOWER_ID,
      ),
    ).toBe(false);
  });

  it('does not show remove-follower actions on another user profile', async () => {
    currentUser.set({ userID: FOLLOWER_ID } as User);
    fixture.componentInstance.openFollowList('followers');
    await fixture.whenStable();

    const dialog = document.body.querySelector('.follow-dialog-content') as HTMLElement;
    expect(dialog.querySelector('.remove-follower-button')).toBeNull();
  });

  it('keeps a visitor on Posts when a chat link targets a disabled or missing chat', async () => {
    currentUser.set({userID: FOLLOWER_ID} as User);
    profileChatChannels.set([{channelID: '00000000-0000-4000-8000-000000000030', kind: 'profile_chat', profileUserID: USER_ID} as Channel]);
    queryParams.next(convertToParamMap({tab: 'chat'}));
    await fixture.whenStable();
    expect(fixture.componentInstance.activeProfileTab()).toBe('posts');
    expect(fixture.nativeElement.querySelector('[hlmTabsTrigger="chat"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('.chat-tab-panel')).toBeNull();
  });

  it('restores the profile tab and open people list from query parameters', async () => {
    queryParams.next(convertToParamMap({ tab: 'chat', followTab: 'following' }));
    await fixture.whenStable();
    await fixture.whenStable();

    expect(fixture.componentInstance.activeProfileTab()).toBe('chat');
    expect(fixture.componentInstance.followDialogState()).toBe('open');
    expect(fixture.componentInstance.activeFollowTab()).toBe('following');
    expect(listFollowing).toHaveBeenCalledWith(USER_ID, {
      limit: 25,
      cursor: undefined,
    });
  });

  it('writes tab and people overlay changes to the URL', async () => {
    await fixture.whenStable();
    vi.mocked(router.navigate).mockClear();

    fixture.componentInstance.setActiveProfileTab('chat');
    fixture.componentInstance.openFollowList('followers');
    fixture.componentInstance.onFollowDialogStateChanged('closed');

    expect(router.navigate).toHaveBeenNthCalledWith(1, [], {
      relativeTo: TestBed.inject(ActivatedRoute),
      queryParams: { tab: 'chat' },
      queryParamsHandling: 'merge',
      replaceUrl: false,
    });
    expect(router.navigate).toHaveBeenNthCalledWith(2, [], {
      relativeTo: TestBed.inject(ActivatedRoute),
      queryParams: { followTab: 'followers' },
      queryParamsHandling: 'merge',
      replaceUrl: false,
    });
    expect(router.navigate).toHaveBeenNthCalledWith(3, [], {
      relativeTo: TestBed.inject(ActivatedRoute),
      queryParams: { followTab: null },
      queryParamsHandling: 'merge',
      replaceUrl: false,
    });
  });

  it('keeps the profile chat inactive until the chat tab is selected', async () => {
    const profileChat = {
      channelID: '00000000-0000-4000-8000-000000000030',
      kind: 'profile_chat',
      profileUserID: USER_ID,
    } as Channel;
    profileChatChannels.set([profileChat]);

    expect(fixture.componentInstance.activeProfileChat()).toBeUndefined();

    await fixture.whenStable();
    fixture.componentInstance.setActiveProfileTab('chat');
    expect(fixture.componentInstance.activeProfileChat()).toBe(profileChat);
  });

  it('shows an unread indicator on the profile chat tab', async () => {
    unreadCountForChannel.mockReturnValue(3);
    profileChatChannels.set([{
      channelID: '00000000-0000-4000-8000-000000000030',
      kind: 'profile_chat',
      profileUserID: USER_ID,
      latestMessageSequence: 3,
    } as Channel]);

    await fixture.whenStable();

    const chatTab = fixture.nativeElement.querySelector(
      '[aria-label="Chat, 3 unread messages"]',
    ) as HTMLElement;
    expect(chatTab).not.toBeNull();
    expect(chatTab.querySelector('.profile-chat-unread-dot')).not.toBeNull();
    expect(
      fixture.nativeElement.querySelector('[aria-label="Mark all profile chat messages as read"]'),
    ).not.toBeNull();
  });

  it('marks every profile chat message as read', async () => {
    const profileChat = {
      channelID: '00000000-0000-4000-8000-000000000030',
      kind: 'profile_chat',
      profileUserID: USER_ID,
      latestMessageSequence: 7,
    } as Channel;
    unreadCountForChannel.mockReturnValue(4);
    profileChatChannels.set([profileChat]);

    await fixture.whenStable();
    await fixture.componentInstance.markProfileChatRead();

    expect(markChannelReadInApi).toHaveBeenCalledWith(profileChat.channelID, 7);
    expect(fixture.componentInstance.markProfileChatReadPending()).toBe(false);
  });

  it('provides both close controls for desktop and mobile layouts', async () => {
    await fixture.whenStable();
    fixture.componentInstance.openFollowList('followers');
    await fixture.whenStable();

    const dialog = document.body.querySelector('.follow-dialog-content') as HTMLElement;
    expect(dialog).toBeTruthy();
    expect(dialog.querySelector('[aria-label="Back to profile"]')).toBeTruthy();
    expect(dialog.querySelector('[aria-label="Close people list"]')).toBeTruthy();
    expect(dialog.querySelectorAll('[data-slot="tabs-trigger"]')).toHaveLength(2);
  });

  it.runIf(typeof ResizeObserver !== 'undefined')('uses the profile theme while the wallpaper, posts and covers are loading', async () => {
    const user = {userID:USER_ID, username:'ada', displayName:'Ada', profileTheme:{
      accentColor:'#ee3355', secondaryAccentColor:'#44cc88', pageBackgroundMediaID:BACKGROUND_MEDIA_ID,
      pageBackgroundColor:'#123456', pageBackgroundPosition:'center center', pageBackgroundSize:'cover',
      pageBackgroundOverlay:'none', contentBackground:'linear-gradient(#111111, #222222)',
    }} as User;
    currentUser.set(user);
    getUserByID.mockReturnValue(user);
    let resolveName!: (id:string) => void, showPosts!: () => void;
    vi.mocked(TestBed.inject(UserService).resolveProfileUsername).mockReturnValue(new Promise(resolve => {resolveName = resolve;}));
    const posts = new Promise<void>(resolve => {showPosts = resolve;});
    vi.mocked(TestBed.inject(PostService).list).mockImplementation(async () => {
      await posts;
      return {pinnedItems:[], items:[{postID:'first', media:[{mediaID:BACKGROUND_MEDIA_ID}]}], cursor:null} as never;
    });
    const root: HTMLElement = fixture.nativeElement;
    const style = (selector:string) => getComputedStyle(root.querySelector(selector)!);
    try {
      await vi.waitFor(() => expect(root.querySelector('profile-skeleton .avatar')).toBeTruthy());
      expect.soft(fixture.componentInstance.profileTheme().accentColor).toBe('#ee3355');
      const header = style('profile-skeleton .avatar').backgroundColor;
      resolveName(USER_ID);
      await vi.waitFor(() => expect(root.querySelector('.post-grid-skeleton')).toBeTruthy());
      expect.soft(root.querySelector<HTMLElement>('.profile-page-background')?.style.backgroundColor).toBe('rgb(18, 52, 86)');
      expect.soft(style('.post-grid-skeleton').backgroundColor).toBe(header);
      expect.soft(style('.post-grid-skeleton').getPropertyValue('--skeleton-background')).toContain('#ee3355');
      showPosts();
      await vi.waitFor(() => expect(root.querySelector('.post-tile .loading-skeleton')).toBeTruthy());
      expect(style('.post-tile .loading-skeleton').backgroundColor).toBe(header);
      expect(style('.post-tile media-display').backgroundColor).toBe('rgba(0, 0, 0, 0)');
    } finally {
      resolveName(USER_ID);
      showPosts();
    }
  });

  it('does not use the signed-in account theme for another profile', async () => {
    currentUser.set({userID:FOLLOWER_ID, username:'bob', profileTheme:{accentColor:'#ee3355'}} as User);
    await fixture.whenStable();
    expect(fixture.componentInstance.profileTheme().accentColor).toBe('var(--foreground)');
    expect(fixture.nativeElement.querySelector('.profile-page--themed')).toBeNull();
  });

  it('uses a plain semantic theme when the profile has no saved theme', async () => {
    await fixture.whenStable();

    const page = fixture.nativeElement.querySelector('.profile-page') as HTMLElement;
    expect(page.style.getPropertyValue('--profile-accent')).toBe('var(--foreground)');
    expect(page.style.getPropertyValue('--primary')).toBe('');
    expect(page.style.getPropertyValue('--profile-secondary-accent')).toBe(
      'var(--muted-foreground)',
    );
    expect(page.classList.contains('profile-page--has-background')).toBe(false);
    expect(fixture.nativeElement.querySelector('.profile-page-background')).toBeNull();
    expect(fixture.nativeElement.querySelector('.profile-page-overlay')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.profile-content-backdrop')).toBeNull();
    expect(fixture.componentInstance.profileTheme()).toMatchObject({
      pageBackgroundOverlay: 'none',
      contentBackground: 'none',
    });
  });

  it.runIf(typeof ResizeObserver !== 'undefined')('uses a neutral posts sort background and preserves profile colors', async () => {
    getUserByID.mockReturnValue({
      userID: USER_ID, username: 'ada',
      profileTheme: {
        ...fixture.componentInstance.profileTheme(),
        pageBackgroundColor: '#120000', accentColor: '#ff2222',
        secondaryAccentColor: '#ffaa99', controlTextColor: '#ffeeee',
      },
    } as User);
    await fixture.whenStable();
    fixture.nativeElement.querySelector('.post-sort-trigger').click();
    await fixture.whenStable();
    const menu = document.querySelector<HTMLElement>('.cdk-overlay-container [aria-label="Sort posts"]')!;
    expect(getComputedStyle(menu).backgroundColor).toBe('rgb(23, 23, 23)');
    expect(getComputedStyle(menu).color).toBe('rgb(255, 238, 238)');
    expect(menu.style.getPropertyValue('--profile-accent')).toBe('#ff2222');
    expect(menu.style.getPropertyValue('--profile-secondary-accent')).toBe('#ffaa99');
    expect(menu.style.getPropertyValue('--profile-control-text')).toBe('#ffeeee');
  });

  it('renders the persisted profile description and theme', async () => {
    getMediaAssetByID.mockImplementation((mediaID) =>
      mediaID === BACKGROUND_MEDIA_ID
        ? {
            mediaID: BACKGROUND_MEDIA_ID,
            mimeType: 'image/avif',
            url: 'https://media.example/profile-background.avif',
          }
        : undefined,
    );
    getUserByID.mockReturnValue({
      userID: USER_ID,
      username: 'ada',
      creationTimestamp: 0,
      description: 'A persisted profile description.',
      profileTheme: {
        accentColor: '#123456',
        secondaryAccentColor: '#abcdef',
        pageBackgroundMediaID: BACKGROUND_MEDIA_ID,
        pageBackgroundColor: '#111111',
        pageBackgroundPosition: 'center center',
        pageBackgroundSize: 'contain',
        pageBackgroundOverlay: 'linear-gradient(#000000, #111111)',
        contentBackground: 'linear-gradient(#111111, #222222)',
        contentBlurPx: 13,
      },
    } as User);

    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('.profile-description').textContent).toContain(
      'A persisted profile description.',
    );
    expect(fixture.componentInstance.profileTheme().accentColor).toBe('#123456');
    expect(fixture.componentInstance.profilePosts()?.profileTheme()).toEqual(fixture.componentInstance.profileTheme());
    expect(fixture.nativeElement.querySelector('.profile-content-backdrop').style.getPropertyValue('--content-blur')).toBe('13px');
    expect(
      fixture.nativeElement
        .querySelector('.profile-page')
        .classList.contains('profile-page--has-background'),
    ).toBe(true);
    expect(
      fixture.nativeElement.querySelector('.profile-page-background').style.backgroundImage,
    ).toContain('profile-background.avif');
  });

  it('renders user roles directly beneath the profile description', async () => {
    getUserByID.mockReturnValue({
      userID: USER_ID,
      username: 'ada',
      displayName: 'Ada Lovelace',
      creationTimestamp: 0,
      profilePicture: { backgroundColor: '#64748b' },
      description: 'A persisted profile description.',
      roles: [
        { role: 'site_administrator', displayName: 'Site administrator' },
        { role: 'member', displayName: 'Member' },
      ],
    } as unknown as User);

    await fixture.whenStable();

    const description = fixture.nativeElement.querySelector(
      '.profile-description',
    ) as HTMLElement;
    const roleList = fixture.nativeElement.querySelector('.profile-roles') as HTMLElement;
    const roleBadges = Array.from<HTMLElement>(
      roleList.querySelectorAll('[data-slot="badge"]'),
    );

    expect(roleList.previousElementSibling).toBe(description);
    expect(roleList.getAttribute('aria-label')).toBe('User roles');
    expect(roleBadges.map((badge) => badge.textContent?.trim())).toEqual([
      'Site administrator',
      'Member',
    ]);
  });

  it('keeps permission roles private when no profile roles are published', async () => {
    getUserByID.mockReturnValue({
      userID: USER_ID,
      username: 'ada',
      displayName: 'Ada Lovelace',
      creationTimestamp: 0,
      profilePicture: { backgroundColor: '#64748b' },
      description: 'A persisted profile description.',
    } as unknown as User);
    permissionRoles.set(['site_administrator', 'member']);

    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('.profile-roles')).toBeNull();
    currentUser.set({ userID: FOLLOWER_ID } as User);
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('.profile-roles')).toBeNull();
  });

});
