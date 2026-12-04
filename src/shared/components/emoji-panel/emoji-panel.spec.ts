import {MessageBoardService} from '@core/services/message-board.service';
import {TestBed} from '@angular/core/testing';
import {CommunityEmojiService} from '@core/services/community-emoji.service';
import {TRUSTED_OPAQUE_HANDLE_PICKER, type AttachmentPickResult} from '@core/services/file-access/opaque-handle-picker';
import axe from 'axe-core';
import {Component, input, signal} from '@angular/core';
import type {BoardMessage} from '@core/interfaces/message-board';
import {DiscordMessageFormat} from '../user-message/discord-message-format/discord-message-format.component';

@Component({selector: 'discord-message-format', template: '{{message().message}}<ng-content />'})
class SampleMessageStub { readonly message = input.required<BoardMessage>(); }
import {By} from '@angular/platform-browser';
import {CdkVirtualScrollViewport} from '@angular/cdk/scrolling';
import {EmojiService} from '@core/services/emoji.service';
import {EmojiPanelComponent} from './emoji-panel';

const activeCommunity = signal({community_name: 'Sharps'});
beforeEach(() => {
  activeCommunity.set({community_name: 'Sharps'});
  TestBed.configureTestingModule({providers: [{provide: MessageBoardService, useValue: {
    hasCommunityPermission: () => true, prototype: {activeCommunity},
  }}]});
});

