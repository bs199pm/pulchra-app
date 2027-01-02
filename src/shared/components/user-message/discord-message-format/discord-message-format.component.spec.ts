import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {By} from '@angular/platform-browser';
import {BotCommandsService} from '@core/services/bot-commands.service';
import axe from 'axe-core';
import {MessageComposer} from '../../message-composer/message-composer.component';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {PostService} from '@core/services/posts/post.service';
import {MediaService} from '@core/services/media.service';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {ContributionService} from '@core/services/contribution.service';
import {FollowService} from '@core/services/follow.service';
import {ApiService} from '@core/services/api.service';
import {LoginService} from '@core/services/login.service';
import {RealtimeService} from '@core/services/realtime.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
import {UserService as AccountUserService} from '@core/services/user.service';
import {ChannelService} from '@core/services/channel.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {signal} from '@angular/core';
import {Subject} from 'rxjs';
import {TestBed} from '@angular/core/testing';
import {provideRouter, Router} from '@angular/router';
import type {BoardMessage, BoardUser} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
import {SendMessage} from '@shared/components/send-message/send-message.component';
import {DiscordMessageFormat} from './discord-message-format.component';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';
import {DeepLinkInbox} from '@core/services/deep-link-inbox';
import {CommunityForwardAttribution} from '../../community-forward-attribution/community-forward-attribution';

beforeEach(() => TestBed.configureTestingModule({providers: [
  {provide: FollowService, useValue: {getFollowSummary: vi.fn().mockResolvedValue({followingCount: 0, followerCount: 12})}},
  {provide: ContributionService, useValue: {getSummary: vi.fn().mockResolvedValue({total: 345})}},
  {provide: CommunityRoleIconsService, useValue: {forMember: () => null, assignedRoles: () => [{id:'artist', name:'Artist'}]}},
  {provide: CommunityRoleCatalogService, useValue: {roles: () => [], refresh: vi.fn()}},
  {provide: CommunityProfileService, useValue: {member: (identity_id: string) => ({identity_id, registered_at_ms: Date.UTC(2025, 0, 2, 12), joined_at_ms: Date.UTC(2026, 1, 4, 12)}), isBot: () => false, retain: () => () => {}, accountID: () => undefined}},
]}));

