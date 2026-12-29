import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {provideRouter, Router} from '@angular/router';
import {BotEmbed} from './bot-embed.component';
import {MarkdownRenderer} from '@shared/components/markdown-renderer/markdown-renderer.component';
import {UserService} from '@core/services/user.service';
import {ChannelService} from '@core/services/channel.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {CommunityEmojiService} from '@core/services/community-emoji.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {BotCommandsService} from '@core/services/bot-commands.service';
import {validateBotEmbed, type BotEmbedNode} from '@core/interfaces/bot-embed';

const node = (tag: string, text = '', children: BotEmbedNode[] = []): BotEmbedNode => ({tag, text, children, styles: {}, arguments: {}, command: null});
const channelID = `scope_${'a'.repeat(51)}a`;
const privateID = `scope_${'c'.repeat(51)}a`;
const raw = `**Hello** <@pid_${'e'.repeat(51)}a> <#${channelID}> <#${privateID}> :custom_cat: [Link](https://example.com/a?b=1&c=2) ||Secret||\n\n\`\`\`js\n<script>alert(1)</script> **literal**\n\`\`\`\n[bad](javascript:alert(1))`;
const embed = (value: string) => node('div', '', [node('formatted-message', '', [node('text', value)])]);

describe('formatted-message in the production embed component', () => {
  it.each([false, true])('uses the chat renderer, authorized mentions and assets (ephemeral=%s)', async ephemeral => {
    const channels = signal([{channelID, name: 'General', permissions: 1}]);
    const images = signal('/custom-cat.png');
    const commands = {submit: vi.fn()};
    TestBed.configureTestingModule({providers: [provideRouter([]),
      {provide: BotCommandsService, useValue: commands},
      {provide: MessageBoardService, useValue: {currentUser: () => null, userByID: () => ({displayName: 'Alice'}), boardChannels: channels,
        prototype: {activeCommunity: () => ({community_id: 'test-community'}), communityRealtime: () => []}}},
      {provide: UserService, useValue: {getUserByID: () => ({displayName: 'Alice'})}},
      {provide: ChannelService, useValue: {getChannelByID: () => undefined}},
      {provide: RoleCatalogService, useValue: {getRole: () => undefined}},
      {provide: CommunityEmojiService, useValue: {entries: () => [{id: 'cat', name: 'custom_cat'}], imageUrl: () => images()}},
    ]});
    const chat = TestBed.createComponent(MarkdownRenderer);
    chat.componentRef.setInput('markdown', raw); chat.componentRef.setInput('enlargeEmojiOnly', true);
    const card = TestBed.createComponent(BotEmbed);
    const message = {messageID: 'post05_test', channelID, userID: 'profile05_bot', message: '', state: 'ready', validationState: 'committed', ephemeral};
    card.componentRef.setInput('message', {...message, embed: embed(raw)});
    await chat.whenStable();
    await card.whenStable();
    const element = () => (card.nativeElement as HTMLElement).shadowRoot!.querySelector('embed-formatted-message')!.shadowRoot!.querySelector('markdown-renderer')!;
    const normalized = (e: Element) => e.innerHTML.replace(/ _ngcontent-[^= ]+=""/gu, '')
      .replace(/--skeleton-shimmer-delay: -?\d+ms;/gu, '');
    expect(normalized(element())).toBe(normalized(chat.nativeElement));
    expect(element().querySelector('strong')?.textContent).toBe('Hello');
    expect(element().textContent).toContain('#private channel');
    expect(element().querySelector('img')?.getAttribute('src')).toBe('/custom-cat.png');
    expect(element().querySelector('pre code')?.textContent).toContain('<script>alert(1)</script> **literal**');
    expect(element().querySelector('script')).toBeNull();
    expect(element().querySelectorAll('a')).toHaveLength(1);
    expect(element().querySelector('a')?.getAttribute('rel')).toBe('noopener noreferrer');
    const spoiler = element().querySelector<HTMLButtonElement>('button')!;
    spoiler.click(); expect(spoiler.getAttribute('aria-expanded')).toBe('true');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    (element().querySelector('[data-channel-id]') as HTMLElement).click(); expect(navigate).toHaveBeenCalledTimes(1);
    channels.set([]); images.set('/new-cat.png'); await card.whenStable();
    expect(element().textContent).not.toContain('#General');
    expect(normalized(element())).toBe(normalized(chat.nativeElement));
    expect(commands.submit).not.toHaveBeenCalled();
    card.componentRef.setInput('message', {...message, embed: embed('Changed ||secret||')}); await card.whenStable();
    expect(element().textContent).toBe('Changed secret');
    card.componentRef.setInput('message', {...message, state: 'locked', embed: embed(raw)}); await card.whenStable();
    expect((card.nativeElement as HTMLElement).shadowRoot!.querySelector('embed-formatted-message')).toBeNull();
    card.destroy(); chat.destroy();
  });

  it('rejects nested markup and oversized text at the desktop boundary', () => {
    expect(() => validateBotEmbed(node('div', '', [node('formatted-message', '', [node('strong')])]))).toThrow();
    expect(() => validateBotEmbed(embed('a'.repeat(65536)))).toThrow();
  });
});
