import {TestBed} from '@angular/core/testing';
import {Component, signal} from '@angular/core';
import {RouterTestingHarness} from '@angular/router/testing';
import {NavigationEnd, provideRouter, Router} from '@angular/router';
import {MessageBoardService} from '@core/services/message-board.service';
import {describe, expect, it} from 'vitest';
import {MarkdownRendererComponent} from './markdown-renderer';
import {UserService} from '@core/services/user.service';
import {ChannelService} from '@core/services/channel.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {CommunityEmojiService} from '@core/services/community-emoji.service';

describe('provider GIF links', () => {
  it('uses bundled emoji images for Unicode in messages and notification previews', async () => {
    const {element, fixture} = await render('😍 **👍🏽** 👨‍👩‍👧‍👦 🇬🇧 ❤️ 1️⃣ `😍` https://example.org/😍');
    const sources = () => [...element.querySelectorAll('img.markdown-emoji')].map(image => image.getAttribute('src'));
    const expected = ['1f60d', '1f44d-1f3fd', '1f468-200d-1f469-200d-1f467-200d-1f466', '1f1ec-1f1e7', '2764', '31-20e3']
      .map(code => `/twemoji/svg/${code}.svg`);
    expect(sources()).toEqual(expected);
    expect(element.querySelector('code')?.textContent).toBe('😍');
    fixture.componentRef.setInput('previewContext', {});
    await fixture.whenStable();
    expect(sources()).toEqual(expected);
  });
  it('leaves denied URLs as plain text with no links or GIF requests', async () => {
    const {element,fixture}=await render('');
    fixture.componentRef.setInput('renderLinks',false);
    fixture.componentRef.setInput('markdown','https://example.org https://tenor.com/bGYEt.gif [site](https://example.org)');
    await fixture.whenStable();
    expect(element.querySelector('a')).toBeNull();
    expect(element.querySelector('img')).toBeNull();
    expect(element.textContent).toBe('https://example.org https://tenor.com/bGYEt.gif site');
    fixture.componentRef.setInput('renderLinks',true);await fixture.whenStable();
    expect(element.querySelectorAll('a')).toHaveLength(3);
    expect(element.querySelector('img.markdown-gif')).not.toBeNull();
  });

  it('shows the bundled watermark only on loaded KLIPY GIFs', async () => {
    const url='https://static1.klipy.com/cats/hello.gif?sig=a%2Fb&v=1&v=2';
    const {element} = await render(url+' https://tenor.com/bGYEt.gif https://media.giphy.com/media/test/giphy.gif');
    expect(element.querySelectorAll('.markdown-gif-frame')).toHaveLength(3);
    const marks = element.querySelectorAll<HTMLImageElement>('.markdown-klipy-watermark');
    expect(marks).toHaveLength(1);
    const mark = marks[0];
    expect(mark.getAttribute('src')).toBe('/klipy-watermark.svg');
    expect(mark.alt).toBe('Powered by KLIPY');
    const card = mark.closest('a')!;
    expect(card.getAttribute('href')).toBe(url);
    expect(card.querySelector('.markdown-gif')!.getAttribute('src')).toBe(url);
    expect(getComputedStyle(mark).display).toBe('none');
    card.querySelector('.markdown-gif')!.dispatchEvent(new Event('load'));
    expect(getComputedStyle(mark).display).not.toBe('none');
  });

  it('embeds share links alongside text and retains a clickable link on failure', async () => {
    const url = 'https://tenor.com/bGYEt.gif';
    const {element} = await render(`Look ${url}`);
    const image = element.querySelector<HTMLImageElement>('img.markdown-gif')!;
    const link = image.closest('a')!;
    expect(image.getAttribute('data-gif-url')).toBe(url);
    expect(link.href).toBe(url);
    image.dispatchEvent(new Event('load'));
    expect(link.classList.contains('gif-loaded')).toBe(true);
    image.dispatchEvent(new Event('error'));
    expect(link.classList.contains('gif-loaded')).toBe(false);
    expect(link.textContent).toBe(url);
  });

  it('keeps code literal and does not fetch GIFs in notification previews', async () => {
    const url = 'https://tenor.com/bGYEt.gif';
    const {element, fixture} = await render('`' + url + '`');
    expect(element.querySelector('img.markdown-gif')).toBeNull();
    fixture.componentRef.setInput('previewContext', {});
    fixture.componentRef.setInput('markdown', url);
    await fixture.whenStable();
    expect(element.querySelector('img.markdown-gif')).toBeNull();
    expect(element.textContent).toBe(url);
  });
});

