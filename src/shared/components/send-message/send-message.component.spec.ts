import {MentionUserAvatars} from '../user-display/mention-user-avatars';
import {AppNotificationService} from '@core/services/app-notification.service';
import {EMPTY, Subject} from 'rxjs';
import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {BOT_COMMAND_CATALOG_CHANGES} from '@core/services/bot-command-catalog-changes';
import {ChannelMessagesTab} from '../channel-display/channel-messages-tab/channel-messages-tab.component';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {MessageForwardingService} from '@core/services/message-forwarding';
import {By} from '@angular/platform-browser';
import {type ComponentFixture} from '@angular/core/testing';
import {MessageComposer} from '../message-composer/message-composer.component';
import {Component, input, signal} from '@angular/core';
import {UserDisplay} from '../user-display/user-display.component';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {vi} from 'vitest';
import axe from 'axe-core';
import {TRUSTED_OPAQUE_HANDLE_PICKER, type AttachmentPickProgress} from '@core/services/file-access/opaque-handle-picker';
import {MessageBoardService} from '@core/services/message-board.service';
import type {BoardMessage} from '@core/interfaces/message-board';
import {SendMessage} from '@shared/components/send-message/send-message.component';
import {BotCommandTimelineService} from '@core/services/bot-command-timeline.service';
import {BotCommandsService, type BotCommand, type BotInteractionSubmission} from '@core/services/bot-commands.service';
import {BotCommandAttribution} from '../bot-command-attribution/bot-command-attribution.component';
import {DiscordMessageFormat} from '../user-message/discord-message-format/discord-message-format.component';
import {UserService as AccountUserService} from '@core/services/user.service';
import {ChannelService} from '@core/services/channel.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';

import {toast} from '@spartan-ng/brain/sonner';

@Component({selector: 'user-display', template: '{{userID()}}'})
class MentionUserStub {
  readonly animateDisplayName = input(true);
  readonly userSnapshot = input<unknown>(null); readonly showDisplayName = input(true);
  readonly userID = input(''); readonly profilePictureSize = input(24);
  readonly showUsername = input(false); readonly showActivityStatus = input(false);
  readonly clickable = input(false); readonly displayNameSize = input('text-sm');
  readonly showProfilePicture = input(true); readonly contentGap = input(0.5);
}

