import {LoginService} from '@core/services/login.service';
import {UserService as AccountUserService} from '@core/services/user.service';
import {MessageForwardingService} from '@core/services/message-forwarding';
import {Component, input, output, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {HlmTooltip} from '@spartan-ng/helm/tooltip';
import {provideRouter} from '@angular/router';
import {vi} from 'vitest';
import axe from 'axe-core';
import type {BoardMessage} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {BotCommandTimelineService} from '@core/services/bot-command-timeline.service';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
import {MediaDisplay} from '../media-display/media-display.component';
import {SendMessage} from '../send-message/send-message.component';
import {MessageComposer} from '../message-composer/message-composer.component';
import {DiscordMessageFormat} from './discord-message-format/discord-message-format.component';
import {UserMessage} from './user-message.component';
import {MessageActions} from '../message-actions/message-actions.component';
import {Clipboard} from '@angular/cdk/clipboard';
import {OverlayHostComponent} from '../../overlay';
import {EmojiPanelComponent} from '../emoji-panel/emoji-panel';
import {EmojiService} from '@core/services/emoji.service';
import {UserDisplay} from '../user-display/user-display.component';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import type {ReportOperation, ReportResult} from '@core/interfaces/community-reports-api';
import {chooseSelect} from '../../../pages/community-management/management-controls.testing';

@Component({selector: 'user-display', template: '{{ userID() }}'})
class ReactionUserStub {
  readonly userID = input('');
  readonly profilePictureSize = input(32);
  readonly showUsername = input(false);
  readonly showActivityStatus = input(false);
  readonly clickable = input(false);
  readonly displayNameSize = input('');
}

@Component({selector: 'discord-message-format', template: '<ng-content />'})
class MessageDisplayStub {
  readonly message = input<BoardMessage>();
  readonly sameUserAbove = input(false);
  readonly animateDisplayName = input(false);
  readonly editing = input(false);
  readonly messageSelected = output<string>();
}
@Component({selector: 'media-display', template: ''})
class MediaStub {
  readonly previewOnly = input(false);
  readonly forwardReference = input<{token:string;digest:string}|undefined>(undefined);
  readonly galleryMediaIDs = input<readonly string[]>([]);
  readonly gallerySpoilerIDs = input<readonly string[]>([]);
  readonly channelID = input('');
  readonly mediaID = input('');
  readonly mediaType = input<string | null>(null);
  readonly spoilered = input(false);
  readonly fallbackLabel = input('');
}

const messagePermissions = {
  boardChannels:()=>[],
  prototype: {activeCommunity: signal(null),profile: signal(null)},
  ui: {unlocked: signal(false)},
  accountUsername: signal(null),
  isPinned: () => false,
  hasCommunityPermission: () => true, canRenderLinks: () => true, canShareMedia: () => true,
  canEditMessage: (message: BoardMessage) => message.isOwnMessage === true && !message.forwardSource,
  canReactToMessage: () => true, canReplyToMessage: () => true, canPinMessage: () => false,
  canDeleteMessage: (message: BoardMessage) => message.isOwnMessage === true,
};

describe('rich message editing', () => {
  it('retains every attachment instance through opening, cancelling and saving edits', async () => {
    const fixture = TestBed.createComponent(UserMessage);
    fixture.componentRef.setInput('message', {...message, attachmentIDs: ['one', 'two', 'three', 'four', 'five']});
    await fixture.whenStable();
    const media = () => fixture.debugElement.queryAll(By.directive(MediaStub)).map(item => item.componentInstance);
    const originalMedia = media();
    const check = () => {expect(media()).toHaveLength(5); media().forEach((item, index) => expect(item).toBe(originalMedia[index]));};
    fixture.nativeElement.querySelector('[aria-label="Edit message"]').click();
    await fixture.whenStable();
    check();
    fixture.nativeElement.querySelector('[aria-label="Cancel edit"]').click();
    await fixture.whenStable();
    check();
    fixture.nativeElement.querySelector('[aria-label="Edit message"]').click();
    await fixture.whenStable();
    fixture.componentInstance.editText.set('Updated text');
    await fixture.componentInstance.saveEdit();
    await fixture.whenStable();
    check();
  });

  const original = 'testing [explode]some text[/explode] effects\n**bold**';
  const message: BoardMessage = {
    messageID: 'post_test', channelID: 'channel_test', userID: 'user_test',
    message: original, state: 'ready', validationState: null, isOwnMessage: true,
    attachmentIDs: ['attachment_test'], spoilerAttachmentIDs: ['attachment_test'],
  };
  const editMessage = vi.fn(async () => true);
  const sendMessage = vi.fn();
  const updateTyping = vi.fn();
  const pickAttachment = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
    vi.stubGlobal('IntersectionObserver', class {observe() {} unobserve() {} disconnect() {}});
    editMessage.mockResolvedValue(true);
    TestBed.configureTestingModule({
      imports: [UserMessage],
      providers: [provideRouter([]),
        {provide: AccountUserService, useValue: {myUser: signal(undefined), getUserByID: () => undefined}},
        {provide: BotCommandTimelineService, useValue: {status: () => '', timeline: () => []}},
        {provide: PrototypeCoordinator, useValue: {activeCommunity: signal(null), profile: signal(null)}},
        {provide: UiCoordinator, useValue: {unlocked: signal(false), unlockReceipt: signal(null)}},
        {provide: MessageForwardingService, useValue: {destinations: () => [{id: 'destination', name: 'Destination', subtitle: 'Channel', communityChannel: true}],
          loading: () => false, loadError: () => '', refresh: vi.fn(), forwardMessage: vi.fn()}},
        {provide: MessageBoardService, useValue: {...messagePermissions,
          ui: {unlocked: signal(true)},
          canSendMessages: signal(false), channelLoadState: () => 'ready', editMessage, sendMessage, updateTyping,
          canManagePins: () => false, hasOwnReaction: () => false, reactionSummaries: () => [],
        }},
        {provide: TRUSTED_OPAQUE_HANDLE_PICKER, useValue: {pickAttachment}},
      ],
    }).overrideComponent(UserMessage, {
      remove: {imports: [DiscordMessageFormat, MediaDisplay, UserDisplay]},
      add: {imports: [MessageDisplayStub, MediaStub, ReactionUserStub]},
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads visible reactions only when the verified message sequence warrants it', async () => {
    const load=vi.fn().mockResolvedValue(undefined);
    TestBed.overrideProvider(LoginService,{useValue:{shielded:signal(false)}});
    TestBed.overrideProvider(MessageBoardService,{useValue:{...messagePermissions,
      reactionSummaries:()=>[],canManagePins:()=>false,hasOwnReaction:()=>false,loadMessageReactions:load}});
    vi.stubGlobal('IntersectionObserver',class {
      constructor(private readonly notify:(entries:{isIntersecting:boolean}[])=>void){}
      observe(){this.notify([{isIntersecting:true}]);}
      disconnect(){}
    });
    const fixture=TestBed.createComponent(UserMessage);
    const row={...message,messageID:'op_'+'a'.repeat(52),attachmentIDs:[]};
    for(const version of ['0','8','8','11',undefined]){
      fixture.componentRef.setInput('message',{...row,lastReactionSequence:version});
      await fixture.whenStable();
      if(version==='0')expect(load).not.toHaveBeenCalled();
    }
    fixture.componentRef.setInput('message',{...row,ephemeral:true});
    await fixture.whenStable();
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('enables the author animation only while a mouse hovers the message', async () => {
    const fixture = TestBed.createComponent(UserMessage);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    const article = fixture.nativeElement.querySelector('article') as HTMLElement;
    const display = fixture.debugElement.query(By.directive(MessageDisplayStub)).componentInstance as MessageDisplayStub;
    expect(display.animateDisplayName()).toBe(false);
    article.dispatchEvent(new MouseEvent('pointerenter'));
    await fixture.whenStable();
    expect(display.animateDisplayName()).toBe(true);
    article.dispatchEvent(new MouseEvent('pointerleave'));
    await fixture.whenStable();
    expect(display.animateDisplayName()).toBe(false);
    const touch = new Event('pointerenter');
    Object.defineProperty(touch, 'pointerType', {value: 'touch'});
    article.dispatchEvent(touch);
    await fixture.whenStable();
    expect(display.animateDisplayName()).toBe(false);
  });

  it('keeps a same-author reply ungrouped and forwards preview navigation', async () => {
    const fixture = TestBed.createComponent(UserMessage);
    fixture.componentRef.setInput('message', {...message, parentMessageID: 'parent'});
    fixture.componentRef.setInput('sameUserAbove', true);
    const selected = vi.fn();
    fixture.componentInstance.messageSelected.subscribe(selected);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('article.same-user-above')).toBeNull();
    const display = fixture.debugElement.query(By.directive(MessageDisplayStub)).componentInstance as MessageDisplayStub;
    display.messageSelected.emit('parent');
    expect(selected).toHaveBeenCalledWith('parent');
  });

  it('omits managed embed images from the ordinary attachment gallery', async () => {
    const id='12'.repeat(32), attachment=`attachment05_${id}`;
    const fixture=TestBed.createComponent(UserMessage);
    fixture.componentRef.setInput('message', {...message,attachmentIDs:[attachment,'ordinary'],embed:{tag:'div',text:'',styles:{},command:null,arguments:{},children:[
      {tag:'img',text:'',styles:{},command:null,arguments:{},children:[],image:{attachment_id:id,alt:'Landscape'}},
    ]}});
    await fixture.whenStable();
    expect(fixture.componentInstance.standaloneAttachments()).toEqual(['ordinary']);
    const media=fixture.debugElement.queryAll(By.directive(MediaStub));
    expect(media.map(item=>(item.componentInstance as MediaStub).mediaID())).toEqual(['ordinary']);
  });

  async function setup() {
    const fixture = TestBed.createComponent(UserMessage);
    fixture.componentRef.setInput('message', message);
    fixture.componentInstance.beginEdit();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const editor = root.querySelector<HTMLElement>('[role="textbox"]')!;
    const composer = fixture.debugElement.query(By.directive(SendMessage)).componentInstance as SendMessage;
    return {fixture, root, editor, composer};
  }

  it.each([false, true])('shows Delete for another author with channel moderation permission (embed: %s)', async embed => {
    const channels = signal([{channelID: message.channelID, permissions: 1 | 256}]);
    const deleteMessage = vi.fn(async () => true);
    TestBed.overrideProvider(MessageBoardService, {useValue: {...messagePermissions,
      canDeleteMessage: (target: BoardMessage) => ((channels().find(row => row.channelID === target.channelID)?.permissions ?? 0) & 257) === 257,
      boardChannels: channels, deleteMessage, canManagePins: () => false, reactionSummaries: () => [],
    }});
    const fixture = TestBed.createComponent(UserMessage);
    fixture.componentRef.setInput('message', {...message, isOwnMessage: false,
      ...(embed ? {embed: {tag: 'div', children: []}} : {})});
    await fixture.whenStable();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[aria-label="More message actions"]')!.click();
    await fixture.whenStable();
    const menu = document.querySelector<HTMLElement>('hlm-dropdown-menu')!;
    const button = Array.from(menu.querySelectorAll('button')).find(button => button.textContent?.includes('Delete message'));
    expect(button).toBeDefined();
    expect((await axe.run(menu, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    button!.click();
    await fixture.whenStable();
    expect(deleteMessage).toHaveBeenCalledWith(message.messageID);

    // Another channel's grant must not authorize this message; changing the
    // effective permissions must also disable a stale action handler.
    channels.set([{channelID: message.channelID, permissions: 1}, {channelID: 'other', permissions: 1 | 256}]);
    await fixture.whenStable();
    expect((fixture.debugElement.query(By.directive(MessageActions)).componentInstance as MessageActions).canDelete()).toBe(false);
    await fixture.componentInstance.deleteMessage();
    expect(deleteMessage).toHaveBeenCalledTimes(1);
    fixture.destroy();
  });

  it('preserves an open report and its draft across background message and community refreshes', async () => {
    const community = signal({community_id: 'community'});
    const profile = signal({state: 'ready', identity_id: 'person', device_id: 'device'});
    const unlocked = signal(true);
    const request = vi.fn<(id: string, op: ReportOperation) => Promise<ReportResult>>(async (_id, op) =>
      op.kind === 'offences'
        ? {kind: 'offences', rows: [{id: 'offence', version: '1', name: 'Harassment', description: 'Unwanted conduct', targets: ['post']}]}
        : {kind: 'saved', report_id: 'report', operation_id: 'operation', head: '1', catalog_revision: '1', exact_replay: false});
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {activeCommunity: community, profile}});
    TestBed.overrideProvider(UiCoordinator, {useValue: {unlocked, unlockReceipt: signal(null)}});
    TestBed.configureTestingModule({providers: [{provide: CommunityReportsClient, useValue: {request}}]});
    const fixture = TestBed.createComponent(UserMessage);
    const reportable = {...message, messageID: `op_${'a'.repeat(52)}`, channelID: `scope_${'b'.repeat(51)}a`, revision: '1'};
    fixture.componentRef.setInput('message', reportable);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('[aria-label="More message actions"]')!.click();
    await fixture.whenStable();
    const reportButton = Array.from(document.querySelectorAll<HTMLButtonElement>('hlm-dropdown-menu button'))
      .find(button => button.textContent?.includes('Report message'))!;
    expect(reportButton).toBeDefined();
    reportButton.click();
    await fixture.whenStable();
    const dialog = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    expect(dialog.textContent).toContain('Report message');
    const select = dialog.querySelector<HTMLButtonElement>('#report-offence')!;
    await chooseSelect(dialog, '#report-offence', 'offence');
    const information = dialog.querySelector<HTMLElement>('app-community-report-form [role="textbox"]')!;
    information.textContent = 'Please review this message.';
    information.dispatchEvent(new Event('input', {bubbles: true}));

    // Polls replace these objects even when the report source has not changed.
    for (const refresh of [
      () => fixture.componentRef.setInput('message', {...reportable}),
      () => community.set({...community()}),
      () => profile.set({...profile()}),
    ]) {
      refresh();
      await fixture.whenStable();
      expect(fixture.componentInstance.reportOpen()).toBe(true);
      expect(document.querySelector('hlm-dialog-content')).toBe(dialog);
      expect(select.textContent).toContain('Harassment');
      expect(information.textContent).toBe('Please review this message.');
      expect(request).toHaveBeenCalledTimes(1);
    }
    dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    await fixture.whenStable();
    expect(request).toHaveBeenLastCalledWith('community', expect.objectContaining({
      kind: 'submit', information: 'Please review this message.',
      target: {kind: 'post', id: `op_${'a'.repeat(52)}`, scope_id: `scope_${'b'.repeat(51)}a`, expected_revision: '1'},
    }));
    expect(fixture.componentInstance.reportOpen()).toBe(false);
    expect(fixture.componentInstance.reportPending()).toBe(false);
    expect(document.querySelector('app-community-report-form')).toBeNull();
    unlocked.set(false);
    await fixture.whenStable();
    expect(fixture.componentInstance.reportOpen()).toBe(false);
    fixture.destroy();
  });

  it('does not let a forwarder edit text still attributed to the original author', async () => {
    const fixture = TestBed.createComponent(UserMessage);
    fixture.componentRef.setInput('message', {...message, isForwarded: true, forwardSource: {
      userID: `pid_${'a'.repeat(51)}a`, channelID: `scope_${'b'.repeat(51)}a`,
      messageID: `post05_${'c'.repeat(64)}`, createdAtMs: 1788964200123, displayName: 'Original author',
    }});
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('[aria-label="Edit message"]')).toBeNull();
    fixture.componentInstance.beginEdit();
    expect(fixture.componentInstance.editing()).toBe(false);
    expect(editMessage).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[aria-label="Forward message"]')).not.toBeNull();
  });

  it('shows the live reactor list on long press without toggling, and supports keyboard details', async () => {
    TestBed.configureTestingModule({providers: [{provide: EmojiService, useValue: {
      favoriteEmojiSlugs: signal([]), getImageUrl: () => '', retainImage: vi.fn(),
    }}]});
    const users = signal([{userID: 'Alice', own: true}, {userID: 'Bob', own: false}]);
    const setReaction = vi.fn(async () => true);
    TestBed.overrideProvider(MessageBoardService, {useValue: {...messagePermissions,
      canManagePins: () => false, hasOwnReaction: () => true, setReaction,
      reactionSummaries: () => [{emoji: '👍', count: users().length, own: true}],
      reactionUsers: () => users(),
    }});
    const host = TestBed.createComponent(OverlayHostComponent);
    const fixture = TestBed.createComponent(UserMessage);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    const button = fixture.nativeElement.querySelector('.message-reaction') as HTMLButtonElement;
    button.dispatchEvent(new PointerEvent('pointerdown', {isPrimary: true, button: 0, pointerId: 1}));
    await new Promise(resolve => setTimeout(resolve, 550));
    await Promise.all([fixture.whenStable(), host.whenStable()]);
    button.dispatchEvent(new PointerEvent('pointerup', {pointerId: 1}));
    button.click(); await fixture.whenStable();
    expect(setReaction).not.toHaveBeenCalled();
    const list = document.querySelector('.reaction-user-list')!;
    expect(list.textContent).toContain('Alice'); expect(list.textContent).toContain('Bob');
    expect(list.textContent).toContain('You');
    users.set([{userID: 'Alice', own: true}]); await fixture.whenStable();
    expect(list.textContent).not.toContain('Bob');
    expect(document.querySelector('.reaction-details-heading')?.textContent).toContain('1 reaction');
    expect((await axe.run(document.querySelector('.reaction-details')!, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    expect(document.querySelector('[aria-label="Close reaction details"]')).toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    await new Promise(resolve => setTimeout(resolve, 250));
    await fixture.whenStable();
    button.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', shiftKey: true, cancelable: true}));
    await Promise.all([fixture.whenStable(), host.whenStable()]);
    expect(document.querySelector('.reaction-user-list')?.textContent).toContain('Alice');
    expect(setReaction).not.toHaveBeenCalled();
    fixture.destroy(); host.destroy();
  });

  it('switches between reaction participants in place and follows live reaction removal', async () => {
    TestBed.configureTestingModule({providers: [{provide: EmojiService, useValue: {
      favoriteEmojiSlugs: signal([]), getImageUrl: () => '', retainImage: vi.fn(),
    }}]});
    const thumbsUp = '\u{1F44D}';
    const heart = '\u2764\uFE0F';
    const users = signal(new Map([
      [thumbsUp, [{userID: 'Alice', own: true}]],
      [heart, [{userID: 'Bob', own: false}, {userID: 'Carol', own: false}]],
    ]));
    const setReaction = vi.fn();
    TestBed.overrideProvider(MessageBoardService, {useValue: {...messagePermissions,
      canManagePins: () => false, hasOwnReaction: () => true, setReaction,
      reactionSummaries: () => [...users()].map(([emoji, people]) => ({emoji, count: people.length, own: people.some(user => user.own)})),
      reactionUsers: (_messageID: string, emoji: string) => users().get(emoji) ?? [],
    }});
    const host = TestBed.createComponent(OverlayHostComponent);
    const fixture = TestBed.createComponent(UserMessage);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    const anchor = fixture.nativeElement.querySelector('.message-reaction') as HTMLButtonElement;
    anchor.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', shiftKey: true, cancelable: true}));
    await Promise.all([fixture.whenStable(), host.whenStable()]);
    const popup = document.querySelector('.reaction-details')!;
    const filters = popup.querySelectorAll<HTMLButtonElement>('.reaction-filter');
    expect(filters).toHaveLength(2);
    expect(filters[0].getAttribute('aria-pressed')).toBe('true');
    expect(popup.querySelector('.reaction-user-list')?.textContent).toContain('Alice');
    filters[1].click();
    await fixture.whenStable();
    expect(document.querySelector('.reaction-details')).toBe(popup);
    expect(filters[0].getAttribute('aria-pressed')).toBe('false');
    expect(filters[1].getAttribute('aria-pressed')).toBe('true');
    expect(popup.querySelector('.reaction-user-list')?.textContent).toContain('Bob');
    expect(popup.querySelector('.reaction-user-list')?.textContent).toContain('Carol');
    expect(popup.querySelector('.reaction-user-list')?.textContent).not.toContain('Alice');
    expect(popup.querySelector('.reaction-details-heading')?.textContent).toContain('3 reactions');
    fixture.componentRef.setInput('message', {...message});
    await fixture.whenStable();
    expect(document.querySelector('.reaction-details')).toBe(popup);
    expect(filters[1].getAttribute('aria-pressed')).toBe('true');
    expect(setReaction).not.toHaveBeenCalled();
    expect((await axe.run(popup, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    users.set(new Map([[thumbsUp, [{userID: 'Alice', own: true}]]]));
    await fixture.whenStable();
    expect(popup.querySelectorAll('.reaction-filter')).toHaveLength(1);
    expect(popup.querySelector('.reaction-user-list')?.textContent).toContain('Alice');
    expect(popup.querySelector('.reaction-filter')?.getAttribute('aria-pressed')).toBe('true');
    users.set(new Map()); await fixture.whenStable();
    expect(popup.textContent).toContain('No reactions yet.');
    document.body.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
    await new Promise(resolve => setTimeout(resolve, 250));
    await Promise.all([fixture.whenStable(), host.whenStable()]);
    expect(document.querySelector('.reaction-details')).toBeNull();
    fixture.destroy(); host.destroy();
  });

  it('cancels a reaction long press when the pointer moves or is cancelled', async () => {
    const {fixture} = await setup();
    const open = vi.spyOn(fixture.componentInstance, 'openReactionDetails');
    const anchor = document.createElement('button');
    const event = {isPrimary: true, button: 0, pointerId: 1, clientX: 0, clientY: 0, currentTarget: anchor} as unknown as PointerEvent;
    fixture.componentInstance.startReactionPress(event, '👍');
    fixture.componentInstance.moveReactionPress({...event, clientX: 20} as PointerEvent);
    await new Promise(resolve => setTimeout(resolve, 550));
    expect(open).not.toHaveBeenCalled();
    fixture.componentInstance.startReactionPress(event, '👍');
    fixture.componentInstance.cancelReactionPress();
    fixture.destroy();
    await new Promise(resolve => setTimeout(resolve, 550));
    expect(open).not.toHaveBeenCalled();
  });

  it('uses the PM action layout, searchable emoji picker, and More menu while retaining the compact bar', async () => {
    const copy = vi.fn(() => true);
    const reactions = signal<{emoji: string; count: number; own: boolean}[]>([]);
    const setReaction = vi.fn(async (_post: string, emoji: string, active: boolean) => {
      reactions.set(active ? [{emoji, count: 1, own: true}] : []);
      return true;
    });
    TestBed.overrideProvider(MessageBoardService, {useValue: {...messagePermissions,
      canSendMessages: () => true, channelLoadState: () => 'ready', canPinMessage: () => true, canManagePins: () => true, isPinned: () => false,
      hasOwnReaction: (_post: string, emoji: string) => reactions().some(reaction => reaction.emoji === emoji && reaction.own), reactionSummaries: reactions, setReaction,
    }});
    TestBed.configureTestingModule({providers: [
      {provide: Clipboard, useValue: {copy}},
      {provide: EmojiService, useValue: {favoriteEmojiSlugs: signal([]), recordUsage: vi.fn(),
        getImageUrl: (emoji: string) => emoji === '🎯' ? '/twemoji/svg/1f3af.svg' : '', retainImage: vi.fn()}},
    ]});
    const host = TestBed.createComponent(OverlayHostComponent);
    const fixture = TestBed.createComponent(UserMessage);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.reaction-add-button')).toBeNull();
    expect(Array.from(root.querySelectorAll('message-actions button'), button => button.getAttribute('aria-label')))
      .toEqual(['Add reaction', 'Edit message', 'Reply', 'Forward message', 'More message actions']);
    root.querySelector<HTMLButtonElement>('[aria-label="More message actions"]')!.click();
    await fixture.whenStable();
    const menu = document.querySelector<HTMLElement>('hlm-dropdown-menu')!;
    expect(menu.textContent).toContain('Copy Text');
    expect(menu.textContent).toContain('Pin message');
    expect(menu.textContent).toContain('Delete message');
    Array.from(menu.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.includes('Copy Text'))!.click();
    await fixture.whenStable();
    expect(copy).toHaveBeenCalledExactlyOnceWith(original);
    root.querySelector<HTMLButtonElement>('[aria-label="Add reaction"]')!.click();
    await Promise.all([fixture.whenStable(), host.whenStable()]);
    const panel = host.debugElement.query(By.directive(EmojiPanelComponent));
    expect(panel).not.toBeNull();
    expect((panel.nativeElement as HTMLElement).querySelector('[aria-label="Search emoji"]')).not.toBeNull();
    const pickerRoot = panel.nativeElement as HTMLElement;
    expect(pickerRoot.querySelector('.emoji-search .skin-tone-trigger--desktop')).not.toBeNull();
    expect(pickerRoot.querySelector('.skin-tone-addon')?.getAttribute('data-align')).toBe('inline-end');
    expect(pickerRoot.querySelector('.emoji-search ng-icon[name="lucideSearch"]')).not.toBeNull();
    expect(pickerRoot.querySelector('.category-button[title]')).toBeNull();
    const categories = panel.queryAll(By.css('.category-button'));
    expect(categories).toHaveLength(11);
    expect(categories.every(category => category.injector.get(HlmTooltip, null) !== null)).toBe(true);
    pickerRoot.querySelector<HTMLButtonElement>('.skin-tone-trigger--desktop')!.click();
    await Promise.all([fixture.whenStable(), host.whenStable()]);
    const tonePopover = document.querySelector('.skin-tone-popover')!;
    expect(tonePopover.querySelectorAll('[role="radio"]')).toHaveLength(6);
    tonePopover.querySelector<HTMLButtonElement>('[aria-label="Medium skin tone"]')!.click();
    await Promise.all([fixture.whenStable(), host.whenStable()]);
    expect((panel.componentInstance as EmojiPanelComponent).selectedSkinTone.label).toBe('Medium skin tone');
    expect((await axe.run(pickerRoot, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    (panel.componentInstance as EmojiPanelComponent).emojiSelected.emit({emoji: '🎯'} as never);
    await Promise.all([fixture.whenStable(), host.whenStable()]);
    expect(setReaction).toHaveBeenCalledExactlyOnceWith('post_test', '🎯', true);
    expect(fixture.debugElement.query(By.directive(MessageActions)).componentInstance.emojiOpen()).toBe(false);
    const reaction = root.querySelector<HTMLButtonElement>('.message-reaction')!;
    expect(reaction.querySelector('img')?.getAttribute('src')).toBe('/twemoji/svg/1f3af.svg');
    expect(reaction.textContent?.trim()).toBe('1');
    expect(reaction.getAttribute('aria-label')).toBe('🎯: 1 reactions');
    expect(reaction.getAttribute('aria-pressed')).toBe('true');
    reaction.click();
    await fixture.whenStable();
    expect(setReaction).toHaveBeenLastCalledWith('post_test', '🎯', false);
    expect(root.querySelector('.message-reaction')).toBeNull();
    expect(root.querySelector('.reaction-add-button')).toBeNull();
    reactions.set([{emoji: '🎯', count: 1, own: false}]);
    await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('.reaction-add-button')!.click();
    await Promise.all([fixture.whenStable(), host.whenStable()]);
    const quickPanel = host.debugElement.query(By.directive(EmojiPanelComponent));
    expect(quickPanel).not.toBeNull();
    (quickPanel.componentInstance as EmojiPanelComponent).emojiSelected.emit({emoji: '❤️'} as never);
    await Promise.all([fixture.whenStable(), host.whenStable()]);
    expect(setReaction).toHaveBeenLastCalledWith('post_test', '❤️', true);
    expect(root.querySelector('.message-reaction')?.getAttribute('aria-label')).toBe('❤️: 1 reactions');
    fixture.destroy(); host.destroy();
  });

  it('keeps the forward dialog open after failure and closes only after an accepted reference', async () => {
    const forwardMessage = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(undefined);
    TestBed.overrideProvider(MessageForwardingService,{useValue:{destinations:()=>[{id:'destination',name:'Destination',subtitle:'Channel',communityChannel:true}],loading:()=>false,loadError:()=>'',refresh:vi.fn(),forwardMessage}});
    TestBed.overrideProvider(MessageBoardService, {useValue: {...messagePermissions,
      canManagePins: () => false, reactionSummaries: () => [],
      forwardChannels: () => [{channelID: 'destination', name: 'Destination'}], forwardMessage,
      boardChannels: () => [{channelID: 'destination', name: 'Destination'}], selectedChannel: () => null, unreadCountForChannel: () => 0,
    }});
    const fixture = TestBed.createComponent(UserMessage);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[aria-label="Forward message"]')!.click();
    await fixture.whenStable();
    const dialog = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    expect(dialog.querySelector('.forward-message-preview discord-message-format')).not.toBeNull();
    expect(dialog.querySelectorAll('.destination-option')).toHaveLength(0);
    dialog.querySelector<HTMLButtonElement>('forward-destination-picker .destination-trigger')!.click();
    await fixture.whenStable();
    const search = document.querySelector<HTMLInputElement>('input[aria-label="Search destinations"]')!;
    search.value = 'Destination'; search.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    document.querySelector<HTMLButtonElement>('.destination-option')!.click();
    await fixture.whenStable();
    expect((await axe.run(dialog, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    await fixture.componentInstance.forwardMessage();
    expect(fixture.componentInstance.forwardOpen()).toBe(true);
    await fixture.componentInstance.forwardMessage();
    await fixture.whenStable();
    expect(forwardMessage).toHaveBeenLastCalledWith(message, 'destination', expect.any(Object));
    expect(forwardMessage.mock.calls[0][2]).toBe(forwardMessage.mock.calls[1][2]);
    expect(fixture.componentInstance.forwardOpen()).toBe(false);
    fixture.destroy();
  });

  it('shows the whole attachment grid in the compact forward preview', async () => {
    const fixture = TestBed.createComponent(UserMessage);
    const ids = ['one','two','three','four','five','six'];
    fixture.componentRef.setInput('message', {...message,attachmentIDs:ids,spoilerAttachmentIDs:['two','six']});
    await fixture.whenStable();
    fixture.componentInstance.openForward();
    await fixture.whenStable();
    const dialog = document.querySelector<HTMLElement>('hlm-dialog-content')!;
    expect(dialog.querySelectorAll('.forward-preview-attachments media-display')).toHaveLength(6);
    expect(dialog.querySelector('.forward-message-preview .compact-preview-attachments')?.getAttribute('data-count')).toBe('6');
    expect(dialog.querySelector('[aria-label="Next attachment previews"]')).toBeNull();
    expect(message.attachmentIDs).toEqual(['attachment_test']);
    fixture.destroy();
  });

  it('renders saved formatting, edits with the shared toolbar, and saves only the text', async () => {
    const {fixture, root, editor, composer} = await setup();
    expect(root.querySelector('textarea')).toBeNull();
    expect(editor.textContent).toBe('testing some text effectsbold');
    expect(editor.querySelector('strong')?.textContent).toBe('bold');
    expect(editor.getAttribute('contenteditable')).toBe('true');
    expect(root.querySelector('[aria-label="Add files"]')).toBeNull();
    expect(root.querySelector('[aria-label="Send message"]')).toBeNull();
    expect(root.querySelector('.message-edit-actions')).toBeNull();
    expect(root.querySelector('.action-buttons [aria-label="Save changes"]')).not.toBeNull();
    expect(root.querySelector('.action-buttons [aria-label="Cancel edit"]')).not.toBeNull();
    const media = fixture.debugElement.query(By.directive(MediaStub)).componentInstance as MediaStub;
    expect(media.mediaID()).toBe('attachment_test');
    expect(media.spoilered()).toBe(true);

    const selection = document.createRange();
    selection.selectNodeContents(editor.querySelector('strong')!);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(selection);
    editor.dispatchEvent(new Event('pointerup', {bubbles: true}));
    await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Italic"]')!.click();
    await fixture.whenStable();
    expect(editor.querySelector('em')?.textContent).toBe('bold');
    const edited = fixture.componentInstance.editText();
    expect(edited).toContain('[explode]some text[/explode]');
    expect(edited).not.toBe(original);
    await composer.addAttachment();
    expect(pickAttachment).not.toHaveBeenCalled();
    expect(updateTyping).not.toHaveBeenCalled();
    editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    await fixture.whenStable();
    expect(editMessage).toHaveBeenCalledExactlyOnceWith('post_test', edited);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(fixture.componentInstance.editing()).toBe(false);
    expect(message.attachmentIDs).toEqual(['attachment_test']);
    fixture.destroy();
  });

  it('keeps a failed edit for retry and discards cancelled changes', async () => {
    editMessage.mockResolvedValueOnce(false);
    const {fixture, root, composer} = await setup();
    composer.updateMessageText('Changed');
    await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Save changes"]')!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.editing()).toBe(true);
    expect(fixture.componentInstance.editText()).toBe('Changed');
    root.querySelector<HTMLButtonElement>('[aria-label="Cancel edit"]')!.click();
    await fixture.whenStable();
    fixture.componentInstance.beginEdit();
    await fixture.whenStable();
    expect(fixture.componentInstance.editText()).toBe(original);
    expect(root.querySelector('[role="textbox"]')?.textContent).not.toContain('[explode]');
    expect(sendMessage).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('prevents duplicate saves and passes the edit toolbar accessibility audit', async () => {
    const {fixture, root, composer, editor} = await setup();
    (fixture.debugElement.query(By.directive(MessageComposer)).componentInstance as MessageComposer).toggleMarkdownToolbar();
    await fixture.whenStable();
    const audit = await axe.run(root, {rules: {'color-contrast': {enabled: false}}});
    expect(audit.violations).toEqual([]);
    let finish!: (value: boolean) => void;
    editMessage.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    const pending = fixture.componentInstance.saveEdit();
    await fixture.whenStable();
    expect(editor.getAttribute('contenteditable')).toBe('false');
    await composer.submitMessage();
    await fixture.componentInstance.saveEdit();
    expect(editMessage).toHaveBeenCalledTimes(1);
    finish(true);
    await pending;
    fixture.destroy();
  });
});
