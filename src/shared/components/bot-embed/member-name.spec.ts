import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {provideRouter, Router} from '@angular/router';
import {BotEmbed} from './bot-embed.component';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {UserService} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
import type {UserDisplaySnapshot} from '../user-display/user-display';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {BotCommandsService} from '@core/services/bot-commands.service';
import {validateBotEmbed, type BotEmbedNode} from '@core/interfaces/bot-embed';
import {embedProfileId,toUUID} from '@core/utils/uuid.utils';

const member = 'ab'.repeat(32), account = toUUID(embedProfileId(member));
const node = (tag: string, children: BotEmbedNode[] = [], attributes?: Record<string, string>): BotEmbedNode =>
  ({tag, text: '', children, styles: {}, arguments: {}, command: null, ...(attributes ? {attributes} : {})});
const embed = (id: string) => node('div', [node('member-name', [], {'data-member-id': id})]);

describe('member-name uses the normal author component', () => {
  it.each([false, true])('follows profile changes, access, navigation and fallback (ephemeral=%s)', async ephemeral => {
    const profile = signal<UserDisplaySnapshot | undefined>({userID: account, username:'alice', displayName: 'Alice',
      displayNameStyle: {effect: 'gradient', type: 'horizontal', colorStop1: '#22d3ee', colorStop2: '#f472b6', animationSpeed: 8, letterSpacing: 0}});
    const blocked = signal(false), linked = signal(true), release = vi.fn();
    const bot = signal(false);
    const retain = vi.fn(() => release), submit = vi.fn();
    TestBed.configureTestingModule({providers: [provideRouter([]),
      {provide: MessageBoardService, useValue: {currentUser: () => null, userByID: () => null}},
      {provide: UserService, useValue: {myUser: () => null, getUserByID: () => profile()}},
      {provide: CommunityProfileService, useValue: {retain, isBot: bot, accountID: (id: string) => linked() && id === account ? account : undefined}},
      {provide: CommunityRoleIconsService, useValue: {forMember: () => null}},
      {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => blocked()}},
      {provide: BotCommandsService, useValue: {submit}},
    ]});
    const normal = TestBed.createComponent(UserDisplay);
    for (const [key, value] of Object.entries({userID: account, animateDisplayName: true, showProfilePicture: false, showUsername: false, showActivityStatus: false})) normal.componentRef.setInput(key, value);
    const card = TestBed.createComponent(BotEmbed);
    const message = {messageID: 'post05_card', userID: 'profile05_bot', channelID: `channel05_${'cd'.repeat(32)}`, message: '', state: 'ready', validationState: 'committed', ephemeral};
    card.componentRef.setInput('message', {...message, embed: embed(member)});
    await card.whenStable();
    const root = () => (card.nativeElement as HTMLElement).shadowRoot!.querySelector('embed-member-name')!.shadowRoot!;
    const describe = (root: ParentNode) => ({text: root.querySelector('.display-name-fill')?.textContent,
      href: root.querySelector('a.display-name')?.getAttribute('href'),
      fill: root.querySelector('.display-name-fill')?.getAttribute('style')?.replace(/animation-delay:[^;]+;?/g, ''),
      outline: root.querySelector('.display-name-outline')?.getAttribute('style')});
    expect(describe(root())).toEqual(describe(normal.nativeElement));
    expect(describe(root()).text).toBe('Alice');
    expect(describe(root()).fill).toContain('linear-gradient');
    expect(root().querySelector('.profile-picture-container')).toBeNull();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    root().querySelector<HTMLAnchorElement>('a.display-name')!.click();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate.mock.calls[0][0].toString()).toContain('/a/u/alice');
    bot.set(true); await card.whenStable();
    expect(describe(root()).href).toBeNull();
    expect(describe(root()).fill).toContain('linear-gradient');
    expect(root().querySelector('.bot-indicator')).not.toBeNull();
    navigate.mockClear();
    root().querySelector<HTMLAnchorElement>('a.display-name')!.click();
    expect(navigate).not.toHaveBeenCalled();
    bot.set(false); await card.whenStable();
    expect(describe(root()).href).toContain('/a/u/alice');
    profile.set({...profile(), displayName: 'Alice renamed', displayNameStyle: {effect: 'solid', colorStop1: '#abcdef', letterSpacing: 1}});
    await card.whenStable();
    expect(describe(root())).toEqual(describe(normal.nativeElement));
    expect(describe(root()).text).toBe('Alice renamed');
    expect(describe(root()).fill).toContain('rgb(171, 205, 239)');
    blocked.set(true); await card.whenStable();
    expect(describe(root()).href).toBeNull();
    expect(describe(root())).toEqual(describe(normal.nativeElement));
    linked.set(false); profile.set(undefined); await card.whenStable();
    expect(describe(root()).text).toBe('Unknown user');
    expect(describe(root()).href).toBeNull();
    expect(describe(root())).toEqual(describe(normal.nativeElement));
    card.componentRef.setInput('message', {...message, embed: embed(`profile05_${'ef'.repeat(32)}`)}); await card.whenStable();
    expect(retain).toHaveBeenCalledWith(embedProfileId('ef'.repeat(32)));
    card.componentRef.setInput('message', {...message, embed: embed(member), state: 'locked'}); await card.whenStable();
    expect((card.nativeElement as HTMLElement).shadowRoot!.querySelector('embed-member-name')).toBeNull();
    expect(release).toHaveBeenCalled(); expect(submit).not.toHaveBeenCalled();
    card.destroy(); normal.destroy();
  });

  it('rejects names, arbitrary profile routes, zero IDs and supplied child content', () => {
    for (const value of ['', 'Alice', account, '0'.repeat(64), '../users/me', `profile05_${'0'.repeat(64)}`]) expect(() => validateBotEmbed(embed(value))).toThrow();
    const tree = embed(member); tree.children[0].children = [{...node('text'), text: 'Forged'}];
    expect(() => validateBotEmbed(tree)).toThrow();
    expect(() => validateBotEmbed(embed('profile05_'+member))).not.toThrow();
  });
});
