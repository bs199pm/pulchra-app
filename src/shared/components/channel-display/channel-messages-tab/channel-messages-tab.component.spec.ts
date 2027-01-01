import {VISIBLE_CHANNEL_AT_LATEST} from '../message-viewport';
import {VoiceHistoryEvent} from '../voice-history-event.component';
import {AccountPresenceService} from '@core/services/account-presence.service';
import {BlockService} from '@core/services/block.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {PresenceService} from '@core/services/presence.service';
import {UserService} from '@core/services/user.service';
import {provideRouter} from '@angular/router';
import {pinHistoryEvent, voiceHistoryEvents} from '../channel-voice-history';
import {ChannelService} from '@core/services/channel.service';
import {EMPTY} from 'rxjs';
import {Component, input, output, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import axe from 'axe-core';
import type {BoardMessage} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {UserMessage} from '@shared/components/user-message/user-message.component';
import {messageDisplayItems} from '../message-display-items';
import {ChannelMessagesTab} from './channel-messages-tab.component';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {LoginService} from '@core/services/login.service';
import {NotificationCountService} from '@core/services/notification-count.service';

const readingPositions = new Map();
beforeEach(() => readingPositions.clear());
beforeEach(() => TestBed.configureTestingModule({providers: [
  {provide: PrototypeCoordinator, useValue: {activeCommunity: () => null}},
  {provide: LoginService, useValue: {authenticated: () => false, shielded: signal(false)}},
  {provide: NotificationCountService, useValue: {observe: () => () => {}}},
]}));

@Component({selector: 'user-message', template: '{{ message().message }}'})
class MessageStub {
  readonly message = input.required<BoardMessage>();
  readonly sameUserAbove = input(false);
  readonly sameUserBelow = input(false);
  readonly jumpHighlighted = input(false);
  readonly replyRequested = output<BoardMessage>();
  readonly messageSelected = output<string>();
  readonly privateReplyDismissed = output<string>();
}

function post(id: string, createdAtMs?: number): BoardMessage {
  return {messageID: id, channelID: 'general', userID: 'alice', message: id,
    createdAtMs, sequence: String((createdAtMs ?? 0) + 1), state: 'ready', validationState: null};
}

describe('Message day events', () => {
  it('preserves the call starter separately from message authorship and measures duration from the start', () => {
    const call = {id: 'call_1', starter: 'alex', startedMs: 1000, endedMs: null};
    const active = voiceHistoryEvents([call]);
    expect(active.map(row => row.text)).toEqual(['started a voice chat.']);
    const ended = voiceHistoryEvents([{...call, endedMs: 241000}]);
    expect(ended.map(row => row.text)).toEqual(['started a voice chat.', 'Voice chat ended after 4 minutes.']);
    expect(ended.map(row => row.starter)).toEqual([call.starter, undefined]);
    expect(ended.map(row => row.createdAtMs)).toEqual([1000, 241000]);
    expect(ended.every(row => !('userID' in row))).toBe(true);
  });
  it('renders the voice starter with the account avatar and styled name, and ends with only the duration', async () => {
    const starter = 'pid_' + 'a'.repeat(52);
    const member = {userID: starter, displayName: 'alex123'};
    const profile = {...member, username: 'alex123', displayName: 'Alex',
      displayNameStyle: {effect: 'solid', colorStop1: '#235adc'}};
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide: MessageBoardService, useValue: {currentUser: () => member, userByID: () => member}},
      {provide: UserService, useValue: {myUser: () => profile}},
      {provide: CommunityProfileService, useValue: {isBot: () => false}},
      {provide: CommunityRoleIconsService, useValue: {}},
      {provide: AccountPresenceService, useValue: {}},
      {provide: PresenceService, useValue: {statusForUser: () => 'online'}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    ]});
    const [start, end] = voiceHistoryEvents([{id: 'call_1', starter, startedMs: 1000, endedMs: 241000}]);
    const fixture = TestBed.createComponent(VoiceHistoryEvent);
    fixture.componentRef.setInput('voiceHistoryEvent', start);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const name = root.querySelector<HTMLElement>('.display-name-fill')!;
    expect(name.textContent).toBe('Alex');
    expect(name.style.color).toBe('rgb(35, 90, 220)');
    const avatar = root.querySelector<HTMLElement>('.pfp')!;
    expect(avatar).toBeTruthy();
    const column = root.querySelector('.event-body')!.getBoundingClientRect().left;
    if (root.getBoundingClientRect().width) {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      expect(column - root.getBoundingClientRect().left).toBeCloseTo(rem + 40 + .75 * rem);
      expect(avatar.getBoundingClientRect().width).toBe(20);
    }
    expect(root.textContent).toContain('started a voice chat.');
    fixture.componentRef.setInput('voiceHistoryEvent', end);
    await fixture.whenStable();
    expect(root.querySelector('user-display')).toBeNull();
    expect(root.querySelector('.event-body')!.getBoundingClientRect().left).toBe(column);
    expect(root.textContent?.trim()).toBe('Voice chat ended after 4 minutes.');
    const selected=vi.fn();
    fixture.componentInstance.messageSelected.subscribe(selected);
    fixture.componentRef.setInput('voiceHistoryEvent',pinHistoryEvent({operationId:'pin',messageId:'original',actorIdentity:starter,acceptedAtMs:4000}));
    await fixture.whenStable();
    expect(root.querySelector('.display-name-fill')?.textContent).toBe('Alex');
    const button=root.querySelector('button')!;
    expect(button.textContent).toBe('message');
    expect(button.parentElement?.textContent).toBe('pinned a message.');
    button.click();
    expect(selected).toHaveBeenCalledWith('original');
  });
  it('does not navigate back to messages when a send completes after leaving the tab', () => {
    TestBed.configureTestingModule({providers: [{provide: ChannelService, useValue: {cacheInvalidated: EMPTY}},
      {provide: MessageBoardService, useValue: {}}]});
    TestBed.overrideComponent(ChannelMessagesTab, {set: {template: ''}});
    const fixture = TestBed.createComponent(ChannelMessagesTab);
    fixture.componentRef.setInput('channelID', 'general');
    fixture.componentRef.setInput('active', false);
    const selected = vi.fn();
    fixture.componentInstance.messageSelected.subscribe(selected);
    // This is the existing composer completion callback, arriving after navigation.
    fixture.componentInstance.jumpToLatest();
    expect(selected).not.toHaveBeenCalled();
    fixture.componentRef.setInput('active', true);
    fixture.componentInstance.jumpToLatest();
    expect(selected).toHaveBeenCalledExactlyOnceWith(null);
  });
  it('restores the reply target after lock and recreation only in its original channel', async () => {
    const unlocked = signal(true);
    TestBed.configureTestingModule({providers: [{provide: ChannelService, useValue: {cacheInvalidated: EMPTY}}, {provide: MessageBoardService, useValue: {
      ui: {unlocked}, prototype: {profile: () => ({identity_id: 'owner', device_id: 'device', network_id: 'community'})},
      messages: () => [], selectedChannel: () => null, messageLoadState: () => 'ready', supportsRichMessages: () => false,
      hasOlderMessages: () => false, olderMessagesLoading: () => false, olderMessagesError: () => null,
    }}]});
    const first = TestBed.createComponent(ChannelMessagesTab);
    first.componentRef.setInput('channelID', 'general');
    first.componentRef.setInput('active', false); await first.whenStable();
    first.componentInstance.beginReply(post('reply'));
    unlocked.set(false); await first.whenStable();
    expect(first.componentInstance.replyingTo()).toBeNull(); first.destroy();
    unlocked.set(true);
    const restored = TestBed.createComponent(ChannelMessagesTab);
    restored.componentRef.setInput('channelID', 'general');
    restored.componentRef.setInput('active', false); await restored.whenStable();
    expect(restored.componentInstance.replyingTo()?.messageID).toBe('reply');
    restored.componentRef.setInput('channelID', 'other'); await restored.whenStable();
    expect(restored.componentInstance.replyingTo()).toBeNull();
  });

  it('keeps private and public replies visually separate even for the same bot', () => {
    const rows = messageDisplayItems([post('public-before', 1), {...post('private', 2), ephemeral: true}, post('public-after', 3)]);
    expect(rows.map(row => [row.sameUserAbove, row.sameUserBelow])).toEqual([[false, false], [false, false], [false, false]]);
  });
  it('renders local day breaks and restarts author grouping at midnight, including image-only posts', async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(23, 59, 0, 0);
    const today = new Date();
    today.setHours(0, 1, 0, 0);
    const messages = signal<readonly BoardMessage[]>([
      post('yesterday', yesterday.getTime()),
      {...post('image', today.getTime()), message: '', attachmentIDs: ['image']},
      post('today', today.getTime() + 60_000),
      {...post('other channel', today.getTime()), channelID: 'other'},
    ]);
    TestBed.configureTestingModule({providers: [{provide: ChannelService, useValue: {cacheInvalidated: EMPTY}}, {provide: MessageBoardService, useValue: {
      prototype: {profile: () => null}, ui: {unlocked: () => false, unlockReceipt: () => null},
      readingPosition: (id: string) => readingPositions.get(id), rememberReadingPosition: (id: string, value: unknown) => readingPositions.set(id, value),
      messages, selectedChannel: () => ({name: 'General'}), messageLoadState: () => 'ready',
      unreadCountForChannel: () => 0, supportsRichMessages: () => false,
      hasOlderMessages: () => false, olderMessagesLoading: () => false, olderMessagesError: () => null,
    }}]}).overrideComponent(ChannelMessagesTab, {
      remove: {imports: [UserMessage]}, add: {imports: [MessageStub]},
    });
    const fixture = TestBed.createComponent(ChannelMessagesTab);
    fixture.componentRef.setInput('channelID', 'general');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    if (fixture.componentInstance.hasOlderMessages()) {
      await fixture.componentInstance.loadOlderMessages();
      await fixture.whenStable();
    }
    expect(root.querySelectorAll('channel-event')).toHaveLength(1);
    expect(root.querySelector('channel-event .with-divider')?.textContent).toBe('Today');
    const rows = fixture.debugElement.queryAll(By.directive(MessageStub))
      .map(row => row.componentInstance as MessageStub);
    expect(rows).toHaveLength(3);
    expect(rows.map(row => [row.sameUserAbove(), row.sameUserBelow()]))
      .toEqual([[false, false], [false, true], [true, false]]);
    expect((await axe.run(root)).violations).toEqual([]);
    messages.update(rows => rows.slice(1));
    await fixture.whenStable();
    expect(root.querySelector('channel-event')).toBeNull();
    fixture.destroy();
  });

  it('matches PM date labels across years and does not split a long gap within the same day', () => {
    const items = messageDisplayItems([
      post('december', new Date(2025, 11, 31, 23, 59).getTime()),
      post('january early', new Date(2026, 0, 1, 0, 1).getTime()),
      post('january late', new Date(2026, 0, 1, 23, 59).getTime()),
    ], new Date(2026, 8, 10));
    expect(items.map(item => item.dateChangeEventName)).toEqual([null, '1/1/2026', null]);
    expect(items[2].sameUserAbove).toBe(true);
  });

  it('never invents date events from missing or invalid timestamps', () => {
    const items = messageDisplayItems([undefined, NaN, -1, Infinity, Number.MAX_SAFE_INTEGER]
      .map((value, index) => post(String(index), value)));
    expect(items.every(item => item.dateChangeEventName === null)).toBe(true);
  });
});