describe('SendMessage PM parity', () => {
  it('shows the converted video cover when the board picker has no preview', async () => {
    const sourceFile = new File(['video'], 'clip.MOV', {type:'video/quicktime'});
    const cover = 'data:image/webp;base64,UklGRg==';
    const importAttachment = vi.fn(async () => ({
      id:'video', displayName:'clip.mp4', mediaType:'video/mp4', poster:Promise.resolve(cover)
    }));
    TestBed.overrideProvider(MESSAGE_BOARD_NATIVE_CHANGES, {useValue: EMPTY});
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, importAttachment}});
    TestBed.overrideProvider(TRUSTED_OPAQUE_HANDLE_PICKER, {useValue: {pickAttachments: async () => [{
      displayName: sourceFile.name, upload: async () => ({kind:'selected', sourceFile, declaredSize:'5', mediaType:sourceFile.type})
    }]}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'general');
    await fixture.whenStable();
    await fixture.componentInstance.addAttachment();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.attachment img')?.getAttribute('src')).toBe(cover);
    expect(fixture.nativeElement.querySelector('.attachment')?.textContent).toContain('clip.mp4');
  });

  it.each(['files', 'items'])('attaches a pasted clipboard image from %s to the message draft', async source => {
    const file = new File(['picture'], 'screenshot.png', {type: 'image/png'});
    const imported = {id: 'image', displayName: file.name, mediaType: file.type};
    const importAttachment = vi.fn(async () => imported);
    const sendMessage = vi.fn(async () => true);
    TestBed.overrideProvider(MESSAGE_BOARD_NATIVE_CHANGES, {useValue: EMPTY});
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, importAttachment, sendMessage, loadMedia: async () => null}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'general');
    fixture.componentInstance.messageText.set('See this');
    await fixture.whenStable();
    const paste = new Event('paste', {bubbles: true, cancelable: true});
    Object.defineProperty(paste, 'clipboardData', {value: {
      files: source === 'files' ? [file] : [],
      items: [{kind: 'file', getAsFile: () => file}],
      getData: () => 'clipboard fallback text',
    }});
    fixture.nativeElement.querySelector('message-text-editor [role="textbox"]').dispatchEvent(paste);
    await fixture.whenStable();
    expect(importAttachment).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.attachmentIDs()).toEqual(['image']);
    expect(fixture.componentInstance.messageText()).toBe('See this');
    expect(fixture.nativeElement.querySelector('.attachment')?.textContent).toContain(file.name);
    expect(sendMessage).not.toHaveBeenCalled();
    await fixture.componentInstance.submitMessage();
    expect(sendMessage).toHaveBeenCalledWith('See this', null, ['image'], [], false, undefined, undefined);
  });

  it('releases a microphone granted after leaving the channel', async () => {
    let grant!: (stream: MediaStream) => void;
    const stop = vi.fn();
    const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', {configurable: true, value: {
      getUserMedia: () => new Promise<MediaStream>(resolve => {grant = resolve;}),
    }});
    vi.stubGlobal('MediaRecorder', class {});
    try {
      const fixture = TestBed.createComponent(SendMessage);
      fixture.componentRef.setInput('channelID', 'channel05_audio');
      await fixture.whenStable();
      const pending = (fixture.debugElement.query(By.directive(MessageComposer)).componentInstance as MessageComposer).recorder.startRecording();
      fixture.componentRef.setInput('channelID', 'channel05_other');
      await fixture.whenStable();
      grant({getTracks: () => [{stop}]} as unknown as MediaStream);
      await pending;
      expect(stop).toHaveBeenCalledOnce();
      expect(fixture.componentInstance.recording()).toBe('idle');
      expect(fixture.componentInstance.composerAttachments()).toHaveLength(0);
    } finally {
      if (original) Object.defineProperty(navigator, 'mediaDevices', original);
      else Reflect.deleteProperty(navigator, 'mediaDevices');
      vi.unstubAllGlobals();
    }
  });

  it('toasts denied microphone access without changing the layout and allows retry', async () => {
    const notify = vi.spyOn(TestBed.inject(AppNotificationService), 'sendAppNotification');
    const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', {configurable: true, value: {
      getUserMedia: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
    }});
    vi.stubGlobal('MediaRecorder', class {});
    try {
      const fixture = TestBed.createComponent(SendMessage);
      fixture.componentRef.setInput('channelID', 'channel05_audio');
      await fixture.whenStable();
      await (fixture.debugElement.query(By.directive(MessageComposer)).componentInstance as MessageComposer).recorder.startRecording();
      await fixture.whenStable();
      expect(notify).toHaveBeenCalledWith({level: 'error', message: 'Microphone access was denied. Allow microphone access and try again.', important: true});
      expect(fixture.nativeElement.textContent).not.toContain('Microphone access was denied');
      expect(fixture.nativeElement.querySelector('[aria-label="Record audio message"]').disabled).toBe(false);
    } finally {
      if (original) Object.defineProperty(navigator, 'mediaDevices', original);
      else Reflect.deleteProperty(navigator, 'mediaDevices');
      vi.unstubAllGlobals();
    }
  });

  it('pauses catalog reads during community handoff and resumes for the destination channel', async () => {
    TestBed.overrideComponent(SendMessage,{set:{template:''}});
    const changing=signal(false),changes=new Subject<void>();
    TestBed.overrideProvider(MessageBoardService,{useValue:{...boards,ui:{...boards.ui,changingCommunity:changing}}});
    TestBed.overrideProvider(MESSAGE_BOARD_NATIVE_CHANGES,{useValue:changes});
    const catalog=vi.fn(async()=>({commands:[],canUse:true}));
    TestBed.overrideProvider(BotCommandsService,{useValue:{catalog}});
    const fixture=TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID',`channel05_${'a'.repeat(64)}`);
    await fixture.whenStable();
    expect(catalog).toHaveBeenCalledTimes(1);
    changing.set(true);await fixture.whenStable();
    changes.next();
    fixture.componentRef.setInput('channelID',`channel05_${'b'.repeat(64)}`);
    await fixture.whenStable();
    expect(catalog).toHaveBeenCalledTimes(1);
    changing.set(false);await fixture.whenStable();
    expect(catalog).toHaveBeenCalledTimes(2);
    expect(vi.mocked(catalog).mock.calls.at(-1)).toEqual([`channel05_${'b'.repeat(64)}`,expect.any(Function),false,expect.any(AbortSignal)]);
  });

  it('refreshes only on catalog events, never ordinary commits, typing, reopening or sorting', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    TestBed.overrideProvider(BotCommandTimelineService, {useValue: {status: () => null, timeline: () => []}});
    const changes = new Subject<void>();
    let definitions: BotCommand[] = [{bot:'a'.repeat(64),revision:'b'.repeat(64),name:'ping',description:'Ping',options:[]}];
    const catalog = vi.fn(async () => ({commands: definitions, canUse: true}));
    const withUsage = vi.fn(async () => definitions);
    let changed!: () => void;
    let unavailable!: () => void;
    let subscription!: AbortSignal;
    TestBed.overrideProvider(BOT_COMMAND_CATALOG_CHANGES, {useValue: async (_channel: string, signal: AbortSignal, receive: () => void, denied: () => void) => {
      subscription=signal; changed=receive; unavailable=denied; receive();
    }});
    TestBed.overrideProvider(MESSAGE_BOARD_NATIVE_CHANGES, {useValue: changes});
    TestBed.overrideProvider(BotCommandsService, {useValue: {catalog,withUsage}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`);
    await fixture.whenStable();
    expect(catalog).toHaveBeenCalledTimes(1);
    expect(catalog).toHaveBeenLastCalledWith(`channel05_${'d'.repeat(64)}`, expect.any(Function), false, expect.any(AbortSignal));
    changes.next(); changes.next();
    await fixture.whenStable();
    expect(catalog).toHaveBeenCalledTimes(1);
    fixture.componentInstance.updateMessageText('/');
    await fixture.whenStable();
    expect(catalog).toHaveBeenCalledTimes(1);
    for (const text of ['/', '/p', '/pi', '/']) {
      changes.next(); changes.next();
      fixture.componentInstance.updateMessageText(text);
      await fixture.whenStable();
      expect(catalog).toHaveBeenCalledTimes(1);
    }
    fixture.componentInstance.updateMessageText('');
    await fixture.whenStable();
    changes.next();
    await fixture.whenStable();
    expect(catalog).toHaveBeenCalledTimes(1);
    fixture.componentInstance.updateMessageText('/');
    await fixture.whenStable();
    expect(catalog).toHaveBeenCalledTimes(1);
    fixture.componentInstance.sortCommands('used');
    await fixture.whenStable();
    expect(catalog).toHaveBeenCalledTimes(1);
    expect(withUsage).toHaveBeenCalledOnce();
    expect(fixture.nativeElement.querySelector('[role="option"]')?.textContent).toContain('/ping');
    definitions=[{...definitions[0],revision:'c'.repeat(64),name:'pong'}];
    changed();
    await catalog.mock.results.at(-1)!.value;
    await fixture.whenStable();
    expect(catalog).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.querySelector('[role="option"]')?.textContent).toContain('/pong');
    unavailable();
    await fixture.whenStable();
    expect(fixture.componentInstance.commands()).toEqual([]);
    changed();
    await catalog.mock.results.at(-1)!.value;
    await fixture.whenStable();
    expect(catalog).toHaveBeenCalledTimes(3);
    fixture.destroy();
    expect(subscription.aborted).toBe(true);
    changed();
    expect(catalog).toHaveBeenCalledTimes(3);
  });
  it('finishes one paginated catalog load without restarting for commits during or after the read', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    TestBed.overrideProvider(BotCommandTimelineService, {useValue: {status: () => null, timeline: () => []}});
    const changes = new Subject<void>();
    TestBed.overrideProvider(MESSAGE_BOARD_NATIVE_CHANGES, {useValue: changes});
    let finishPage!: (value: unknown) => void;
    const lastPage = new Promise(resolve => {finishPage = resolve;});
    const invoke = vi.fn(async (_name: string, request: {kind: string; after: string}) => {
      if (request.kind !== 'catalog') throw new Error('Unexpected request');
      if (request.after === '26') return lastPage;
      return {kind: 'page', can_use: true, next: '26', rows: [{actor: 'a'.repeat(64), id: 'b'.repeat(64),
        action: {kind: 'register', commands: [{name: 'morsbot ping', description: 'Ping', options: []}]}}]};
    });
    TestBed.overrideProvider(SDK_REQUEST, {useValue: invoke});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`);
    await fixture.whenStable();
    fixture.componentInstance.updateMessageText('/');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('[role="option"]')?.textContent).toContain('/morsbot ping');
    changes.next(); changes.next();
    finishPage({kind: 'page', can_use: true, next: '26', rows: []});
    await fixture.whenStable();
    for (const text of ['/m', '/morsbot', '/']) {
      changes.next();
      fixture.componentInstance.updateMessageText(text);
      await fixture.whenStable();
    }
    expect(invoke.mock.calls.map(([, request]) => request.after)).toEqual(['0', '26']);
    fixture.componentInstance.updateMessageText('');
    await fixture.whenStable();
    fixture.componentInstance.updateMessageText('/');
    await fixture.whenStable();
    expect(invoke.mock.calls.map(([, request]) => request.after)).toEqual(['0', '26']);
    expect(fixture.nativeElement.querySelector('[role="option"]')?.textContent).toContain('/morsbot ping');
  });
  it.each(['catalog', 'usage'])('renders commands while %s is pending and reuses them across slash searches', async pendingKind => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    let finishUsage!: (value: unknown) => void;
    const usage = new Promise(resolve => {finishUsage = resolve;});
    const invoke = vi.fn(async (_name: string, request: {kind: string; after: string}) => {
      if (request.kind === 'catalog' && request.after === '0') return {
        kind: 'page', can_use: true, next: pendingKind === 'catalog' ? '1' : '0',
        rows: [{actor: 'a'.repeat(64), id: 'b'.repeat(64),
          action: {kind: 'register', commands: [{name: 'ping', description: 'Ping', options: []}]}}]};
      if (request.kind === pendingKind) return usage;
      return {kind: 'usage', next: '0', rows: []};
    });
    TestBed.overrideProvider(SDK_REQUEST, {useValue: invoke});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`);
    fixture.componentInstance.commandSort.set('used');
    await fixture.whenStable();
    try {
      for (const text of ['/', '/p', '', '/']) {
        ui(fixture).replaceRange(0, fixture.componentInstance.messageText().length, text);
        await fixture.whenStable();
        if (text) expect(fixture.nativeElement.querySelector('[role="option"]')?.textContent).toContain('/ping');
      }
      expect(invoke.mock.calls.filter(([, request]) => request.kind === 'catalog' && request.after === '0')).toHaveLength(1);
    } finally {
      finishUsage(pendingKind === 'usage' ? {kind: 'usage', next: '0', rows: []}
        : {kind: 'page', can_use: true, next: '1', rows: []});
      await fixture.whenStable();
    }
  });
  it('clears the composer on failure so the timeline owns recovery', async () => {
    const error=vi.spyOn(toast,'error');
    TestBed.overrideProvider(MessageBoardService,{useValue:{...boards,
      lastWriteError:signal('Storage is full. Free up space or increase your storage limit.'),
      sendMessage:vi.fn().mockResolvedValue(false)}});
    const fixture=TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID','channel05_storage');
    await fixture.whenStable();
    fixture.componentInstance.updateMessageText('Keep this draft');
    await fixture.componentInstance.submitMessage();
    expect(fixture.componentInstance.messageText()).toBe('');
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
  it('keeps the next draft when an earlier send is acknowledged after channel navigation', async () => {
    let finish!: (sent: boolean) => void;
    const sendMessage = vi.fn(() => new Promise<boolean>(resolve => {finish = resolve;}));
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, sendMessage}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel05_draft'); await fixture.whenStable();
    const composer = fixture.componentInstance;
    composer.updateMessageText('First'); composer.silentMentions.set(true);
    const sending = composer.submitMessage();
    expect(composer.sending()).toBe(false);
    expect(composer.messageText()).toBe('');
    composer.updateMessageText('Next'); composer.silentMentions.set(false);
    fixture.componentRef.setInput('channelID', 'channel05_other'); await fixture.whenStable();
    composer.updateMessageText('Other channel');
    finish(true); await sending; await fixture.whenStable();
    expect(composer.messageText()).toBe('Other channel');
    fixture.componentRef.setInput('channelID', 'channel05_draft'); await fixture.whenStable();
    expect(composer.messageText()).toBe('Next');
    expect(composer.silentMentions()).toBe(false);
    expect(composer.sending()).toBe(false);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith('First', null, [], [], true);
  });

  it('hands silent mentions to the outgoing message and clears them from the next draft', async () => {
    const sendMessage = vi.fn().mockResolvedValue(false);
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, sendMessage}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel05_draft');
    await fixture.whenStable();
    const composer = fixture.componentInstance;
    composer.updateMessageText('<@&member>'); composer.silentMentions.set(true);
    await composer.submitMessage();
    expect(sendMessage).toHaveBeenCalledWith('<@&member>', null, [], [], true);
    expect(composer.messageText()).toBe('');
    expect(composer.silentMentions()).toBe(false);
  });

  it('uses labeled fixed choices with explicit required selection and optional clearing', async () => {
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'report', description: 'Generate a report', options: [
      {name: 'format', description: 'Output format', kind: 'string', required: true, choices: [{label: 'CSV spreadsheet', value: 'csv'}, {label: 'PDF document', value: 'pdf'}]},
      {name: 'range', description: 'Reporting period', kind: 'integer', required: false, choices: [{label: 'Last 7 days', value: 7}, {label: 'Last 30 days', value: 30}]},
    ]};
    const api = {submit: vi.fn()};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`); await fixture.whenStable();
    fixture.componentInstance.selectCommand(command); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const triggers = [...root.querySelectorAll<HTMLButtonElement>('.command-input hlm-select-trigger button')];
    expect(triggers).toHaveLength(2);
    expect(root.querySelector('.command-input input')).toBeNull();
    expect(triggers[0].labels?.[0].textContent).toContain('format');
    expect(fixture.componentInstance.canSend()).toBe(false);
    expect(fixture.componentInstance.commandValues()).toEqual({});
    const choose = async (index: number, value: string) => {
      triggers[index].click(); await fixture.whenStable();
      const items = [...document.querySelectorAll<HTMLElement>('hlm-select-item')];
      if (index === 0) expect(items.map(item => item.textContent?.trim())).toEqual(['CSV spreadsheet', 'PDF document']);
      items.find(item => item.getAttribute('data-value') === value)!.click(); await fixture.whenStable();
    };
    await choose(0, 'pdf'); await choose(1, '7');
    expect(fixture.componentInstance.commandArguments()).toEqual({format: 'pdf', range: 7});
    expect(triggers[0].textContent).toContain('PDF document');
    triggers[1].focus();
    triggers[1].dispatchEvent(new KeyboardEvent('keydown', {key: 'Backspace', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(fixture.componentInstance.commandArguments()).toEqual({format: 'pdf'});
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    triggers[0].dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(triggers[0].getAttribute('aria-expanded')).toBe('true');
    expect(api.submit).not.toHaveBeenCalled();
    triggers[0].dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(fixture.componentInstance.selectedCommand()).toBe(command);
    fixture.componentInstance.setCommandOption('format', 'xml');
    expect(fixture.componentInstance.commandArguments()).toBeNull();
  });
  it.each(['failed', 'expired', 'unconfirmed'] as const)('dismisses a %s command from the channel without restoring it on refresh or unlock', async state => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const channel = `channel05_${'d'.repeat(64)}`;
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'ping', description: 'Ping', options: []};
    const invoke = vi.fn(async (_name: string, bytes: {kind: string; operation_id: string}) => {
      const request = (bytes);
      if (state !== 'failed' && request.kind === 'write') {
        return ({kind: 'accepted', id: request.operation_id});
      }
      if (state === 'expired' && request.kind === 'status') {
        return ({kind: 'status', state: 'expired', response_id: null});
      }
      return ({contract: 'bot-commands/1', error: {code: 'forbidden'}});
    });
    TestBed.overrideProvider(SDK_REQUEST, {useValue: invoke});
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards,
      selectedChannel: () => ({name: 'General'}), messageLoadState: () => 'ready', typingUsers: () => [],
      hasOlderMessages: () => false, olderMessagesLoading: () => false, olderMessagesError: () => null,
      unreadCountForChannel: () => 0, canManagePins: () => false, reactionSummaries: () => []}});
    TestBed.configureTestingModule({providers: [
      {provide: PrototypeCoordinator, useValue: {activeCommunity: () => null, profile: () => null}},
      {provide: UiCoordinator, useValue: {unlocked: () => false, unlockReceipt: () => null}},
      {provide: MessageForwardingService, useValue: {destinations: () => []}},
    ]});
    const publicMessage: BoardMessage = {messageID: 'public-message', channelID: channel, userID: 'other',
      message: 'Keep this message', state: 'ready', validationState: null};
    boards.messages.set([publicMessage]);
    const fixture = TestBed.createComponent(ChannelMessagesTab);
    fixture.componentRef.setInput('channelID', channel); await fixture.whenStable();
    const composer = fixture.debugElement.query(By.directive(SendMessage)).componentInstance as SendMessage;
    composer.selectCommand(command); await composer.submitMessage(); await fixture.whenStable();
    const timeline = TestBed.inject(BotCommandTimelineService);
    await timeline.refresh(); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const row = root.querySelector('.bot-command-status')!.closest('user-message')!;
    const expectedText = state === 'failed' ? 'This command is unavailable or your permissions have changed.'
      : state === 'expired' ? 'replied yet.' : 'Waiting for the bot';
    expect(row.textContent).toContain(expectedText);
    expect(timeline.timeline(channel).find(message => message.localCommandState)?.localCommandState).toBe(state);
    const dismiss = row.querySelector<HTMLButtonElement>('.ephemeral-footer button');
    expect(dismiss, `${state} command must offer Dismiss`).not.toBeNull();
    expect(dismiss!.textContent?.trim()).toBe('Dismiss');
    expect((await axe.run(row, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    dismiss!.focus(); expect(document.activeElement).toBe(dismiss);
    dismiss!.click(); await fixture.whenStable();
    expect(root.querySelector('.bot-command-status')).toBeNull();
    await timeline.refresh();
    boards.ui.unlocked.set(false); await fixture.whenStable();
    boards.ui.unlocked.set(true); await fixture.whenStable(); await timeline.refresh();
    expect(timeline.timeline(channel)).toEqual([publicMessage]);
    expect(root.querySelector('.bot-command-status')).toBeNull();
    expect(boards.messages()).toEqual([publicMessage]);
  });

  it('replaces a rejected command with an inline bot error, preserves it during polling, and retries the same request', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'ping', description: 'Ping', options: []};
    const channelID = `channel05_${'d'.repeat(64)}`;
    let accepted = false;
    const writes: unknown[] = [];
    const invoke = vi.fn(async (_name: string, bytes: {kind: string; operation_id: string}) => {
      const request = (bytes);
      if (request.kind === 'write') {
        writes.push(request);
        if (accepted) return ({kind: 'accepted', id: request.operation_id});
      }
      if (request.kind === 'status' && accepted) return ({kind: 'status', state: 'pending', response_id: null});
      return ({contract: 'bot-commands/1', error: {code: 'forbidden'}});
    });
    TestBed.overrideProvider(SDK_REQUEST, {useValue: invoke});
    const toastError = vi.spyOn(toast, 'error');
    try {
      const fixture = TestBed.createComponent(SendMessage);
      fixture.componentRef.setInput('channelID', channelID); await fixture.whenStable();
      fixture.componentInstance.selectCommand(command);
      await fixture.componentInstance.submitMessage();
      const timeline = TestBed.inject(BotCommandTimelineService);
      await timeline.refresh(); await fixture.whenStable();
      const error = timeline.timeline(channelID)[0];
      expect(error).toMatchObject({userID: `profile05_${command.bot}`, localCommandState: 'failed',
        message: 'This command is unavailable or your permissions have changed.'});
      expect(toastError).not.toHaveBeenCalled();
      const rendered = TestBed.createComponent(DiscordMessageFormat);
      rendered.componentRef.setInput('message', error); await rendered.whenStable();
      const status = rendered.nativeElement.querySelector('.bot-command-status');
      expect(status.textContent).toContain('Command failed:');
      expect(status.textContent).toContain(error.message);
      expect(status.getAttribute('aria-busy')).toBe('false');
      expect(status.querySelector('.text-destructive')).not.toBeNull();
      expect(status.querySelector('.shimmer')).toBeNull();
      expect((await axe.run(rendered.nativeElement, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
      await timeline.refresh();
      expect(timeline.timeline(channelID)[0]).toEqual(error);
      accepted = true;
      await fixture.componentInstance.submitMessage(); await timeline.refresh();
      expect(writes).toHaveLength(2);
      expect(writes[1]).toEqual(writes[0]);
      expect(timeline.timeline(channelID)).toHaveLength(1);
      expect(timeline.timeline(channelID)[0].localCommandState).toBe('pending');
      expect(fixture.componentInstance.selectedCommand()).toBeNull();
      expect(toastError).not.toHaveBeenCalled();
    } finally { toastError.mockRestore(); }
  });
  it('keeps the draft editor and focus during permission refreshes, but applies a confirmed denial', async () => {
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`);
    await fixture.whenStable();
    fixture.componentInstance.updateMessageText('Keep this draft');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const editor = root.querySelector<HTMLElement>('[role="textbox"]')!;
    editor.focus();
    const send = vi.spyOn(boards, 'sendMessage');
    boards.channelLoadState.set('loading');
    boards.canSendMessages.set(false);
    await fixture.whenStable();
    expect(root.querySelector('[role="textbox"]')).toBe(editor);
    expect(document.activeElement).toBe(editor);
    expect(root.textContent).not.toContain("You can't send messages");
    expect(editor.textContent).toBe('Keep this draft');
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.disabled).toBe(true);
    ui(fixture).submitMessage();
    expect(send).not.toHaveBeenCalled();
    boards.channelLoadState.set('ready');
    boards.canSendMessages.set(true);
    await fixture.whenStable();
    expect(root.querySelector('[role="textbox"]')).toBe(editor);
    expect(document.activeElement).toBe(editor);
    boards.channelLoadState.set('loading');
    boards.canSendMessages.set(false);
    await fixture.whenStable();
    boards.channelLoadState.set('ready');
    await fixture.whenStable();
    expect(root.querySelector('[role="textbox"]')).toBeNull();
    expect(root.textContent).toContain("You can't send messages");
    expect(fixture.componentInstance.messageText()).toBe('Keep this draft');
    boards.channelLoadState.set('loading');
    await fixture.whenStable();
    expect(root.querySelector('[role="textbox"]')).toBeNull();
    expect(root.textContent).toContain("You can't send messages");
  });
  it('sorts all matching commands and keeps keyboard selection in sync', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const commands = Array.from({length: 15}, (_, index) => ({bot: 'a'.repeat(64), revision: 'b'.repeat(64),
      name: `sort_${String(index).padStart(2, '0')}`, description: 'Sort test', options: [],
      uses: index === 14 ? 3n : 0n, lastUsed: index === 13 ? 9n : index === 14 ? 8n : 0n}));
    TestBed.overrideProvider(BotCommandsService, {useValue: {catalog: async () => ({commands: [...commands].reverse(), canUse: true})}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`); await fixture.whenStable();
    fixture.componentInstance.updateMessageText('/sort'); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const labels = () => [...root.querySelectorAll('[role="option"] strong')].map(e => e.textContent);
    const sort = async (label: string) => {
      const button = [...root.querySelectorAll<HTMLButtonElement>('.command-sort button')].find(e => e.textContent?.trim() === label);
      expect(button).toBeTruthy(); button!.click(); await fixture.whenStable();
      expect(button!.getAttribute('aria-pressed')).toBe('true');
      expect(root.querySelector('[role="option"][aria-selected="true"]')).toBe(root.querySelector('[role="option"]'));
    };
    await sort('Alphabetically'); expect(labels()[0]).toBe('/sort_00'); expect(labels()).toHaveLength(15);
    fixture.componentInstance.commandIndex.set(8);
    await sort('Most recent'); expect(labels()[0]).toBe('/sort_13');
    await sort('Most used'); expect(labels()[0]).toBe('/sort_14');
    const results = await axe.run(root, {rules: {'color-contrast': {enabled: false}}});
    expect(results.violations).toEqual([]);
    fixture.componentInstance.mentionKeydown(new KeyboardEvent('keydown', {key: 'Enter', cancelable: true}));
    expect(fixture.componentInstance.selectedCommand()?.name).toBe('sort_14');
  });

  it('restores unsent text and attachments after lock and composer recreation, isolated by channel and account', async () => {
    const channel = `channel05_${'d'.repeat(64)}`;
    const first = TestBed.createComponent(SendMessage);
    first.componentRef.setInput('channelID', channel); await first.whenStable();
    first.componentInstance.updateMessageText('Unsent **draft**');
    first.componentInstance.attachments.set([{id: 'attachment05_test', displayName: 'draft.txt', mediaType: 'text/plain', spoilered: true}]);
    await first.whenStable();
    boards.ui.unlocked.set(false); await first.whenStable();
    expect(first.nativeElement.textContent).not.toContain('Unsent **draft**');
    first.destroy();
    boards.ui.unlocked.set(true);
    const restored = TestBed.createComponent(SendMessage);
    restored.componentRef.setInput('channelID', channel); await restored.whenStable();
    expect(restored.componentInstance.messageText()).toBe('Unsent **draft**');
    expect(restored.componentInstance.attachments()[0]).toMatchObject({displayName: 'draft.txt', spoilered: true});
    restored.componentRef.setInput('channelID', 'channel05_other'); await restored.whenStable();
    expect(restored.componentInstance.messageText()).toBe('');
    restored.componentRef.setInput('channelID', channel);
    boards.prototype.profile.set({identity_id: 'other', device_id: 'device', network_id: 'community'});
    await restored.whenStable(); expect(restored.componentInstance.messageText()).toBe('');
    boards.prototype.profile.set({identity_id: 'owner', device_id: 'device', network_id: 'community'});
    await restored.whenStable(); expect(restored.componentInstance.messageText()).toBe('Unsent **draft**');
    await restored.componentInstance.submitMessage(); await restored.whenStable();
    restored.destroy();
    const sent = TestBed.createComponent(SendMessage);
    sent.componentRef.setInput('channelID', channel); await sent.whenStable();
    expect(sent.componentInstance.messageText()).toBe('');
    expect(sent.componentInstance.attachments()).toEqual([]);
  });

  it('restores a selected command and its arguments after lock without sending it', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'level manage users reset', description: 'Reset',
      options: [{name: 'user', description: 'User', kind: 'string', required: true}]};
    const api = {submit: vi.fn()};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const first = TestBed.createComponent(SendMessage);
    first.componentRef.setInput('channelID', 'channel05_draft'); await first.whenStable();
    first.componentInstance.selectCommand(command);
    first.componentInstance.setCommandOption('user', 'Alice'); await first.whenStable();
    boards.ui.unlocked.set(false); await first.whenStable(); first.destroy();
    boards.ui.unlocked.set(true);
    const restored = TestBed.createComponent(SendMessage);
    restored.componentRef.setInput('channelID', 'channel05_draft'); await restored.whenStable();
    expect(restored.componentInstance.selectedCommand()).toEqual(command);
    expect(restored.nativeElement.querySelector('.command-value input').value).toBe('Alice');
    expect(api.submit).not.toHaveBeenCalled();
  });

  it('focuses Send instead of highlighting the whole row for a command without arguments', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel05_draft'); await fixture.whenStable();
    fixture.componentInstance.selectCommand({bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'welcome_leave manage', description: 'Manage', options: []});
    await fixture.whenStable();
    expect(document.activeElement).toBe(fixture.nativeElement.querySelector('[aria-label="Send message"]'));
  });

  it('clears an acknowledged draft after lock without clearing newer text', async () => {
    let finish!: (sent: boolean) => void;
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, sendMessage: () => new Promise<boolean>(resolve => finish = resolve)}});
    const first = TestBed.createComponent(SendMessage);
    first.componentRef.setInput('channelID', 'channel05_draft'); await first.whenStable();
    first.componentInstance.updateMessageText('First message');
    const sending = first.componentInstance.submitMessage();
    boards.ui.unlocked.set(false); await first.whenStable(); first.destroy();
    boards.ui.unlocked.set(true);
    const restored = TestBed.createComponent(SendMessage);
    restored.componentRef.setInput('channelID', 'channel05_draft'); await restored.whenStable();
    expect(restored.componentInstance.sending()).toBe(false);
    restored.componentInstance.updateMessageText('Next message');
    finish(true); await sending; await restored.whenStable();
    expect(restored.componentInstance.messageText()).toBe('Next message');
    expect(restored.componentInstance.sending()).toBe(false);
    const next = restored.componentInstance.submitMessage();
    boards.ui.unlocked.set(false); await restored.whenStable(); restored.destroy();
    finish(true); await next;
    boards.ui.unlocked.set(true);
    const empty = TestBed.createComponent(SendMessage);
    empty.componentRef.setInput('channelID', 'channel05_draft'); await empty.whenStable();
    expect(empty.componentInstance.messageText()).toBe('');
  });

  it('keeps the same command operation for an uncertain send retried after lock', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const request = {operation_id: 'f'.repeat(64)};
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'ping', description: 'Ping', options: []};
    const api = {prepare: vi.fn(() => request), submit: vi.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue(request.operation_id),
      status: vi.fn(async () => ({state: 'pending', responseID: null, reply: null}))};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const first = TestBed.createComponent(SendMessage);
    first.componentRef.setInput('channelID', 'channel05_draft'); await first.whenStable();
    first.componentInstance.selectCommand(command); await first.componentInstance.submitMessage();
    boards.ui.unlocked.set(false); await first.whenStable(); first.destroy();
    boards.ui.unlocked.set(true);
    const restored = TestBed.createComponent(SendMessage);
    restored.componentRef.setInput('channelID', 'channel05_draft'); await restored.whenStable();
    await restored.componentInstance.submitMessage(); await restored.whenStable();
    expect(api.prepare).toHaveBeenCalledTimes(1);
    expect(api.submit.mock.calls.map(call => call[0])).toEqual([request, request]);
    expect(restored.componentInstance.selectedCommand()).toBeNull();
  });

  it('hides replies on lock, ignores late reads, and rechecks receipts for the same account after unlock', async () => {
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'private', description: 'Private', options: []};
    const invocation = 'c'.repeat(64), channel = `channel05_${'d'.repeat(64)}`;
    const reply = {id: 'e'.repeat(64), bot: command.bot, body: 'Protected settings',
      embed: {tag: 'div', text: '', styles: {}, command: null, arguments: {}, children: []},
      commandInvocation: {userID: 'owner', name: 'private'}};
    let resolve!: (value: unknown) => void;
    const api = {dismiss:vi.fn().mockResolvedValue(undefined),prepare: () => ({operation_id: invocation}), submit: vi.fn(async () => invocation),
      status: vi.fn().mockImplementationOnce(() => new Promise(done => resolve = done))
        .mockResolvedValue({state: 'completed', responseID: `post05_${reply.id}`, reply})};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', channel); await fixture.whenStable();
    fixture.componentInstance.selectCommand(command); await fixture.componentInstance.submitMessage();
    const timeline = TestBed.inject(BotCommandTimelineService);
    const reading = timeline.refresh();
    boards.ui.unlocked.set(false); await fixture.whenStable();
    expect(fixture.componentInstance.timelineMessages()).toEqual([]);
    resolve({state: 'completed', responseID: `post05_${reply.id}`, reply}); await reading;
    expect(fixture.componentInstance.timelineMessages()).toEqual([]);
    boards.prototype.profile.set({identity_id: 'someone-else', device_id: 'device', network_id: 'community'});
    boards.ui.unlocked.set(true); await fixture.whenStable();
    expect(fixture.componentInstance.timelineMessages()).toEqual([]);
    boards.prototype.profile.set({identity_id: 'owner', device_id: 'device', network_id: 'community'});
    await fixture.whenStable();
    expect(fixture.componentInstance.timelineMessages()[0]).toMatchObject({message: reply.body, embed: reply.embed, ephemeral: true});
    boards.ui.unlocked.set(false); await fixture.whenStable();
    fixture.destroy();
    boards.ui.unlocked.set(true);
    const restored = TestBed.createComponent(SendMessage);
    restored.componentRef.setInput('channelID', channel); await restored.whenStable();
    expect(restored.componentInstance.timelineMessages()[0].message).toBe(reply.body);
    expect(api.submit).toHaveBeenCalledTimes(1);
    restored.componentInstance.dismissEphemeralReply(`post05_${reply.id}`);
    boards.ui.unlocked.set(false); await restored.whenStable();
    boards.ui.unlocked.set(true); await restored.whenStable();
    expect(restored.componentInstance.timelineMessages()).toEqual([]);
  });
  it('restores a pending command when the composer is recreated', async () => {
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'ping', description: 'Ping', options: []};
    const invocation = 'c'.repeat(64), channel = `channel05_${'d'.repeat(64)}`;
    TestBed.overrideProvider(BotCommandsService, {useValue: {prepare: () => ({operation_id: invocation}),
      submit: async () => invocation, status: async () => ({state: 'pending', responseID: null, reply: null})}});
    const first = TestBed.createComponent(SendMessage);
    first.componentRef.setInput('channelID', channel); await first.whenStable();
    first.componentInstance.selectCommand(command); await first.componentInstance.submitMessage(); await first.whenStable();
    expect(first.componentInstance.timelineMessages()).toHaveLength(1);
    first.destroy();
    const restored = TestBed.createComponent(SendMessage);
    restored.componentRef.setInput('channelID', channel); await restored.whenStable();
    expect(restored.componentInstance.timelineMessages()).toHaveLength(1);
    expect(restored.componentInstance.timelineMessages()[0].localCommandState).toBe('pending');
  });
  it.each(['poll', 'level manage users reset'])('discovers %s, validates arguments and submits its complete path', async name => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name, description: 'Create a poll',
      options: [{name: 'question', description: 'What to ask', kind: 'string', required: true},
        {name: 'count', description: 'Number of choices', kind: 'integer', required: true}]};
    const submission = {operation_id: 'c'.repeat(64)};
    const api = {catalog: vi.fn(async () => ({commands: [command], canUse: true})), prepare: vi.fn(() => submission),
      submit: vi.fn(async () => submission.operation_id), status: vi.fn(async () => ({state: 'completed', reply: null}))};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`);
    await fixture.whenStable();
    fixture.componentInstance.updateMessageText('/' + name.slice(0,-1)); await fixture.whenStable();
    const option: HTMLButtonElement = fixture.nativeElement.querySelector('[role="option"]');
    expect(option.textContent).toContain('/' + name); option.click(); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const help = root.querySelector<HTMLElement>('.command-help')!;
    const editor = root.querySelector<HTMLElement>('.command-input')!;
    expect(help.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(help.closest('.send-message-container')).toBe(editor.closest('.send-message-container'));
    expect(root.querySelector('message-text-editor')).toBeNull();
    expect(root.querySelector('.command-options')).toBeNull();
    expect(root.querySelector('[aria-label="Add files"]')).toBeNull();
    const question = editor.querySelector<HTMLInputElement>('input[type="text"]')!;
    const count = editor.querySelector<HTMLInputElement>('input[type="number"]')!;
    expect(document.activeElement).toBe(question);
    expect(help.textContent).toContain('What to ask');
    expect(fixture.componentInstance.canSend()).toBe(false);
    question.value = 'Where?'; question.dispatchEvent(new Event('input', {bubbles: true}));
    count.focus(); await fixture.whenStable();
    expect(help.textContent).toContain('Number of choices');
    count.value = '2.5'; count.dispatchEvent(new Event('input', {bubbles: true}));
    expect(fixture.componentInstance.canSend()).toBe(false);
    count.value = '3'; count.dispatchEvent(new Event('input', {bubbles: true}));
    expect(fixture.componentInstance.canSend()).toBe(true);
    count.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(api.prepare).toHaveBeenCalledWith(`channel05_${'d'.repeat(64)}`, command, {question: 'Where?', count: 3});
    expect(api.submit).toHaveBeenCalledWith(submission);
    expect(fixture.componentInstance.commandStatus()?.state).toBe('pending');
    expect(fixture.nativeElement.querySelector('.command-status')).toBeNull();
    expect(root.querySelector('.command-input')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('[role="textbox"]'));
  });

  it('scrolls the active command into view when arrow navigation moves or wraps in either direction', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const commands: BotCommand[] = Array.from({length: 8}, (_, index) => ({
      bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: `command${index}`, description: 'Test command', options: [],
    }));
    TestBed.overrideProvider(BotCommandsService, {useValue: {catalog: async () => ({commands, canUse: true})}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`);
    await fixture.whenStable();
    fixture.componentInstance.updateMessageText('/'); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const editor = root.querySelector<HTMLElement>('[role="textbox"]')!;
    const options = [...root.querySelectorAll<HTMLElement>('.command-suggestions [role="option"]')];
    // JSDOM has no layout: verify the scroll request, selection and retained editor focus.
    const scrolls = options.map(option => option.scrollIntoView = vi.fn());
    editor.focus();
    for (const [key, indexes] of [
      ['ArrowDown', [1, 2, 3, 4, 5, 6, 7, 0]],
      ['ArrowUp', [7, 6, 5, 4, 3, 2, 1, 0]],
    ] as const) {
      for (const index of indexes) {
        scrolls.forEach(scroll => scroll.mockClear());
        const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true});
        editor.dispatchEvent(event); await fixture.whenStable();
        expect(event.defaultPrevented).toBe(true);
        expect(options[index].getAttribute('aria-selected')).toBe('true');
        expect(editor.getAttribute('aria-activedescendant')).toBe(options[index].id);
        expect(scrolls[index]).toHaveBeenCalledExactlyOnceWith({block: 'nearest'});
        expect(document.activeElement).toBe(editor);
      }
    }
  });

  it.each([false, true])('uses the Spartan boolean select without accidental submission (required=%s)', async required => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'card', description: 'Show a card',
      options: [{name: 'private', description: 'Only show this to you', kind: 'boolean', required}]};
    const submission = {operation_id: 'c'.repeat(64)};
    const api = {prepare: vi.fn(() => submission), submit: vi.fn(async () => submission.operation_id)};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`); await fixture.whenStable();
    fixture.componentInstance.selectCommand(command); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    // The popup is real; only browser layout APIs are supplied for JSDOM.
    if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = vi.fn();
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const choice = root.querySelector<HTMLButtonElement>('.command-input hlm-select-trigger button')!;
    expect(root.querySelector('select')).toBeNull();
    expect(document.activeElement).toBe(choice);
    expect(choice.labels?.[0].textContent).toContain('private');
    expect(choice.getAttribute('aria-required')).toBe(String(required));
    expect(document.getElementById(choice.getAttribute('aria-describedby')!)?.textContent).toBe('Only show this to you');
    expect(fixture.componentInstance.canSend()).toBe(!required);
    const choose = async (value: string) => {
      choice.click(); await fixture.whenStable();
      const option = [...document.querySelectorAll<HTMLElement>('hlm-select-item')].find(item => item.getAttribute('data-value') === value)!;
      expect(option).toBeTruthy(); option.click(); await fixture.whenStable();
    };
    await choose('true');
    expect(choice.textContent).toContain('Yes');
    expect(fixture.componentInstance.commandArguments()).toEqual({private: true});
    await choose('');
    expect(fixture.componentInstance.canSend()).toBe(!required);
    await choose('false');
    expect(choice.textContent).toContain('No');
    await fixture.whenStable();
    const results = await axe.run(root, {rules: {'color-contrast': {enabled: false}}});
    expect(results.violations).toEqual([]);
    choice.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(choice.getAttribute('aria-expanded')).toBe('true');
    expect(api.submit).not.toHaveBeenCalled();
    expect((await axe.run(document.querySelector('hlm-select-content')!, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    choice.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(choice.getAttribute('aria-expanded')).toBe('false');
    expect(api.submit).not.toHaveBeenCalled();
    expect(fixture.componentInstance.selectedCommand()).toBe(command);
    root.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click(); await fixture.whenStable();
    expect(api.prepare).toHaveBeenCalledWith(`channel05_${'d'.repeat(64)}`, command, {private: false});
    expect(api.submit).toHaveBeenCalledWith(submission);
  });

  it('shows no-argument command help above the input and returns to editing on Escape', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'card', description: 'Show a card', options: []};
    TestBed.overrideProvider(BotCommandsService, {useValue: {catalog: vi.fn(async () => ({commands: [command], canUse: true}))}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`); await fixture.whenStable();
    fixture.componentInstance.selectCommand(command); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const send = root.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!;
    expect(document.activeElement).toBe(send);
    expect(root.querySelector('.command-help')?.textContent).toContain('Show a card');
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Send message"]')?.disabled).toBe(false);
    send.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(root.querySelector('.command-help')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('[role="textbox"]'));
    expect(root.querySelector('[role="textbox"]')?.textContent).toBe('/card');
  });

  it('does not turn edited slash text into a bot invocation', async () => {
    const api = {catalog: vi.fn(), submit: vi.fn()};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`);
    fixture.componentRef.setInput('editing', true);
    fixture.componentRef.setInput('initialText', '/ping'); await fixture.whenStable();
    const emitted = vi.fn(); fixture.componentInstance.messageSubmit.subscribe(emitted);
    await fixture.componentInstance.submitMessage('/ping');
    expect(api.catalog).not.toHaveBeenCalled(); expect(api.submit).not.toHaveBeenCalled();
    expect(emitted).toHaveBeenCalledWith('/ping');
  });

  it('confirms a bot reply that arrives after the dispatch deadline', async () => {
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'ping', description: 'Ping', options: []};
    const api = {prepare: () => ({operation_id: 'c'.repeat(64)}), submit: async () => 'c'.repeat(64), status: vi.fn().mockResolvedValueOnce({state:'expired',reply:null}).mockResolvedValue({state:'completed',reply:null})};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`);
    await fixture.whenStable();
    fixture.componentInstance.selectCommand(command); await fixture.componentInstance.submitMessage();
    await TestBed.inject(BotCommandTimelineService).refresh();
    await fixture.whenStable();
    expect(fixture.componentInstance.commandStatus()?.state).toBe('expired');
    expect(fixture.nativeElement.textContent).not.toContain('No reply has arrived yet');
    boards.messages.set([]);
    boards.ui.unlocked.set(true);
    boards.prototype.profile.set({identity_id: 'owner', device_id: 'device', network_id: 'community'});
    await fixture.whenStable();
    await TestBed.inject(BotCommandTimelineService).refresh();
    expect(fixture.componentInstance.commandStatus()?.state).toBe('completed');
    expect(fixture.nativeElement.querySelector('.command-status')).toBeNull();
  });

  it('replaces Thinking in the channel flow with a private reply and requests its dismissal', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const channel = `channel05_${'d'.repeat(64)}`, invocation = 'c'.repeat(64);
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'demo greet', description: 'Greet', options: []};
    const reply = {id: 'e'.repeat(64), bot: command.bot, body: 'Hello, test!', commandInvocation: {userID: 'profile_invoker', name: command.name}};
    const api = {dismiss:vi.fn().mockResolvedValue(undefined),prepare: () => ({operation_id: invocation}), submit: async () => invocation,
      status: vi.fn(async () => ({state: 'completed', reply}))};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards,
      selectedChannel: () => ({name: 'General'}), messageLoadState: () => 'ready', typingUsers: () => [],
      hasOlderMessages: () => false, olderMessagesLoading: () => false, olderMessagesError: () => null,
      unreadCountForChannel: () => 0, canManagePins: () => false, reactionSummaries: () => []}});
    TestBed.configureTestingModule({providers: [
      {provide: PrototypeCoordinator, useValue: {activeCommunity: () => null, profile: () => null}},
      {provide: UiCoordinator, useValue: {unlocked: () => false, unlockReceipt: () => null}},
      {provide: MessageForwardingService, useValue: {destinations: () => []}},
    ]});
    const publicMessage = (text: string, time: number): BoardMessage => ({messageID: text, channelID: channel,
      userID: 'other_user', message: text, createdAtMs: time, state: 'ready', validationState: null});
    boards.messages.set([publicMessage('Earlier message', Date.now() - 1000)]);
    const fixture = TestBed.createComponent(ChannelMessagesTab);
    fixture.componentRef.setInput('channelID', channel); await fixture.whenStable();
    const composer = fixture.debugElement.query(By.directive(SendMessage)).componentInstance as SendMessage;
    composer.selectCommand(command); await composer.submitMessage(); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const row = root.querySelector(`[data-message-id="bot-command_${invocation}"]`)!;
    expect(row.textContent).toContain('Thinking');
    boards.messages.update(rows => [...rows, publicMessage('Later message', Date.now() + 1000)]);
    await TestBed.inject(BotCommandTimelineService).refresh();
    await fixture.whenStable();
    expect(root.querySelector(`[data-message-id="post05_${reply.id}"]`)).toBe(row);
    const card = root.querySelector('[aria-label="Channel messages"] [aria-label="Private bot reply"]')!;
    expect(card.textContent).toContain(reply.body);
    expect(card.textContent).toContain('Only you can see this');
    expect(card.querySelector('bot-command-attribution')?.textContent).toMatch(/profile_invoker\s*used\s*\/demo greet/);
    expect(card.querySelector('message-actions')).toBeNull();
    expect(root.querySelector('.send-message-area [aria-label="Private bot reply"]')).toBeNull();
    expect(composer.timelineMessages().map(message => message.message)).toEqual(['Earlier message', reply.body, 'Later message']);
    expect(boards.messages().map(message => message.message)).toEqual(['Earlier message', 'Later message']);
    expect((await axe.run(card, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    card.querySelector<HTMLButtonElement>('.ephemeral-footer button')!.click(); await fixture.whenStable();
    expect(api.dismiss).toHaveBeenCalledWith(channel,`post05_${reply.id}`);
    expect(root.querySelector('[aria-label="Private bot reply"]')).toBeNull();
    expect(composer.timelineMessages().map(message => message.message)).toEqual(['Earlier message', 'Later message']);
  });

  it('refreshes the original private card when a callback completes after unlock', async () => {
    const channel = `channel05_${'d'.repeat(64)}`, invocation = 'c'.repeat(64), response = 'e'.repeat(64);
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'private', description: 'Private', options: []};
    let completed = false;
    const embed = () => ({tag: 'div', text: '', command: null, styles: {}, arguments: {}, children: [
      {tag: 'text', text: completed ? 'Saved settings' : 'Original settings', command: null, styles: {}, arguments: {}, children: []}]});
    const api = {prepare: () => ({operation_id: invocation}), submit: async () => invocation,
      status: vi.fn(async (id: string) => id === 'f'.repeat(64)
        ? {state: completed ? 'completed' : 'pending', responseID: completed ? 'updated' : null, reply: null}
        : {state: 'completed', reply: {id: response, bot: command.bot, body: 'Settings', embed: embed(), commandInvocation: {userID: 'profile_invoker', name: 'private'}}})};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', channel); await fixture.whenStable();
    fixture.componentInstance.selectCommand(command); await fixture.componentInstance.submitMessage();
    const timeline = TestBed.inject(BotCommandTimelineService);
    await timeline.refresh(); await fixture.whenStable();
    const interaction: BotInteractionSubmission = {kind: 'write', operation_id: 'f'.repeat(64), channel_id: 'd'.repeat(64),
      action: {kind: 'interact', bot: command.bot, action_id: 'settings.save', arguments: {}, expires_at_ms: Date.now() + 60_000,
        source: {post_id: response, button: 0, revision: '1'.repeat(64)}}};
    timeline.trackInteraction(interaction, `post05_${response}`);
    expect(timeline.timeline(channel)).toHaveLength(1);
    boards.ui.unlocked.set(false); await fixture.whenStable();
    expect(timeline.timeline(channel)).toEqual([]);
    boards.ui.unlocked.set(true); await fixture.whenStable(); await timeline.refresh();
    expect(timeline.timeline(channel)[0].embed?.children[0].text).toBe('Original settings');
    completed = true;
    await timeline.refresh(); await fixture.whenStable();
    expect(timeline.timeline(channel)).toHaveLength(1);
    expect(timeline.timeline(channel)[0].messageID).toBe(`post05_${response}`);
    expect(timeline.timeline(channel)[0].embed?.children[0].text).toBe('Saved settings');
  });

  it('retains private replies from multiple outstanding invocations without redisplaying a dismissed reply', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'private', description: 'Private', options: []};
    const ids = ['c'.repeat(64), 'e'.repeat(64)];
    let prepared = 0;
    const api = {dismiss:vi.fn().mockResolvedValue(undefined),prepare: vi.fn(() => ({operation_id: ids[prepared++]})), submit: vi.fn(async (request: {operation_id: string}) => request.operation_id),
      status: vi.fn(async (id: string) => ({state: 'completed', reply: {id, bot: command.bot, body: `Private ${id[0]}`, commandInvocation: {userID: 'profile_invoker', name: 'private'}}}))};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`); await fixture.whenStable();
    fixture.componentInstance.selectCommand(command); await fixture.componentInstance.submitMessage();
    fixture.componentInstance.selectCommand(command); await fixture.componentInstance.submitMessage();
    await TestBed.inject(BotCommandTimelineService).refresh();
    await fixture.whenStable();
    expect(fixture.componentInstance.timelineMessages().filter(message => message.ephemeral)).toHaveLength(2);
    fixture.componentInstance.dismissEphemeralReply(`post05_${ids[0]}`);
    await TestBed.inject(BotCommandTimelineService).refresh();
    await fixture.whenStable();
    expect(fixture.componentInstance.timelineMessages().map(message => message.message)).toEqual(['Private e']);
    fixture.componentRef.setInput('channelID', `channel05_${'f'.repeat(64)}`); await fixture.whenStable();
    expect(fixture.componentInstance.timelineMessages()).toEqual([]);
  });

  it('keeps an uncertain command retry bound to the original invocation', async () => {
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'ping', description: 'Ping', options: []};
    const submission = {operation_id: 'c'.repeat(64)};
    const api = {prepare: vi.fn(() => submission), submit: vi.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue(submission.operation_id)};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`); await fixture.whenStable();
    fixture.componentInstance.selectCommand(command);
    await fixture.componentInstance.submitMessage();
    expect(fixture.componentInstance.timelineMessages()).toHaveLength(1);
    await fixture.componentInstance.submitMessage();
    expect(api.prepare).toHaveBeenCalledTimes(1);
    expect(api.submit.mock.calls[0][0]).toBe(api.submit.mock.calls[1][0]);
  });

  it('keeps a thinking message until the exact reply is visible, then replaces it in place', async () => {
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'ping', description: 'Ping', options: []};
    const invocation = 'c'.repeat(64), responseID = `post05_${'e'.repeat(64)}`, channelID = `channel05_${'d'.repeat(64)}`;
    const api = {prepare: () => ({operation_id: invocation}), submit: async () => invocation,
      status: vi.fn(async () => ({state: 'completed', responseID, reply: null}))};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', channelID); await fixture.whenStable();
    const composer = fixture.componentInstance;
    composer.selectCommand(command); await composer.submitMessage(); await fixture.whenStable();
    const thinking = composer.timelineMessages()[0];
    expect(thinking).toMatchObject({userID: `profile05_${command.bot}`, message: 'Thinking…', localCommandState: 'pending'});
    const key = composer.timelineKey(thinking);
    await TestBed.inject(BotCommandTimelineService).refresh();
    await fixture.whenStable();
    expect(composer.timelineMessages()[0].message).toBe('Thinking…');
    const reply: BoardMessage = {messageID: responseID, channelID, userID: thinking.userID, message: 'Pong!',
      createdAtMs: thinking.createdAtMs! + 2, state: 'ready', validationState: 'committed'};
    const interleaved = {...reply, messageID: 'interleaved', message: 'Another message', createdAtMs: thinking.createdAtMs! + 1};
    boards.messages.set([interleaved, reply]); await fixture.whenStable();
    expect(composer.timelineMessages().map(message => message.message)).toEqual(['Pong!', 'Another message']);
    expect(composer.timelineKey(composer.timelineMessages()[0])).toBe(key);
    boards.messages.set([interleaved]); await fixture.whenStable();
    expect(composer.timelineMessages().map(message => message.message)).toEqual(['Another message']);
  });

  it('tracks overlapping invocations separately and removes private and channel-switched placeholders', async () => {
    const command: BotCommand = {bot: 'a'.repeat(64), revision: 'b'.repeat(64), name: 'ping', description: 'Ping', options: []};
    const ids = ['c'.repeat(64), 'e'.repeat(64)]; let prepared = 0;
    const api = {prepare: () => ({operation_id: ids[prepared++]}), submit: async (request: {operation_id: string}) => request.operation_id,
      status: vi.fn(async (id: string) => id === ids[0] ? {state: 'expired', responseID: null, reply: null} :
        {state: 'completed', responseID: `post05_${id}`, reply: {id, bot: command.bot, body: 'Private result', commandInvocation: {userID: 'profile_invoker', name: command.name}}})};
    TestBed.overrideProvider(BotCommandsService, {useValue: api});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `channel05_${'d'.repeat(64)}`); await fixture.whenStable();
    const composer = fixture.componentInstance;
    composer.selectCommand(command); await composer.submitMessage();
    composer.selectCommand(command); await composer.submitMessage(); await fixture.whenStable();
    expect(composer.timelineMessages()).toHaveLength(2);
    await TestBed.inject(BotCommandTimelineService).refresh();
    await fixture.whenStable();
    expect(composer.timelineMessages()).toHaveLength(2);
    expect(composer.timelineMessages()[0]).toMatchObject({messageID: `bot-command_${ids[0]}`, localCommandState: 'expired'});
    expect(composer.timelineMessages()[1]).toMatchObject({message: 'Private result', ephemeral: true, localCommandState: undefined});
    fixture.componentRef.setInput('channelID', `channel05_${'f'.repeat(64)}`); await fixture.whenStable();
    expect(composer.timelineMessages()).toEqual([]);
  });
  const ui = (fixture: ComponentFixture<SendMessage>) => fixture.debugElement.query(By.directive(MessageComposer)).componentInstance as MessageComposer;
  const boards = {
    lastWriteError: signal<string | null>(null),
    canReactToMessage: () => true, canReplyToMessage: () => true, canPinMessage: () => false,
    canEditMessage: () => false, canDeleteMessage: () => false, isPinned: () => false,
    canRenderLinks: () => true, canShareMedia: () => true, hasCommunityPermission: () => true, canSendMessages: signal(true),
    channelLoadState: signal<'ready' | 'loading' | 'unavailable'>('ready'),
    connected: signal(true).asReadonly(),
    supportsRichMessages: signal(true).asReadonly(),
    ui: {issue: () => Promise.resolve(), unlocked: signal(true), unlockReceipt: signal('session')},
    prototype: {profile: signal({identity_id: 'owner', device_id: 'device', network_id: 'community'}), communityRealtime: signal([])},
    sendMessage: () => Promise.resolve(true),
    importAttachment: () => Promise.resolve(null),
    userByID: () => null,
    communityUsers: signal([]), users: signal([]), boardChannels: signal([{channelID:'scope_'+'b'.repeat(51)+'a'}]), currentUser: () => null,
    messages: signal<readonly BoardMessage[]>([]),
    updateTyping: vi.fn(),
  };

  beforeEach(() => {
    for (const component of [BotCommandAttribution, DiscordMessageFormat]) {
      TestBed.overrideComponent(component, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    }
    vi.spyOn(MentionUserAvatars.prototype, 'get').mockImplementation(() => document.createElement('span'));
    boards.updateTyping.mockClear();
    boards.canSendMessages.set(true);
    boards.channelLoadState.set('ready');
    boards.messages.set([]);
    boards.ui.unlocked.set(true);
    boards.prototype.profile.set({identity_id: 'owner', device_id: 'device', network_id: 'community'});
    TestBed.configureTestingModule({
      imports: [SendMessage],
      providers: [
        {provide: BotCommandsService, useValue: {catalog: async () => ({commands: [], canUse: true})}},
        {provide: BOT_COMMAND_CATALOG_CHANGES, useValue: async (_channel: string, _signal: AbortSignal, receive: () => void) => {receive();}},
        {provide: AccountUserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
        {provide: ChannelService, useValue: {cacheInvalidated: EMPTY, getChannelByID: () => undefined}},
        {provide: RoleCatalogService, useValue: {getRole: () => undefined}},
        {provide: CommunityRoleCatalogService, useValue: {roles: signal([]), getRole: () => undefined}},
        provideRouter([]),
        {provide: MessageBoardService, useValue: boards},
        {
          provide: TRUSTED_OPAQUE_HANDLE_PICKER,
          useValue: {pickAttachments: () => Promise.resolve([])},
        },
      ],
    });
  });

  it.each([false,true])('uses the account display name for mention chips without changing the target (self=%s)', async self => {
    TestBed.overrideComponent(SendMessage,{remove:{imports:[UserDisplay]},add:{imports:[MentionUserStub]}});
    const userID='pid_'+'a'.repeat(52), accountID=userID;
    const user={userID,username:'bot-f051ff5fa5392f62',displayName:'bot-f051ff5fa5392f62',status:'offline' as const};
    const profile=signal<{userID:string;displayName:string}|undefined>({userID:accountID,displayName:'Mörs'});
    const sendMessage=vi.fn(async()=>true);
    TestBed.overrideProvider(AccountUserService,{useValue:{myUser:()=>self?profile():null,getUserByID:(id:string)=>id===accountID?profile():undefined}});
    TestBed.overrideProvider(MessageBoardService,{useValue:{...boards,sendMessage,communityUsers:signal([user]),userByID:()=>user,currentUser:()=>self?user:null,
      prototype:{...boards.prototype,communityRealtime:()=>[{identity_id:userID,account_profile_id:accountID,departed:false}]},
    }});
    const fixture=TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID',`scope_${'b'.repeat(51)}a`);await fixture.whenStable();
    const root=fixture.nativeElement as HTMLElement;
    const editor=root.querySelector<HTMLElement>('[role="textbox"]')!;
    ui(fixture).replaceRange(0,0,'Hi @Mör');await fixture.whenStable();
    expect(root.querySelector('[role="option"]')?.getAttribute('aria-label')).toBe('@Mörs');
    ui(fixture).replaceRange(0,fixture.componentInstance.messageText().length,'Hi @bot-f051');await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('[role="option"]')!.click();await fixture.whenStable();
    const source=`Hi <@${userID}> `;
    expect(editor.querySelector('.editor-mention')?.textContent).toBe('Mörs');
    expect(fixture.componentInstance.messageText()).toBe(source);
    profile.set({userID:accountID,displayName:'New display name'});await fixture.whenStable();
    expect(editor.querySelector('.editor-mention')?.textContent).toBe('New display name');
    expect(fixture.componentInstance.messageText()).toBe(source);
    profile.set(undefined);await fixture.whenStable();
    expect(editor.querySelector('.editor-mention')?.textContent).toBe(user.username);
    profile.set({userID:accountID,displayName:'Mörs'});await fixture.whenStable();
    editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await fixture.whenStable();
    expect(sendMessage).toHaveBeenCalledWith(source,null,[],[],false);
  });

  it('discovers a newly admitted bot when opening commands in an already mounted composer', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const command={bot:'pid_'+'a'.repeat(52),revision:'1',name:'morsbot ping',description:'Ping',options:[]};
    const catalog=vi.fn().mockResolvedValueOnce({commands:[],canUse:true}).mockResolvedValue({commands:[command],canUse:true});
    TestBed.overrideProvider(BotCommandsService,{useValue:{catalog}});
    const fixture=TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID','scope_'+'a'.repeat(52));
    await fixture.whenStable();
    expect(fixture.componentInstance.commands()).toEqual([]);
    fixture.componentInstance.updateMessageText('/');
    await fixture.whenStable();
    expect(fixture.componentInstance.commands()).toEqual([command]);
    expect(catalog).toHaveBeenCalledTimes(2);
    fixture.componentInstance.updateMessageText('/mors');
    await fixture.whenStable();
    expect(catalog).toHaveBeenCalledTimes(2);
    fixture.destroy();
  });

  it('shows the account username on the right when the roster only has an identity ID', async () => {
    const userID = 'pid_' + 'a'.repeat(52);
    const user = {userID, username: userID, displayName: userID};
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, communityUsers: signal([user]), currentUser: () => user}});
    TestBed.overrideProvider(AccountUserService, {useValue: {myUser: () => ({userID, username: 'pulchramors', displayName: 'Pulchra Mors'}), getUserByID: () => undefined}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'scope_' + 'b'.repeat(51) + 'a');
    await fixture.whenStable();
    ui(fixture).replaceRange(0, 0, '@');
    await fixture.whenStable();
    const row = fixture.nativeElement.querySelector('[role="option"]');
    expect(row.getAttribute('aria-label')).toBe('@Pulchra Mors');
    expect(row.querySelector('.mention-username').textContent.trim()).toBe('pulchramors');
  });

  it('keeps a bot under Users when its managed role identity matches the mention query', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const userID='pid_cr'+'a'.repeat(50);
    const bot={userID,username:'crunchy',displayName:'Crunchy'};
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards,communityUsers:signal([bot])}});
    TestBed.overrideProvider(CommunityRoleCatalogService, {useValue:{roles:signal([
      {id:'bot:'+userID,name:userID},
      {id:'role_'+'b'.repeat(51)+'a',name:'Crew'},
    ])}});
    const fixture=TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID','scope_'+'b'.repeat(51)+'a');
    await fixture.whenStable();
    ui(fixture).replaceRange(0,0,'@cr');
    await fixture.whenStable();
    const root=fixture.nativeElement as HTMLElement;
    expect([...root.querySelectorAll('[role="option"]')].map(row=>row.getAttribute('aria-label')))
      .toEqual(['@Crunchy','@Crew']);
    expect(root.querySelector('.mention-role-badge')?.textContent).not.toContain('pid_');
  });

  it('separates users and roles, keeps roles available with many users, and navigates across sections', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const id = 'protected:5';
    TestBed.overrideProvider(CommunityRoleCatalogService, {useValue: {roles: signal([{id, name: 'A Team'}])}});
    const users = Array.from({length: 10}, (_, index) => ({userID: `profile05_${index}`, username: `user${index}`, displayName: `User ${index}`}));
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, communityUsers: signal(users)}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `scope_${'b'.repeat(51)}a`); await fixture.whenStable();
    ui(fixture).replaceRange(0, 0, '@'); await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const groups = [...root.querySelectorAll('.mention-suggestions [role="group"]')];
    expect(groups.map(group => group.getAttribute('aria-label'))).toEqual(['Users', 'Roles']);
    expect(groups[0].querySelectorAll('[role="option"]')).toHaveLength(8);
    expect(groups[1].querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(groups[1].querySelector('[role="option"]')?.getAttribute('aria-label')).toBe('@A Team');
    const editor = root.querySelector<HTMLElement>('[role="textbox"]')!;
    // ArrowUp wraps from the first user to the last role, using the same index
    // for visual selection, aria-activedescendant, and insertion.
    editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowUp', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    const selected = groups[1].querySelector('[aria-selected="true"]')!;
    expect(editor.getAttribute('aria-activedescendant')).toBe(selected.id);
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(fixture.componentInstance.messageText()).toBe(`<@&${id}> `);
    expect(editor.querySelector('.editor-mention')?.textContent).toBe('@A Team');
  });

  it('autocompletes visible roles regardless of their alert setting and preserves their IDs', async () => {
    const id = 'role_'+'a'.repeat(52);
    const roles = signal([{id, name: 'Test Team', mentionable: false}, {id: '2'.repeat(64), name: 'Alert Team', mentionable: true}]);
    TestBed.overrideProvider(CommunityRoleCatalogService, {useValue: {roles}});
    const sendMessage = vi.fn(async () => true);
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, sendMessage}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `scope_${'b'.repeat(51)}a`);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const editor = root.querySelector<HTMLElement>('[role="textbox"]')!;
    ui(fixture).replaceRange(0, 0, 'Hi @Team'); await fixture.whenStable();
    expect([...root.querySelectorAll('[role="option"]')].map(option => option.getAttribute('aria-label')))
      .toEqual(['@Alert Team', '@Test Team']);
    ui(fixture).replaceRange(0, fixture.componentInstance.messageText().length, 'Hi @Test'); await fixture.whenStable();
    expect(root.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(root.querySelector('[role="option"]')?.getAttribute('aria-label')).toBe('@Test Team');
    editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(fixture.componentInstance.messageText()).toBe(`Hi <@&${id}> `);
    expect(editor.querySelector('.editor-mention')?.textContent).toBe('@Test Team');
    roles.update(rows => rows.map(role => role.id === id ? {...role, name: 'Renamed Team'} : role)); await fixture.whenStable();
    expect(editor.querySelector('.editor-mention')?.textContent).toBe('@Renamed Team');
    expect(fixture.componentInstance.messageText()).toBe(`Hi <@&${id}> `);
    ui(fixture).replaceRange(0, fixture.componentInstance.messageText().length, 'Hi @Renamed Team!');
    await fixture.whenStable();
    expect(fixture.componentInstance.messageText()).toBe(`Hi <@&${id}>!`);
    editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(sendMessage).toHaveBeenCalledWith(`Hi <@&${id}>!`, null, [], [], false, undefined, undefined);
  });

  it('suggests native users and accessible channels, inserts mention chips, and sends canonical IDs', async () => {
    TestBed.overrideComponent(SendMessage, {remove: {imports: [UserDisplay]}, add: {imports: [MentionUserStub]}});
    const userID = `pid_${'a'.repeat(51)}a`;
    const channelID = `scope_${'b'.repeat(51)}a`;
    const otherID = `scope_${'c'.repeat(51)}a`;
    const user = {userID, username: 'alice', displayName: 'Alice', status: 'offline' as const};
    const sendMessage = vi.fn(async () => true);
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, sendMessage,
      communityUsers: signal([user]), userByID: () => user,
      boardChannels: signal([
        {channelID, name: 'General', permissions: 3},
        {channelID: otherID, name: 'Another channel', permissions: 3},
        {channelID: 'scope_' + 'd'.repeat(51)+'a', name: 'Another private channel', permissions: 0},
        {channelID: 'scope_' + 'e'.repeat(51)+'a', name: 'Another report appeal', permissions: 3, internal: true},
      ]),
    }});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', channelID);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const editor = root.querySelector<HTMLElement>('[role="textbox"]')!;
    ui(fixture).replaceRange(0, 0, 'Hi @Al'); await fixture.whenStable();
    expect(root.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(root.querySelector('[role="option"]')?.getAttribute('aria-label')).toBe('@Alice');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(fixture.componentInstance.messageText()).toBe(`Hi <@${userID}> `);
    expect(editor.querySelector('.editor-mention')?.textContent).toBe('Alice');
    ui(fixture).replaceRange(0, fixture.componentInstance.messageText().length, 'Visit #An');
    await fixture.whenStable();
    expect(root.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(root.querySelector('.mention-channel-fallback')?.textContent).toBe('#');
    root.querySelector<HTMLButtonElement>('[role="option"]')!.click(); await fixture.whenStable();
    expect(fixture.componentInstance.messageText()).toBe(`Visit <#${otherID}> `);
    expect(editor.querySelector('.editor-mention')?.textContent).toBe('#Another channel');
    ui(fixture).replaceRange(0, fixture.componentInstance.messageText().length, '@'); await fixture.whenStable();
    editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
    editor.dispatchEvent(new KeyboardEvent('keyup', {key: 'Escape', bubbles: true}));
    await fixture.whenStable();
    expect(root.querySelector('.mention-suggestions')).toBeNull();
    ui(fixture).replaceRange(0, 1, `Hi <@${userID}> see <#${otherID}>`); await fixture.whenStable();
    editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(sendMessage).toHaveBeenCalledWith(`Hi <@${userID}> see <#${otherID}>`, null, [], [], false);
  });

  it('publishes bounded typing start, idle stop, and teardown stop events', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', `resource_${'a'.repeat(64)}`);

    fixture.componentInstance.updateMessageText('h');
    fixture.componentInstance.updateMessageText('he');
    expect(boards.updateTyping).not.toHaveBeenCalled();
    fixture.componentInstance.stopTyping();
    vi.advanceTimersByTime(300);
    expect(boards.updateTyping).not.toHaveBeenCalled();
    fixture.componentInstance.updateMessageText('hello');
    vi.advanceTimersByTime(300);
    expect(boards.updateTyping).toHaveBeenCalledTimes(1);
    expect(boards.updateTyping).toHaveBeenLastCalledWith(`resource_${'a'.repeat(64)}`, true);

    vi.advanceTimersByTime(3_000);
    expect(boards.updateTyping).toHaveBeenLastCalledWith(`resource_${'a'.repeat(64)}`, false);

    fixture.componentInstance.updateMessageText('hello');
    vi.advanceTimersByTime(300);
    fixture.destroy();
    expect(boards.updateTyping).toHaveBeenLastCalledWith(`resource_${'a'.repeat(64)}`, false);
    vi.useRealTimers();
  });

  it('matches the PM composer structure before text is selected', async () => {
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel04_test');

    await fixture.whenStable();

    const root = fixture.nativeElement as HTMLElement;
    const editor = root.querySelector<HTMLElement>('message-text-editor [role="textbox"]');
    const actions = root.querySelector('.action-buttons');
    expect(root.querySelector('.markdown-selection-toolbar')).toBeNull();
    expect(editor?.getAttribute('data-placeholder')).toBe('Type something here...');
    expect(root.querySelector('.main-message-area > .message-content')).not.toBeNull();
    expect(actions?.querySelector('button[aria-label="Add files"]')).not.toBeNull();
    expect(actions?.querySelector('button[aria-label="Send message"]')).not.toBeNull();
    expect(actions?.querySelector('button[aria-label="Insert emoji"]')).not.toBeNull();
    expect(root.querySelectorAll('.action-buttons button[data-size="icon-sm"]')).toHaveLength(4);
  });

  it('shows the imported image in the draft and releases its preview when removed', async () => {
    const id = `attachment05_${'a'.repeat(64)}`;
    const selection = {kind: 'selected', handle: `media_source05_${'b'.repeat(64)}`, declaredSize: '8', displayName: 'photo.webp', mediaType: 'image/webp'};
    const importAttachment = vi.fn(async () => id);
    const loadMedia = vi.fn(async () => ({bytes: new Uint8Array([1, 2, 3]), presentation: {media_type: 'image/webp', display_name: 'photo.webp'}}));
    const revoke = vi.fn();
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = vi.fn(() => 'blob:composer-image');
      static override revokeObjectURL = revoke;
    });
    try {
      TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, importAttachment, loadMedia}});
      TestBed.overrideProvider(TRUSTED_OPAQUE_HANDLE_PICKER, {useValue: {pickAttachments: async () => [{displayName: selection.displayName, upload: async () => selection}]}});
      const fixture = TestBed.createComponent(SendMessage);
      fixture.componentRef.setInput('channelID', 'channel04_test');
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      root.querySelector<HTMLButtonElement>('button[aria-label="Add files"]')!.click();
      await fixture.whenStable();
      expect(importAttachment).toHaveBeenCalledWith(selection.handle, '8', 'photo.webp', 'image/webp', 'channel04_test');
      expect(loadMedia).toHaveBeenCalledWith('channel04_test', id, false, undefined, true);
      expect(root.querySelector('.attachment img')?.getAttribute('src')).toBe('blob:composer-image');
      expect(root.querySelector('.attachment img')?.getAttribute('alt')).toBe('photo.webp');
      root.querySelector<HTMLButtonElement>('button[aria-label="Remove photo.webp"]')!.click();
      await fixture.whenStable();
      expect(root.querySelector('.attachment')).toBeNull();
      expect(revoke).toHaveBeenCalledWith('blob:composer-image');
      fixture.destroy();
    } finally {vi.unstubAllGlobals();}
  });

  it('prevents duplicate dialogs and keeps uploads in their original channel draft', async () => {
    let finish!: (value: unknown) => void;
    const importAttachment = vi.fn(() => new Promise<unknown>(resolve => finish = resolve));
    const selection = {kind: 'selected', handle: 'file_test', declaredSize: '1', displayName: 'test.txt', mediaType: 'text/plain'};
    let choose!: (value: typeof selection) => void;
    const pickAttachment = vi.fn(() => new Promise<typeof selection>(resolve => choose = resolve));
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, importAttachment}});
    TestBed.overrideProvider(TRUSTED_OPAQUE_HANDLE_PICKER, {useValue: {pickAttachments: async () => {const result = await pickAttachment(); return [{displayName: result.displayName, upload: async () => result}];}}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel04_test');
    await fixture.whenStable();
    const pending = fixture.componentInstance.addAttachment();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Adding attachment');
    expect(importAttachment).not.toHaveBeenCalled();
    await fixture.componentInstance.addAttachment();
    expect(pickAttachment).toHaveBeenCalledTimes(1);
    choose(selection);
    await pending;
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('button[aria-label="Add files"]').disabled).toBe(false);
    fixture.componentRef.setInput('channelID', 'channel_other');
    finish('attachment_test');
    await pending;
    await fixture.whenStable();
    expect(fixture.componentInstance.attachments()).toEqual([]);
    expect(fixture.componentInstance.importingAttachment()).toBe(false);
  });

  it('keeps the existing draft and allows retry when an attachment import fails', async () => {
    TestBed.overrideProvider(TRUSTED_OPAQUE_HANDLE_PICKER, {useValue: {pickAttachments: async () => [{displayName:'test.txt', upload: async () => ({kind: 'selected', handle: 'file_test', declaredSize: '1'})}]}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel04_test');
    await fixture.whenStable();
    fixture.componentInstance.messageText.set('Keep this draft');
    await fixture.componentInstance.addAttachment();
    await fixture.whenStable();
    expect(fixture.componentInstance.messageText()).toBe('Keep this draft');
    expect(fixture.componentInstance.attachments()).toEqual([]);
    expect(fixture.nativeElement.querySelector('button[aria-label="Add files"]').disabled).toBe(false);
  });

  it('sends both lifetime options from the board composer and resets them', async () => {
    const sendMessage = vi.fn().mockResolvedValue(true);
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, sendMessage, loadMedia: async () => null}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel_test');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const composer = fixture.componentInstance;
    const timer = root.querySelector<HTMLButtonElement>('button[aria-label="Message privacy"]')!;
    expect(root.querySelectorAll('message-lifetime-actions button')).toHaveLength(1);
    expect(timer.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(timer.getBoundingClientRect().width).toBeLessThanOrEqual(32);
    const open = async () => {
      timer.click();
      await fixture.whenStable();
      return Array.from(document.querySelectorAll<HTMLButtonElement>(
        '[aria-label="Message privacy"] [role="menuitemcheckbox"]'));
    };
    const items = await open();
    expect(items.map(item => item.textContent?.trim())).toEqual([
      '30 minutes', '1 hour', '4 hours', '8 hours', '24 hours', 'View once',
    ]);
    expect(items.every(item => item.getAttribute('aria-checked') !== 'true')).toBe(true);
    items[5].click();
    await fixture.whenStable();
    expect(items[5].getAttribute('aria-checked')).toBe('true');
    expect(timer.classList.contains('active')).toBe(true);
    expect(items[0].isConnected).toBe(true);
    items[0].click();
    await fixture.whenStable();
    expect(composer.expiresInSeconds()).toBe(1800);
    (await open())[0].click();
    await fixture.whenStable();
    expect(composer.expiresInSeconds()).toBeUndefined();
    expect(composer.viewOnce()).toBe(true);
    (await open())[0].click();
    await fixture.whenStable();
    composer.messageText.set('Caption');
    composer.attachments.set([{id:'image' as never,displayName:'photo.png',mediaType:'image/png',galleryDurationMs:0}]);
    await fixture.whenStable();
    expect(timer.disabled).toBe(true);
    await composer.submitMessage();
    expect(sendMessage).toHaveBeenCalledWith('Caption',null,['image'],[],false,undefined,undefined,[0],1800);
    expect(composer.viewOnce()).toBe(false);
    expect(composer.expiresInSeconds()).toBeUndefined();
  });

  it('hands each attachment spoiler choice to the outgoing message', async () => {
    const sendMessage = vi.fn().mockResolvedValue(false);
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, sendMessage}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel_test');
    const composer = fixture.componentInstance;
    composer.messageText.set('Mixed attachments');
    composer.attachments.set([
      {id: 'first' as never, displayName: 'first.txt', mediaType: 'text/plain'},
      {id: 'second' as never, displayName: 'second.txt', mediaType: 'text/plain'},
    ]);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const toggle = root.querySelectorAll<HTMLButtonElement>('.attachment-spoiler-toggle')[1];
    expect(toggle.getAttribute('aria-label')).toBe('Mark as spoiler');
    expect(toggle.hasAttribute('title')).toBe(false);
    expect(root.querySelector('hlm-checkbox')).toBeNull();
    toggle.click();
    await fixture.whenStable();
    expect(toggle.getAttribute('aria-label')).toBe('Remove spoiler');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(composer.attachments()[1].spoilered).toBe(true);
    await composer.submitMessage();
    expect(sendMessage).toHaveBeenCalledWith('Mixed attachments', null, ['first', 'second'], ['second'], false, undefined, undefined);
    expect(composer.attachments()).toHaveLength(0);
  });

  it('allows adding, cancelling, and spoilering pending uploads using the shared skeleton', async () => {
    let complete!: (value: unknown) => void;
    let uploadSignal!: AbortSignal;
    const upload = vi.fn((signal: AbortSignal) => {uploadSignal = signal; return new Promise(resolve => complete = resolve);});
    const pickAttachments = vi.fn().mockResolvedValueOnce([{displayName:'first.txt', upload}])
      .mockResolvedValueOnce([{displayName:'second.txt', upload:async () => ({kind:'selected', handle:'file_second', declaredSize:'1', displayName:'second.txt', mediaType:'text/plain'})}]);
    const importAttachment = vi.fn(async () => 'attachment_second');
    TestBed.overrideProvider(TRUSTED_OPAQUE_HANDLE_PICKER, {useValue:{pickAttachments}});
    TestBed.overrideProvider(MessageBoardService, {useValue:{...boards, importAttachment}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel_test');
    await fixture.whenStable();
    const composer = fixture.componentInstance;
    await composer.addAttachment();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('app-skeleton')).not.toBeNull();
    expect(root.querySelector<HTMLButtonElement>('button[aria-label="Add files"]')!.disabled).toBe(false);
    await composer.addAttachment();
    await fixture.whenStable();
    const second = composer.composerAttachments()[1];
    composer.setAttachmentSpoilered(second.id, true);
    composer.removeAttachment(composer.composerAttachments()[0].id);
    expect(uploadSignal.aborted).toBe(true);
    complete({kind:'selected', handle:'file_first', declaredSize:'1'});
    await fixture.whenStable();
    expect(importAttachment).toHaveBeenCalledTimes(1);
    expect(composer.attachments()).toEqual([expect.objectContaining({displayName:'second.txt', spoilered:true})]);
    expect(root.querySelector('.attachment-processing')).toBeNull();
    expect(composer.canSend()).toBe(true);
  });

  it('sends an image without a caption, clears it immediately, and blocks empty drafts', async () => {
    const sendMessage = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    TestBed.overrideProvider(MessageBoardService, {useValue: {...boards, sendMessage}});
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel_test');
    const composer = fixture.componentInstance;
    await fixture.whenStable();
    expect(composer.canSend()).toBe(false);
    composer.messageText.set('   ');
    expect(composer.canSend()).toBe(false);
    composer.messageText.set('');
    composer.attachments.set([{id: 'image' as never, displayName: 'image.webp', mediaType: 'image/webp',
      previewDataUrl: 'data:image/webp;base64,aWNvbg==', spoilered: true}]);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('button[aria-label="Send message"]').disabled).toBe(false);
    await composer.submitMessage();
    expect(sendMessage).toHaveBeenLastCalledWith('', null, ['image'], ['image'], false);
    expect(composer.attachments()).toHaveLength(0);
    await composer.submitMessage();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(composer.canSend()).toBe(false);
  });

  it('opens the toolbar before Add files and keeps it open through selection loss and sending', async () => {
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel04_test');
    await fixture.whenStable();
    const composer = fixture.componentInstance;
    const root = fixture.nativeElement as HTMLElement;
    const toggle = root.querySelector<HTMLButtonElement>('.markdown-toolbar-toggle')!;
    expect(toggle.nextElementSibling?.getAttribute('aria-label')).toBe('Add files');
    expect(toggle.hasAttribute('title')).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    await fixture.whenStable();
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[role="toolbar"]')?.id).toBe(toggle.getAttribute('aria-controls'));
    expect(root.querySelector<HTMLButtonElement>('button[aria-label="Bold"]')?.disabled).toBe(true);
    composer.messageText.set('hello');
    ui(fixture).onMessageEditorSelectionChange({value: 'hello', selectionStart: 0, selectionEnd: 5});
    await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('button[aria-label="Bold"]')!.click();
    await fixture.whenStable();
    expect(composer.messageText()).toBe('**hello**');
    expect(ui(fixture).markdownSelection()).toBeNull();
    expect(root.querySelector('[role="toolbar"]')).not.toBeNull();
    await composer.submitMessage();
    await fixture.whenStable();
    expect(root.querySelector('[role="toolbar"]')).not.toBeNull();
    toggle.click();
    await fixture.whenStable();
    expect(root.querySelector('[role="toolbar"]')).toBeNull();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    ui(fixture).onMessageEditorSelectionChange({value: 'next', selectionStart: 0, selectionEnd: 4});
    await fixture.whenStable();
    expect(root.querySelector('[role="toolbar"]')).not.toBeNull();
  });

  it('can pin an automatic toolbar without losing the selection and preserves its submenu on collapse', async () => {
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel04_test');
    await fixture.whenStable();
    const composer = fixture.componentInstance;
    const selection = {value: 'word', selectionStart: 0, selectionEnd: 4};
    ui(fixture).onMessageEditorSelectionChange(selection);
    await fixture.whenStable();
    const toggle = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.markdown-toolbar-toggle')!;
    toggle.dispatchEvent(new MouseEvent('pointerdown', {bubbles: true}));
    toggle.click();
    document.dispatchEvent(new MouseEvent('pointerup', {bubbles: true}));
    expect(ui(fixture).markdownSelection()).toEqual({start: 0, end: 4});
    ui(fixture).markdownToolbarPage.set('effects');
    vi.useFakeTimers();
    try {
      // Outside clicks clear the range but preserve the manually opened toolbar.
      document.body.dispatchEvent(new MouseEvent('pointerdown', {bubbles: true}));
      expect(ui(fixture).markdownSelection()).toBeNull();
      expect(ui(fixture).markdownToolbarVisible()).toBe(true);
      expect(ui(fixture).markdownToolbarPage()).toBe('effects');
      ui(fixture).onMessageEditorSelectionChange(selection);
      ui(fixture).onMessageEditorSelectionChange({...selection, selectionStart: 4});
      vi.advanceTimersByTime(100);
      expect(ui(fixture).markdownSelection()).toBeNull();
      expect(ui(fixture).markdownToolbarVisible()).toBe(true);
      ui(fixture).toggleMarkdownToolbar();
      ui(fixture).onMessageEditorSelectionChange(selection);
      ui(fixture).onMessageEditorSelectionChange({...selection, selectionStart: 4});
      vi.advanceTimersByTime(100);
      expect(ui(fixture).markdownToolbarVisible()).toBe(false);
    } finally {
      fixture.destroy();
      vi.useRealTimers();
    }
  });

  it('shows PM formatting controls only for selected text', async () => {
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel04_test');
    await fixture.whenStable();
    fixture.componentInstance.messageText.set('hello world');
    ui(fixture).onMessageEditorSelectionChange({
      value: 'hello world',
      selectionStart: 6,
      selectionEnd: 11,
    });

    await fixture.whenStable();

    const toolbar = (fixture.nativeElement as HTMLElement).querySelector(
      '.markdown-selection-toolbar[aria-label="Format selected text"]',
    );
    expect(toolbar).not.toBeNull();
    expect(toolbar?.querySelector('button[aria-label="Bold"]')).not.toBeNull();
    expect(toolbar?.querySelector('button[aria-label="Spoiler"]')).not.toBeNull();
    expect(toolbar?.querySelector('button[aria-label="Heading style"]')).not.toBeNull();
    expect(toolbar?.querySelector('button[aria-label="Text effect"]')).not.toBeNull();

    (toolbar?.querySelector('button[aria-label="Bold"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(fixture.componentInstance.messageText()).toBe('hello **world**');
  });

  it('formats a visual selection across existing styles and clears it again', async () => {
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel04_test');
    await fixture.whenStable();
    fixture.componentInstance.messageText.set('**bold** plain');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const editor = root.querySelector<HTMLElement>('[role="textbox"]')!;
    const range = document.createRange();
    range.setStart(editor.querySelector('strong')!.firstChild!, 2);
    range.setEnd(editor.firstChild!.lastChild!, 4);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    editor.dispatchEvent(new Event('pointerup', {bubbles: true}));
    await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('button[aria-label="Italic"]')!.click();
    await fixture.whenStable();
    expect(editor.textContent).toBe('bold plain');
    expect(Array.from(editor.querySelectorAll('em')).map(node => node.textContent).join('')).toBe('ld pla');
    expect(editor.querySelector('strong')?.textContent).toBe('bold');

    const all = document.createRange();
    all.selectNodeContents(editor);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(all);
    editor.dispatchEvent(new Event('pointerup', {bubbles: true}));
    await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('button[aria-label="Clear formatting"]')!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.messageText()).toBe('bold plain');
    expect(editor.querySelector('strong, em')).toBeNull();
  });

  it('clears selected styling through the toolbar and sends the remaining text', async () => {
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel04_test');
    await fixture.whenStable();
    const composer = fixture.componentInstance;
    const value = '**keep** [wave][fg:#112233]clear[/fg][/wave]';
    composer.messageText.set(value);
    ui(fixture).onMessageEditorSelectionChange({value, selectionStart: value.indexOf('clear'), selectionEnd: value.indexOf('clear') + 5});
    await fixture.whenStable();
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button[aria-label="Clear formatting"]')!;
    expect(button).not.toBeNull();
    expect(button.hasAttribute('title')).toBe(false);
    button.click();
    await fixture.whenStable();
    expect(composer.messageText()).toBe('**keep** clear');
    let sent = '';
    composer.messageSubmit.subscribe(value => sent = value);
    await composer.submitMessage();
    expect(sent).toBe('**keep** clear');
  });

  it.each(['shake', 'wave', 'explode', 'bloom'] as const)(
    'preserves the selection through the effects submenu and applies %s', async (effect) => {
      const fixture = TestBed.createComponent(SendMessage);
      fixture.componentRef.setInput('channelID', 'channel04_test');
      await fixture.whenStable();
      const composer = fixture.componentInstance;
      composer.messageText.set('hello world');
      const selection = {value: 'hello world', selectionStart: 6, selectionEnd: 11};
      ui(fixture).onMessageEditorSelectionChange(selection);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const effectsButton = root.querySelector<HTMLButtonElement>('button[aria-label="Text effect"]')!;
      effectsButton.dispatchEvent(new MouseEvent('pointerdown', {bubbles: true}));
      effectsButton.click();
      document.dispatchEvent(new MouseEvent('pointerup', {bubbles: true}));
      // PM preserves the range when toolbar focus briefly collapses it and
      // does not reset an open submenu on a repeated selection notification.
      ui(fixture).onMessageEditorSelectionChange({...selection, selectionStart: 11});
      ui(fixture).onMessageEditorSelectionChange(selection);
      await fixture.whenStable();
      expect(ui(fixture).markdownToolbarPage()).toBe('effects');
      const effectButton = Array.from(root.querySelectorAll<HTMLButtonElement>('.markdown-selection-toolbar button'))
        .find(button => button.textContent?.trim().toLowerCase() === effect)!;
      expect(effectButton).toBeDefined();
      effectButton.click();
      await fixture.whenStable();
      expect(composer.messageText()).toBe(`hello [${effect}]world[/${effect}]`);
      expect(ui(fixture).markdownSelection()).toBeNull();
      let sent = '';
      composer.messageSubmit.subscribe(value => sent = value);
      await composer.submitMessage();
      expect(sent).toBe(`hello [${effect}]world[/${effect}]`);
    },
  );

  it('matches PM selection settling and releases the toolbar interaction guard', async () => {
    const fixture = TestBed.createComponent(SendMessage);
    fixture.componentRef.setInput('channelID', 'channel04_test');
    await fixture.whenStable();
    const composer = fixture.componentInstance;
    const selection = {value: 'word', selectionStart: 0, selectionEnd: 4};
    const caret = {...selection, selectionStart: 4};
    vi.useFakeTimers();
    try {
      ui(fixture).onMessageEditorSelectionChange(selection);
      ui(fixture).onMessageEditorSelectionChange(caret);
      vi.advanceTimersByTime(50);
      ui(fixture).onMessageEditorSelectionChange(selection);
      vi.advanceTimersByTime(100);
      expect(ui(fixture).markdownSelection()).not.toBeNull();
      ui(fixture).onMarkdownToolbarPointerDown();
      ui(fixture).markdownToolbarPage.set('effects');
      ui(fixture).onMarkdownToolbarPointerEnd();
      ui(fixture).onMessageEditorSelectionChange(caret);
      vi.advanceTimersByTime(200);
      expect(ui(fixture).markdownToolbarPage()).toBe('effects');
      vi.advanceTimersByTime(50);
      ui(fixture).onMessageEditorSelectionChange(caret);
      vi.advanceTimersByTime(100);
      expect(ui(fixture).markdownSelection()).toBeNull();
      ui(fixture).onMessageEditorSelectionChange(selection);
      ui(fixture).onMessageEditorSelectionChange(caret);
      fixture.destroy();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