describe('DiscordMessageFormat', () => {
  it('renders a shared server only when the channel permits link rendering', async () => {
    const payload = JSON.stringify({version: 1, name: 'Garden', routes: ['https://garden.example']});
    const uri = 'https://pulchra.mors/servers/#' + btoa(payload).replace(/=+$/, '');
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, message: uri, renderLinks: true});
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('server-configuration-card')?.textContent).toContain('Garden');
    expect(root.querySelector('.message-text')).toBeNull();
    fixture.componentRef.setInput('message', {...message, message: uri, renderLinks: false});
    await fixture.whenStable();
    expect(root.querySelector('server-configuration-card')).toBeNull();
    expect(root.querySelector('.message-text')?.textContent).toBe(uri);
  });

  it('replaces a standalone invite with the standard accessible card and honors disabled link rendering', async () => {
    const uri = 'https://pulchra.mors/join/shared-test';
    const previewCommunityInvite = vi.fn(async () => ({approval_required: true,
      community_id: 'scope_' + 'a'.repeat(52), community_name: 'Shared community', description: 'Come say hello',
      created_at_unix_ms: Date.UTC(2026, 10, 1), approximate_member_count: 2,
      avatar_data_url: null, banner_data_url: null}));
    TestBed.overrideProvider(PROTOTYPE_CLIENT, {useValue: {previewCommunityInvite}});
    const receive = vi.fn();
    const inbox = TestBed.inject(DeepLinkInbox);
    await inbox.initialize(receive);
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, message: uri, renderLinks: true});
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('community-card h3')?.textContent).toBe('Shared community');
    expect(root.textContent).toContain('Come say hello');
    expect(root.querySelector('.message-text')).toBeNull();
    const link = root.querySelector('community-invite-card a') as HTMLAnchorElement;
    expect(link.href).toBe(uri);
    link.click();
    expect(receive).toHaveBeenCalledExactlyOnceWith(uri);
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    fixture.componentRef.setInput('message', {...message, message: uri, renderLinks: false});
    await fixture.whenStable();
    expect(root.querySelector('community-invite-card')).toBeNull();
    expect(root.querySelector('.message-text')?.textContent).toBe(uri);
    expect(previewCommunityInvite).toHaveBeenCalledTimes(1);
    inbox.dispose();
  });

  it('keeps an unavailable invitation clickable without inventing community details', async () => {
    const uri = 'https://pulchra.mors/join/shared-test';
    TestBed.overrideProvider(PROTOTYPE_CLIENT, {useValue: {previewCommunityInvite: async () => { throw new Error('Offline'); }}});
    const receive = vi.fn();
    const inbox = TestBed.inject(DeepLinkInbox);
    await inbox.initialize(receive);
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, message: uri, renderLinks: true});
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('community-card')).toBeNull();
    const link = root.querySelector('community-invite-card a') as HTMLAnchorElement;
    await vi.waitFor(() => expect(link.querySelector('h3')?.textContent).toBe('Invite Unavailable'));
    expect(link.getAttribute('aria-label')).toBe('Invite Unavailable');
    expect(link.href).toBe(uri);
    expect(link.querySelector('ng-icon')?.getAttribute('name')).toBe('lucideUnlink');
    expect(link.textContent).not.toContain(uri);
    link.click();
    expect(receive).toHaveBeenCalledExactlyOnceWith(uri);
    inbox.dispose();
  });

  it('mutes an outgoing message only until the server accepts it', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, isOwnMessage: true, state: 'pending'});
    await fixture.whenStable();
    const text = () => fixture.nativeElement.querySelector('.message-body') as HTMLElement;
    expect(text().classList.contains('awaiting-replication')).toBe(true);
    expect(text().title).toContain('server');
    fixture.componentRef.setInput('message', {...message, isOwnMessage: true, state: 'ready'});
    await fixture.whenStable();
    expect(text().classList.contains('awaiting-replication')).toBe(false);
    expect(text().hasAttribute('title')).toBe(false);
    fixture.componentRef.setInput('message', {...message, isOwnMessage: false, state: 'ready'});
    await fixture.whenStable();
    expect(text().classList.contains('awaiting-replication')).toBe(false);
  });

  it('shows who used the command above the bot reply, even with the same bot above', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, commandInvocation: {userID: 'profile_invoker', name: 'tag'}});
    fixture.componentRef.setInput('sameUserAbove', true);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const attribution = root.querySelector('bot-command-attribution');
    expect(attribution?.textContent).toContain('Alice');
    expect(attribution?.textContent).toContain('used');
    expect(attribution?.textContent).toContain('/tag');
    expect(root.querySelector('.content-top-row')).not.toBeNull();
    expect(attribution!.compareDocumentPosition(root.querySelector('.message-text')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    expect(root.querySelector('bot-command-attribution')).toBeNull();
  });
  const message: BoardMessage = {
    messageID: 'post_test',
    channelID: 'channel_general',
    userID: 'profile_alice',
    message: 'Hello',
    state: 'ready',
    validationState: 'committed',
  };
  const user = signal<BoardUser>({
    userID: message.userID,
    displayName: 'Alice',
    username: 'alice',
    status: 'online',
    profilePicture: {backgroundColor: '#123456'},
  });
  const messages = signal<readonly BoardMessage[]>([]);

  beforeEach(() => {
    messages.set([]);
    user.update((value) => ({...value, status: 'online'}));
    TestBed.configureTestingModule({
      imports: [DiscordMessageFormat],
      providers: [
        {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
        {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
        provideRouter([]),
        {provide: AccountUserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
        {provide: ChannelService, useValue: {getChannelByID: () => undefined, cacheInvalidated: new Subject()}},
        {provide: RoleCatalogService, useValue: {getRole: () => undefined}},
        {provide: MessageBoardService, useValue: {messages, hasCommunityPermission: () => false, prototype: {activeCommunity: () => ({community_id:'alpha', community_name:'Test community', avatar_url:'/test-community.png'})}, communityChannels: () => [{channelID: message.channelID}], userByID: () => user(), currentUser: () => null}},
      ],
    });
  });

  it('keeps a clicked mini profile open across the avatar gap and dismisses it on mouse leave', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    const trigger = fixture.nativeElement.querySelector('button[aria-label="Show profile for Alice"]') as HTMLButtonElement;
    trigger.dispatchEvent(new PointerEvent('pointerenter', {pointerType:'mouse'}));
    const panel = await vi.waitFor(() => {
      const card=document.querySelector('[role="dialog"][aria-label="Alice profile"]');
      expect(card).toBeTruthy();
      return card!;
    });
    trigger.dispatchEvent(new PointerEvent('click', {pointerType:'mouse', detail:1, bubbles:true}));
    trigger.dispatchEvent(new PointerEvent('pointerleave'));
    panel.dispatchEvent(new PointerEvent('pointerenter'));
    await new Promise(resolve=>setTimeout(resolve,220));
    expect(panel.isConnected).toBe(true);
    panel.dispatchEvent(new PointerEvent('pointerleave'));
    await vi.waitFor(()=>expect(panel.isConnected).toBe(false));
  });

  it('plays the saved display name animation when the author mini profile opens', async () => {
    const identity = 'pid_' + 'a'.repeat(52);
    TestBed.overrideProvider(AccountUserService, {useValue: {
      myUser: () => ({...user(), userID: identity, displayNameStyle: {effect: 'gradient', type: 'horizontal',
        animated: true, animationSpeed: 8, colorStop1: '#123456', colorStop2: '#abcdef', letterSpacing: 0}}),
      getUserByID: () => undefined,
    }});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, userID: identity});
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button[aria-label="Show profile for Alice"]').click();
    await fixture.whenStable();
    const name = document.querySelector<HTMLElement>('.mini-profile-identity .display-name-fill');
    expect(name?.style.animationName).toBe('display-name-gradient-loop');
      expect(name?.style.animationDuration).toBe('4s');
      expect(name?.style.animationIterationCount).toBe('infinite');
      expect(name?.style.animationTimingFunction).toBe('linear');
  });

  it('loads the author wallpaper on opening the card and covers it with the saved backdrop', async () => {
    const identity = 'pid_' + 'a'.repeat(52);
    const mediaID = '9c5f5017-8894-4b6e-b39e-e8bd813df920';
    const wallpaper = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    const asset = signal<{mimeType: string; url: string} | undefined>(undefined);
    const load = vi.fn(async () => asset.set({mimeType: 'image/gif', url: wallpaper}));
    TestBed.overrideProvider(MediaService, {useValue: {getMediaAssetByID: asset, APILoadMediaAssetByID: load}});
    TestBed.overrideProvider(AccountUserService, {useValue: {
      myUser: () => ({...user(), userID: identity, profileTheme: {
        pageBackgroundMediaID: mediaID, pageBackgroundSize: 'contain', pageBackgroundPosition: 'left top',
        pageBackgroundOverlay: 'rgba(20, 30, 40, 0.2)', contentBackground: 'linear-gradient(red, transparent)', contentBlurPx: 7,
      }}),
      getUserByID: () => undefined,
    }});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, userID: identity});
    await fixture.whenStable();
    expect(load).not.toHaveBeenCalled();
    fixture.nativeElement.querySelector('button[aria-label="Show profile for Alice"]').click();
    await fixture.whenStable();
    expect(load).toHaveBeenCalledWith(mediaID);
    const card = document.querySelector<HTMLElement>('.mini-profile')!;
    const image = card.querySelector<HTMLElement>('.mini-profile-wallpaper')!;
    const overlay = card.querySelector<HTMLElement>('.mini-profile-overlay')!;
    const body = card.querySelector<HTMLElement>('.mini-profile-body')!;
    expect(getComputedStyle(image).backgroundImage).toContain(wallpaper);
    expect(getComputedStyle(image).backgroundSize).toBe('contain');
    expect(image.style.backgroundPosition).toBe('left top');
    expect(getComputedStyle(overlay).backgroundColor).toBe('rgba(20, 30, 40, 0.2)');
    expect(getComputedStyle(body).backgroundImage).toContain('linear-gradient');
    expect(getComputedStyle(body).backdropFilter).toContain('blur(7px)');
    expect(image.getBoundingClientRect().toJSON()).toEqual(body.getBoundingClientRect().toJSON());
  });

  it('uses the author mini profile colors over the community palette', async () => {
    const identity = "pid_" + "a".repeat(52);
    TestBed.overrideProvider(AccountUserService, {useValue: {
      myUser: () => ({...user(), userID: identity, username: 'morsbot_' + 'a'.repeat(40),
        description: 'MORS.BOT - developed and maintained by the community.', profileTheme: {
        pageBackgroundColor: '#16403f', accentColor: '#d7fcda', secondaryAccentColor: '#9bc4b8',
      }}),
      getUserByID: () => undefined,
    }});
    TestBed.overrideProvider(CommunityRoleIconsService, {useValue: {
      forMember: () => null, assignedRoles: () => [
        {id: 'team', name: 'Research'.repeat(8), color: '#42b883'},
        {id: 'bot:' + identity, name: identity},
      ],
    }});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, userID: identity});
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button[aria-label="Show profile for Alice"]').click();
    await fixture.whenStable();
    const card = document.querySelector<HTMLElement>('.mini-profile')!;
    expect(card.firstElementChild?.classList.contains('mini-profile-body')).toBe(true);
    card.parentElement!.style.setProperty('--background', 'red');
    const badges = card.querySelectorAll<HTMLElement>('.mini-profile-role');
    expect(badges[0].textContent?.trim()).toBe('Research'.repeat(8));
    for (const badge of badges) {
      expect(getComputedStyle(badge).borderTopWidth).toBe('0px');
      expect(getComputedStyle(badge).color).toBe(getComputedStyle(card).color);
    }
    expect(badges[1].textContent?.trim()).toBe('Alice');
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
    for (const selector of ['.username', '.mini-profile-roles span', '.mini-profile-about p']) {
      const element = card.querySelector<HTMLElement>(selector)!;
      expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth + 1);
    }
    const dates = card.querySelector('.member-dates')!;
    const heading = dates.nextElementSibling!.querySelector('h3')!;
    expect(heading.textContent).toBe('Profile statistics');
    const stats = heading.nextElementSibling!;
    expect(Array.from(stats.children, item => item.textContent?.trim().replace(/^·\s*/, ''))).toEqual(['0 Following', '12 Followers', '345 Contributions']);
    expect(Array.from(stats.children, item => item.querySelector('[aria-hidden="true"]')?.textContent)).toEqual([undefined, '·', '·']);
    expect(TestBed.inject(ContributionService).getSummary).toHaveBeenCalledWith(identity, true);
    expect(dates.querySelector('dt')?.textContent).toBe('Member since');
    const entries = dates.querySelectorAll('.date-entry');
    const dateSize = getComputedStyle(entries[0]).fontSize;
    for (const count of stats.querySelectorAll('strong')) {
      expect(getComputedStyle(count).fontSize).toBe(dateSize);
      expect(parseFloat(getComputedStyle(count.parentElement!).fontSize)).toBeLessThan(parseFloat(dateSize));
    }
    expect(entries[0].querySelector('img')?.getAttribute('src')).toBe('/logo-colorized.png');
    expect(entries[0].textContent?.trim()).toBe('Jan 2, 2025');
    expect(entries[1].querySelector('[aria-hidden="true"]')?.textContent).toBe('·');
    expect(entries[1].querySelector('img')?.getAttribute('src')).toBe('/test-community.png');
    const communityAvatar = entries[1].querySelector('community-avatar')!;
    const avatarStyle = getComputedStyle(communityAvatar);
    expect(parseFloat(avatarStyle.borderTopLeftRadius)).toBe(parseFloat(avatarStyle.width) / 4);
    expect(entries[1].textContent).toContain('Feb 4, 2026');
    expect(dates.compareDocumentPosition(card.querySelector('.mini-profile-about')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.querySelector('.mini-profile-about')?.textContent).toContain('About me');
    expect(card.textContent!.indexOf('About me')).toBeLessThan(card.textContent!.indexOf('Roles'));
    expect(getComputedStyle(card.querySelector('.mini-profile-body')!).scrollbarWidth).toBe('none');
    expect(getComputedStyle(card).backgroundColor).toBe('rgb(22, 64, 63)');
    expect(getComputedStyle(card).color).toBe('rgb(215, 252, 218)');
    expect(getComputedStyle(card.querySelector('dt')!).color).toBe('rgb(155, 196, 184)');
  });

  it('opens the author mini profile from a board avatar and dismisses it with Escape', async () => {
    TestBed.overrideProvider(AccountUserService, {useValue: {
      myUser: () => ({...user(), profileTheme: {pageBackgroundMediaID: 'custom-cover'}}),
      getUserByID: () => undefined,
    }});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    const trigger = fixture.nativeElement.querySelector('button[aria-label="Show profile for Alice"]') as HTMLButtonElement;
    trigger.click();
    await fixture.whenStable();
    const panel = document.querySelector('[role="dialog"][aria-label="Alice profile"]');
    expect(panel?.querySelector(':scope > .mini-profile-body')).toBeTruthy();
    expect(panel?.textContent).toContain('alice');
    expect(panel?.textContent).toContain('Feb 4, 2026');
    expect(panel?.textContent).toContain('Artist');
    expect(panel?.textContent).not.toContain('View profile');
    expect(getComputedStyle(panel!).boxShadow).not.toBe('none');
    document.body.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
    await fixture.whenStable();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('reuses posts, contributions and role controls on repeat mouse hovers', async ({onTestFinished}) => {
    const userID = 'pid_' + 'b'.repeat(51) + 'a';
    const get = vi.fn().mockResolvedValue({items: [{userID, postID:'018f21af-02cc-7000-8000-000000000001',
      createdAt:1700000000, audience:'anyone', state:'posted', position:0, progress:100, spoilered:true}], cursor:null});
    const changes = new Subject();
    const resync = new Subject();
    TestBed.overrideProvider(ApiService, {useValue: {sessionChanged:new Subject(), get}});
    TestBed.overrideProvider(RealtimeService, {useValue: {onEvent:(name:string) =>
      name === 'contributions.changed' ? changes : name === 'profile.resync' ? resync : new Subject()}});
    TestBed.overrideProvider(MediaService, {useValue:{}});
    TestBed.overrideProvider(CommunityRoleCatalogService, {useValue:{roles:signal([])}});
    const memberRoleOptions = vi.fn().mockResolvedValue({revision:'1', options:[{id:'artist',name:'Artist'}]});
    TestBed.overrideProvider(CommunityAdminClient, {useValue:{memberRoleOptions}});
    vi.spyOn(TestBed.inject(MessageBoardService), 'hasCommunityPermission').mockReturnValue(true);
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, userID});
    await fixture.whenStable();
    const trigger = fixture.nativeElement.querySelector('button[aria-label="Show profile for Alice"]');
    const hover = async () => {
      trigger.dispatchEvent(new PointerEvent('pointerenter', {pointerType:'mouse'}));
      await vi.waitFor(() => expect(document.querySelector('.mini-profile')).toBeTruthy());
      await fixture.whenStable();
      return document.querySelector('.mini-profile')!;
    };
    const leave = async () => {
      trigger.dispatchEvent(new PointerEvent('pointerleave'));
      await vi.waitFor(() => expect(document.querySelector('.mini-profile')).toBeNull());
    };
    let readyAtFirstFrame = false;
    const observer = new MutationObserver(() => {
      const card = document.querySelector('.mini-profile');
      if (!card) return;
      observer.disconnect();
      requestAnimationFrame(() => {
        readyAtFirstFrame = !!(card.textContent?.includes('345') &&
          card.querySelector('[aria-label="Edit member roles"]') && card.querySelector('[aria-label="Recent posts"]'));
      });
    });
    for (let i = 0; i < 2; ++i) {
      if (i === 1) {
        const later = Date.now() + 24 * 60 * 60 * 1000;
        const clock = vi.spyOn(Date, 'now').mockImplementation(() => later + Math.floor(performance.now()));
        onTestFinished(() => clock.mockRestore());
        observer.observe(document.body, {childList:true, subtree:true});
      }
      const card = await hover();
      expect(card.textContent).toContain('345');
      expect(card.querySelector('[aria-label="Edit member roles"]')).toBeTruthy();
      expect(card.querySelector('[aria-label="Recent posts"]')).toBeTruthy();
      await leave();
    }
    expect(readyAtFirstFrame).toBe(true);
    const summary = TestBed.inject(ContributionService).getSummary;
    expect([get, summary, memberRoleOptions].map(fn => vi.mocked(fn).mock.calls.length)).toEqual([1,1,1]);
    changes.next({payload:{userID}});
    TestBed.inject(PostService).invalidateProfilePosts(userID);
    get.mockResolvedValue({items:[], cursor:null});
    expect((await hover()).querySelector('[aria-label="Recent posts"]')).toBeNull();
    expect(summary).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledTimes(2);
    await leave();
    resync.next({payload:null});
    await hover();
    expect(summary).toHaveBeenCalledTimes(3);
    expect(get).toHaveBeenCalledTimes(3);
    expect(memberRoleOptions).toHaveBeenCalledTimes(2);
  });

  it('shows recent visible post tiles below roles and conceals sensitive previews', async () => {
    const identity = 'pid_' + 'b'.repeat(51) + 'a';
    const list = vi.fn().mockResolvedValue({items:[
      {postID:'first', audience:'followers', nsfw:true, spoilered:true, media:[]},
      {postID:'second', description:'Sunset', media:[{mediaID:'blob_' + 'a'.repeat(52)}]},
      {postID:'third', spoilered:true, media:[]},
    ]});
    TestBed.overrideProvider(PostService, {useValue:{list}});
    TestBed.overrideProvider(MediaService, {useValue:{
      getMediaAssetByID: () => ({mimeType:'image/png', url:'/logo-colorized.png', uploadStatus:'ready'}),
    }});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, userID:identity});
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button[aria-label="Show profile for Alice"]').click();
    await fixture.whenStable();
    const card = document.querySelector<HTMLElement>('.mini-profile')!;
    const section = card.querySelector('section[aria-label="Recent posts"]')!;
    expect(list).toHaveBeenCalledWith(identity, {sort:'age', direction:'desc', limit:3, cacheUntilChanged:true});
    expect(card.querySelector('.mini-profile-roles')!.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const tiles = section.querySelectorAll('button');
    expect(tiles).toHaveLength(3);
    expect(tiles[0].textContent).toContain('NSFW / Spoiler');
    expect(tiles[0].querySelector('media-display')).toBeNull();
    expect(tiles[1].querySelector('media-display')).toBeTruthy();
    let cardConnectedAtNavigation: boolean | undefined;
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(async () => {
      cardConnectedAtNavigation = card.isConnected;
      fixture.changeDetectorRef.detach();
      return true;
    });
    tiles[0].click();
    await fixture.whenStable();
    expect(navigate).toHaveBeenCalledWith(['/a/u','alice'], {queryParams:{tab:'posts',postID:'first'}});
    expect(cardConnectedAtNavigation).toBe(false);
    expect(card.isConnected).toBe(false);
    fixture.changeDetectorRef.reattach();
    list.mockResolvedValue({items:[]});
    fixture.nativeElement.querySelector('button[aria-label="Show profile for Alice"]').click();
    await fixture.whenStable();
    expect(document.querySelector('.mini-profile')).toBeTruthy();
    expect(document.querySelector('.mini-profile [aria-label="Recent posts"]')).toBeNull();
  });

  it('omits profile actions when opening a bot author’s mini profile', async () => {
    const identity = 'pid_' + 'b'.repeat(51) + 'a';
    TestBed.overrideProvider(CommunityProfileService, {useValue: {
      isBot: (id: string) => id === identity, member: () => undefined,
      accountID: () => identity, retain: () => () => {},
    }});
    TestBed.overrideProvider(AccountUserService, {useValue: {
      myUser: () => ({userID: 'pid_' + 'a'.repeat(52)}), getUserByID: () => undefined,
    }});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, userID: identity});
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button[aria-label="Show profile for Alice"]').click();
    await fixture.whenStable();
    const card = document.querySelector<HTMLElement>('.mini-profile')!;
    expect(card.querySelector('.bot-indicator')).toBeTruthy();
    expect(card.querySelector('[aria-label="Profile actions"]')).toBeNull();
  });

  it('shows the new Following count when reopening my card after following another author', async () => {
    const viewer = 'pid_' + 'a'.repeat(52);
    const author = 'pid_' + 'b'.repeat(51) + 'a';
    let following = false;
    const summary = (userID: string) => ({follow: {userID, isFollowing: following && userID === author,
      followerCount: Number(following && userID === author), followingCount: Number(following && userID === viewer)}});
    TestBed.overrideProvider(ApiService, {useValue: {
      sessionChanged: new Subject(),
      get: async (route: string) => summary(route.split('/')[2]),
      post: async () => { following = true; return summary(author); },
    }});
    TestBed.overrideProvider(RealtimeService, {useValue: {onEvent: () => new Subject()}});
    TestBed.overrideProvider(LoginService, {useValue: {authStateChanges: new Subject()}});
    TestBed.overrideProvider(FollowService, {useFactory: () => new FollowService()});
    TestBed.overrideProvider(AccountUserService, {useValue: {
      myUser: () => ({userID: viewer, username: 'viewer'}),
      getUserByID: () => undefined,
    }});
    TestBed.overrideProvider(PostService, {useValue: {list: async () => ({items: []}), invalidateProfilePosts: vi.fn()}});
    const openCard = async (userID: string) => {
      const fixture = TestBed.createComponent(DiscordMessageFormat);
      fixture.componentRef.setInput('message', {...message, userID});
      await fixture.whenStable();
      fixture.nativeElement.querySelector('button[aria-label^="Show profile for "]').click();
      await fixture.whenStable();
      return fixture;
    };
    const stats = () => document.querySelector('.mini-profile .profile-stats')!.textContent;
    const own = await openCard(viewer);
    expect(stats()).toContain('0 Following');
    own.destroy();
    const other = await openCard(author);
    document.querySelector<HTMLButtonElement>('.mini-profile button[aria-label="Follow"]')!.click();
    await other.whenStable();
    expect(stats()).toContain('1 Followers');
    other.destroy();
    await openCard(viewer);
    expect(stats()).toContain('1 Following');
  });

  it('offers icon actions for the selected mini profile and confirms blocking', async () => {
    const identity = 'pid_' + 'b'.repeat(51) + 'a';
    const follow = {followingCount: 2, followerCount: 4, isFollowing: false};
    const followUser = vi.fn().mockResolvedValue({...follow, isFollowing: true});
    const unfollowUser = vi.fn().mockResolvedValue(follow);
    const blockUser = vi.fn().mockResolvedValue({});
    const invalidateProfilePosts = vi.fn();
    TestBed.overrideProvider(PostService, {useValue:{list:async () => ({items:[]}), invalidateProfilePosts}});
    TestBed.overrideProvider(FollowService, {useValue: {getFollowSummary: async () => follow, followUser, unfollowUser}});
    TestBed.overrideProvider(BlockService, {useValue: {isInteractionBlocked: () => false, blockUser}});
    TestBed.overrideProvider(AccountUserService, {useValue: {
      myUser: () => ({userID: 'pid_' + 'a'.repeat(52)}), getUserByID: () => undefined, removeUser: vi.fn(),
    }});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, userID: identity});
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button[aria-label="Show profile for Alice"]').click();
    await fixture.whenStable();
    const panel = document.querySelector<HTMLElement>('.mini-profile')!;
    const button = (label: string) => panel.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    expect(panel.querySelectorAll('[aria-label="Profile actions"] button')).toHaveLength(3);
    const identityRow = panel.querySelector('.mini-profile-identity')!;
    const actions = panel.querySelector('[aria-label="Profile actions"]')!;
    expect(actions.getBoundingClientRect().top).toBeCloseTo(identityRow.getBoundingClientRect().top, 0);
    expect(actions.getBoundingClientRect().left).toBeGreaterThan(identityRow.getBoundingClientRect().right);
    const originalUser = user();
    try {
      user.set({...originalUser, displayName: 'A very long display name that needs the full width of the mini profile'});
      await fixture.whenStable();
      expect(actions.getBoundingClientRect().top).toBeGreaterThan(identityRow.getBoundingClientRect().bottom);
      expect(actions.getBoundingClientRect().left).toBeCloseTo(identityRow.getBoundingClientRect().left, 0);
    } finally {
      user.set(originalUser);
      await fixture.whenStable();
    }
    expect(getComputedStyle(panel.querySelector('.mini-profile-role')!).borderRadius).toBe(getComputedStyle(button('Follow')).borderRadius);
    expect(getComputedStyle(button('Follow')).backgroundColor).toBe(getComputedStyle(button('Send a direct message')).backgroundColor);
    expect(getComputedStyle(button('Block user')).color).not.toBe(getComputedStyle(button('Follow')).color);
    for (const label of ['Follow', 'Send a direct message', 'Block user']) {
      const action = button(label);
      action.dispatchEvent(new PointerEvent('pointerenter', {pointerType: 'mouse'}));
      await vi.waitFor(() => {
        const tooltip = document.getElementById(action.getAttribute('aria-describedby') ?? '');
        expect(tooltip?.textContent?.trim()).toBe(label);
      }, {timeout: 2500});
      action.dispatchEvent(new PointerEvent('pointerleave', {pointerType: 'mouse'}));
    }
    button('Follow').click();
    await fixture.whenStable();
    expect(followUser).toHaveBeenCalledWith(identity);
    button('Unfollow').click();
    await fixture.whenStable();
    expect(unfollowUser).toHaveBeenCalledWith(identity);
    expect(invalidateProfilePosts).toHaveBeenCalledTimes(2);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(false);
    button('Send a direct message').click();
    await fixture.whenStable();
    expect(navigate).toHaveBeenCalledWith(['/a/dm'], {queryParams: {recipient: identity}});
    button('Block user').click();
    await fixture.whenStable();
    expect(blockUser).not.toHaveBeenCalled();
    button('Confirm block').click();
    await fixture.whenStable();
    expect(blockUser).toHaveBeenCalledWith(identity);
  });

  it('edits roles from the mini profile only with assignment permission', async () => {
    const allowed = signal(false);
    const catalogVersion = signal(0);
    TestBed.overrideProvider(CommunityRoleCatalogService, {useValue: {
      roles: () => { catalogVersion(); return []; }, refresh: vi.fn(),
    }});
    const assigned = signal(false);
    const assignedRoles = () => assigned() ? [{id: 'artist', name: 'Artist'}] : [];
    const members = vi.fn(async (_scope: string, operation: {kind: string}) => {
      assigned.set(operation.kind === 'assign_role');
      return {kind: 'saved'};
    });
    TestBed.overrideProvider(CommunityRoleIconsService, {useValue: {assignedRoles, forMember: () => null}});
    TestBed.overrideProvider(CommunityAdminClient, {useValue: {members, memberRoleOptions: async () => ({
      revision: assigned() ? '2' : '1', options: [
        {id: 'artist', name: 'Artist', revision: '1', assigned: assigned()},
        {id: 'team', name: 'Team', revision: '1', assigned: true, managed: true,
          iconUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='},
      ],
    })}});
    vi.spyOn(TestBed.inject(MessageBoardService), 'hasCommunityPermission').mockImplementation(() => allowed());
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button[aria-label="Show profile for Alice"]').click();
    await fixture.whenStable();
    const edit = () => document.querySelector<HTMLButtonElement>('button[aria-label="Edit member roles"]');
    expect(edit()).toBeNull();
    allowed.set(true);
    await fixture.whenStable();
    expect(edit()).toBeTruthy();
    const pencil = edit();
    const admin = TestBed.inject(CommunityAdminClient);
    const options = await admin.memberRoleOptions('alpha', 'alice');
    let finishRefresh!: (value: typeof options) => void;
    const refresh = new Promise<typeof options>(resolve => { finishRefresh = resolve; });
    const read = vi.spyOn(admin, 'memberRoleOptions').mockReturnValueOnce(refresh);
    catalogVersion.update(value => value + 1);
    fixture.detectChanges();
    try {
      await vi.waitFor(() => expect(read).toHaveBeenCalled());
      expect(edit()).toBe(pencil);
    } finally {
      finishRefresh(options);
    }
    await fixture.whenStable();
    expect(edit()).toBe(pencil);
    allowed.set(false);
    fixture.detectChanges();
    expect(edit()).toBeNull();
    allowed.set(true);
    await fixture.whenStable();
    expect(getComputedStyle(edit()!).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    edit()!.click();
    await fixture.whenStable();
    const option = () => document.querySelector<HTMLButtonElement>('button[aria-label="Artist"]')!;
    const dialog = option().closest('[role="dialog"]')!;
    const backdrop = dialog.closest('.cdk-overlay-container')!.querySelector('.cdk-overlay-backdrop')!;
    expect(getComputedStyle(backdrop).backdropFilter).toMatch(/blur\([1-9]/);
    const rows = () => [...dialog.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')];
    expect(rows().map(row => row.ariaLabel)).toEqual(['Team', 'Artist']);
    expect(rows()[0].disabled).toBe(true);
    expect(rows()[0].querySelector('img')).toBeTruthy();
    const search = dialog.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = '  ArT ';
    search.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(rows().map(row => row.ariaLabel)).toEqual(['Artist']);
    option().click();
    await fixture.whenStable();
    expect(option().getAttribute('aria-pressed')).toBe('true');
    expect(search.value).toBe('  ArT ');
    const done = async () => {
      const panel = option().closest('[role="dialog"]')!;
      [...panel.querySelectorAll('button')].find(button => button.textContent.trim() === 'Done')!.click();
      await vi.waitFor(() => expect(panel.isConnected).toBe(false));
      await fixture.whenStable();
    };
    expect(members).not.toHaveBeenCalled();
    await done();
    expect(assigned()).toBe(true);
    fixture.nativeElement.querySelector('button[aria-label="Show profile for Alice"]').click();
    await fixture.whenStable();
    edit()!.click();
    await fixture.whenStable();
    expect(option().getAttribute('aria-pressed')).toBe('true');
    option().click();
    await fixture.whenStable();
    expect(option().getAttribute('aria-pressed')).toBe('false');
    await done();
    expect(assigned()).toBe(false);
    expect(members.mock.calls.map(([scope, op]) => [scope, op.kind])).toEqual([['alpha', 'assign_role'], ['alpha', 'unassign_role']]);
  });

  it('renders the PM reply preview and keeps the reply author visible after the same author', async () => {
    messages.set([{...message, message: 'Can **Alice** join?'}]);
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, messageID: 'post_reply', parentMessageID: message.messageID, message: 'Yes'});
    fixture.componentRef.setInput('sameUserAbove', true);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const preview = root.querySelector('.reply-row');
    expect(preview).not.toBeNull();
    expect(preview?.querySelector('.reply-user-display')?.textContent).toContain('Alice');
    expect(preview?.querySelector('strong')?.textContent).toBe('Alice');
    expect(preview?.querySelector('.connector')).not.toBeNull();
    expect(preview?.querySelector('.status-indicator')).toBeNull();
    expect(root.querySelector('.content-top-row')).not.toBeNull();
    expect(root.querySelector('.user-pfp user-display')).not.toBeNull();
    expect(root.textContent).not.toContain('View original message');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    const selected = vi.fn();
    fixture.componentInstance.messageSelected.subscribe(selected);
    root.querySelector<HTMLButtonElement>('.reply-jump')!.click();
    expect(selected).toHaveBeenCalledWith(message.messageID);
    messages.set([{...message, message: 'Updated parent'}]);
    await fixture.whenStable();
    expect(preview?.textContent).toContain('Updated parent');
    fixture.componentRef.setInput('message', {...message, messageID: 'post_plain'});
    await fixture.whenStable();
    expect(root.querySelector('.reply-row')).toBeNull();
    expect(root.querySelector('.content-top-row')).toBeNull();
  });

  it('keeps missing parents navigable without borrowing another channel and shows attachment-only parents', async () => {
    messages.set([{...message, channelID: 'other_channel', message: 'Private parent'}]);
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, messageID: 'post_reply', parentMessageID: message.messageID});
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.reply-row')?.textContent).toContain('Original message unavailable');
    expect(root.textContent).not.toContain('Private parent');
    const selected = vi.fn();
    fixture.componentInstance.messageSelected.subscribe(selected);
    root.querySelector<HTMLButtonElement>('.reply-jump')!.click();
    expect(selected).toHaveBeenCalledWith(message.messageID);
    messages.set([{...message, message: '', attachmentIDs: ['attachment_image']}]);
    await fixture.whenStable();
    expect(root.querySelector('.reply-message-text')?.textContent).toBe('[1 attachment]');
    messages.set([{...message, message: '', attachmentIDs: ['a', 'b', 'c', 'd', 'e']}]);
    await fixture.whenStable();
    expect(root.querySelector('.reply-message-text')?.textContent).toBe('[5 attachments]');
    expect(root.querySelector('.reply-jump')?.getAttribute('aria-description')).toContain('[5 attachments]');
    messages.set([]);
    await fixture.whenStable();
    expect(root.querySelector('.reply-user-display')).toBeNull();
    expect(root.querySelector('.reply-row')?.textContent).toContain('Original message unavailable');
  });

  it('shows private cards without fallback text, while keeping text-only replies and public captions', async () => {
    TestBed.configureTestingModule({providers: [{provide: BotCommandsService, useValue: {}}]});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    const embed: NonNullable<BoardMessage['embed']> = {
      tag: 'div', text: '', styles: {}, command: null, arguments: {}, children: [{
        tag: 'text', text: 'Welcome & goodbye settings', styles: {}, command: null, arguments: {}, children: [],
      }],
    };
    const reply: BoardMessage = {...message, ephemeral: true, embed,
      message: 'Welcome & goodbye notifications are off.'};
    fixture.componentRef.setInput('message', reply);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.message-text')).toBeNull();
    const card = root.querySelector('bot-embed')!.shadowRoot!;
    expect(card.textContent).toContain('Welcome & goodbye settings');
    expect(card.textContent).not.toContain('Command recipient:');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    fixture.componentRef.setInput('message', {...reply, embed: undefined});
    await fixture.whenStable();
    expect(root.querySelector('.message-text')?.textContent).toContain(reply.message);
    fixture.componentRef.setInput('message', {...reply, ephemeral: false});
    await fixture.whenStable();
    expect(root.querySelector('.message-text')?.textContent).toContain(reply.message);
    fixture.componentRef.setInput('message', {...reply, embed: undefined, state: 'pending', localCommandState: 'pending', message: 'Thinking?'});
    await fixture.whenStable();
    expect(root.querySelector('.bot-command-status')?.textContent).toContain('Thinking?');
  });

  it('identifies an automated author next to its name without duplicating the icon on its avatar', async () => {
    TestBed.overrideProvider(CommunityProfileService, {useValue: {retain: () => () => {}, accountID: () => undefined, isBot: (id: string) => id === 'alice'}});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.bot-indicator')).toHaveLength(1);
    expect(root.querySelector('.display-name .bot-indicator')?.getAttribute('aria-label')).toBe('Bot (automated system)');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
  });

  it('renders text formatted and sent through the composer instead of displaying its delimiters', async () => {
    const sendMessage = vi.fn().mockResolvedValue(true);
    TestBed.overrideProvider(MessageBoardService, {useValue: {
      userByID: () => user(), currentUser: () => null,
      canSendMessages: () => true, canRenderLinks: () => true, canShareMedia: () => true,
      users: () => [], boardChannels: () => [], supportsRichMessages: () => true,
      channelLoadState: () => 'ready', connected: () => true,
      sendMessage, updateTyping: vi.fn(),
      prototype: {profile: () => null},
      ui: {unlocked: () => true, unlockReceipt: () => null},
      messages: () => [],
    }});
    TestBed.configureTestingModule({providers: [
        {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
        {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
      {provide: TRUSTED_OPAQUE_HANDLE_PICKER, useValue: {pickAttachment: () => Promise.resolve({kind: 'cancelled'})}},
    ]});
    const composer = TestBed.createComponent(SendMessage);
    composer.componentRef.setInput('channelID', message.channelID);
    await composer.whenStable();
    composer.componentInstance.messageText.set('Hello world');
    (composer.debugElement.query(By.directive(MessageComposer)).componentInstance as MessageComposer).onMessageEditorSelectionChange({value: 'Hello world', selectionStart: 6, selectionEnd: 11});
    await composer.whenStable();
    (composer.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button[aria-label="Bold"]')!.click();
    await composer.whenStable();
    let sentText = '';
    composer.componentInstance.messageSubmit.subscribe(value => sentText = value);
    (composer.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button[aria-label="Send message"]')!.click();
    await composer.whenStable();
    expect(sendMessage).toHaveBeenCalledWith('Hello **world**', null, [], [], false, undefined, undefined);
    expect(sentText).toBe('Hello **world**');
    const display = TestBed.createComponent(DiscordMessageFormat);
    display.componentRef.setInput('message', {...message, message: sentText});
    await display.whenStable();
    const text = (display.nativeElement as HTMLElement).querySelector('.message-text')!;
    expect(text.textContent).toBe('Hello world');
    expect(text.querySelector('strong')?.textContent).toBe('world');
  });

  it('uses PM headings, nested emphasis, colors, effects and interactive spoilers, and safely rerenders edits', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, message:
      '# Heading\n**Bold *italic* text** ~strike~ ||secret|| [fg:#E5484D]red[/fg] [bg:#F5E642]highlight[/bg] [wave]wave[/wave] [shake]shake[/shake] [explode]explode[/explode] [bloom]bloom[/bloom]',
    });
    await fixture.whenStable();
    const text = (fixture.nativeElement as HTMLElement).querySelector('.message-text')!;
    expect(text.querySelector('h1')?.textContent).toBe('Heading');
    expect(text.querySelector('strong em')?.textContent).toBe('italic');
    expect(text.querySelector('del')?.textContent).toBe('strike');
    expect(text.querySelector('[style*="color"]')?.textContent).toBe('red');
    expect(text.querySelector('[style*="background-color"]')?.textContent).toBe('highlight');
    for (const effect of ['wave', 'shake', 'explode', 'bloom']) {
      expect(text.querySelector(`.markdown-effect-${effect}`)).not.toBeNull();
    }
    const spoiler = text.querySelector<HTMLButtonElement>('button.markdown-spoiler')!;
    expect(spoiler.getAttribute('aria-expanded')).toBe('false');
    spoiler.click();
    expect(spoiler.getAttribute('aria-expanded')).toBe('true');
    fixture.componentRef.setInput('message', {...message, message: '**Edited** <img src=x onerror="alert(1)"> <script>alert(1)</script>'});
    await fixture.whenStable();
    expect(text.querySelector('strong')?.textContent).toBe('Edited');
    expect(text.querySelector('img, script, [onerror]')).toBeNull();
    expect(text.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(text.querySelector('button.markdown-spoiler')).toBeNull();
  });

  it('shows the message author presence and updates it reactively', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', message);

    await fixture.whenStable();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.user-pfp .status-indicator')?.getAttribute('data-status')).toBe(
      'online',
    );

    user.update((value) => ({...value, status: 'away'}));
    await fixture.whenStable();

    expect(root.querySelector('.user-pfp .status-indicator')?.getAttribute('data-status')).toBe(
      'away',
    );
  });

  it('shows local post times beside authors and in the gutter for grouped messages', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    const today = new Date();
    today.setHours(13, 24, 0, 0);
    fixture.componentRef.setInput('message', {...message, createdAtMs: today.getTime()});
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.message-timestamp [aria-hidden]')?.textContent?.trim()).toBe(today.toLocaleTimeString(undefined, {timeStyle: 'short'}));
    expect(root.querySelector('time')?.getAttribute('datetime')).toBe(today.toISOString());

    const older = new Date(2020, 0, 2, 9, 5);
    fixture.componentRef.setInput('message', {...message, createdAtMs: older.getTime(), isEdited: true});
    await fixture.whenStable();
    expect(root.querySelector('.message-timestamp [aria-hidden]')?.textContent?.trim()).toBe(older.toLocaleString(undefined, {dateStyle: 'short', timeStyle: 'short'}));
    fixture.componentRef.setInput('sameUserAbove', true);
    await fixture.whenStable();
    expect(root.querySelector('.message-timestamp')).toBeNull();
    expect(root.querySelector('.user-pfp time [aria-hidden]')?.textContent?.trim()).toBe(older.toLocaleTimeString(undefined, {timeStyle: 'short'}));
    expect(root.querySelector('time .sr-only')?.textContent).toContain('2020');
    fixture.componentRef.setInput('message', {...message, createdAtMs: today.getTime(), expiresAtMs: Date.now()+60000});
    await fixture.whenStable();
    expect(root.querySelector('.user-pfp .message-expiry')?.getAttribute('aria-label')).toContain('Disappears');
    expect(root.textContent).not.toContain('Disappears');
  });

  it('does not invent a post time when the source timestamp is absent or invalid', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    for (const createdAtMs of [undefined, NaN, -1, Infinity, Number.MAX_SAFE_INTEGER]) {
      fixture.componentRef.setInput('message', {...message, createdAtMs});
      await fixture.whenStable();
      expect((fixture.nativeElement as HTMLElement).querySelector('time')).toBeNull();
    }
  });

  it('shows the original author and only links to source channels the viewer can read', async () => {
    const source = {userID: `pid_${'a'.repeat(51)}a`, channelID: `scope_${'b'.repeat(51)}a`,
      messageID: `post05_${'c'.repeat(64)}`, displayName: 'Original Alice', createdAtMs: 1788964200123};
    const channels = signal([{channelID: source.channelID, name: 'Original board', permissions: 1}]);
    TestBed.overrideProvider(MessageBoardService, {useValue: {userByID: (id: string) => id === source.userID ? null : user(),
      currentUser: () => null, boardChannels: channels, ensureChannelCatalog: vi.fn().mockResolvedValue(undefined)}});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, isForwarded: true, forwardSource: source});
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const card = root.querySelector('.forwarded-message-card')!;
    expect(card.textContent).toContain('Original Alice');
    expect(card.querySelector('time')).not.toBeNull();
    expect(card.querySelector('.message-text')?.textContent).toBe('Hello');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    card.querySelector<HTMLButtonElement>('.forwarded-source-link')!.click();
    expect(navigate).toHaveBeenCalledWith(['/message-boards'], expect.objectContaining({queryParams: {
      selectedChannelID: source.channelID, selectedMessageID: source.messageID, channelTab: 'messages',
    }}));
    channels.update(rows => rows.map(row => ({...row, permissions: 0})));
    await fixture.whenStable();
    expect(card.querySelector('.forwarded-source-link')).toBeNull();
    expect(card.textContent).not.toContain('Original board');
    expect(card.textContent).toContain('Private channel');
    fixture.debugElement.query(By.directive(CommunityForwardAttribution)).componentInstance.openSource();
    expect(navigate).toHaveBeenCalledTimes(1);
  });
});