async function render(markdown: string) {
  TestBed.configureTestingModule({imports: [MarkdownRendererComponent], providers: [provideRouter([]),
    {provide: UserService, useValue: {getUserByID: () => undefined}},
    {provide: ChannelService, useValue: {getChannelByID: () => undefined}},
    {provide: RoleCatalogService, useValue: {getRole: () => undefined}},
  ]});
  const fixture = TestBed.createComponent(MarkdownRendererComponent);
  fixture.componentRef.setInput('markdown', markdown);
  await fixture.whenStable();
  return {element: fixture.nativeElement as HTMLElement, fixture};
}

describe('community role mentions', () => {
  it.each(['role_' + 'a'.repeat(52), 'protected:1', 'protected:5', '1'.repeat(64)])(
    'updates a mounted mention when the authorized catalog changes for %s', async id => {
      const role = signal<{name:string; color:string} | undefined>(undefined);
      TestBed.configureTestingModule({providers: [
        {provide: CommunityRoleCatalogService, useValue: {getRole: (key:string) => key === id ? role() : undefined}},
      ]});
      const {element, fixture} = await render(`i gave u the <@&${id}> role`);
      expect(element.textContent).toBe('i gave u the @Unknown role role');
      role.set({name:'suffering', color:'#12ab34'});
      await fixture.whenStable();
      expect(element.textContent).toBe('i gave u the @suffering role');
      expect(element.querySelector<HTMLElement>('.markdown-role-mention')!.style
        .getPropertyValue('--channel-mention-color')).toBe('#12ab34');
      role.set(undefined);
      await fixture.whenStable();
      expect(element.textContent).toBe('i gave u the @Unknown role role');
    });
});

describe('emoji-only message size', () => {
  it('uses the shared skeleton until decoded without rebuilding surrounding message text', async () => {
    const source = signal('');
    TestBed.configureTestingModule({providers:[{provide:CommunityEmojiService, useValue:{
      entries:signal([{id:`ce_${'a'.repeat(28)}`, name:'LoadingEmoji'}]), imageUrl:source,
    }}]});
    const {element, fixture} = await render('Before :LoadingEmoji: after');
    const text = element.firstChild;
    const image = element.querySelector('img')!;
    expect(element.querySelector('app-skeleton')).not.toBeNull();
    expect(image.style.visibility).toBe('hidden');
    source.set('data:image/png;base64,aWNvbg==');
    await fixture.whenStable();
    expect(element.firstChild).toBe(text);
    expect(element.querySelector('img')).toBe(image);
    Object.defineProperty(image, 'naturalWidth', {value:32});
    image.decode = () => Promise.resolve();
    image.dispatchEvent(new Event('load'));
    await fixture.whenStable();
    expect(element.querySelector('app-skeleton')).toBeNull();
    expect(image.style.visibility).toBe('visible');
    fixture.componentRef.setInput('markdown', 'Updated :LoadingEmoji: after');
    await fixture.whenStable();
    expect(element.querySelector('img')).toBe(image);
    expect(element.querySelector('app-skeleton')).toBeNull();
    expect(image.style.visibility).toBe('visible');
    source.set('data:image/png;base64,YmFk');
    await fixture.whenStable();
    image.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(image.style.visibility).toBe('hidden');
    expect(element.querySelector('app-skeleton')?.classList.contains('skeleton--animated')).toBe(false);
  });
  it('enlarges recognized emoji messages only when the message surface opts in', async () => {
    const {element, fixture} = await render(':rocket: 😀');
    expect(element.classList.contains('emoji-only')).toBe(false);
    fixture.componentRef.setInput('enlargeEmojiOnly', true);
    await fixture.whenStable();
    expect(element.classList.contains('emoji-only')).toBe(true);
    fixture.componentRef.setInput('markdown', 'Hello :rocket:');
    await fixture.whenStable();
    expect(element.classList.contains('emoji-only')).toBe(false);
    fixture.componentRef.setInput('markdown', ':unknown:');
    await fixture.whenStable();
    expect(element.classList.contains('emoji-only')).toBe(false);
  });
});

const feet = 'scope_' + 'b'.repeat(51) + 'a';
const general = 'scope_' + 'c'.repeat(51) + 'a';
@Component({imports:[MarkdownRendererComponent], template:'<markdown-renderer [markdown]="message" />'})
class MentionRouteFixture {
  readonly message = `<#${feet}> <#${general}>`;
}

