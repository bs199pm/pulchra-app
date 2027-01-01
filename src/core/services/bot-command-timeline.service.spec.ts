import {ApplicationRef, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {BotCommandTimelineService} from './bot-command-timeline.service';
import {AppNotificationService} from './app-notification.service';
import {BotCommandsService, type BotCommandStatus, type BotCommandSubmission} from './bot-commands.service';
import {MessageBoardService} from './message-board.service';
import {Subject} from 'rxjs';
import {MESSAGE_BOARD_NATIVE_CHANGES} from './message-board-native-changes';
import type {BoardMessage} from '../interfaces/message-board';

// These cases drive status transitions through explicit commit notifications.
const quietReceiptStreams = {async *watch() {}, async *watchSubmitted() {}};

// Keep the real subscription lifecycle; these tests do not need server events.
beforeEach(()=>vi.spyOn(globalThis,'fetch').mockImplementation(async(input,options)=>{
  if(input!=='/api/events')return Response.json({});
  return new Response(new ReadableStream({start(controller){
    if(options?.signal?.aborted)controller.close();
    else options?.signal?.addEventListener('abort',()=>controller.close(),{once:true});
  }}),{headers:{'content-type':'text/event-stream'}});
}));
afterEach(()=>vi.restoreAllMocks());

describe('Inline command submission failures', () => {
  afterEach(() => TestBed.resetTestingModule());
  const command = {bot: 'ab'.repeat(32), revision: 'ef'.repeat(32), name: 'ping', description: 'Ping', options: []};
  const request: BotCommandSubmission = {kind: 'write', operation_id: 'cd'.repeat(32), channel_id: 'channel',
    action: {kind: 'invoke', bot: command.bot, catalog_revision: command.revision, name: command.name, arguments: {}, expires_at_ms: Date.now() + 60000}};

  async function setup() {
    const dismiss = vi.fn().mockResolvedValue(undefined);
    const displayed = vi.fn().mockResolvedValue(undefined);
    const submit = vi.fn<() => Promise<string>>();
    const status = vi.fn<(id: string, interaction?: boolean) => Promise<BotCommandStatus>>().mockRejectedValue(new Error('Status unavailable'));
    const boards = {prototype: {profile: signal({identity_id: 'owner', device_id: 'device', network_id: 'network'})},
      ui: {unlocked: signal(true), unlockReceipt: signal(1)}, messages: signal<BoardMessage[]>([]), currentUser: () => ({userID: 'owner'})};
    TestBed.configureTestingModule({providers: [{provide: BotCommandsService, useValue: {...quietReceiptStreams, submit, status, displayed, dismiss}},
      {provide: MessageBoardService, useValue: boards}, {provide: MESSAGE_BOARD_NATIVE_CHANGES, useValue: new Subject<void>()}]});
    const service = TestBed.inject(BotCommandTimelineService);
    await TestBed.inject(ApplicationRef).whenStable();
    return {service, submit, status, boards, displayed, dismiss};
  }

  it('expires a pending receipt locally without fetching and accepts a later commit event', async () => {
    const {service, status} = await setup();
    vi.useFakeTimers();
    try {
      service.track({...request, action: {...request.action, expires_at_ms: Date.now() + 1000}}, 'channel', command);
      status.mockResolvedValue({state: 'pending', responseID: null, reply: null});
      await service.refresh();
      expect(status).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(300_000);
      expect(status).toHaveBeenCalledTimes(1);
      expect(service.status('channel')?.state).toBe('expired');
      status.mockResolvedValue({state: 'completed', responseID: null, reply: {id: '12'.repeat(32), bot: command.bot, scopeId: 'private', body: 'Done'}});
      (TestBed.inject(MESSAGE_BOARD_NATIVE_CHANGES) as Subject<void>).next();
      await vi.advanceTimersByTimeAsync(0);
      expect(status).toHaveBeenCalledTimes(2);
      expect(service.status('channel')?.state).toBe('completed');
    } finally {TestBed.resetTestingModule(); vi.useRealTimers();}
  });
  it('replaces a pending command with its public reply in place without a private duplicate', async () => {
    const {service,status,boards}=await setup();
    service.track(request,'channel',{...command,name:'leaderboard'});
    const key=service.key(service.timeline('channel')[0]);
    const reply:BoardMessage={messageID:'op_public',channelID:'channel',userID:command.bot,
      message:'Leaderboard',state:'ready',validationState:'committed'};
    boards.messages.set([reply]);
    status.mockResolvedValue({state:'completed',responseID:reply.messageID,reply:null});
    await service.refresh();
    expect(service.timeline('channel')).toHaveLength(1);
    const result=service.timeline('channel')[0];
    expect(result).toMatchObject({message:'Leaderboard',commandInvocation:{userID:'owner',name:'leaderboard'}});
    expect(result.localCommandState).toBeUndefined();expect(result.ephemeral).not.toBe(true);
    expect(service.key(result)).toBe(key);
  });

  it('counts only an observed result and retries the same elapsed time', async () => {
    const {service, status, displayed} = await setup();
    service.track(request, 'channel', command);
    service.displayed(service.timeline('channel')[0]);
    expect(displayed).not.toHaveBeenCalled();
    status.mockResolvedValue({state: 'completed', responseID: null,
      reply: {id: '12'.repeat(32), bot: command.bot, scopeId:'private-reply', body: 'Pong!'}});
    await service.refresh();
    expect(displayed).not.toHaveBeenCalled();
    displayed.mockRejectedValueOnce(new Error('retry'));
    const message = service.timeline('channel')[0];
    expect(service.canAcknowledge(message)).toBe(true);
    service.displayed(message);
    await Promise.resolve(); await Promise.resolve();
    const original = displayed.mock.calls[0];
    expect(original.slice(0, 3)).toEqual(['private-reply', request.operation_id, message.messageID]);
    expect(original[3]).toBeGreaterThanOrEqual(0);
    await service.refresh();
    expect(displayed.mock.calls[1]).toEqual(original);
    service.displayed(message); await service.refresh();
    expect(displayed).toHaveBeenCalledTimes(2);
  });

  it('keeps a late rejection scoped to its original community through lock and an overlapping status failure', async () => {
    const {service, submit, status, boards} = await setup();
    let rejectSubmission!: (reason: Error) => void, rejectStatus!: (reason: Error) => void;
    submit.mockImplementationOnce(() => new Promise((_resolve, reject) => rejectSubmission = reject));
    status.mockImplementationOnce(() => new Promise((_resolve, reject) => rejectStatus = reject));
    const sending = service.submit(request, 'channel', command);
    const reading = service.refresh();
    rejectSubmission(new Error('Command unavailable')); await sending;
    rejectStatus(new Error('Status unavailable')); await reading;
    expect(service.timeline('channel')[0]).toMatchObject({localCommandState: 'failed', message: 'Command unavailable'});
    boards.ui.unlocked.set(false); await TestBed.inject(ApplicationRef).whenStable();
    expect(service.timeline('channel')).toEqual([]);
    boards.ui.unlocked.set(true); boards.prototype.profile.set({identity_id: 'owner', device_id: 'device', network_id: 'other'});
    await TestBed.inject(ApplicationRef).whenStable();
    expect(service.timeline('channel')).toEqual([]);
    boards.prototype.profile.set({identity_id: 'owner', device_id: 'device', network_id: 'network'});
    await TestBed.inject(ApplicationRef).whenStable(); await service.refresh();
    expect(service.timeline('channel')[0]).toMatchObject({localCommandState: 'failed', message: 'Command unavailable'});
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('shows an unavailable bot inline and waits for the caller to retry', async () => {
    const {service,submit}=await setup();
    submit.mockRejectedValueOnce(Object.assign(new Error('unavailable'),{status:503}));
    expect(await service.submit(request,'channel',command)).toBe(false);
    expect(service.timeline('channel')[0]).toMatchObject({localCommandState:'failed',message:'Bot unavailable. Please try again when the bot is online.'});
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('shows the authorized reply when acknowledgement fails (reply first: %s)', async replyFirst => {
    const {service, submit, status} = await setup();
    let rejectSubmission!: (reason: Error) => void;
    submit.mockImplementationOnce(() => new Promise((_resolve, reject) => rejectSubmission = reject));
    const sending = service.submit(request, 'channel', command);
    status.mockResolvedValue({state: 'completed', responseID: null, reply: {id: '12'.repeat(32), bot: command.bot, scopeId:'private-reply', body: 'Pong!'}});
    if (replyFirst) await service.refresh();
    rejectSubmission(new Error('Acknowledgement lost')); await sending;
    if (!replyFirst) await service.refresh();
    expect(service.timeline('channel')).toHaveLength(1);
    expect(service.timeline('channel')[0]).toMatchObject({message: 'Pong!', localCommandState: undefined});
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('renders a native failed result as an error instead of thinking', async () => {
    const {service, submit, status} = await setup();
    submit.mockResolvedValue(request.operation_id);
    await service.submit(request, 'channel', command);
    status.mockResolvedValue({state: 'failed', responseID: `post05_${'12'.repeat(32)}`, reply: null});
    await service.refresh();
    expect(service.timeline('channel')[0]).toMatchObject({localCommandState: 'failed', message: 'The bot could not complete this command.'});
  });

  it('shows a newly completed command before rechecking an older private reply', async () => {
    const {service, status} = await setup();
    service.track(request, 'channel', command);
    const oldReply: BotCommandStatus = {state: 'completed', responseID: null,
      reply: {id: '12'.repeat(32), bot: command.bot, body: 'Old reply'}};
    status.mockResolvedValue(oldReply);
    await service.refresh();
    const next = {...request, operation_id: '34'.repeat(32)};
    service.track(next, 'channel', command);
    let finishOld!: (value: BotCommandStatus) => void;
    status.mockImplementation((id: string) => id === request.operation_id
      ? new Promise<BotCommandStatus>(resolve => {finishOld = resolve;})
      : Promise.resolve({state: 'completed', responseID: null,
        reply: {id: '56'.repeat(32), bot: command.bot, body: 'Joined'}}));
    const reading = service.refresh();
    try {
      await vi.waitFor(() => expect(service.timeline('channel').some(row => row.message === 'Joined')).toBe(true));
    } finally {
      finishOld(oldReply);
      await reading;
    }
  });

  it('checks a command added during a slow private reply scan before the next old reply', async () => {
    const {service, status} = await setup();
    const other = {...request, operation_id: '78'.repeat(32)};
    for (const row of [request, other]) service.track(row, 'channel', command);
    const oldReply: BotCommandStatus = {state: 'completed', responseID: null,
      reply: {id: '12'.repeat(32), bot: command.bot, body: 'Old reply'}};
    status.mockResolvedValue(oldReply);
    await service.refresh();
    let finishFirst!: (value: BotCommandStatus) => void;
    let finishSecond!: (value: BotCommandStatus) => void;
    status.mockImplementation(id => id === request.operation_id
      ? new Promise(resolve => {finishFirst = resolve;})
      : id === other.operation_id ? new Promise(resolve => {finishSecond = resolve;})
      : Promise.resolve({state:'completed', responseID:null, reply:{id:'56'.repeat(32),bot:command.bot,body:'Left'}}));
    const reading = service.refresh();
    await vi.waitFor(() => expect(finishFirst).toBeTypeOf('function'));
    service.track({...request, operation_id:'34'.repeat(32)}, 'channel', command);
    finishFirst(oldReply);
    try {
      await vi.waitFor(() => expect(service.timeline('channel').some(row => row.message === 'Left')).toBe(true));
    } finally {
      finishSecond(oldReply);
      await reading;
    }
  });

  it.each(['failed', 'expired', 'unconfirmed'] as const)('dismisses a %s status during an outstanding read without removing another invocation', async state => {
    const {service, submit, status} = await setup();
    submit.mockRejectedValue(new Error('Command unavailable'));
    await service.submit(request, 'channel', command);
    if (state !== 'failed') {
      status.mockResolvedValue({state: 'expired', responseID: null, reply: null});
      await service.refresh();
      if (state === 'unconfirmed') {
        status.mockRejectedValue(new Error('Status unavailable'));
        await service.refresh();
      }
    }
    expect(service.timeline('channel')[0].localCommandState).toBe(state);
    const failedID = service.timeline('channel')[0].messageID;
    let resolveStatus!: (value: BotCommandStatus) => void;
    status.mockImplementationOnce(() => new Promise(resolve => resolveStatus = resolve));
    const reading = service.refresh();
    const other = {...request, operation_id: 'ab'.repeat(32)};
    service.track(other, 'channel', command);
    service.dismiss(`bot-command_${other.operation_id}`);
    expect(service.timeline('channel')).toHaveLength(2);
    service.dismiss(failedID);
    resolveStatus({state: 'failed', responseID: null, reply: null});
    await reading;
    expect(service.timeline('channel').map(row => row.messageID)).toEqual([`bot-command_${other.operation_id}`]);
    // A deliberate retry may create a receipt again, using the same operation ID.
    await service.submit(request, 'channel', command);
    expect(service.timeline('channel').find(row => row.messageID === failedID)?.localCommandState).toBe('failed');
    status.mockResolvedValue({state: 'failed', responseID: null, reply: null});
    await service.refresh();
    service.dismiss(failedID);
    expect(service.timeline('channel').map(row => row.messageID)).toEqual([`bot-command_${other.operation_id}`]);
  });
});

describe('Separate private interaction replies', () => {
  const channel='scope_'+'a'.repeat(52);
  afterEach(() => TestBed.resetTestingModule());
  it('preserves a private source when its new response was already dismissed', async () => {
    const bot = 'ab'.repeat(32), invocation = 'cd'.repeat(32), interaction = '34'.repeat(32), source = 'op_'+'b'.repeat(51)+'a';
    const status = vi.fn(async (id: string) => id === interaction
      ? {state: 'dismissed', responseID: 'op_'+'c'.repeat(51)+'a', reply: null}
      : {state: 'completed', responseID: source, reply: {id: source, bot, body: 'Private source', commandInvocation: {userID: 'owner', name: 'open'}}});
    const boards = {prototype: {profile: signal({identity_id: 'owner', device_id: 'device', network_id: 'network'})},
      ui: {unlocked: signal(true), unlockReceipt: signal(1)}, messages: signal([]), currentUser: () => ({userID: 'owner'})};
    TestBed.configureTestingModule({providers: [{provide: BotCommandsService, useValue: {...quietReceiptStreams, status}}, {provide: MessageBoardService, useValue: boards}]});
    const service = TestBed.inject(BotCommandTimelineService);
    await TestBed.inject(ApplicationRef).whenStable();
    service.track({kind: 'write', operation_id: invocation, channel_id: channel, action: {kind: 'invoke', bot,
      catalog_revision: source, name: 'open', arguments: {}, expires_at_ms: Date.now() + 60000}}, channel,
      {bot, revision: source, name: 'open', description: 'Open', options: []});
    await service.refresh();
    service.trackInteraction({kind: 'write', operation_id: interaction, channel_id: channel, action: {kind: 'interact', bot,
      source: {post_id: source, button: 0, revision: source}, action_id: 'next', arguments: {}, expires_at_ms: Date.now() + 60000}}, source);
    await service.refresh();
    expect(service.timeline(channel)).toHaveLength(1);
    expect(service.timeline(channel)[0].messageID).toBe(source);
  });

  it('keeps the source unchanged, restores the reply on unlock, and dismisses only the reply', async () => {
    const bot = 'ab'.repeat(32), interaction = 'cd'.repeat(32), response = 'op_'+'c'.repeat(51)+'a';
    const source: BoardMessage = {messageID: 'op_'+'b'.repeat(51)+'a', channelID: channel,
      userID: `profile05_${bot}`, message: 'Source card', state: 'ready', validationState: 'committed', createdAtMs: 1};
    const status = vi.fn().mockResolvedValue({state: 'completed', responseID: response,
      reply: {id: response, bot, body: '', embed: {tag: 'div', text: 'Private result', styles: {}, command: null, arguments: {}, children: []}}});
    const boards = {prototype: {profile: signal({identity_id: 'owner', device_id: 'device', network_id: 'network'})},
      ui: {unlocked: signal(true), unlockReceipt: signal(1)}, messages: signal([source]), currentUser: () => ({userID: 'owner'})};
    const dismiss=vi.fn().mockResolvedValue(undefined);
    TestBed.configureTestingModule({providers: [{provide: BotCommandsService, useValue: {...quietReceiptStreams, status,dismiss}}, {provide: MessageBoardService, useValue: boards}]});
    const service = TestBed.inject(BotCommandTimelineService);
    await TestBed.inject(ApplicationRef).whenStable();
    const request = {kind: 'write', operation_id: interaction, channel_id: channel, action: {kind: 'interact', bot,
      source: {post_id: source.messageID, button: 0, revision: '34'.repeat(32)}, action_id: 'open', arguments: {}, expires_at_ms: Date.now() + 60000}} as const;
    service.trackInteraction(request, source.messageID);
    const receipt = await status();
    status.mockClear();
    await service.refreshCard(source.messageID, request, receipt);
    expect(status).not.toHaveBeenCalled();
    expect(service.timeline(source.channelID)).toHaveLength(2);
    await service.refresh();
    await service.refresh();
    expect(service.timeline(source.channelID)).toHaveLength(2);
    expect(service.timeline(source.channelID)[0]).toBe(source);
    expect(service.timeline(source.channelID)[1]).toMatchObject({messageID: response, ephemeral: true, embed: {text: 'Private result'}});
    expect(service.timeline(source.channelID)[1].commandInvocation).toBeUndefined();
    boards.ui.unlocked.set(false); await TestBed.inject(ApplicationRef).whenStable();
    expect(service.timeline(source.channelID)).toEqual([]);
    boards.ui.unlocked.set(true); boards.ui.unlockReceipt.set(2); await TestBed.inject(ApplicationRef).whenStable();
    await service.refresh();
    expect(service.timeline(source.channelID)).toHaveLength(2);
    const notify=vi.spyOn(TestBed.inject(AppNotificationService),'sendAppNotification');
    let refuse!: (reason:Error)=>void;
    dismiss.mockImplementationOnce(()=>new Promise((_resolve,reject)=>{refuse=reject;}));
    const pending=service.dismiss(response);
    expect(service.timeline(source.channelID)).toEqual([source]);
    await service.dismiss(response);
    expect(dismiss).toHaveBeenCalledTimes(1);
    await service.refresh();
    expect(service.timeline(source.channelID)).toEqual([source]);
    refuse(new Error('Dismissal rejected'));
    await pending;
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({level:'error'}));
    expect(service.timeline(source.channelID)[1]).toMatchObject({messageID:response,ephemeral:true});
    const retry=service.dismiss(response);
    expect(service.timeline(source.channelID)).toEqual([source]);
    await retry; await service.refresh();
    expect(dismiss).toHaveBeenCalledWith(source.channelID,response,interaction);
    expect(service.timeline(source.channelID)).toEqual([source]);
  });
});

describe('Bounded private reply refresh', () => {
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); });

  async function setup() {
    const changes = new Subject<void>();
    const status = vi.fn<() => Promise<BotCommandStatus>>().mockResolvedValue({state: 'pending', responseID: null, reply: null});
    const boards = {prototype: {profile: signal({identity_id: 'owner', device_id: 'device', network_id: 'network'})},
      ui: {unlocked: signal(true), unlockReceipt: signal(1)}, messages: signal([]), currentUser: () => ({userID: 'owner'})};
    TestBed.configureTestingModule({providers: [{provide: BotCommandsService, useValue: {...quietReceiptStreams, status}},
      {provide: MessageBoardService, useValue: boards}, {provide: MESSAGE_BOARD_NATIVE_CHANGES, useValue: changes}]});
    const service = TestBed.inject(BotCommandTimelineService);
    await TestBed.inject(ApplicationRef).whenStable();
    service.track({kind: 'write', operation_id: 'cd'.repeat(32), channel_id: 'channel', action: {kind: 'invoke', bot: 'ab'.repeat(32),
      catalog_revision: 'ef'.repeat(32), name: 'community', arguments: {}, expires_at_ms: Date.now() + 60000}},
      'channel', {bot: 'ab'.repeat(32), revision: 'ef'.repeat(32), name: 'community', description: 'Community', options: []});
    vi.useFakeTimers();
    boards.ui.unlockReceipt.set(2);
    TestBed.tick();
    await service.refresh();
    status.mockClear();
    return {changes, status, boards, service};
  }

  it('reads immediately on a commit and stays idle afterwards', async () => {
    const {changes, status, boards, service} = await setup();
    status.mockResolvedValue({state: 'completed', responseID: '12'.repeat(32), reply: {
      id: '12'.repeat(32), bot: 'ab'.repeat(32), body: 'Complete', commandInvocation: {userID: 'owner', name: 'community'}}});
    boards.ui.unlockReceipt.set(3);
    TestBed.tick();
    await service.refresh();
    status.mockClear();
    changes.next();
    await vi.advanceTimersByTimeAsync(0);
    expect(status).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(status).toHaveBeenCalledTimes(1);
    expect(service.timeline('channel')[0].message).toBe('Complete');
  });

  it('displays a private result on the next bounded refresh despite a burst of commits', async () => {
    const {changes, status, service} = await setup();
    status.mockResolvedValue({state: 'completed', responseID: '12'.repeat(32), reply: {
      id: '12'.repeat(32), bot: 'ab'.repeat(32), body: 'Sync complete', commandInvocation: {userID: 'owner', name: 'community'}}});
    for (let i = 0; i < 100; i++) changes.next();
    await vi.advanceTimersByTimeAsync(1000);
    expect(status).toHaveBeenCalledTimes(1);
    expect(service.timeline('channel')[0].message).toBe('Sync complete');
  });

  it('does not postpone a completed reply while unrelated commits keep arriving', async () => {
    const {changes, status, service} = await setup();
    status.mockResolvedValue({state: 'completed', responseID: '12'.repeat(32), reply: {
      id: '12'.repeat(32), bot: 'ab'.repeat(32), body: 'Sync complete', commandInvocation: {userID: 'owner', name: 'community'}}});
    for (let i = 0; i < 20; i++) {
      changes.next();
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(service.timeline('channel')[0].message).toBe('Sync complete');
    expect(status).toHaveBeenCalledTimes(20);
  });

  it('waits after an in-flight read and discards late results after locking', async () => {
    const {changes, status, boards, service} = await setup();
    let resolve!: (value: BotCommandStatus) => void;
    status.mockImplementationOnce(() => new Promise(done => {resolve = done;}));
    changes.next(); await vi.advanceTimersByTimeAsync(1000);
    expect(status).toHaveBeenCalledTimes(1);
    changes.next(); await vi.advanceTimersByTimeAsync(100);
    expect(status).toHaveBeenCalledTimes(1);
    resolve({state: 'pending', responseID: null, reply: null});
    await vi.advanceTimersByTimeAsync(0);
    expect(status).toHaveBeenCalledTimes(2);
    status.mockImplementationOnce(() => new Promise(done => {resolve = done;}));
    changes.next(); await vi.advanceTimersByTimeAsync(1000);
    expect(status).toHaveBeenCalledTimes(3);
    boards.ui.unlocked.set(false);
    await vi.advanceTimersByTimeAsync(1);
    resolve({state: 'completed', responseID: '12'.repeat(32), reply: {id: '12'.repeat(32), bot: 'ab'.repeat(32),
      body: 'Private', commandInvocation: {userID: 'owner', name: 'community'}}});
    await vi.advanceTimersByTimeAsync(2000);
    expect(service.timeline('channel')).toEqual([]);
    expect(status).toHaveBeenCalledTimes(3);
  });

  it('coalesces a scheduled refresh with an outstanding manual read', async () => {
    const {changes, status, service} = await setup();
    let resolve!: (value: BotCommandStatus) => void;
    status.mockImplementationOnce(() => new Promise(done => {resolve = done;}));
    const pending = service.refresh();
    changes.next(); await vi.advanceTimersByTimeAsync(1000);
    expect(status).toHaveBeenCalledTimes(1);
    resolve({state: 'pending', responseID: null, reply: null});
    await pending; await vi.advanceTimersByTimeAsync(1000);
    expect(status).toHaveBeenCalledTimes(2);
  });
});

describe('Private script authorization refresh', () => {
  it.each(['text', 'embed', 'script'])('removes a bot-dismissed %s reply and does not restore it on unlock', async kind => {
    const bot = 'ab'.repeat(32), invocation = 'cd'.repeat(32), revision = 'ef'.repeat(32), response = '12'.repeat(32);
    const status = vi.fn<() => Promise<BotCommandStatus>>();
    const boards = {prototype: {profile: signal({identity_id: 'owner', device_id: 'device', network_id: 'network'})},
      ui: {unlocked: signal(true), unlockReceipt: signal(1)}, messages: signal([]), currentUser: () => ({userID: 'owner'})};
    TestBed.configureTestingModule({providers: [{provide: BotCommandsService, useValue: {...quietReceiptStreams, status}}, {provide: MessageBoardService, useValue: boards}]});
    const service = TestBed.inject(BotCommandTimelineService);
    await TestBed.inject(ApplicationRef).whenStable();
    service.track({kind: 'write', operation_id: invocation, channel_id: 'channel', action: {kind: 'invoke', bot,
      catalog_revision: revision, name: 'form', arguments: {}, expires_at_ms: Date.now() + 60000}},
      'channel', {bot, revision, name: 'form', description: 'Form', options: []});
    status.mockResolvedValue({state: 'completed', responseID: `post05_${response}`, reply: {id: response, bot, body: 'Private reply',
      commandInvocation: {userID: 'owner', name: 'form'}, ...(kind === 'text' ? {} : {embed: {
        tag: 'div', text: '', styles: {}, command: null, arguments: {}, children: [], revision,
        ...(kind === 'script' ? {script: {version: 1, source: 'e=>({patches:[]})', events: {}}, script_authorized: true} : {})}})}});
    await service.refresh();
    expect(service.timeline('channel')).toHaveLength(1);
    status.mockResolvedValue({state: 'dismissed', responseID: `post05_${response}`, reply: null});
    await service.refresh();
    expect(service.timeline('channel')).toEqual([]);
    expect(service.status('channel')).toBeNull();
    boards.ui.unlocked.set(false);
    await TestBed.inject(ApplicationRef).whenStable();
    boards.ui.unlocked.set(true);
    await TestBed.inject(ApplicationRef).whenStable();
    await service.refresh();
    expect(service.timeline('channel')).toEqual([]);
    expect(status).toHaveBeenCalledTimes(2);
  });

  it('reauthorizes completed private cards and propagates revocation without resubmitting', async () => {
    const bot = 'ab'.repeat(32), invocation = 'cd'.repeat(32), revision = 'ef'.repeat(32);
    const status = vi.fn<() => Promise<BotCommandStatus>>();
    const boards = {prototype: {profile: signal({identity_id: 'owner', device_id: 'device', network_id: 'network'})},
      ui: {unlocked: signal(true), unlockReceipt: signal(1)}, messages: signal([]), currentUser: () => ({userID: 'owner'})};
    TestBed.configureTestingModule({providers: [{provide: BotCommandsService, useValue: {...quietReceiptStreams, status}}, {provide: MessageBoardService, useValue: boards}]});
    const service = TestBed.inject(BotCommandTimelineService);
    await TestBed.inject(ApplicationRef).whenStable();
    service.track({kind: 'write', operation_id: invocation, channel_id: 'channel', action: {kind: 'invoke', bot,
      catalog_revision: revision, name: 'form', arguments: {}, expires_at_ms: Date.now() + 60000}},
      'channel', {bot, revision, name: 'form', description: 'Form', options: []});
    for (const allowed of [true, false]) {
      status.mockResolvedValue({state: 'completed', responseID: '12'.repeat(32), reply: {id: '12'.repeat(32), bot, body: 'Private form',
        commandInvocation: {userID: 'owner', name: 'form'}, embed: {tag: 'div', text: '', styles: {}, command: null, arguments: {}, children: [], revision,
          script: {version: 1, source: 'e=>({patches:[]})', events: {}}, script_authorized: allowed}}});
      await service.refresh();
      expect(service.timeline('channel')[0].embed?.script_authorized).toBe(allowed);
    }
    expect(status).toHaveBeenCalledTimes(2);
    status.mockRejectedValue(new Error('Native access denied'));
    await service.refresh();
    expect(service.timeline('channel')[0].embed).toBeUndefined();
  });
});