describe('Channel history scrolling', () => {
  const messages = signal<readonly BoardMessage[]>([]);
  const more = signal(false);
  const loading = signal(false);
  const markRead = vi.fn(async () => {});
  const loadOlder = vi.fn(async () => {});
  let resize: (() => void) | undefined;
  let extraHeight = 0;

  beforeEach(() => {
    messages.set(Array.from({length: 10}, (_, i) => post(String(i), i * 1000)));
    more.set(false); loading.set(false); markRead.mockClear(); loadOlder.mockReset(); extraHeight = 0;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback; }
      observe() {} disconnect() {}
    });
    TestBed.configureTestingModule({providers: [{provide: ChannelService, useValue: {cacheInvalidated: EMPTY}}, {provide: MessageBoardService, useValue: {
      prototype: {profile: () => null}, ui: {unlocked: () => false, unlockReceipt: () => null},
      readingPosition: (id: string) => readingPositions.get(id), rememberReadingPosition: (id: string, value: unknown) => readingPositions.set(id, value),
      messages, selectedChannel: () => ({name: 'General'}), messageLoadState: () => 'ready',
      unreadCountForChannel: () => 1, markChannelRead: markRead, supportsRichMessages: () => false,
      hasOlderMessages: more, olderMessagesLoading: loading, olderMessagesError: () => null,
      loadOlderMessages: loadOlder,
    }}]}).overrideComponent(ChannelMessagesTab, {remove: {imports: [UserMessage]}, add: {imports: [MessageStub]}});
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  async function mount(target: string | null = null) {
    const fixture = TestBed.createComponent(ChannelMessagesTab);
    fixture.componentRef.setInput('channelID', 'general');
    fixture.componentRef.setInput('active', false);
    fixture.componentRef.setInput('selectedMessageID', target);
    await fixture.whenStable();
    const area = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.channel-message-area')!;
    let top = 0;
    Object.defineProperties(area, {
      clientHeight: {configurable: true, get: () => 300},
      scrollHeight: {configurable: true, get: () => messages().length * 100 + extraHeight},
      scrollTop: {get: () => top, set: (value: number) => { top = Math.max(0, Math.min(value, area.scrollHeight - 300)); }},
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
      const id = this.dataset['messageId'];
      const y = id === undefined ? 0 : messages().findIndex(message => message.messageID === id) * 100 + extraHeight - top;
      const height = id === undefined ? 300 : 100;
      return {top: y, bottom: y + height, height, left: 0, right: 500, width: 500, x: 0, y, toJSON: () => ({})};
    });
    fixture.componentRef.setInput('active', true);
    await fixture.whenStable();
    return {fixture, area};
  }

  it('mounts a screen of recent history without waiting for repeated resize callbacks', async () => {
    const height = vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(960);
    try {
      messages.set(Array.from({length: 120}, (_, i) => post(String(i), i * 1000)));
      const {fixture} = await mount();
      expect(fixture.componentInstance.messages().map(row => row.messageID))
        .toEqual(messages().slice(-12).map(row => row.messageID));
      expect(loadOlder).not.toHaveBeenCalled();
      fixture.destroy();
    } finally { height.mockRestore(); }
  });

  it('pages a long local timeline and makes earlier rows reachable without another host read', async () => {
    const {fixture} = await mount();
    messages.set(Array.from({length:1200}, (_, i) => ({...post(String(i), i * 1000), ephemeral:true})));
    await fixture.whenStable();
    const view = fixture.componentInstance;
    expect(view.messages()[0].messageID).toBe('1198');
    expect(fixture.nativeElement.querySelectorAll('[data-message-id]')).toHaveLength(2);
    await view.loadOlderMessages();
    expect(view.messages()[0].messageID).toBe('1196');
    for (let i = 0; i < 30; i++) await view.loadOlderMessages();
    await fixture.whenStable();
    expect(view.messages()[0].messageID).toBe('1136');
    expect(fixture.nativeElement.querySelectorAll('[data-message-id]')).toHaveLength(24);
    expect(loadOlder).not.toHaveBeenCalled();
    view.jumpToLatest();
    expect(view.messages()).toHaveLength(2);
    fixture.destroy();
  });

  it('spreads a coarse wheel step across frames and reverses without replaying the old direction', async () => {
    const {fixture, area} = await mount();
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    vi.spyOn(window, 'matchMedia').mockReturnValue({...preference, matches: false});
    let frame!: FrameRequestCallback;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frame = callback; return 1; });
    const wheel = (deltaY: number) => area.dispatchEvent(new WheelEvent('wheel', {deltaY, cancelable: true}));
    expect(wheel(-120)).toBe(false);
    frame(performance.now() + 16);
    expect(area.scrollTop).toBeGreaterThan(580);
    expect(area.scrollTop).toBeLessThan(700);
    frame(performance.now() + 80);
    expect(area.scrollTop).toBe(580);
    expect(wheel(-120)).toBe(false);
    expect(wheel(80)).toBe(false);
    frame(performance.now() + 80);
    expect(area.scrollTop).toBe(660);
    expect(wheel(-8)).toBe(true);
    vi.mocked(window.matchMedia).mockReturnValue({...preference, matches: true});
    expect(wheel(-120)).toBe(true);
    fixture.destroy();
  });

  it('keeps overlapping messages in view during a wheel burst without limiting thumb drags', async () => {
    more.set(true);
    const {fixture, area} = await mount();
    const view = fixture.componentInstance;
    for (const expected of [500, 300]) {
      area.dispatchEvent(new WheelEvent('wheel', {deltaY: -2500}));
      area.dispatchEvent(new Event('scrollend'));
      area.scrollTop = 0;
      view.onScroll();
      expect(area.scrollTop).toBe(expected);
      await fixture.whenStable();
      expect(loadOlder).not.toHaveBeenCalled();
    }
    area.dispatchEvent(new WheelEvent('wheel', {deltaY: -80}));
    area.scrollTop -= 80;
    view.onScroll();
    expect(area.scrollTop).toBe(220);
    area.dispatchEvent(new Event('pointerdown'));
    area.scrollTop = 0;
    view.onScroll();
    expect(area.scrollTop).toBe(0);
    await fixture.whenStable();
    expect(loadOlder).toHaveBeenCalledOnce();
    fixture.destroy();
  });

  it('reserves offscreen space for attachments and pending cards before mounting them', async () => {
    const {fixture} = await mount();
    const view = fixture.componentInstance;
    const plain = view.padding().top;
    messages.update(rows => rows.map((row, index) => index === 0 ? {...row, attachmentIDs: ['image']} :
      index === 1 ? {...row, pendingBotCard: true} : row));
    await fixture.whenStable();
    expect(view.padding().top).toBeGreaterThanOrEqual(plain + 2 * 180);
    expect(view.messages().map(row => row.messageID)).toEqual(['8', '9']);
    fixture.destroy();
  });

  it('moves across offscreen rows in one scroll and keeps space for the rows left behind', async () => {
    messages.set(Array.from({length: 200}, (_, i) => post(String(i), i * 1000)));
    const {fixture, area} = await mount();
    const view = fixture.componentInstance;
    expect(view.padding().top).toBeGreaterThan(0);
    area.scrollTop = 0;
    view.onScroll();
    await fixture.whenStable();
    expect(view.messages()[0].messageID).toBe('0');
    expect(view.padding().top).toBe(0);
    expect(view.padding().bottom).toBeGreaterThan(0);
    expect(view.messages().length).toBeLessThan(50);
    // Layout can finish between the last scroll event and a thumb drag.
    extraHeight = 80;
    area.scrollTop = area.scrollHeight;
    view.onScroll();
    await fixture.whenStable();
    expect(view.messages().at(-1)?.messageID).toBe('199');
    expect(view.padding().bottom).toBe(0);
    expect(loadOlder).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('shows a single message skeleton above existing rows while history loads', async () => {
    const {fixture, area} = await mount();
    const first = area.querySelector('[data-message-id]');
    loading.set(true);
    await fixture.whenStable();
    const status = area.querySelector('[role="status"][aria-label="Loading older messages"]');
    expect(status?.querySelectorAll('.list-row')).toHaveLength(1);
    expect(status?.querySelector('.message-avatar')).not.toBeNull();
    expect(area.querySelector('hlm-spinner')).toBeNull();
    expect(area.querySelector('[data-message-id]')).toBe(first);
    loading.set(false);
    await fixture.whenStable();
    expect(area.querySelector('[aria-label="Loading older messages"]')).toBeNull();
    fixture.destroy();
  });

  it('does not page again on scroll events from restoring the reading position', async () => {
    more.set(true);
    const {fixture, area} = await mount();
    const view = fixture.componentInstance;
    area.scrollTop = 0;
    view.onScroll();
    await fixture.whenStable();
    expect(loadOlder).toHaveBeenCalledOnce();
    messages.update(rows => [post('older', -1000), ...rows]);
    await fixture.whenStable();
    expect(area.scrollTop).toBe(100);
    view.onScroll();
    view.onScroll();
    expect(loadOlder).toHaveBeenCalledOnce();
    area.scrollTop = 0;
    view.onScroll();
    await fixture.whenStable();
    expect(loadOlder).toHaveBeenCalledTimes(2);
    fixture.destroy();
  });

  it('fills a tall viewport around a linked row without marking the newest message read', async () => {
    messages.set(Array.from({length: 400}, (_, i) => post(String(i), i * 1000)));
    const {fixture, area} = await mount('200');
    const view = fixture.componentInstance;
    expect(view.highlightedMessageID()).toBe('200');
    expect(loadOlder).not.toHaveBeenCalled();
    Object.defineProperties(area, {
      clientHeight: {get: () => 720},
      scrollHeight: {get: () => view.messages().length * 24},
    });
    while (view.messages().length < 35) {
      const before = view.messages().length;
      resize!();
      await new Promise(requestAnimationFrame);
      await fixture.whenStable();
      expect(view.messages().length).toBeGreaterThan(before);
    }
    expect(view.messages().some(row => row.messageID === '200')).toBe(true);
    expect(view.atBottom()).toBe(false);
    fixture.destroy();
  });

  it('restores the reading position after switching channels and after recreating the view', async () => {
    const {fixture, area} = await mount();
    area.scrollTop = 400; fixture.componentInstance.onScroll();
    fixture.componentRef.setInput('channelID', 'other'); await fixture.whenStable();
    fixture.componentRef.setInput('channelID', 'general'); await fixture.whenStable();
    expect(area.scrollTop).toBe(400);
    fixture.destroy();
    const returned = await mount();
    expect(returned.area.scrollTop).toBe(400);
    returned.fixture.destroy();
  });

  it('opens at the bottom, follows new messages and resizing, but preserves an older reading position', async () => {
    const {fixture, area} = await mount();
    expect(area.scrollTop).toBe(700);
    expect(TestBed.inject(VISIBLE_CHANNEL_AT_LATEST)()).toBe('general');
    expect(markRead).not.toHaveBeenCalled();
    await new Promise(resolve => setTimeout(resolve, 2100));
    expect(markRead).toHaveBeenLastCalledWith('general', '9');
    messages.update(rows => [...rows, post('10', 10000)]);
    await fixture.whenStable();
    expect(area.scrollTop).toBe(800);
    area.scrollTop = 400; fixture.componentInstance.onScroll(); markRead.mockClear();
    expect(TestBed.inject(VISIBLE_CHANNEL_AT_LATEST)()).toBeNull();
    messages.update(rows => [...rows, post('11', 11000)]);
    await fixture.whenStable();
    expect(area.scrollTop).toBe(400);
    expect(markRead).not.toHaveBeenCalled();
    expect(fixture.componentInstance.newMessageCount()).toBe(1);
    expect(fixture.nativeElement.querySelector('.jump-to-latest button')?.textContent).toContain('1 new message');
    extraHeight = 80; resize!();
    expect(area.scrollTop).toBe(480);
    fixture.componentInstance.jumpToLatest();
    expect(area.scrollTop).toBe(980);
    expect(fixture.componentInstance.newMessageCount()).toBe(0);
    extraHeight = 180; resize!();
    expect(area.scrollTop).toBe(1080);
    fixture.destroy();
  });

  it('does not scroll or acknowledge messages while the board view is detached', async () => {
    const {fixture, area} = await mount();
    const element = fixture.nativeElement as HTMLElement;
    const parent = element.parentElement!;
    element.remove();
    markRead.mockClear();
    const scrollTop = area.scrollTop;
    messages.update(rows => [...rows, post('10', 10000)]);
    await fixture.whenStable();
    resize!();
    fixture.componentInstance.onScroll();
    expect(markRead).not.toHaveBeenCalled();
    expect(area.scrollTop).toBe(scrollTop);
    parent.appendChild(element);
    fixture.destroy();
  });

  it('keeps following latest when a queued scroll arrives before the content resize callback', async () => {
    const {fixture, area} = await mount();
    expect(area.scrollTop).toBe(700);
    extraHeight = 826;
    fixture.componentInstance.onScroll();
    resize!();
    expect(area.scrollTop).toBe(1526);
    expect(fixture.componentInstance.atBottom()).toBe(true);
    // A subsequent deliberate scroll with unchanged geometry still leaves latest.
    area.scrollTop = 400;
    fixture.componentInstance.onScroll();
    expect(fixture.componentInstance.atBottom()).toBe(false);
    extraHeight += 100;
    fixture.componentInstance.onScrollEnd();
    resize!();
    expect(area.scrollTop).toBe(500);
    fixture.destroy();
  });

  it('does not acknowledge new messages behind the focus shield', async () => {
    const {fixture, area} = await mount();
    const login = TestBed.inject(LoginService);
    login.shielded.set(true);
    markRead.mockClear();
    messages.update(rows => [...rows, post('10', 10000)]);
    await fixture.whenStable();
    resize!();
    expect(markRead).not.toHaveBeenCalled();
    expect(area.scrollTop).toBe(800);
    login.shielded.set(false);
    await fixture.whenStable();
    await new Promise(resolve => setTimeout(resolve, 2100));
    expect(markRead).toHaveBeenLastCalledWith('general', '10');
    fixture.destroy();
  });

  it('coalesces automatic read writes and waits for pending sends', async () => {
    const {fixture} = await mount();
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    try {
      fixture.componentInstance.onScroll();
      await vi.advanceTimersByTimeAsync(1500);
      messages.update(rows => [...rows, {...post('sending', 10000), state: 'pending'}]);
      await fixture.whenStable();
      await vi.advanceTimersByTimeAsync(2000);
      expect(markRead).not.toHaveBeenCalled();
      messages.update(rows => rows.map(row => row.messageID === 'sending' ? {...row, state: 'ready'} : row));
      await fixture.whenStable();
      await vi.advanceTimersByTimeAsync(1500);
      messages.update(rows => [...rows, post('reply', 11000)]);
      await fixture.whenStable();
      await vi.advanceTimersByTimeAsync(1999);
      expect(markRead).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(markRead).toHaveBeenCalledExactlyOnceWith('general', 'reply');
    } finally { fixture.destroy(); vi.useRealTimers(); }
  });

  it('cancels queued read writes when leaving the conversation', async () => {
    const {fixture} = await mount();
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    try {
      fixture.componentInstance.onScroll();
      fixture.componentRef.setInput('active', false);
      await fixture.whenStable();
      await vi.advanceTimersByTimeAsync(2500);
      expect(markRead).not.toHaveBeenCalled();
    } finally { fixture.destroy(); vi.useRealTimers(); }
  });

  it('smoothly jumps from the overlay without render or resize updates snapping the animation', async () => {
    const {fixture, area} = await mount('4');
    const scrollTo = vi.fn();
    Object.defineProperty(area, 'scrollTo', {value: scrollTo});
    (fixture.nativeElement.querySelector('.jump-to-latest button') as HTMLButtonElement).click();
    expect(scrollTo).toHaveBeenCalledWith({top: 700, behavior: 'smooth'});
    expect(area.scrollTop).toBe(300);
    expect(fixture.componentInstance.showJumpToLatest()).toBe(false);

    fixture.componentRef.setInput('selectedMessageID', null);
    area.scrollTop = 450;
    fixture.componentInstance.onScroll();
    messages.update(rows => [...rows]);
    await fixture.whenStable();
    resize!();
    expect(area.scrollTop).toBe(450);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.showJumpToLatest()).toBe(false);

    messages.update(rows => [...rows, post('10', 10000)]);
    await fixture.whenStable();
    expect(scrollTo).toHaveBeenLastCalledWith({top: 800, behavior: 'smooth'});
    expect(area.scrollTop).toBe(450);
    expect(fixture.componentInstance.newMessageCount()).toBe(0);
    area.scrollTop = 800;
    area.dispatchEvent(new Event('scrollend'));
    expect(fixture.componentInstance.atBottom()).toBe(true);
    extraHeight = 80;
    resize!();
    expect(area.scrollTop).toBe(880);
    fixture.destroy();
  });

  it('jumps immediately when reduced motion is preferred', async () => {
    const {fixture, area} = await mount('4');
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    vi.spyOn(window, 'matchMedia').mockReturnValue({...preference, matches: true});
    const scrollTo = vi.fn();
    Object.defineProperty(area, 'scrollTo', {value: scrollTo});
    (fixture.nativeElement.querySelector('.jump-to-latest button') as HTMLButtonElement).click();
    expect(area.scrollTop).toBe(700);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(fixture.componentInstance.atBottom()).toBe(true);
    fixture.destroy();
  });

  it('centers and highlights a linked message, preserves it across refreshes, and clears selection on jump', async () => {
    const {fixture, area} = await mount('4');
    expect(area.scrollTop).toBe(300);
    expect(fixture.componentInstance.highlightedMessageID()).toBe('4');
    messages.update(rows => [...rows]); await fixture.whenStable();
    expect(area.scrollTop).toBe(300);
    const selection = vi.fn(); fixture.componentInstance.messageSelected.subscribe(selection);
    fixture.componentInstance.jumpToLatest();
    expect(selection).toHaveBeenCalledWith(null);
    expect(fixture.componentInstance.highlightedMessageID()).toBeNull();
    expect(area.scrollTop).toBe(700);
    fixture.componentRef.setInput('active', false); await fixture.whenStable(); markRead.mockClear();
    messages.update(rows => [...rows, post('10', 10000)]); await fixture.whenStable();
    expect(markRead).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('keeps a linked target visible through browser scroll restoration and content resizing until user input', async () => {
    const {fixture, area} = await mount('4');
    area.scrollTop = 700;
    area.dispatchEvent(new Event('scroll'));
    expect(area.scrollTop).toBe(300);
    extraHeight = 200;
    resize!();
    expect(area.scrollTop).toBe(500);
    area.dispatchEvent(new Event('wheel'));
    area.scrollTop = 700;
    area.dispatchEvent(new Event('scroll'));
    expect(area.scrollTop).toBe(700);
    fixture.destroy();
  });

  it('loads older history for a link outside the current window and keeps the reading anchor when prepending', async () => {
    more.set(true);
    loadOlder.mockImplementation(async () => {
      loading.set(true);
      await Promise.resolve();
      messages.update(rows => [post('older', -1000), ...rows]);
      more.set(false); loading.set(false);
    });
    const {fixture, area} = await mount('older');
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(fixture.componentInstance.highlightedMessageID()).toBe('older');
    });
    expect(loadOlder).toHaveBeenCalledOnce();
    expect(area.scrollTop).toBe(0);
    fixture.componentRef.setInput('selectedMessageID', null); await fixture.whenStable();
    area.scrollTop = 400; fixture.componentInstance.onScroll();
    messages.update(rows => [post('even older', -2000), ...rows]); await fixture.whenStable();
    expect(area.scrollTop).toBe(500);
    expect(fixture.componentInstance.newMessageCount()).toBe(0);
    fixture.destroy();
  });
});
