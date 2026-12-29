import {EMPTY} from 'rxjs';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {FixturePresentationClient} from '@core/services/fixture-client';
import {PostNotificationService} from '@core/services/posts/post-notification.service';
import {PostService} from '@core/services/posts/post.service';
import {ApiService} from '@core/services/api.service';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';
import {CommunityNavigation} from '@core/services/community-navigation';
import {ContentSharingService} from '@core/services/content-sharing.service';
import {PostShareDestinations} from '@core/services/posts/post-share-destinations';
import {MessageForwardingService} from '@core/services/message-forwarding';
import {PostComposerState} from '@core/services/posts/post-composer-state';
import {DesktopUpdates} from '@core/services/desktop-updates';
import {FeedPreferences} from '@pages/my-feed/feed-preferences';
import {ActiveStories} from '@core/services/posts/active-stories';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {UserService as AccountUserService} from '@core/services/user.service';
import {ChannelService} from '@core/services/channel.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {provideRouter, Router} from '@angular/router';
import {RouterTestingHarness} from '@angular/router/testing';
import {provideLocationMocks} from '@angular/common/testing';
import {routes} from '../../../app.routes';
import type {AutomaticSetupState, CommunitySummary} from '@core/interfaces/prototype-api';
import type {BoardMessage, BoardUser} from '@core/interfaces/message-board';
import {PULCHRA_AUTHENTICATION_CLIENT} from '@core/services/authentication-client';
import {MessageBoardService} from '@core/services/message-board.service';
import {DiscordMessageFormat} from '@shared/components/user-message/discord-message-format/discord-message-format.component';
import {SiteHeader} from './header.component';
import type {User} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {LoginService} from '@core/services/login.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {BlockService} from '@core/services/block.service';
import {CommunityOrderService} from '@core/services/community-order.service';
import {NotificationCountService} from '@core/services/notification-count.service';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {CommunityHub} from '@pages/community-hub/community-hub.component';
import {CommunityDownloads} from '@core/services/community-downloads';
import {CommunityListPresence} from '@core/services/community-list-presence.service';
import {communityTheme} from '@core/utils/community-theme';

