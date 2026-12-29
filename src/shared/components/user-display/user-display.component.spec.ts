import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {TestBed} from '@angular/core/testing';
import {Component, signal, ViewContainerRef} from '@angular/core';
import {MentionUserAvatars} from './mention-user-avatars';
import type {UserDisplaySnapshot} from './user-display';
import {provideRouter, Router} from '@angular/router';
import type {BoardUser} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {UserService as AccountUserService} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
import {ApiError} from '@core/services/api.service';
import {MediaService, type MediaAsset} from '@core/services/media.service';
import {embedProfileId, toUUIDv4} from '@core/utils/uuid.utils';
import {OverlayService} from '../../overlay';
import {EmbedMemberAvatar} from '../bot-embed/member-avatar.component';

const ONLINE_USER: BoardUser = {
  userID: `profile05_${'b'.repeat(64)}`,
  username: 'test-user',
  displayName: 'Test User',
  status: 'online',
  profilePicture: {backgroundColor: '#123456'},
};

describe('UserDisplay', () => {
  beforeEach(() => TestBed.configureTestingModule({providers: [
    {provide: CommunityRoleIconsService, useValue: {forMember: () => null}},
  {provide: CommunityProfileService, useValue: {isBot: () => false, retain: () => () => {}, accountID: () => 'c'.repeat(64)}},
  ]}));
  it.runIf(typeof ResizeObserver !== 'undefined')('centers a mention avatar while the profile loads and after it resolves', async () => {
    @Component({template: '<span class="markdown-mention" data-user-id="test" style="font:14px/24px Arial">Unknown user</span>'})
    class MentionHost {}
    const profile = signal<UserDisplaySnapshot | undefined>(undefined);
    TestBed.configureTestingModule({providers: [provideRouter([]),
      {provide: MessageBoardService, useValue: {userByID: () => null, currentUser: () => null}},
      {provide: AccountUserService, useValue: {myUser: () => null, getUserByID: () => profile()}},
      {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    ]});
    const fixture = TestBed.createComponent(MentionHost);
    await fixture.whenStable();
    const chip: HTMLElement = fixture.nativeElement.querySelector('.markdown-mention');
    const avatars = new MentionUserAvatars(fixture.debugElement.injector.get(ViewContainerRef));
    const avatar = avatars.get(ONLINE_USER.userID);
    chip.prepend(avatar);
    const offset = () => {
      const picture = avatar.querySelector('.pfp')!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(chip.lastChild!);
      const label = range.getBoundingClientRect();
      expect(picture.height).toBe(14);
      return Math.abs(picture.top + picture.height / 2 - label.top - label.height / 2);
    };
    await fixture.whenStable();
    expect.soft(offset()).toBeLessThanOrEqual(1);
    profile.set({displayName: 'Rubie', profilePicture: {backgroundColor: '#123456'}});
    chip.lastChild!.textContent = 'Rubie';
    await fixture.whenStable();
    expect(avatar.querySelector('.avatar-initials')?.textContent?.trim()).toBe('R');
    expect(offset()).toBeLessThanOrEqual(1);
  });
  it('uses the unknown avatar in chat and welcome cards until the member resolves', async () => {
    const member = 'ab'.repeat(32);
    const profile = signal<UserDisplaySnapshot | undefined>(undefined);
    TestBed.configureTestingModule({providers: [provideRouter([]),
      {provide: MessageBoardService, useValue: {userByID: () => null, currentUser: () => null}},
      {provide: AccountUserService, useValue: {myUser: () => null, getUserByID: () => profile()}},
      {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    ]});
    const chat = TestBed.createComponent(UserDisplay);
    chat.componentRef.setInput('userID', embedProfileId(member));
    chat.componentRef.setInput('profilePictureSize', 40);
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const welcome = TestBed.createComponent(EmbedMemberAvatar);
    vi.unstubAllGlobals();
    welcome.componentRef.setInput('memberID', member);
    welcome.componentInstance.size.set(70);
    await welcome.whenStable();
    const roots: ParentNode[] = [chat.nativeElement, welcome.nativeElement.shadowRoot];
    for (const root of roots) {
      const avatar = root.querySelector<HTMLElement>('.pfp')!;
      expect(avatar.classList.contains('pfp--unknown')).toBe(true);
      expect(avatar.style.backgroundColor).toBe('');
      expect(avatar.querySelector('ng-icon[name="lucideUserQuestionMark"] svg')).not.toBeNull();
      expect(avatar.textContent?.trim()).toBe('');
    }
    profile.set({displayName: 'Test User', profilePicture: {backgroundColor: '#123456'}});
    await chat.whenStable();
    for (const root of roots) {
      expect(root.querySelector('.avatar-initials')?.textContent?.trim()).toBe('TU');
    }
  });
  it('animates only when opted in and synchronizes after enabling or recreating the name', async () => {
    TestBed.configureTestingModule({providers: [provideRouter([]),
      {provide: MessageBoardService, useValue: {userByID: () => ONLINE_USER, currentUser: () => null}},
      {provide: AccountUserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
      {provide: PresenceService, useValue: {statusForUser: () => 'online'}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    ]});
    class NameAnimation {
      startTime = 2500;
      constructor(readonly animationName: string) {}
    }
    vi.stubGlobal('CSSAnimation', NameAnimation);
    const fixture = TestBed.createComponent(UserDisplay);
    try {
      fixture.componentRef.setInput('profilePreview', {displayName: 'Animated name', displayNameStyle: {
        effect: 'gradient', type: 'horizontal', animationSpeed: 8,
        colorStop1: '#123456', colorStop2: '#abcdef', letterSpacing: 0,
      }});
      fixture.componentRef.setInput('showProfilePicture', false);
      await fixture.whenStable();
      const start = (element: HTMLElement) => {
        const animation = new NameAnimation('display-name-gradient-loop');
        const unrelated = new NameAnimation('unrelated');
        Object.defineProperty(element, 'getAnimations', {value: () => [animation, unrelated]});
        const event = new Event('animationstart');
        Object.defineProperties(event, {animationName: {value: animation.animationName}, pseudoElement: {value: ''}});
        element.dispatchEvent(event);
        expect(animation.startTime).toBe(0);
        expect(unrelated.startTime).toBe(2500);
      };
      const original = fixture.nativeElement.querySelector('.display-name-fill') as HTMLElement;
      expect(original.style.animationName).toBe('none');
      expect(original.style.backgroundImage).not.toContain('--display-name-gradient-phase');
      fixture.componentRef.setInput('animateDisplayName', true); await fixture.whenStable();
      expect(original.style.animationName).toBe('display-name-gradient-loop');
      expect(original.style.animationDuration).toBe('4s');
      expect(original.style.animationIterationCount).toBe('infinite');
      expect(original.style.animationTimingFunction).toBe('linear');
      start(original);
      fixture.componentRef.setInput('animateDisplayName', false); await fixture.whenStable();
      expect(original.style.animationName).toBe('none');
      expect(fixture.nativeElement.querySelector('.display-name-fill')).toBe(original);
      fixture.componentRef.setInput('animateDisplayName', true); await fixture.whenStable();
      fixture.componentRef.setInput('showDisplayName', false); await fixture.whenStable();
      fixture.componentRef.setInput('showDisplayName', true); await fixture.whenStable();
      const recreated = fixture.nativeElement.querySelector('.display-name-fill') as HTMLElement;
      expect(recreated).not.toBe(original);
      start(recreated);
    } finally {fixture.destroy(); vi.unstubAllGlobals();}
  });
  it('marks verified bots beside their names, updates live and omits the marker for avatar-only displays', async () => {
    const bot = signal(false);
    const badge = signal<{roleId: string; name: string; url: string} | null>({roleId: 'role-1', name: 'Helpers', url: 'data:image/png;base64,AAAA'});
    TestBed.overrideProvider(CommunityRoleIconsService, {useValue: {forMember: () => badge()}});
    const isBot = vi.fn(() => bot());
    const accountID = 'c'.repeat(64);
    TestBed.overrideProvider(CommunityProfileService, {useValue: {retain: () => () => {}, accountID: () => accountID, isBot}});
    TestBed.configureTestingModule({providers: [provideRouter([]),
      {provide: MessageBoardService, useValue: {userByID: () => ONLINE_USER, currentUser: () => null}},
      {provide: AccountUserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
      {provide: PresenceService, useValue: {statusForUser: () => 'online'}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    ]});
    const fixture = TestBed.createComponent(UserDisplay);
    fixture.componentRef.setInput('userID', ONLINE_USER.userID);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.bot-indicator')).toBeNull();
    expect(root.querySelectorAll(`a[href="/a/u/${ONLINE_USER.username}"]`)).toHaveLength(2);
    expect(root.querySelector('.display-name img.role-icon')?.getAttribute('alt')).toBe('Role: Helpers');
    expect(root.querySelector('.display-name--role')).not.toBeNull();
    fixture.componentRef.setInput('showRoleIcon', false); await fixture.whenStable();
    expect(root.querySelector('img.role-icon')).toBeNull();
    expect(root.querySelector('.display-name--role')).toBeNull();
    fixture.componentRef.setInput('showRoleIcon', true); await fixture.whenStable();
    expect(root.querySelector('img.role-icon')).not.toBeNull();
    bot.set(true); await fixture.whenStable();
    expect(root.querySelectorAll('a[href]')).toHaveLength(0);
    expect(root.querySelector('.user-display-container--clickable')).toBeNull();
    expect(root.querySelector('[aria-label="View user profile"]')).toBeNull();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');
    for (const element of root.querySelectorAll<HTMLElement>('.display-name, .profile-picture-container')) {
      element.click();
      element.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    }
    expect(navigate).not.toHaveBeenCalled();
    expect(root.querySelector('.display-name .bot-indicator')?.getAttribute('aria-label')).toBe('Bot (automated system)');
    expect(root.querySelector('img.role-icon')).toBeNull();
    expect(root.querySelector('.display-name--role')).toBeNull();
    badge.set(null); await fixture.whenStable();
    expect(root.querySelector('img.role-icon')).toBeNull();
    expect(root.querySelector('.bot-indicator')).not.toBeNull();
    expect(isBot).toHaveBeenCalledWith('b'.repeat(64));
    fixture.componentRef.setInput('showDisplayName', false);
    await fixture.whenStable();
    expect(root.querySelector('.username .bot-indicator')).not.toBeNull();
    fixture.componentRef.setInput('showUsername', false);
    await fixture.whenStable();
    expect(root.querySelector('.bot-indicator')).toBeNull();
    expect(root.querySelector('a[href]')).toBeNull();
    fixture.componentRef.setInput('showDisplayName', true);bot.set(false);
    await fixture.whenStable();
    expect(root.querySelector('.bot-indicator')).toBeNull();
    expect(root.querySelectorAll(`a[href="/a/u/${ONLINE_USER.username}"]`)).toHaveLength(2);
  });

  it('shows initials and the profile color when an offline avatar is unavailable, then recovers when its image arrives', async () => {
    const mediaID = toUUIDv4('11111111-1111-4111-8111-111111111111');
    const presence = signal<'unknown' | 'online'>('unknown');
    const asset = signal<MediaAsset | undefined>(undefined);
    const load = vi.fn(async () => {throw new ApiError('Unavailable', 404, 'Not Found', '', null);});
    TestBed.configureTestingModule({providers: [provideRouter([]),
      {provide: MessageBoardService, useValue: {userByID: () => null, currentUser: () => null}},
      {provide: AccountUserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
      {provide: PresenceService, useValue: {statusForUser: () => presence()}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
      {provide: MediaService, useValue: {getMediaAssetByID: () => asset(), APILoadMediaAssetByID: load}},
      {provide: OverlayService, useValue: {}},
    ]});
    const fixture = TestBed.createComponent(UserDisplay);
    fixture.componentRef.setInput('userSnapshot', {...ONLINE_USER, status: 'unknown',
      profilePicture: {imageMediaID: mediaID, backgroundColor: '#123456'}});
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.querySelector('.media-fallback')).not.toBeNull();
    });
    const fallback = root.querySelector<HTMLElement>('.media-fallback .avatar-fallback');
    expect(load).toHaveBeenCalledWith(mediaID, {avatarOwner: 'c'.repeat(64), force: false});
    expect(fallback?.textContent?.trim()).toBe('TU');
    expect(fallback?.style.backgroundColor).toBe('rgb(18, 52, 86)');
    expect(root.querySelector('.status-indicator')?.getAttribute('data-status')).toBe('unknown');
    expect(root.querySelector('.status-indicator')?.getAttribute('title')).toBe('Presence unavailable');
    presence.set('online');
    await fixture.whenStable();
    expect(root.querySelector('.status-indicator')?.getAttribute('title')).toBe('online');
    const url = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==';
    asset.set({mediaID, url, mimeType: 'image/png', fileSizeBytes: 70, uploadStatus: 'ready'});
    await fixture.whenStable();
    const image = root.querySelector<HTMLImageElement>('img.full-resolution');
    expect(image?.getAttribute('src')).toBe(url);
    image!.dispatchEvent(new Event('load'));
    await fixture.whenStable();
    expect(root.querySelector('.media-fallback')).toBeNull();
    expect(image!.classList.contains('loaded')).toBe(true);
    fixture.destroy();
  });
  it('uses PM rendering for a remote call identity and refreshes it from the cached account profile', async () => {
    const id = 'c'.repeat(64);
    const cached = signal<UserDisplaySnapshot | undefined>(undefined);
    const getUserByID = vi.fn(() => cached());
    TestBed.configureTestingModule({providers: [provideRouter([]),
      {provide: MessageBoardService, useValue: {userByID: () => ONLINE_USER, currentUser: () => null}},
      {provide: AccountUserService, useValue: {myUser: () => null, getUserByID}},
      {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    ]});
    const fixture = TestBed.createComponent(UserDisplay);
    fixture.componentRef.setInput('userID', `profile_${'b'.repeat(64)}`);
    fixture.componentRef.setInput('profilePictureSize', 40);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const renderer = root.querySelector('pm-user-display');
    expect(renderer).not.toBeNull();
    expect(getUserByID).toHaveBeenCalledWith(id);
    expect(root.querySelector('a.profile-picture-container')?.getAttribute('href')).toBe(`/a/u/${ONLINE_USER.username}`);
    expect(root.querySelector('.avatar-initials')?.textContent?.trim()).toBe('TU');
    expect(root.querySelector('.status-indicator')?.getAttribute('data-status')).toBe('online');
    cached.set({userID: id as UserDisplaySnapshot['userID'], displayName: 'Updated Person', username: 'test-user',
      profilePicture: {backgroundColor: '#abcdef'}});
    await fixture.whenStable();
    expect(root.querySelector('pm-user-display')).toBe(renderer);
    expect(root.querySelector('.avatar-initials')?.textContent?.trim()).toBe('UP');
    expect(root.querySelector<HTMLElement>('.pfp')?.style.backgroundColor).toBe('rgb(171, 205, 239)');
    expect(root.querySelector<HTMLElement>('.pfp')?.style.clipPath).toContain('path(');
    cached.update(user => ({...user, presenceVisible: false}));
    await fixture.whenStable();
    expect(root.querySelector('.status-indicator')).toBeNull();
    expect(root.querySelector<HTMLElement>('.pfp')?.style.clipPath).toBe('');
    cached.update(user => ({...user, presenceVisible: true}));
    await fixture.whenStable();
    expect(root.querySelector('.status-indicator')).not.toBeNull();
    fixture.destroy();
  });

  it('does not link a community identity to an unverified account with the same raw ID', async () => {
    TestBed.overrideProvider(CommunityProfileService, {useValue: {isBot: () => false, retain: () => () => {}, accountID: () => undefined}});
    const getUserByID = vi.fn();
    TestBed.configureTestingModule({providers: [
      {provide: MessageBoardService, useValue: {userByID: () => ONLINE_USER, currentUser: () => null}},
      {provide: AccountUserService, useValue: {myUser: () => null, getUserByID}},
    ]});
    TestBed.overrideComponent(UserDisplay, {set: {template: '', imports: []}});
    const fixture = TestBed.createComponent(UserDisplay);
    fixture.componentRef.setInput('userSnapshot', ONLINE_USER);
    await fixture.whenStable();
    expect(fixture.componentInstance.profile()?.userID).toBeUndefined();
    expect(getUserByID).not.toHaveBeenCalled();
  });

  it('renders a visible status indicator for a user snapshot', async () => {
    TestBed.configureTestingModule({
      imports: [UserDisplay],
      providers: [
        provideRouter([]),
        {provide: MessageBoardService, useValue: {userByID: () => null, currentUser: () => null}},
        {provide: AccountUserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
        {provide: PresenceService, useValue: {statusForUser: () => 'online'}},
        {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
      ],
    });
    const fixture = TestBed.createComponent(UserDisplay);
    fixture.componentRef.setInput('userSnapshot', ONLINE_USER);
    fixture.componentRef.setInput('clickable', false);

    await fixture.whenStable();

    const indicator = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      '.status-indicator',
    );
    expect((fixture.nativeElement as HTMLElement).querySelector('pm-user-display')).not.toBeNull();
    expect(indicator?.getAttribute('aria-label')).toBe('Presence: online');
    expect((fixture.nativeElement as HTMLElement).querySelector('.avatar-initials')?.textContent?.trim()).toBe('TU');
  });

  it('maps the local community author ID to the account profile without trusting matching usernames', async () => {
    const profile = {userID: 'a'.repeat(64), username: ONLINE_USER.username};
    const local = {...ONLINE_USER, userID: 'profile04_local'};
    TestBed.configureTestingModule({imports: [UserDisplay], providers: [
      provideRouter([]),
      {provide: MessageBoardService, useValue: {userByID: () => null, currentUser: () => local}},
      {provide: AccountUserService, useValue: {myUser: () => profile}},
    ]});
    TestBed.overrideComponent(UserDisplay, {set: {template: '', imports: []}});
    const fixture = TestBed.createComponent(UserDisplay);
    fixture.componentRef.setInput('userSnapshot', ONLINE_USER);
    await fixture.whenStable();
    expect(fixture.componentInstance.accountProfile()).toBeNull();
    fixture.componentRef.setInput('userSnapshot', {...local, username: 'an-older-name'});
    await fixture.whenStable();
    expect(fixture.componentInstance.accountProfile()).toBe(profile);
    fixture.componentRef.setInput('userID', ONLINE_USER.userID);
    await fixture.whenStable();
    expect(fixture.componentInstance.accountProfile()).toBeNull();
  });
});