describe('Profile chat markdown', () => {
  it('keeps the mounted community and scroll position when clicking channel mentions', async () => {
    const community = 'scope_' + 'd'.repeat(51) + 'a';
    const channels = [{channelID:feet, name:'feet', permissions:1}, {channelID:general, name:'General Chat', permissions:1}];
    TestBed.configureTestingModule({providers:[
      provideRouter([{path:'a/c/:communityId',component:MentionRouteFixture}, {path:'message-boards',component:MentionRouteFixture}]),
      {provide:MessageBoardService,useValue:{boardChannels:()=>channels, selectedChannel:()=>channels[0],
        prototype:{activeCommunity:()=>({community_id:community})}}},
    ]});
    const url = `/a/c/${community}?selectedChannelID=${feet}`;
    const harness = await RouterTestingHarness.create(url);
    const router = TestBed.inject(Router);
    const root = harness.routeNativeElement!;
    const links = root.querySelectorAll<HTMLElement>('[data-channel-id]');
    expect(links.length).toBe(2);
    const navigations: string[] = [];
    router.events.subscribe(event => {if(event instanceof NavigationEnd) navigations.push(event.urlAfterRedirects);});
    root.style.cssText='display:block;height:20px;overflow:auto';
    root.appendChild(document.createElement('div')).style.height='500px';
    root.scrollTop=80;
    links[0].click();
    await harness.fixture.whenStable();
    expect(router.url).toBe(url);
    expect(navigations).toHaveLength(0);
    expect(root.scrollTop).toBe(80);
    links[1].click();
    await harness.fixture.whenStable();
    expect(navigations).toHaveLength(1);
    expect(router.url.split('?')[0]).toBe(url.split('?')[0]);
    expect(router.parseUrl(router.url).queryParams['selectedChannelID']).toBe(general);
    expect(harness.routeNativeElement).toBe(root);
  });

  it('renders and opens a visible scope channel mention and hides it when access is removed', async () => {
    const channelID = 'scope_' + 'b'.repeat(51) + 'a';
    const channels = signal([{channelID, name: 'feet', permissions: 1}]);
    TestBed.configureTestingModule({providers: [provideRouter([]),
      {provide: MessageBoardService, useValue: {boardChannels: channels, prototype: {activeCommunity: () => ({community_id: "test-community"})}}},
      {provide: ChannelService, useValue: {getChannelByID: () => undefined}},
    ]});
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(MarkdownRendererComponent);
    fixture.componentRef.setInput('markdown', `look <#${channelID}>`);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toBe('look #feet');
    root.querySelector<HTMLElement>('[data-channel-id]')!.click();
    expect(navigate).toHaveBeenCalledWith(['/a/c','test-community'], expect.objectContaining({
      queryParams: expect.objectContaining({selectedChannelID: channelID, tab:'messages'}),
    }));
    channels.update(rows => rows.map(channel => ({...channel, permissions: 0})));
    await fixture.whenStable();
    expect(root.textContent).toBe('look #private channel');
    expect(root.querySelector('[data-channel-id]')).toBeNull();
  });

  it('resolves community mentions and opens the mapped account or authorized channel by mouse and keyboard', async () => {
    const identity = 'a'.repeat(64);
    const userID = `profile05_${identity}`;
    const accountID = '12345678-1234-4234-8234-123456789012';
    const bot = signal(false);
    const displayName = signal('Alice');
    const channelID = `scope_${'b'.repeat(51)}a`;
    const channels = signal([{channelID, name: 'General', permissions: 1, mentionColor: '#e879f9' as string | null}]);
    TestBed.configureTestingModule({providers: [provideRouter([]),
      {provide: MessageBoardService, useValue: {currentUser: () => null, userByID: () => ({displayName: 'bot-username'}), boardChannels: channels,
        prototype: {activeCommunity: () => ({community_id: "test-community"}), communityRealtime: () => [{identity_id: identity, account_profile_id: accountID, departed: false, is_bot: bot()}]}}},
      {provide: UserService, useValue: {getUserByID: () => ({displayName: displayName()}), getUserProfile: async () => ({username: "alice"})}},
      {provide: ChannelService, useValue: {getChannelByID: () => undefined}},
      {provide: RoleCatalogService, useValue: {getRole: () => undefined}},
    ]});
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(MarkdownRendererComponent);
    fixture.componentRef.setInput('markdown', `<@${userID}> <#${channelID}>`);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toBe('Alice #General');
    expect(root.querySelector<HTMLElement>('[data-channel-id]')!.style.getPropertyValue('--channel-mention-color')).toBe('#e879f9');
    expect(root.querySelector<HTMLElement>('[data-user-id]')!.style.getPropertyValue('--channel-mention-color')).toBe('');
    for (const mentionColor of [null, '#34d399', '#282524', 'url(https://example.com)']) {
      channels.update(rows => rows.map(row => ({...row, mentionColor})));
      await fixture.whenStable();
      expect(root.querySelector<HTMLElement>('[data-channel-id]')!.style.getPropertyValue('--channel-mention-color'))
        .toBe(mentionColor?.startsWith('#') ? mentionColor : '');
      const fill = root.querySelector<HTMLElement>('[data-channel-id]')!.style.getPropertyValue('--channel-mention-background');
      if (mentionColor?.startsWith('#')) expect(fill).toMatch(/^#[0-9a-f]{6}$/);
      else expect(fill).toBe('');
    }
    root.querySelector<HTMLElement>('[data-user-id]')!.click();
    await fixture.whenStable();
    expect(navigate).toHaveBeenLastCalledWith(['/a/u', 'alice']);
    bot.set(true);
    await fixture.whenStable();
    const botMention = root.querySelector<HTMLElement>('[data-user-id]')!;
    expect(botMention.textContent).toBe('Alice');
    expect(botMention.hasAttribute('role')).toBe(false);
    expect(botMention.hasAttribute('tabindex')).toBe(false);
    navigate.mockClear();
    botMention.click();
    botMention.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    expect(navigate).not.toHaveBeenCalled();
    displayName.set('Updated bot display name');
    await fixture.whenStable();
    expect(root.querySelector('[data-user-id]')?.textContent).toBe('Updated bot display name');
    root.querySelector<HTMLElement>('[data-channel-id]')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    expect(navigate).toHaveBeenLastCalledWith(['/a/c','test-community'], expect.objectContaining({queryParams: expect.objectContaining({selectedChannelID: channelID, tab:'messages'})}));
    channels.set([]); await fixture.whenStable();
    expect(root.textContent).toContain('#private channel');
    expect(root.querySelector('[data-channel-id]')).toBeNull();
  });
  it.each([['wave', '-70ms'], ['explode', '30ms'], ['bloom', '45ms']])('animates standard and community emojis as single %s characters', async (effect, delay) => {
    const id = `ce_${'a'.repeat(28)}`;
    TestBed.configureTestingModule({providers: [{provide: CommunityEmojiService,
      useValue: {entries: signal([{id, name: 'Happy_Cat42'}]), imageUrl: () => 'data:image/png;base64,aWNvbg=='}}]});
    const {element} = await render(`[${effect}]A**:rocket:**:Happy_Cat42:B[/${effect}]`);
    const characters = element.querySelectorAll<HTMLElement>(`.markdown-effect-${effect}-character`);
    expect(characters).toHaveLength(4);
    expect(characters[1].querySelector('img')?.getAttribute('alt')).toBe(':rocket:');
    expect(characters[2].querySelector('img')?.getAttribute('alt')).toBe(':Happy_Cat42:');
    expect(characters[1].style.getPropertyValue('--markdown-effect-delay')).toBe(delay);
    expect(characters[3].textContent).toBe('B');
    if (effect === 'explode') {
      expect(characters[1].style.getPropertyValue('--markdown-explode-x')).toBe('-0.15em');
      expect(characters[1].style.getPropertyValue('--markdown-explode-y')).toBe('-0.8em');
    }
  });
  it('preserves historical message images after rename and prefers current names over aliases', async () => {
    const id = `ce_${'a'.repeat(28)}`, other = `ce_${'b'.repeat(28)}`;
    const entries = signal<{id:string;name:string;aliases:string[]}[]>([{id,name:'Original',aliases:[]}]);
    TestBed.configureTestingModule({providers:[{provide:CommunityEmojiService,useValue:{entries,imageUrl:(key:string)=>key===id?'data:image/png;base64,aWNvbg==':'data:image/png;base64,b3RoZXI='}}]});
    const {element,fixture}=await render(':Original: :Renamed:');
    expect(element.querySelectorAll('img')).toHaveLength(1);
    entries.set([{id,name:'Renamed',aliases:['Original']}]); await fixture.whenStable();
    expect([...element.querySelectorAll('img')].map(img=>img.getAttribute('src'))).toEqual(['data:image/png;base64,aWNvbg==','data:image/png;base64,aWNvbg==']);
    entries.set([{id,name:'Renamed',aliases:['Original']},{id:other,name:'Original',aliases:[]}]); await fixture.whenStable();
    expect(element.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,b3RoZXI=');
    entries.set([]); await fixture.whenStable(); expect(element.querySelector('img')).toBeNull();
  });
  it('renders standard and community shortcodes safely inside formatting and updates loaded images', async () => {
    const id = `ce_${'a'.repeat(28)}`;
    const entries = signal([{id, name: 'Happy_Cat42'}]);
    const images = signal(new Map<string, string>());
    TestBed.configureTestingModule({providers: [{provide: CommunityEmojiService,
      useValue: {entries, images, imageUrl: (key: string) => images().get(key) ?? ''}}]});
    const {element, fixture} = await render('**:Happy_Cat42:** [wave]:rocket:[/wave] ||:heart:|| :unknown: \\:rocket: `:rocket:` https://example.com/:rocket:');
    expect(element.querySelectorAll('img')).toHaveLength(3);
    expect(element.querySelector('strong img')?.getAttribute('alt')).toBe(':Happy_Cat42:');
    expect(element.querySelector('.markdown-effect-wave img')?.getAttribute('src')).toBe('/twemoji/svg/1f680.svg');
    expect(element.querySelector('.markdown-spoiler img')?.getAttribute('src')).toBe('/twemoji/svg/2764.svg');
    expect(element.textContent).toContain(':unknown: \\:rocket: :rocket: https://example.com/:rocket:');
    images.set(new Map([[id, 'data:image/png;base64,aWNvbg==']]));
    await fixture.whenStable();
    expect(element.querySelector('strong img')?.getAttribute('src')).toBe('data:image/png;base64,aWNvbg==');
    entries.set([]);
    images.set(new Map());
    await fixture.whenStable();
    expect(element.querySelector('strong')?.textContent).toBe(':Happy_Cat42:');
  });
  it('preserves emphasis and spoiler controls while treating raw markup as text', async () => {
    const {element} = await render('**Bold** ||Secret|| <img src="bad" onerror="alert(1)"> & text');
    expect(element.querySelector('strong')?.textContent).toBe('Bold');
    expect(element.querySelector('img')).toBeNull();
    expect(element.textContent).toContain('<img src="bad" onerror="alert(1)"> & text');
    const spoiler = element.querySelector('button')!;
    expect(spoiler.getAttribute('aria-expanded')).toBe('false');
    spoiler.click();
    expect(spoiler.getAttribute('aria-expanded')).toBe('true');
    expect(spoiler.querySelector('span')?.getAttribute('aria-hidden')).toBe('false');
  });

  it('decodes escaped message text once without turning entities into elements', async () => {
    const {element} = await render('&lt;strong&gt;literal&lt;/strong&gt;');
    expect(element.querySelector('strong')).toBeNull();
    expect(element.textContent).toBe('&lt;strong&gt;literal&lt;/strong&gt;');
  });
});

it('renders underline, lists, subtext and literal fenced code through the DOM allowlist', async () => {
  const {element} = await render('__under__\n- one\n- two\n3. three\n4. four\n-# small\n```ts\n**literal** <script>\n```');
  expect(element.querySelector('u')?.textContent).toBe('under');
  expect(element.querySelectorAll('ul li')).toHaveLength(2);
  expect(element.querySelectorAll('ol li')).toHaveLength(2);
  expect(element.querySelector('ol')?.getAttribute('start')).toBe('3');
  expect(element.querySelector('.markdown-subtext')?.textContent).toBe('small');
  expect(element.querySelector('pre code')?.textContent).toBe('**literal** <script>');
  expect(element.querySelector('script, pre strong')).toBeNull();
});

it('mounts Spartan code blocks, keeps controls on updates and removes stale blocks', async () => {
  const {element, fixture} = await render('```ts\nconst value = "<b>literal</b>";\n```');
  expect(element.querySelector('hlm-code-block')).not.toBeNull();
  expect(element.querySelector('hlm-code-block-title')?.textContent).toContain('TypeScript');
  const wrap = element.querySelector<HTMLButtonElement>('[aria-label="Wrap lines"]')!;
  wrap.click(); await fixture.whenStable();
  expect(element.querySelector('pre')?.getAttribute('data-wrap')).toBe('true');
  fixture.componentRef.setInput('markdown', '```js\nchanged\n```');
  await fixture.whenStable();
  expect(element.querySelector('pre code')?.textContent).toBe('changed');
  expect(element.querySelector('pre')?.getAttribute('data-wrap')).toBe('true');
  fixture.componentRef.setInput('markdown', 'plain'); await fixture.whenStable();
  expect(element.querySelector('message-code-block')).toBeNull();
});
