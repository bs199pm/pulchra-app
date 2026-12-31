import {describe, expect, it, vi} from 'vitest';
import {filter, Subject} from 'rxjs';
import {ApiError, ApiService, ConversationReadSupersededError} from './api.service';
import {ChannelService} from './channel.service';
import {MessageService} from './message.service';
import {RealtimeService, type RealtimeEvent} from './realtime.service';
import {toUUIDv4} from '@core/utils/uuid.utils';

const channelID = '00000000-0000-4000-8000-000000000001';
const refs = [1, 2, 3].map(index => ({channelID, messageID: `00000000-0000-7000-8000-00000000000${index}`}));
const message = (index: number) => ({...refs[index], userID: 'a'.repeat(64), timestamp: 100,
  message: `Message ${index}`, isEdited: false, deliveryStatus: 'delivered'});

function fixture() {
  let session = 'alice';
  const changed = new Subject<void>();
  const post = vi.fn();
  const api = {post, sessionToken: () => session, sessionChanged: changed};
  const service = new MessageService(api as unknown as ApiService);
  return {service, post, switchAccount: () => {session = 'bob'; changed.next();}};
}

describe('Profile chat bounded batch responses', () => {
  it('shares an in-flight preview only with the latest page and drops it after an inbox change', async () => {
    const events = new Subject<RealtimeEvent>();
    const get = vi.fn().mockResolvedValue({items:[message(0)],cursor:'12'});
    const api = {get, sessionToken: () => 'alice', sessionChanged:new Subject<void>()};
    const realtime = {onEvent:(type:string) => events.pipe(filter(event => event.type === type))};
    const service = new MessageService(api as unknown as ApiService, realtime as unknown as RealtimeService);
    const preview = service.directMessagePreviewPage(toUUIDv4(channelID));
    await service.loadChannelMessagePageFromApi(channelID,{limit:50});
    expect(await preview).toMatchObject([message(0)]);
    expect(get).toHaveBeenCalledTimes(1);
    await service.directMessagePreviewPage(toUUIDv4(channelID),true);
    await service.loadChannelMessagePageFromApi(channelID,{limit:50,cursor:'12'});
    expect(get).toHaveBeenCalledTimes(3);
    events.next({type:'direct.inbox.changed',channelID,occurredAt:1,payload:{revision:2}});
    get.mockResolvedValue({items:[message(1)],cursor:null});
    const page = await service.loadChannelMessagePageFromApi(channelID,{limit:50});
    expect(page.items).toMatchObject([message(1)]);
    expect(get).toHaveBeenCalledTimes(4);
    service.ngOnDestroy();
  });

  it('merges an accepted send with its live echo across an inbox refresh', async () => {
    const events = new Subject<RealtimeEvent>();
    let finish!: (response: unknown) => void;
    const api = {post:() => new Promise(resolve => {finish = resolve;}), get:() => new Promise(() => {}),
      sessionToken:() => 'alice', sessionChanged:new Subject<void>()};
    const realtime = {onEvent:(type: string) => events.pipe(filter(event => event.type === type))};
    const channels = {selectedChannel:() => ({channelID}), recordSentMessageRead:vi.fn()};
    const service = new MessageService(api as unknown as ApiService, realtime as unknown as RealtimeService, channels as unknown as ChannelService);
    const draft = service.createMessage({...message(0), messageID:undefined, deliveryStatus:'pending'});
    service.addMessage(draft);
    const sending = service.createMessageInApi(channelID,{message:draft.message},{upsert:false});
    events.next({type:'direct.inbox.changed',channelID,occurredAt:1,payload:{revision:2}});
    service.addMessage(service.createMessage({...message(0), deliveryStatus:'delivered',timestamp:105,acceptedAtMs:105000}));
    finish({message:message(0)});
    service.replaceMessage(draft,await sending);
    expect(service.messages()).toMatchObject([{messageID:refs[0].messageID,deliveryStatus:'delivered',timestamp:105}]);
    service.ngOnDestroy();
  });
  it('preserves silent mentions in outgoing and incoming API messages', async () => {
    const {service, post} = fixture();
    post.mockResolvedValue({message: {...message(0), silentMentions: true}});
    const saved = await service.createMessageInApi(channelID, {message: '<@&member>', silentMentions: true});
    expect(post).toHaveBeenCalledWith(`/channels/${channelID}/messages`, {message: '<@&member>', silentMentions: true}, undefined);
    expect(saved.silentMentions).toBe(true);
    service.ngOnDestroy();
  });
  it('sends and reads community attribution without treating community IDs as account IDs', async () => {
    const {service, post} = fixture();
    const attribution = {userID:`profile05_${'a'.repeat(64)}`,channelID:`channel05_${'b'.repeat(64)}`,
      messageID:`post05_${'c'.repeat(64)}`,createdAtMs:100000,displayName:'Community author'};
    post.mockResolvedValue({message:{...message(0), message:'', forwardedMessage:{message:'Copied text',originalTimestamp:100,
      communitySource:attribution,source:{restricted:true}}}});
    const saved = await service.createMessageInApi(channelID, {message:'Copied text',communityForward:attribution}, {idempotencyKey:'community-copy'});
    expect(post).toHaveBeenCalledWith(`/channels/${channelID}/messages`, {message:'Copied text',communityForward:attribution},
      {headers:{'Idempotency-Key':'community-copy'}});
    expect(saved.forwardedMessage?.communitySource).toEqual(attribution);
    expect(saved.forwardedMessage?.originalUserID).toBeUndefined();
    await expect(service.createMessageInApi(channelID,{message:'Copy',communityForward:{...attribution,userID:'invalid'}})).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(1);
    post.mockResolvedValue({message:{...message(0),message:'',forwardedMessage:{message:'Legacy copy',originalTimestamp:0,
      communitySource:null,source:{restricted:true}}}});
    const legacy = await service.createMessageInApi(channelID,{message:'Legacy copy',communityForward:null});
    expect(legacy.forwardedMessage?.communitySource).toBeNull();
    service.ngOnDestroy();
  });
  it('passes a stable forwarding operation key to message creation', async () => {
    const {service, post} = fixture();
    post.mockResolvedValue({message:message(0)});
    await service.createMessageInApi(channelID, {message:'Copied text'}, {idempotencyKey:'forward-attempt'});
    expect(post).toHaveBeenCalledWith(`/channels/${channelID}/messages`, expect.objectContaining({message:'Copied text'}),
      {headers:{'Idempotency-Key':'forward-attempt'}});
    service.ngOnDestroy();
  });
  it('keeps an open conversation visible during a content refresh but clears it on access denial', async () => {
    const events = new Subject<RealtimeEvent>();
    let reject!: (error: unknown) => void;
    const get = vi.fn(() => new Promise((_resolve, fail) => {reject = fail;}));
    const api = {get, post:vi.fn().mockResolvedValue({items:[message(0)], unprocessedKeys:[]}),
      sessionToken:() => 'alice', sessionChanged:new Subject<void>()};
    const realtime = {onEvent:(type: string) => events.pipe(filter(event => event.type === type)), reconcileOnNextEvent:vi.fn()};
    const channels = {selectedChannel:() => ({channelID})};
    const service = new MessageService(api as unknown as ApiService, realtime as unknown as RealtimeService, channels as unknown as ChannelService);
    await service.loadMessagesByIDBatch(refs.slice(0, 1));
    events.next({type:'direct.inbox.changed', channelID, occurredAt:1, payload:{revision:2}});
    expect(get).toHaveBeenCalledTimes(1);
    expect(service.messages().map(message => message.messageID)).toEqual([refs[0].messageID]);
    reject(new ApiError('No longer a member', 403, 'forbidden', '', null));
    await vi.waitFor(() => expect(service.messages()).toEqual([]));
    expect(realtime.reconcileOnNextEvent).toHaveBeenCalledWith(channelID);
    service.ngOnDestroy();
  });

  it('invalidates only the changed unopened conversation without loading its history', async () => {
    const other = {...message(1), channelID:'00000000-0000-4000-8000-000000000002'};
    const events = new Subject<RealtimeEvent>();
    const post = vi.fn().mockResolvedValueOnce({items:[message(0), other], unprocessedKeys:[]});
    const api = {post, sessionToken: () => 'alice', sessionChanged:new Subject<void>()};
    const realtime = {onEvent: (type: string) => events.pipe(filter(event => event.type === type))};
    const service = new MessageService(api as unknown as ApiService, realtime as unknown as RealtimeService);
    await service.loadMessagesByIDBatch([refs[0], {channelID:other.channelID, messageID:other.messageID}]);
    events.next({type:'direct.inbox.changed', channelID, occurredAt:1, payload:{revision:2}});
    expect(service.messages().map(item => item.channelID)).toEqual([other.channelID]);
    expect(post).toHaveBeenCalledTimes(1);
    service.ngOnDestroy();
  });
  it('clears private history on membership change and rejects an older in-flight batch', async () => {
    const events = new Subject<RealtimeEvent>();
    const post = vi.fn().mockResolvedValueOnce({items:[message(0)], unprocessedKeys:[]});
    const api = {post, sessionToken: () => 'alice', sessionChanged: new Subject<void>()};
    const realtime = {onEvent: (type: string) => events.pipe(filter(event => event.type === type))};
    const service = new MessageService(api as unknown as ApiService, realtime as unknown as RealtimeService);
    await service.loadMessagesByIDBatch(refs.slice(0, 1));
    let finish!: (value: unknown) => void;
    post.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const pending = service.loadMessagesByIDBatch(refs.slice(1, 2));
    events.next({type:'direct.channel.changed', channelID, occurredAt:1, payload:{}});
    expect(service.messages()).toEqual([]);
    finish({items:[message(1)], unprocessedKeys:[]});
    await expect(pending).rejects.toBeInstanceOf(ConversationReadSupersededError);
    expect(service.messages()).toEqual([]);
    service.ngOnDestroy();
  });
  it.each([429, 502, 503, 504])('bounds retries for a failed message batch (%s)', async status => {
    const {service, post} = fixture();
    const error = new ApiError('Unavailable', status, 'unavailable', '/messages/batch-get', null);
    post.mockRejectedValue(error);
    vi.useFakeTimers();
    try {
      const pending = service.loadMessagesByIDBatch(refs).catch(value => value);
      await vi.advanceTimersByTimeAsync(300_000);
      expect(post).toHaveBeenCalledTimes(4);
      expect(await pending).toBe(error);
      expect(service.messages()).toEqual([]);
    } finally {service.ngOnDestroy(); vi.useRealTimers();}
  });

  it('finishes deferred references before exposing the batch to the cache', async () => {
    const {service, post} = fixture();
    post.mockResolvedValueOnce({items: [message(0)], unprocessedKeys: [refs[1], refs[2]]});
    post.mockImplementationOnce(async () => {
      expect(service.messages()).toEqual([]);
      return {items: [message(1)], unprocessedKeys: [refs[2]]};
    });
    post.mockResolvedValueOnce({items: [message(2)], unprocessedKeys: []});
    expect((await service.loadMessagesByIDBatch(refs)).map(value => value.messageID)).toEqual(refs.map(value => value.messageID));
    expect(post.mock.calls.map(call => call[1].items)).toEqual([refs, refs.slice(1), refs.slice(2)]);
    expect(service.messages()).toHaveLength(3);
    service.ngOnDestroy();
  });

  it.each([
    {items: [], unprocessedKeys: refs},
    {items: [message(0)], unprocessedKeys: [refs[0]]},
    {items: [], unprocessedKeys: [refs[1], refs[1]]},
    {items: [message(0), message(0)], unprocessedKeys: []},
  ])('rejects non-progressing or overlapping batches without cache changes', async payload => {
    const {service, post} = fixture(); post.mockResolvedValueOnce(payload);
    await expect(service.loadMessagesByIDBatch(refs)).rejects.toThrow();
    expect(service.messages()).toEqual([]); expect(post).toHaveBeenCalledTimes(1);
    service.ngOnDestroy();
  });

  it('keeps an incomplete batch out of the cache after an error or account change', async () => {
    for (const accountChange of [false, true]) {
      const {service, post, switchAccount} = fixture();
      post.mockResolvedValueOnce({items: [message(0)], unprocessedKeys: [refs[1]]});
      post.mockImplementationOnce(async () => {
        if (accountChange) {switchAccount(); return {items: [message(1)], unprocessedKeys: []};}
        throw new Error('connection lost');
      });
      await expect(service.loadMessagesByIDBatch(refs.slice(0, 2))).rejects.toThrow();
      expect(service.messages()).toEqual([]);
      service.ngOnDestroy();
    }
  });
});