beforeEach(() => {TestBed.overrideComponent(SiteHeader,{add:{providers:[
  {provide:CommunityListPresence,useValue:{show:vi.fn(),counts:signal(new Map())}},
]}});TestBed.configureTestingModule({providers: [
      {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
      {provide: LoginService, useValue: {account: signal(null), sessionActive: signal(false), authenticated: signal(false), authStateChanges: EMPTY}},
  {provide: PostNotificationService, useValue: {uploading: signal(false), uploadProgress: signal(0)}},
  {provide: PostComposerState, useValue: {model: signal({}), files: signal([])}},
  {provide: ChannelService, useValue: {dmChannels: () => []}},
  {provide: NotificationCountService, useValue: {unreadDirectRequests: signal(0), unread: signal(0), refresh: vi.fn()}},
  {provide: CommunityRoleIconsService, useValue: {forMember: () => null}},
  {provide: CommunityProfileService, useValue: {isBot: () => false, retain: () => () => {}, accountID: () => undefined}},
]});});

describe('SiteHeader shared user presentation', () => {
  it('opens Configure Servers from the account footer and goes back to the same channel URL', async () => {
    const origin = '/a/c/garden?channel=general#latest';
    const active = 'https://local.example';
    const serverList = vi.fn().mockResolvedValue([{url: 'https://other.example', nickname: 'Other'}, {url: active, nickname: 'Pulchra Local'}]);
    const serverStatus = vi.fn().mockResolvedValue({status:'Reachable', latencyMs:85});
    vi.stubGlobal('pulchraDesktop', {currentServer: () => active, serverList, serverStatus, savedServers: []});
    try {
      TestBed.configureTestingModule({providers: [
        provideRouter([{path: 'a/c/:communityId', children: []}, ...routes.filter(r => r.path === 'server-configuration')]),
        provideLocationMocks(),
        {provide: AccountUserService, useValue: {myUser: () => null}},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
        {provide: MessageBoardService, useValue: {currentUser: () => null, userByID: () => null,
          prototype: {profile: () => null, communities: () => [], activeCommunity: () => null}}},
      ]});
      // The harness navigates directly, bypassing the app bootstrap that listens for Back.
      TestBed.inject(Router).setUpLocationChangeListener();
      const harness = await RouterTestingHarness.create(origin);
      const header = TestBed.createComponent(SiteHeader);
      header.componentRef.setInput('accountLabel', 'alice');
      await header.whenStable();
      header.nativeElement.querySelector('.current-account').click();
      await header.whenStable();
      const link = document.querySelector<HTMLAnchorElement>('.account-sheet-footer a');
      expect(link?.textContent).toContain('Configure Servers');
      const divider = link?.nextElementSibling;
      expect(divider?.tagName).toBe('HR');
      expect(divider?.nextElementSibling).toBe(document.querySelector('.account-sheet-footer > .switch-account:last-child'));
      await vi.waitFor(() => expect(link?.textContent).toContain('Pulchra Local'));
      expect(link?.querySelector('[aria-label="Primary \u00b7 85 ms"]')).toBeTruthy();
      expect(serverStatus.mock.calls).toEqual([[active]]);
      expect(link?.querySelector('button, a')).toBeNull();
      link!.querySelector<HTMLElement>('[aria-label="Primary \u00b7 85 ms"]')!.click();
      await header.whenStable();
      expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toBe('Server configuration');
      await vi.waitFor(() => expect(serverList).toHaveBeenCalledTimes(2));
      harness.routeNativeElement!.querySelector<HTMLButtonElement>('main button[aria-label="Back"]')!.click();
      await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe(origin));
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it.each(['.home-link', '.current-account'])('uses the app theme in the drawer opened by %s', async selector => {
    const prototype = {communities: () => [], pendingCommunities: () => [], activeCommunity: () => null,
      profile: () => null, busy: () => false, error: () => null};
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide: CommunityOrderService, useValue: {ordered: () => [], load: vi.fn(), ready: () => true, saving: () => false, error: () => null}},
      {provide: AccountUserService, useValue: {myUser: () => null}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
      {provide: MessageBoardService, useValue: {prototype, currentUser: () => null, userByID: () => null}},
    ]});
    const fixture = TestBed.createComponent(SiteHeader);
    fixture.componentRef.setInput('accountLabel', 'alice');
    await fixture.whenStable();
    const root = document.documentElement;
    const tokens = communityTheme('#eb3024');
    const colors = (element: HTMLElement) => Object.keys(tokens).map(key => getComputedStyle(element).getPropertyValue(key));
    const originalStyle = root.getAttribute('style');
    try {
      root.style.transitionDuration = '0s';
      const app = colors(root);
      for (const [key, value] of Object.entries(tokens)) root.style.setProperty(key, value);
      fixture.nativeElement.querySelector(selector).click();
      await fixture.whenStable();
      const sheet = document.querySelector<HTMLElement>('.navigation-sheet')!;
      expect(sheet.classList.contains('app-theme')).toBe(true);
      expect(colors(root)).not.toEqual(app);
      expect(colors(sheet)).toEqual(app);
    } finally {
      for (const key of Object.keys(tokens)) root.style.removeProperty(key);
      // Commit the restored colors before re-enabling the root theme transition.
      getComputedStyle(root).getPropertyValue('--primary');
      if (originalStyle === null) root.removeAttribute('style');
      else root.setAttribute('style', originalStyle);
    }
  });
  it.each([true, false])('closes the switcher before waiting for selection (success: %s)', async success => {
    let finish!: (selected: boolean) => void;
    const selected = new Promise<boolean>(resolve => {finish = resolve;});
    const close = vi.fn();
    const open = vi.fn();
    const selectCommunity = vi.fn(() => selected);
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide: AccountUserService, useValue: {myUser: () => null}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
      {provide: MessageBoardService, useValue: {prototype: {
        busy: () => false, profile: () => ({state: 'ready'}), activeCommunity: () => ({community_id: 'first'}),
        selectCommunity, startAutomaticConnection: vi.fn(),
      }}},
    ]});
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(SiteHeader);
    const opening = fixture.componentInstance.openCommunity('second', {close, open} as unknown as Parameters<SiteHeader['openCommunity']>[1]);
    try {
      expect(close).toHaveBeenCalledOnce();
      expect(selectCommunity).toHaveBeenCalledExactlyOnceWith('second');
    } finally {finish(success); await opening;}
    expect(close).toHaveBeenCalledOnce();
    if (success) {
      expect(navigate).toHaveBeenCalledExactlyOnceWith(['/a/c', 'second']);
      expect(open).not.toHaveBeenCalled();
    } else {
      expect(navigate).not.toHaveBeenCalled();
      expect(open).toHaveBeenCalledOnce();
    }
  });
  it('logs out directly to sign-in without visiting the root community-hub redirect', async () => {
    let closeEvents!: () => void;
    let finishLock!: () => void;
    const closing = new Promise<void>(resolve => closeEvents = resolve);
    const locking = new Promise<void>(resolve => finishLock = resolve);
    const lockAccount = vi.fn(() => locking);
    const shieldImmediately = vi.fn();
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide: AccountUserService, useValue: {myUser: () => null}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {lockAccount}},
      {provide: MessageBoardService, useValue: {
        prototype: {stopAutomaticConnection: vi.fn(), clearProtectedState: vi.fn(),
          resetCommunityCreationDraft: vi.fn()},
        ui: {closeEvents: vi.fn(() => closing), shieldImmediately},
      }},
    ]});
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(SiteHeader);
    const accountLocked = vi.fn();
    fixture.componentInstance.accountLocked.subscribe(accountLocked);
    const logout = fixture.componentInstance.switchAccount();
    try {
      expect(accountLocked).toHaveBeenCalledOnce();
      expect(shieldImmediately).toHaveBeenCalledOnce();
      expect(lockAccount).toHaveBeenCalledOnce();
    } finally {
      closeEvents(); finishLock(); await logout;
    }
    expect(lockAccount).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/login', {replaceUrl: true});
  });

  it('renders the hub search in the title bar and removes it when the hub closes', async () => {
    const search = vi.fn();
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide: PrototypeCoordinator, useValue: {
        initialize: vi.fn(), profile: () => ({}), communities: () => [], pendingCommunities: () => [],
        busy: () => false, error: () => null, communityActionError: () => null,
        publicSearchBusy: () => false, publicSearchError: () => null, publicListings: () => [],
        searchPublicCommunities: search,
      }},
      {provide: UiCoordinator, useValue: {initialize: vi.fn(), unlocked: () => false}},
      {provide: DesktopUpdates, useValue: {available: () => true, busy: () => false, label: () => 'Update', error: () => null, activate: vi.fn()}},
      {provide: AccountUserService, useValue: {myUser: () => null}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
      {provide: MessageBoardService, useValue: {prototype: {profile: () => null, communities: () => [], pendingCommunities: () => [], busy: () => false, error: () => null}, currentUser: () => null, userByID: () => null}},
      {provide: CommunityDownloads, useValue: {unavailable: () => false, progress: () => []}},
    ]});
    const header = TestBed.createComponent(SiteHeader);
    const hub = TestBed.createComponent(CommunityHub);
    await header.whenStable();
    const root = header.nativeElement as HTMLElement;
    const update = root.querySelector('app-update-button')!;
    expect(update.querySelector('button')?.textContent?.trim()).toBe('Update');
    expect(update.nextElementSibling?.classList.contains('account-menu')).toBe(true);
    const input = root.querySelector<HTMLInputElement>('header #community-discovery-query')!;
    expect(input).not.toBeNull();
    expect(hub.nativeElement.querySelector('form[role="search"]')).toBeNull();
    input.value = 'Gardeners';
    input.dispatchEvent(new Event('input'));
    root.querySelector('form')!.dispatchEvent(new Event('submit'));
    expect(search).toHaveBeenCalledWith('Gardeners');
    hub.destroy();
    await header.whenStable();
    expect(root.querySelector('#community-discovery-query')).toBeNull();
  });

  it('does not flash the bell for briefly unread viewed mentions, but shows sustained unread notifications', async () => {
    const unread = signal(0);
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide: NotificationCountService, useValue: {unreadDirectRequests: signal(0), unread}},
      {provide: AccountUserService, useValue: {myUser: () => null}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
      {provide: MessageBoardService, useValue: {prototype: {profile: () => null, communities: () => []}, currentUser: () => null, userByID: () => null}},
    ]});
    const fixture = TestBed.createComponent(SiteHeader);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    vi.useFakeTimers();
    try {
      unread.set(1);TestBed.tick();
      expect(root.querySelector('.notification-bell')).toBeNull();
      vi.advanceTimersByTime(600);
      unread.set(0);TestBed.tick();
      vi.advanceTimersByTime(1000);TestBed.tick();
      expect(root.querySelector('.notification-bell')).toBeNull();
      expect(root.querySelector('.has-unread-notifications')).toBeNull();
      unread.set(1);TestBed.tick();
      vi.advanceTimersByTime(1000);TestBed.tick();
      expect(root.querySelector('.notification-bell')).not.toBeNull();
      unread.set(2);TestBed.tick();
      expect(root.querySelector('.notification-bell')).not.toBeNull();
      unread.set(0);TestBed.tick();
      expect(root.querySelector('.notification-bell')).toBeNull();
    } finally {fixture.destroy();vi.useRealTimers();}
  });
  beforeEach(() => TestBed.configureTestingModule({providers: [
    {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
    {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    {provide: CommunityOrderService, useValue: {ordered: (items: readonly CommunitySummary[]) => items,
      load: vi.fn().mockResolvedValue(undefined), save: vi.fn().mockResolvedValue(true),
      ready: () => true, saving: () => false, error: () => null}},
  ]}));
  it('reuses live counts when the sheet opens and reopens', () => {
    const refreshCommunityUnreadCounts = vi.fn().mockResolvedValue(undefined);
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide: AccountUserService, useValue: {myUser: () => null}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
      {provide: MessageBoardService, useValue: {prototype: {refreshCommunityUnreadCounts, communities: () => []}}},
    ]});
    const fixture = TestBed.createComponent(SiteHeader);
    vi.useFakeTimers();
    try {
      fixture.componentInstance.communitySheetStateChanged('open');
      vi.advanceTimersByTime(4_000);
      expect(refreshCommunityUnreadCounts).not.toHaveBeenCalled();
      fixture.componentInstance.communitySheetStateChanged('closed');
      vi.advanceTimersByTime(4_000);
      expect(refreshCommunityUnreadCounts).not.toHaveBeenCalled();
      fixture.componentInstance.communitySheetStateChanged('open');
      fixture.destroy();
      vi.advanceTimersByTime(4_000);
      expect(refreshCommunityUnreadCounts).not.toHaveBeenCalled();
      expect(TestBed.inject(CommunityOrderService).load).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the account profile without community membership and follows saved avatar changes', async () => {
    const profile = signal<User>({userID: 'a'.repeat(64), username: 'alice', displayName: 'Alice Example',
      creationTimestamp: 1700000000, profilePicture: {backgroundColor: '#9333ea'}} as User);
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide: AccountUserService, useValue: {myUser: profile}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
      {provide: MessageBoardService, useValue: {prototype: {profile: () => null, communities: () => []}, currentUser: () => null, userByID: () => null}},
      {provide: PresenceService, useValue: {statusForUser: () => 'online'}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    ]});
    const fixture = TestBed.createComponent(SiteHeader);
    fixture.componentRef.setInput('accountLabel', 'alice');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('pm-user-display')).not.toBeNull();
    expect(root.querySelector('.avatar-initials')?.textContent?.trim()).toBe('AE');
    expect(root.querySelector<HTMLElement>('.pfp')?.style.backgroundColor).toBe('rgb(147, 51, 234)');
    profile.update(value => ({...value, displayName: 'New Name' as User['displayName'], profilePicture: {backgroundColor: '#537a27'}}));
    await fixture.whenStable();
    expect(root.querySelector('.avatar-initials')?.textContent?.trim()).toBe('NN');
    expect(root.querySelector<HTMLElement>('.pfp')?.style.backgroundColor).toBe('rgb(83, 122, 39)');
    expect(root.querySelector('.current-account')?.getAttribute('aria-label')).toBe('Open account menu');
    root.querySelector<HTMLButtonElement>('.current-account')!.click();
    await fixture.whenStable();
    expect(document.querySelector('.account-sheet nav a')?.getAttribute('href')).toBe('/a/u/alice');
  });

  it.each(['/a/u/alice', '/a/u/alice/settings'])('highlights only the current profile link on %s', async path => {
    TestBed.configureTestingModule({providers: [
      provideRouter([{path: 'a/u/:username/settings', children: []}, {path: 'a/u/:userID', children: []}]),
      {provide: AccountUserService, useValue: {myUser: signal({username: 'alice', userID: 'a'.repeat(64),
        displayName: 'Alice', profilePicture: {backgroundColor: '#9333ea'}})}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
      {provide: MessageBoardService, useValue: {prototype: {profile: () => null, communities: () => []}, currentUser: () => null, userByID: () => null}},
      {provide: PresenceService, useValue: {statusForUser: () => 'online'}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    ]});
    await TestBed.inject(Router).navigateByUrl(path + '?tab=posts');
    const fixture = TestBed.createComponent(SiteHeader);
    fixture.componentRef.setInput('accountLabel', 'alice');
    await fixture.whenStable();
    fixture.nativeElement.querySelector('.current-account').click();
    await fixture.whenStable();
    const active = document.querySelectorAll('.account-sheet nav a.account-link-active');
    expect(Array.from(active, link => link.getAttribute('href'))).toEqual([path]);
  });

  it.each(['/a/dm', '/my-feed'])('closes the account sheet when navigating to %s', async destination => {
    const messages = signal(3), requests = signal(2);
    const account = signal<User | null>(null);
    let ranking: string | undefined;
    TestBed.configureTestingModule({providers: [
      {provide: FeedPreferences, useValue: {
        read: async () => ranking,
        save: async (_account: string, value: string) => { ranking = value; },
      }},
      {provide: ChannelService, useValue: {dmChannels: () => [{channelID:'chat'}], unreadCountForChannel: messages}},
      {provide: NotificationCountService, useValue: {unreadDirectRequests: requests, unread: signal(2)}},
      ActiveStories,
      provideRouter([{path: 'a/dm', children: []}, routes.find(route => route.path === 'my-feed')!]),
      {provide: PostService, useValue: {listFeed: vi.fn().mockResolvedValue({items: [], cursor: null})}},
      {provide: ApiService, useValue: {sessionToken: signal('test')}},
      {provide: PROTOTYPE_CLIENT, useValue: {}},
      {provide: PrototypeCoordinator, useValue: {communities: () => [], busy: () => false, publicSearchBusy: () => false}},
      {provide: CommunityNavigation, useValue: {}},
      {provide: ContentSharingService, useValue: {}},
      {provide: PostShareDestinations, useValue: {}},
      {provide: MessageForwardingService, useValue: {}},
      {provide: AccountUserService, useValue: {myUser: account, loadUserSummaries: async () => []}},
      {provide: PresenceService, useValue: {statusForUser: () => 'online'}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
      {provide: MessageBoardService, useValue: {prototype: {profile: () => null, communities: () => []}, currentUser: () => null, userByID: () => null}},
    ]});
    const fixture = TestBed.createComponent(SiteHeader);
    fixture.componentRef.setInput('accountLabel', 'alice');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('a[href="/profile"]')).toBeNull();
    expect(root.querySelector('.switch-account')).toBeNull();
    const trigger = root.querySelector<HTMLButtonElement>('.current-account')!;
    expect(trigger.hasAttribute('aria-controls')).toBe(false);
    expect(root.querySelector('.home-link')?.hasAttribute('aria-controls')).toBe(false);
    root.querySelector<HTMLButtonElement>('.current-account')!.click();
    await fixture.whenStable();
    const sheet = document.querySelector<HTMLElement>('.account-sheet')!;
    expect(sheet).not.toBeNull();
    expect(document.getElementById(trigger.getAttribute('aria-controls')!)).not.toBeNull();
    expect(sheet.textContent).toContain('alice');
    expect([...sheet.querySelectorAll('nav a')].map(link => link.getAttribute('href')))
      .toEqual(['/profile', '/a/u/alice/settings', '/a/dm', '/notifications', '/my-feed']);
    expect(sheet.querySelector('.account-sheet-footer')?.textContent).toContain('Log out');
    expect(sheet.querySelector('.switch-account')?.classList.contains('text-destructive')).toBe(true);
    expect(sheet.querySelector('.switch-account')?.classList.contains('bg-destructive/10')).toBe(true);
    const accountDisplay = fixture.debugElement.queryAll(By.directive(UserDisplay))
      .map(element => element.componentInstance as UserDisplay)
      .find(display => display.profilePictureSize() === 48)!;
    expect(accountDisplay.showRoleIcon()).toBe(false);
    expect(accountDisplay.animateDisplayName()).toBe(true);
    const dmBadge = () => sheet.querySelector('a[href="/a/dm"] .community-sheet-unread');
    expect(dmBadge()?.textContent).toBe('5');
    messages.set(100);
    await fixture.whenStable();
    expect(dmBadge()?.textContent).toBe('99+');
    messages.set(0);
    requests.set(0);
    await fixture.whenStable();
    expect(dmBadge()).toBeNull();
    const harness = await RouterTestingHarness.create();
    if (destination === '/my-feed') {
      // Creating the router harness detaches the header fixture from the document.
      document.body.prepend(root);
      account.set({userID: 'a'.repeat(64), username: 'alice', displayName: 'Alice',
        profilePicture: {backgroundColor: '#9333ea'}} as User);
    }
    sheet.querySelector<HTMLAnchorElement>(`a[href="${destination}"]`)!.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe(destination);
    if (destination === '/my-feed') {
      expect(harness.routeNativeElement?.matches('app-my-feed')).toBe(true);
      await vi.waitFor(() => expect(root.querySelector('.header-search input')?.getAttribute('placeholder'))
        .toBe('Search people, communities, or a Pulchra link'));
      expect(root.querySelector('.header-search .feed-tools')).toBeNull();
      const sort = () => harness.routeNativeElement!.querySelector<HTMLButtonElement>('.feed-tools button[aria-label^="Sort posts"]')!;
      const source = () => harness.routeNativeElement!.querySelector<HTMLButtonElement>('.feed-tools button[aria-label^="Feed source"]')!;
      await vi.waitFor(() => expect(TestBed.inject(PostService).listFeed).toHaveBeenCalledWith({scope:'global', cursor:null}, expect.any(Function)));
      expect(sort().ariaLabel).toBe('Sort posts: Newest');
      expect(source().ariaLabel).toBe('Feed source: Global');
      for (const [control, label, scope] of [
        [sort, 'Oldest', 'global-oldest'],
        [source, 'Following', 'following-oldest'],
        [sort, 'Most Reactions', 'following-most-reactions'],
        [source, 'Global', 'global-most-reactions'],
        [sort, 'Newest', 'global'],
        [source, 'Following', 'following'],
        [sort, 'Oldest', 'following-oldest'],
      ] as const) {
        control().click();
        await fixture.whenStable();
        await vi.waitFor(() => expect(TestBed.inject(PostService).listFeed).toHaveBeenLastCalledWith({scope, cursor:null}, expect.any(Function)));
        expect(control().textContent?.trim()).toBe(label);
        expect(control().ariaLabel).toBe((control === sort ? 'Sort posts: ' : 'Feed source: ') + label);
      }
      await harness.navigateByUrl('/a/dm');
      await harness.navigateByUrl('/my-feed');
      await vi.waitFor(() => expect(source()?.ariaLabel).toBe('Feed source: Following'));
      expect(sort().ariaLabel).toBe('Sort posts: Oldest');
    }
    await vi.waitFor(() => expect(document.querySelector('.account-sheet')).toBeNull());
    expect(trigger.hasAttribute('aria-controls')).toBe(false);
  });

  it('keeps joined and pending communities in the logo sheet and opens only successful selections', async () => {
    const communities = signal<readonly CommunitySummary[]>([
      {community_id: 'garden', community_name: 'Garden Club', description: '', created_at_unix_ms: 1,
        has_avatar: false, has_banner: false, active: false, member_count: 2, admission_state: 'active' as const, unread_count: 0},
    ]);
    const automatic = signal<AutomaticSetupState | null>({phase: 'waiting_for_approval', invite_uri: null,
      expires_at_unix_ms: null, pending_request: null, preview: {community_id: 'books', community_name: 'Book Club',
        description: '', created_at_unix_ms: 1, approximate_member_count: 3, avatar_data_url: null,
        banner_data_url: '/logo-colorized.png', approval_required: true}});
    const realtimeReady = signal(false);
    const presenceCounts = signal([{status: 'online', count: 1}]);
    const profile = signal<{state: 'ready' | 'locked'; community_name: string} | null>(null);
    const prototype = {communities, automatic, pendingCommunities: () => automatic()?.preview ? [{...automatic()!.preview!, request_id: 'pending-books', unavailable: false}] : [], communityRealtimeReady: realtimeReady, busy: () => false, error: () => null,
      profile, activeCommunity: () => communities().find(community => community.active) ?? null, selectCommunity: vi.fn().mockResolvedValue(false),
      cancelJoinRequest: vi.fn().mockResolvedValue(undefined), startAutomaticConnection: vi.fn(), refreshCommunityUnreadCounts: vi.fn().mockResolvedValue(undefined)};
    TestBed.configureTestingModule({providers: [
      provideRouter([
        {path: 'message-boards', children: []},
        {path: 'a/c/:communityId', children: []},
        {path: 'profile', children: []},
        {path: 'a/u/:username/settings', children: []},
        {path: 'a/dm', children: []},
        {path: 'community-hub', children: []},
        {path: 'my-feed', children: []},
        {path: 'notifications', children: []},
        {path: 'a/c/:communityId/community-management/display', children: []},
      ]),
      {provide: AccountUserService, useValue: {myUser: () => null}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
      {provide: MessageBoardService, useValue: {prototype, communityPresenceCounts: presenceCounts, currentUser: () => null, userByID: () => null}},
    ]});
    const fixture = TestBed.createComponent(SiteHeader);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.current-community')).toBeNull();
    profile.set({state: 'ready', community_name: 'Garden Club'});
    communities.update(items => items.map(item => ({...item, active: true, avatar_url: '/logo-colorized.png'})));
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/message-boards');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.current-community-name')?.textContent).toBe('Garden Club');
    expect(fixture.componentInstance.isCommunityOpen(communities()[0])).toBe(true);
    expect(fixture.nativeElement.querySelector('.current-community img')?.getAttribute('src')).toBe('/logo-colorized.png');
    communities.update(items => items.map(item => ({...item, community_name: 'New Garden Name'})));
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.current-community-name')?.textContent).toBe('New Garden Name');
    for (const url of ['/profile', '/a/u/alice/settings', '/a/dm', '/community-hub', '/my-feed', '/notifications']) {
      await router.navigateByUrl(url);
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('.current-community'), url).toBeNull();
      expect(fixture.componentInstance.isCommunityOpen(communities()[0]), url).toBe(false);
    }
    await router.navigateByUrl('/a/c/garden/community-management/display?tab=branding#avatar');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.current-community-name')?.textContent).toBe('New Garden Name');
    await router.navigateByUrl('/message-boards');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.current-community-name')?.textContent).toBe('New Garden Name');
    profile.set({state: 'locked', community_name: 'Garden Club'});
    communities.update(items => items.map(item => ({...item, active: false, community_name: 'Garden Club'})));
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.current-community')).toBeNull();
    fixture.nativeElement.querySelector('.home-link').click();
    await fixture.whenStable();
    const sheet = document.querySelector<HTMLElement>('.community-sheet')!;
    expect(sheet.textContent).toContain('Garden Club');
    communities.update(items => items.map(item => ({...item, active: true,
      presence_counts: {online: 1, away: 0, busy: 0, offline: 1}})));
    await fixture.whenStable();
    expect([...sheet.querySelectorAll('.community-sheet-presence-count')].map(node => node.getAttribute('aria-label')))
      .toEqual(['1 online member', '1 offline member']);
    presenceCounts.set([{status: 'online', count: 1}, {status: 'offline', count: 1}]);
    realtimeReady.set(true);
    await fixture.whenStable();
    expect(sheet.querySelectorAll('.community-sheet-presence-count')).toHaveLength(2);
    realtimeReady.set(false);
    presenceCounts.set([{status: 'online', count: 1}]);
    await fixture.whenStable();
    expect(sheet.querySelectorAll('.community-sheet-presence-count')).toHaveLength(2);
    communities.update(items => items.map(item => ({...item, active: false})));

    for (const status of ['online', 'busy', 'offline'] as const) {
      communities.update(items => items.map(item => ({...item, presence_counts: {
        online: status === 'online' ? 2 : 0, away: 0, busy: status === 'busy' ? 2 : 0, offline: status === 'offline' ? 2 : 0,
      }})));
      await fixture.whenStable();
      expect(sheet.querySelector('.community-sheet-presence-count')?.getAttribute('aria-label')).toBe(`2 ${status} members`);
    }

    const pointerDown = new Event('pointerdown', {bubbles: true, cancelable: true});
    sheet.querySelector('button.community-sheet-entry')!.dispatchEvent(pointerDown);
    expect(pointerDown.defaultPrevented).toBe(false);
    expect(sheet.textContent).toContain('Book Club');
    expect(sheet.textContent).toContain('Awaiting approval');
    expect(sheet.querySelector('.community-sheet-pending .community-sheet-banner')?.getAttribute('src')).toBe('/logo-colorized.png');
    sheet.querySelector<HTMLButtonElement>('.community-sheet-cancel')!.click();
    await fixture.whenStable();
    expect(prototype.cancelJoinRequest).toHaveBeenCalledWith('pending-books');
    expect(prototype.refreshCommunityUnreadCounts).not.toHaveBeenCalled();
    expect(sheet.querySelector('.community-sheet-unread')).toBeNull();
    for (const count of [1, 99, 100, 4, 0]) {
      communities.update(items => items.map(item => ({...item, unread_count: count})));
      await fixture.whenStable();
      const badge = sheet.querySelector('.community-sheet-unread');
      expect(badge?.textContent?.trim() ?? null).toBe(count === 0 ? null : count > 99 ? '99+' : String(count));
      const entry = sheet.querySelector('button.community-sheet-entry')!;
      expect(entry.getAttribute('aria-describedby')).toBe('community-reorder-help' + (count === 0 ? '' : ' community-unread-garden'));
    }
    expect(sheet.querySelector('a[href="/community-hub"]')).not.toBeNull();
    expect(sheet.querySelector('a[href="/profile"], .switch-account')).toBeNull();
    sheet.querySelector<HTMLButtonElement>('button.community-sheet-entry')!.click();
    await fixture.whenStable();
    expect(prototype.selectCommunity).toHaveBeenCalledWith('garden');
    expect(prototype.startAutomaticConnection).not.toHaveBeenCalled();
    expect(document.querySelector('.community-sheet')).not.toBeNull();
    automatic.set(null);
    communities.update(items => [...items, {...items[0], community_id: 'books', community_name: 'Book Club'}]);
    await fixture.whenStable();
    expect(sheet.querySelectorAll('button.community-sheet-entry')).toHaveLength(2);
    expect(sheet.querySelector('[aria-labelledby="pending-communities-heading"]')).toBeNull();
    expect(sheet.textContent).not.toContain('Awaiting approval');
    prototype.selectCommunity.mockResolvedValue(true);
    sheet.querySelector<HTMLButtonElement>('button.community-sheet-entry')!.click();
    await fixture.whenStable();
    expect(prototype.startAutomaticConnection).toHaveBeenCalledOnce();
    expect(TestBed.inject(Router).url).toBe('/a/c/garden');
    await vi.waitFor(() => expect(document.querySelector('.community-sheet')).toBeNull());
  });

  it('uses the same fallback avatar and hides presence until the account privacy setting loads', async () => {
    const user = signal<BoardUser>({userID: 'profile_alice', username: 'alice',
      displayName: 'Alice', status: 'online', profilePicture: {backgroundColor: '#537a27'}});
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide: AccountUserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
      {provide: ChannelService, useValue: {dmChannels: () => [], getChannelByID: () => undefined}},
      {provide: RoleCatalogService, useValue: {getRole: () => undefined}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
      {provide: MessageBoardService, useValue: {prototype: {profile: () => null, communities: () => []}, currentUser: user, userByID: () => user()}},
    ]});
    const header = TestBed.createComponent(SiteHeader);
    header.componentRef.setInput('accountLabel', 'alice');
    const message = TestBed.createComponent(DiscordMessageFormat);
    message.componentRef.setInput('message', {messageID: 'post_1', channelID: 'channel_1',
      userID: 'profile_alice', message: 'Hello', state: 'ready', validationState: 'committed'} satisfies BoardMessage);
    for (const status of ['online', 'away'] as const) {
      user.update((value) => ({...value, status}));
      await Promise.all([header.whenStable(), message.whenStable()]);
      const headerRoot = header.nativeElement as HTMLElement;
      const messageRoot = message.nativeElement as HTMLElement;
      expect(headerRoot.querySelector('user-display')).not.toBeNull();
      expect(headerRoot.querySelector('.local-account-avatar')).toBeNull();
      expect(headerRoot.querySelector<HTMLElement>('.pfp')?.style.backgroundColor)
        .toBe(messageRoot.querySelector<HTMLElement>('.pfp')?.style.backgroundColor);
      expect(headerRoot.querySelector('.pfp')?.textContent?.trim())
        .toBe(messageRoot.querySelector('.pfp')?.textContent?.trim());
      expect(headerRoot.querySelector('.status-indicator')).toBeNull();
      expect(messageRoot.querySelector('.status-indicator')).toBeNull();
    }
  });

  it('uses actual presence for styled account avatars in both the header and messages', async () => {
    TestBed.overrideProvider(PresenceService, {useFactory: () => new PresenceService(), deps: []});
    const identity = 'a'.repeat(64);
    const profile = signal<User>({userID: identity, username: 'alice', displayName: 'Alice Example',
      creationTimestamp: 1700000000, profilePicture: {backgroundColor: '#537a27'}} as User);
    const user = signal<BoardUser>({userID: `profile05_${identity}`, username: 'alice',
      displayName: 'Alice', status: 'online'});
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide: AccountUserService, useValue: {myUser: profile}},
      {provide: LoginService, useValue: {authenticated: () => true, account: () => 'alice', sessionActive: () => true, authStateChanges: EMPTY}},
      {provide: PrototypeCoordinator, useValue: {communityRealtime: () => []}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: {}},
      {provide: MessageBoardService, useValue: {prototype: {profile: () => null, communities: () => []}, currentUser: user, userByID: () => user()}},
    ]});
    const header = TestBed.createComponent(SiteHeader);
    header.componentRef.setInput('accountLabel', 'alice');
    const message = TestBed.createComponent(DiscordMessageFormat);
    message.componentRef.setInput('message', {messageID: 'post_1', channelID: 'channel_1',
      userID: user().userID, message: 'Hello', state: 'ready', validationState: 'committed'} satisfies BoardMessage);
    for (const status of ['online', 'away', 'busy', 'offline', 'online'] as const) {
      user.update(value => ({...value, status}));
      await Promise.all([header.whenStable(), message.whenStable()]);
      for (const fixture of [header, message]) {
        const dot = (fixture.nativeElement as HTMLElement).querySelector('pm-user-display .status-indicator');
        expect(dot?.getAttribute('aria-label')).toBe(`Presence: ${status}`);
        expect(dot?.classList.contains(status)).toBe(true);
      }
    }
    header.destroy();
    message.destroy();
  });
});
