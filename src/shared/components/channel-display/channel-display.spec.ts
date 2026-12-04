import {signal} from '@angular/core';
import {filter, Subject} from 'rxjs';
import {describe, expect, it, vi} from 'vitest';
import {ApiError, ApiService} from '@core/services/api.service';
import {MessageService} from '@core/services/message.service';
import {RealtimeService, type RealtimeEvent} from '@core/services/realtime.service';
import {ChannelDisplayComponent} from './channel-display';
import {MessageViewport} from './message-viewport';

const channelID = '00000000-0000-4000-8000-000000000001';
const message = (index: number) => ({channelID, messageID:`00000000-0000-7000-8000-00000000000${index}`,
  userID:'a'.repeat(64), timestamp:100, message:`Message ${index}`, isEdited:false, deliveryStatus:'delivered'});

function fixture() {
  const events = new Subject<RealtimeEvent>();
  const get = vi.fn();
  const api = {get, sessionToken:() => 'alice', sessionChanged:new Subject<void>()};
  const realtime = {onEvent:(type: string) => events.pipe(filter(event => event.type === type))};
  const service = new MessageService(api as unknown as ApiService, realtime as unknown as RealtimeService);
  const loading = signal<readonly string[]>([]);
  const errors = signal<Readonly<Record<string, string>>>({});
  const component = Object.assign(Object.create(ChannelDisplayComponent.prototype), {
    messageService:service, loadingChannelMessageIDs:loading, channelMessageLoadErrors:errors,
    channelMessageLoadDirections:signal({}), loadedPinnedMessageChannelIDs:signal([]),
  }) as {loadChannelMessagePage:(channelID: string, request: {replace: boolean}) => void};
  return {events, get, service, loading, errors, load:() => component.loadChannelMessagePage(channelID, {replace:true})};
}

describe('Conversation window refresh failures', () => {
  it('uses the shared viewport to keep an older reading position when content resizes', () => {
    const area = document.createElement('div');
    let offset = 0;
    Object.defineProperties(area, {clientHeight: {value: 300}, scrollHeight: {value: 1400}});
    area.scrollTop = 100;
    area.getBoundingClientRect = () => ({top: 0}) as DOMRect;
    const row = document.createElement('div'); row.dataset['messageId'] = 'reading';
    row.getBoundingClientRect = () => ({top: 100 + offset, bottom: 200 + offset}) as DOMRect;
    area.append(row);
    const viewport = new MessageViewport(300, 'center', 'downward-intent');
    const markRead = vi.fn();
    const view = Object.assign(Object.create(ChannelDisplayComponent.prototype), {
      viewport, channelIDSignal: signal(channelID), currentPage: signal('messages'),
      channelAwaitingInitialScroll: signal(undefined), showScrollPrompt: viewport.showJumpToLatest,
      messageService: {isChannelMessageWindowAtLatest: () => true}, markNewestChannelMessageRead: markRead,
    }) as ChannelDisplayComponent;
    Object.defineProperty(view, 'messageAreaElement', {value: area});
    view.updateScrollPromptVisibility();
    offset = 80; view.handleMessageContentResize();
    expect(area.scrollTop).toBe(180);
    expect(markRead).not.toHaveBeenCalled();
    viewport.destroy();
  });

  it('discards a superseded page without showing an access error and allows a fresh page', async () => {
    const {events, get, service, loading, errors, load} = fixture();
    let finish!: (value: unknown) => void;
    get.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    load();
    events.next({type:'direct.channel.changed', channelID, occurredAt:1, payload:{}});
    finish({items:[message(1)], cursor:null});
    await vi.waitFor(() => expect(loading()).toEqual([]));
    expect(errors()).toEqual({});
    expect(service.messages()).toEqual([]);
    expect(service.isChannelMessageWindowAtLatest(channelID)).toBe(false);

    get.mockResolvedValueOnce({items:[message(2)], cursor:null});
    load();
    await vi.waitFor(() => expect(loading()).toEqual([]));
    expect(service.messages().map(item => item.message)).toEqual(['Message 2']);
    expect(service.isChannelMessageWindowAtLatest(channelID)).toBe(true);
    expect(errors()).toEqual({});
    service.ngOnDestroy();
  });

  it.each([403, 409, 503])('preserves a real backend failure (%s) for the retry UI', async status => {
    const {get, service, loading, errors, load} = fixture();
    get.mockRejectedValueOnce(new ApiError('Backend refused this read.', status, 'failure', '', null));
    load();
    await vi.waitFor(() => expect(loading()).toEqual([]));
    expect(errors()[channelID]).toBe('Backend refused this read.');
    expect(service.messages()).toEqual([]);
    service.ngOnDestroy();
  });
});