describe('emoji category navigation', () => {
  const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo');
  beforeEach(() => Object.defineProperty(HTMLElement.prototype, 'scrollTo', {configurable: true, value: vi.fn()}));
  afterEach(() => {
    if (originalScrollTo) Object.defineProperty(HTMLElement.prototype, 'scrollTo', originalScrollTo);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
  });
  async function setup(favoriteEmojiSlugs = signal(['red_heart'])) {
    TestBed.configureTestingModule({providers: [{provide: EmojiService, useValue: {
      favoriteEmojiSlugs, recordUsage: () => {},
      getImageUrl: () => '', retainImage: () => {},
    }}]});
    TestBed.overrideComponent(EmojiPanelComponent, {remove: {imports: [DiscordMessageFormat]}, add: {imports: [SampleMessageStub]}});
    const fixture = TestBed.createComponent(EmojiPanelComponent);
    fixture.componentRef.setInput('previewMessage', {messageID: 'post_sample', channelID: 'channel_sample', userID: 'user_sample', message: 'Original', state: 'ready', validationState: null});
    fixture.componentRef.setInput('communityEmojisEnabled', true);
    await fixture.whenStable();
    const panel = fixture.componentInstance;
    const viewport = fixture.debugElement.query(By.directive(CdkVirtualScrollViewport));
    const scroll = vi.spyOn(viewport.componentInstance as CdkVirtualScrollViewport, 'scrollToIndex').mockImplementation(() => {});
    const root = fixture.nativeElement as HTMLElement;
    return {fixture, panel, viewport, scroll, root};
  }

  it('updates favorites in the mounted panel when saved usage finishes loading', async () => {
    const favorites = signal<string[]>([]);
    const {fixture, panel, root} = await setup(favorites);
    const button = root.querySelector<HTMLButtonElement>('[aria-label="Favorites"]')!;
    expect(button.disabled).toBe(true);
    favorites.set(['red_heart']);
    await fixture.whenStable();
    expect(button.disabled).toBe(false);
    expect(panel.virtualRows().some(row => row.type === 'category' && row.label === 'Favorites')).toBe(true);
    favorites.set([]);
    await fixture.whenStable();
    expect(button.disabled).toBe(true);
    fixture.destroy();
  });

  it('scrolls to a category without replacing or filtering the full list', async () => {
    const {fixture, panel, scroll, root} = await setup();
    const rows = panel.virtualRows();
    expect(root.querySelector('.grid-cell emoji-display app-skeleton')).not.toBeNull();
    const animals = rows.findIndex(row => row.type === 'category' && row.label === 'Animals & Nature');
    const animalButton = [...root.querySelectorAll<HTMLButtonElement>('.category-button')]
      .find(button => button.getAttribute('aria-label') === 'Animals & Nature');
    expect(animalButton).toBeDefined();
    animalButton!.click();
    await fixture.whenStable();
    expect(scroll.mock.calls.at(-1)?.[0]).toBe(animals);
    expect(panel.virtualRows()).toBe(rows);
    expect(root.querySelector('.category-button[aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Animals & Nature');
    root.querySelector<HTMLButtonElement>('.category-button[aria-label="Favorites"]')!.click();
    await fixture.whenStable();
    expect(scroll.mock.calls.at(-1)?.[0]).toBe(0);
    fixture.destroy();
  });

  it('uses the current community name for headings and category controls', async () => {
    TestBed.configureTestingModule({providers: [{provide: CommunityEmojiService, useValue: {
      available: signal(true), entries: signal([{id: 'ce_' + 'a'.repeat(28), name: 'happy'}]), scopeToken: () => 'community-a',
    }}]});
    const {fixture, panel, root, viewport} = await setup();
    const index = panel.virtualRows().findIndex(row => row.type === 'category' && row.label === 'Community');
    viewport.triggerEventHandler('scrolledIndexChange', index + 1);
    await fixture.whenStable();
    expect(root.querySelector('.sticky-category-label')?.textContent).toContain('Sharps emojis');
    expect(root.querySelector('.category-button[aria-label="Sharps emojis"]')).not.toBeNull();
    activeCommunity.set({community_name: 'Friends'});
    await fixture.whenStable();
    expect(root.querySelector('.sticky-category-label')?.textContent).toContain('Friends emojis');
    expect(root.querySelector('.category-button[aria-label="Friends emojis"]')).not.toBeNull();
    fixture.destroy();
  });

  it('tracks the visible section when scrolling in either direction', async () => {
    const {fixture, panel, viewport, root} = await setup();
    for (const label of ['Objects', 'People & Body', 'Favorites']) {
      const index = panel.virtualRows().findIndex(row => row.type === 'category' && row.label === label);
      viewport.triggerEventHandler('scrolledIndexChange', index + 1);
      await fixture.whenStable();
      expect(root.querySelector('.category-button[aria-pressed="true"]')?.getAttribute('aria-label')).toBe(label);
      expect(root.querySelector('.sticky-category-label')?.textContent).toContain(label);
    }
    fixture.destroy();
  });

  it('searches all categories and restores navigation after clearing an empty search', async () => {
    const {fixture, panel, root} = await setup();
    panel.selectCategory('Flags');
    const input = root.querySelector<HTMLInputElement>('[aria-label="Search emoji"]')!;
    input.value = 'not-an-emoji-123456';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(root.textContent).toContain('No emoji found');
    expect(root.querySelector<HTMLButtonElement>('.category-button[aria-label="Flags"]')!.disabled).toBe(true);
    input.value = '';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(panel.virtualRows().filter(row => row.type === 'category').length).toBeGreaterThan(1);
    expect(root.querySelector<HTMLButtonElement>('.category-button[aria-label="Flags"]')!.disabled).toBe(false);
    fixture.destroy();
  });
  it('uploads an image from the search-row plus button and exposes it in the community section', async () => {
    const entries = signal<{id: string; name: string}[]>([]);
    const id = `ce_${'a'.repeat(28)}`;
    const selection = {kind: 'selected', handle: `media_source05_${'a'.repeat(64)}`, declaredSize: '128',
      displayName: 'Happy Cat.apng', mediaType: 'image/apng', previewDataUrl: 'data:image/apng;base64,aWNvbg=='} as Extract<AttachmentPickResult, {kind: 'selected'}>;
    const upload = vi.fn(async (name: string) => {entries.set([{id, name}]);});
    const pick = vi.fn(async () => selection);
    TestBed.configureTestingModule({providers: [
      {provide: CommunityEmojiService, useValue: {available: signal(true), entries, scopeToken: () => 'community-a', upload}},
      {provide: TRUSTED_OPAQUE_HANDLE_PICKER, useValue: {pickAttachment: pick}},
    ]});
    const {fixture, panel, root} = await setup();
    root.querySelector<HTMLButtonElement>('.search-row [aria-label="Upload community emoji"]')!.click();
    await fixture.whenStable();
    expect(pick).not.toHaveBeenCalled();
    expect(root.querySelector('.emoji-browse')?.getAttribute('aria-hidden')).toBe('true');
    expect(root.querySelector('.emoji-browse')?.hasAttribute('inert')).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Back to emoji picker');
    root.querySelector<HTMLButtonElement>('.emoji-choose-image')!.click();
    await fixture.whenStable();
    expect(pick).toHaveBeenCalledWith(expect.any(Function), 'community-emoji');
    expect(root.querySelector('.emoji-upload img')?.getAttribute('src')).toBe(selection.previewDataUrl);
    expect(root.querySelector<HTMLInputElement>('#community-emoji-name')?.value).toBe('happy_cat');
    const sample = root.querySelector('.emoji-message-preview')!;
    expect(sample.textContent).toContain('That looks great!');
    expect(sample.querySelector('img')?.getAttribute('src')).toBe(selection.previewDataUrl);
    expect(sample.querySelector('img')?.getAttribute('width')).toBe('18');
    expect(sample.querySelector('.emoji-sample-reaction')?.getAttribute('aria-label')).toBe('happy_cat: 1 reaction');
    expect(sample.querySelector('.emoji-sample-reaction')?.getAttribute('data-slot')).toBe('button');
    expect(sample.querySelector('.emoji-sample-reaction')?.classList.contains('selected')).toBe(true);
    expect(root.querySelector('h2')?.textContent).toBe('Add emoji');
    expect(root.textContent).not.toContain('256 KB');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    const name = root.querySelector<HTMLInputElement>('#community-emoji-name')!;
    name.value = 'Happy cat-42!\u00e9\ud83d\ude00_';
    name.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(name.value).toBe('Happycat42_');
    expect(sample.querySelector('.emoji-sample-reaction')?.getAttribute('aria-label')).toBe('Happycat42_: 1 reaction');
    name.value = ' !\u00e9\ud83d\ude00';
    name.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(name.value).toBe('');
    await panel.saveCommunityEmoji();
    await fixture.whenStable();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('1 to 32 letters');
    expect(upload).not.toHaveBeenCalled();
    name.value = 'Happy_Cat42';
    name.dispatchEvent(new Event('input'));
    await panel.saveCommunityEmoji();
    await fixture.whenStable();
    expect(upload).toHaveBeenCalledWith('Happy_Cat42', selection, 'community-a');
    expect(root.querySelector('.emoji-upload')).toBeNull();
    expect(panel.virtualRows().some(row => row.type === 'emojis' && row.emojis.some(emoji => emoji.emoji === id))).toBe(true);
    const emit = vi.spyOn(panel.emojiSelected, 'emit');
    const row = panel.virtualRows().find(row => row.type === 'emojis' && row.emojis.some(emoji => emoji.emoji === id));
    if (row?.type === 'emojis') panel.selectEmoji(row.emojis[0]);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({emoji: id, name: 'Happy_Cat42'}));
    fixture.destroy();
  });

  it('returns to the same picker with Back and stays in the upload view after cancelling file selection', async () => {
    const pick = vi.fn(async () => ({kind: 'cancelled'}));
    TestBed.configureTestingModule({providers: [
      {provide: CommunityEmojiService, useValue: {available: signal(true), entries: signal([]), scopeToken: () => 'community-a'}},
      {provide: TRUSTED_OPAQUE_HANDLE_PICKER, useValue: {pickAttachment: pick}},
    ]});
    const {fixture, panel, root, viewport} = await setup();
    const search = root.querySelector<HTMLInputElement>('[aria-label="Search emoji"]')!;
    search.value = 'cat';
    search.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    const rows = panel.virtualRows();
    root.querySelector<HTMLButtonElement>('[aria-label="Upload community emoji"]')!.click();
    await fixture.whenStable();
    expect(pick).not.toHaveBeenCalled();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    root.querySelector<HTMLButtonElement>('.emoji-choose-image')!.click();
    await fixture.whenStable();
    expect(panel.uploadOpen()).toBe(true);
    root.querySelector<HTMLButtonElement>('[aria-label="Back to emoji picker"]')!.click();
    await fixture.whenStable();
    expect(root.querySelector('.emoji-upload')).toBeNull();
    expect(root.querySelector('.emoji-browse')?.hasAttribute('inert')).toBe(false);
    expect(panel.virtualRows()).toBe(rows);
    expect(root.querySelector<HTMLInputElement>('[aria-label="Search emoji"]')?.value).toBe('cat');
    expect(fixture.debugElement.query(By.directive(CdkVirtualScrollViewport)).componentInstance).toBe(viewport.componentInstance);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Upload community emoji');
    fixture.destroy();
  });

});
