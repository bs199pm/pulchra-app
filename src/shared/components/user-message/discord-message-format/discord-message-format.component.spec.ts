import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {By} from '@angular/platform-browser';
import {BotCommandsService} from '@core/services/bot-commands.service';
import axe from 'axe-core';
import {MessageComposer} from '../../message-composer/message-composer.component';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
import {UserService as AccountUserService} from '@core/services/user.service';
import {ChannelService} from '@core/services/channel.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {signal} from '@angular/core';
import {Subject} from 'rxjs';
import {TestBed} from '@angular/core/testing';
import {provideRouter, Router} from '@angular/router';
import type {BoardMessage, BoardUser} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
import {SendMessage} from '@shared/components/send-message/send-message.component';
import {DiscordMessageFormat} from './discord-message-format.component';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';
import {DeepLinkInbox} from '@core/services/deep-link-inbox';
import {CommunityForwardAttribution} from '../../community-forward-attribution/community-forward-attribution';

beforeEach(() => TestBed.configureTestingModule({providers: [
  {provide: CommunityRoleIconsService, useValue: {forMember: () => null}},
  {provide: CommunityRoleCatalogService, useValue: {roles: () => []}},
  {provide: CommunityProfileService, useValue: {isBot: () => false, retain: () => () => {}, accountID: () => undefined}},
]}));

describe('DiscordMessageFormat', () => {
  it('replaces a standalone invite with the standard accessible card and honors disabled link rendering', async () => {
    const uri = 'https://pulchra.mors/join/Ab_9-';
    const previewCommunityInvite = vi.fn(async () => ({approval_required: true,
      community_id: 'a'.repeat(64), community_name: 'Shared community', description: 'Come say hello',
      created_at_unix_ms: Date.UTC(2026, 10, 1), approximate_member_count: 2,
      avatar_data_url: null, banner_data_url: null}));
    TestBed.overrideProvider(PROTOTYPE_CLIENT, {useValue: {previewCommunityInvite}});
    const receive = vi.fn();
    const inbox = TestBed.inject(DeepLinkInbox);
    await inbox.initialize(receive);
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, message: uri, renderLinks: true});
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('community-card h3')?.textContent).toBe('Shared community');
    expect(root.textContent).toContain('Come say hello');
    expect(root.querySelector('.message-text')).toBeNull();
    const link = root.querySelector('community-invite-card a') as HTMLAnchorElement;
    expect(link.href).toBe(uri);
    link.click();
    expect(receive).toHaveBeenCalledExactlyOnceWith(uri);
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    fixture.componentRef.setInput('message', {...message, message: uri, renderLinks: false});
    await fixture.whenStable();
    expect(root.querySelector('community-invite-card')).toBeNull();
    expect(root.querySelector('.message-text')?.textContent).toBe(uri);
    expect(previewCommunityInvite).toHaveBeenCalledTimes(1);
    inbox.dispose();
  });

  it('keeps an unavailable invitation clickable without inventing community details', async () => {
    const uri = 'https://pulchra.mors/join/Ab_9-';
    TestBed.overrideProvider(PROTOTYPE_CLIENT, {useValue: {previewCommunityInvite: async () => { throw new Error('Offline'); }}});
    const receive = vi.fn();
    const inbox = TestBed.inject(DeepLinkInbox);
    await inbox.initialize(receive);
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, message: uri, renderLinks: true});
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('community-card')).toBeNull();
    const link = root.querySelector('community-invite-card a') as HTMLAnchorElement;
    await vi.waitFor(() => expect(link.querySelector('h3')?.textContent).toBe('Invite Unavailable'));
    expect(link.getAttribute('aria-label')).toBe('Invite Unavailable');
    expect(link.href).toBe(uri);
    expect(link.querySelector('ng-icon')?.getAttribute('name')).toBe('lucideUnlink');
    expect(link.textContent).not.toContain(uri);
    link.click();
    expect(receive).toHaveBeenCalledExactlyOnceWith(uri);
    inbox.dispose();
  });

  it('mutes an outgoing message only until the server accepts it', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, isOwnMessage: true, state: 'pending'});
    await fixture.whenStable();
    const text = () => fixture.nativeElement.querySelector('.message-body') as HTMLElement;
    expect(text().classList.contains('awaiting-replication')).toBe(true);
    expect(text().title).toContain('server');
    fixture.componentRef.setInput('message', {...message, isOwnMessage: true, state: 'ready'});
    await fixture.whenStable();
    expect(text().classList.contains('awaiting-replication')).toBe(false);
    expect(text().hasAttribute('title')).toBe(false);
    fixture.componentRef.setInput('message', {...message, isOwnMessage: false, state: 'ready'});
    await fixture.whenStable();
    expect(text().classList.contains('awaiting-replication')).toBe(false);
  });

  it('shows who used the command above the bot reply, even with the same bot above', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, commandInvocation: {userID: 'profile_invoker', name: 'tag'}});
    fixture.componentRef.setInput('sameUserAbove', true);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const attribution = root.querySelector('bot-command-attribution');
    expect(attribution?.textContent).toContain('Alice');
    expect(attribution?.textContent).toContain('used');
    expect(attribution?.textContent).toContain('/tag');
    expect(root.querySelector('.content-top-row')).not.toBeNull();
    expect(attribution!.compareDocumentPosition(root.querySelector('.message-text')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    expect(root.querySelector('bot-command-attribution')).toBeNull();
  });
  const message: BoardMessage = {
    messageID: 'post_test',
    channelID: 'channel_general',
    userID: 'profile_alice',
    message: 'Hello',
    state: 'ready',
    validationState: 'committed',
  };
  const user = signal<BoardUser>({
    userID: message.userID,
    displayName: 'Alice',
    username: 'alice',
    status: 'online',
    profilePicture: {backgroundColor: '#123456'},
  });
  const messages = signal<readonly BoardMessage[]>([]);

  beforeEach(() => {
    messages.set([]);
    user.update((value) => ({...value, status: 'online'}));
    TestBed.configureTestingModule({
      imports: [DiscordMessageFormat],
      providers: [
        {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
        {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
        provideRouter([]),
        {provide: AccountUserService, useValue: {myUser: () => null, getUserByID: () => undefined}},
        {provide: ChannelService, useValue: {getChannelByID: () => undefined, cacheInvalidated: new Subject()}},
        {provide: RoleCatalogService, useValue: {getRole: () => undefined}},
        {provide: MessageBoardService, useValue: {messages, userByID: () => user(), currentUser: () => null}},
      ],
    });
  });

  it('renders the PM reply preview and keeps the reply author visible after the same author', async () => {
    messages.set([{...message, message: 'Can **Alice** join?'}]);
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, messageID: 'post_reply', parentMessageID: message.messageID, message: 'Yes'});
    fixture.componentRef.setInput('sameUserAbove', true);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const preview = root.querySelector('.reply-row');
    expect(preview).not.toBeNull();
    expect(preview?.querySelector('.reply-user-display')?.textContent).toContain('Alice');
    expect(preview?.querySelector('strong')?.textContent).toBe('Alice');
    expect(preview?.querySelector('.connector')).not.toBeNull();
    expect(preview?.querySelector('.status-indicator')).toBeNull();
    expect(root.querySelector('.content-top-row')).not.toBeNull();
    expect(root.querySelector('.user-pfp user-display')).not.toBeNull();
    expect(root.textContent).not.toContain('View original message');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    const selected = vi.fn();
    fixture.componentInstance.messageSelected.subscribe(selected);
    root.querySelector<HTMLButtonElement>('.reply-jump')!.click();
    expect(selected).toHaveBeenCalledWith(message.messageID);
    messages.set([{...message, message: 'Updated parent'}]);
    await fixture.whenStable();
    expect(preview?.textContent).toContain('Updated parent');
    fixture.componentRef.setInput('message', {...message, messageID: 'post_plain'});
    await fixture.whenStable();
    expect(root.querySelector('.reply-row')).toBeNull();
    expect(root.querySelector('.content-top-row')).toBeNull();
  });

  it('keeps missing parents navigable without borrowing another channel and shows attachment-only parents', async () => {
    messages.set([{...message, channelID: 'other_channel', message: 'Private parent'}]);
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, messageID: 'post_reply', parentMessageID: message.messageID});
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.reply-row')?.textContent).toContain('Original message unavailable');
    expect(root.textContent).not.toContain('Private parent');
    const selected = vi.fn();
    fixture.componentInstance.messageSelected.subscribe(selected);
    root.querySelector<HTMLButtonElement>('.reply-jump')!.click();
    expect(selected).toHaveBeenCalledWith(message.messageID);
    messages.set([{...message, message: '', attachmentIDs: ['attachment_image']}]);
    await fixture.whenStable();
    expect(root.querySelector('.reply-message-text')?.textContent).toBe('[1 attachment]');
    messages.set([{...message, message: '', attachmentIDs: ['a', 'b', 'c', 'd', 'e']}]);
    await fixture.whenStable();
    expect(root.querySelector('.reply-message-text')?.textContent).toBe('[5 attachments]');
    expect(root.querySelector('.reply-jump')?.getAttribute('aria-description')).toContain('[5 attachments]');
    messages.set([]);
    await fixture.whenStable();
    expect(root.querySelector('.reply-user-display')).toBeNull();
    expect(root.querySelector('.reply-row')?.textContent).toContain('Original message unavailable');
  });

  it('shows private cards without fallback text, while keeping text-only replies and public captions', async () => {
    TestBed.configureTestingModule({providers: [{provide: BotCommandsService, useValue: {}}]});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    const embed: NonNullable<BoardMessage['embed']> = {
      tag: 'div', text: '', styles: {}, command: null, arguments: {}, children: [{
        tag: 'text', text: 'Welcome & goodbye settings', styles: {}, command: null, arguments: {}, children: [],
      }],
    };
    const reply: BoardMessage = {...message, ephemeral: true, embed,
      message: 'Welcome & goodbye notifications are off.'};
    fixture.componentRef.setInput('message', reply);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.message-text')).toBeNull();
    const card = root.querySelector('bot-embed')!.shadowRoot!;
    expect(card.textContent).toContain('Welcome & goodbye settings');
    expect(card.textContent).not.toContain('Command recipient:');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    fixture.componentRef.setInput('message', {...reply, embed: undefined});
    await fixture.whenStable();
    expect(root.querySelector('.message-text')?.textContent).toContain(reply.message);
    fixture.componentRef.setInput('message', {...reply, ephemeral: false});
    await fixture.whenStable();
    expect(root.querySelector('.message-text')?.textContent).toContain(reply.message);
    fixture.componentRef.setInput('message', {...reply, embed: undefined, state: 'pending', localCommandState: 'pending', message: 'Thinking?'});
    await fixture.whenStable();
    expect(root.querySelector('.bot-command-status')?.textContent).toContain('Thinking?');
  });

  it('identifies an automated author next to its name without duplicating the icon on its avatar', async () => {
    TestBed.overrideProvider(CommunityProfileService, {useValue: {retain: () => () => {}, accountID: () => undefined, isBot: (id: string) => id === 'alice'}});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.bot-indicator')).toHaveLength(1);
    expect(root.querySelector('.display-name .bot-indicator')?.getAttribute('aria-label')).toBe('Bot (automated system)');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
  });

  it('renders text formatted and sent through the composer instead of displaying its delimiters', async () => {
    const sendMessage = vi.fn().mockResolvedValue(true);
    TestBed.overrideProvider(MessageBoardService, {useValue: {
      userByID: () => user(), currentUser: () => null,
      canSendMessages: () => true, canRenderLinks: () => true, canShareMedia: () => true,
      users: () => [], boardChannels: () => [], supportsRichMessages: () => true,
      channelLoadState: () => 'ready', connected: () => true,
      sendMessage, updateTyping: vi.fn(),
      prototype: {profile: () => null},
      ui: {unlocked: () => true, unlockReceipt: () => null},
      messages: () => [],
    }});
    TestBed.configureTestingModule({providers: [
        {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
        {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
      {provide: TRUSTED_OPAQUE_HANDLE_PICKER, useValue: {pickAttachment: () => Promise.resolve({kind: 'cancelled'})}},
    ]});
    const composer = TestBed.createComponent(SendMessage);
    composer.componentRef.setInput('channelID', message.channelID);
    await composer.whenStable();
    composer.componentInstance.messageText.set('Hello world');
    (composer.debugElement.query(By.directive(MessageComposer)).componentInstance as MessageComposer).onMessageEditorSelectionChange({value: 'Hello world', selectionStart: 6, selectionEnd: 11});
    await composer.whenStable();
    (composer.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button[aria-label="Bold"]')!.click();
    await composer.whenStable();
    let sentText = '';
    composer.componentInstance.messageSubmit.subscribe(value => sentText = value);
    (composer.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button[aria-label="Send message"]')!.click();
    await composer.whenStable();
    expect(sendMessage).toHaveBeenCalledWith('Hello **world**', null, [], [], false);
    expect(sentText).toBe('Hello **world**');
    const display = TestBed.createComponent(DiscordMessageFormat);
    display.componentRef.setInput('message', {...message, message: sentText});
    await display.whenStable();
    const text = (display.nativeElement as HTMLElement).querySelector('.message-text')!;
    expect(text.textContent).toBe('Hello world');
    expect(text.querySelector('strong')?.textContent).toBe('world');
  });

  it('uses PM headings, nested emphasis, colors, effects and interactive spoilers, and safely rerenders edits', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, message:
      '# Heading\n**Bold *italic* text** ~strike~ ||secret|| [fg:#E5484D]red[/fg] [bg:#F5E642]highlight[/bg] [wave]wave[/wave] [shake]shake[/shake] [explode]explode[/explode] [bloom]bloom[/bloom]',
    });
    await fixture.whenStable();
    const text = (fixture.nativeElement as HTMLElement).querySelector('.message-text')!;
    expect(text.querySelector('h1')?.textContent).toBe('Heading');
    expect(text.querySelector('strong em')?.textContent).toBe('italic');
    expect(text.querySelector('del')?.textContent).toBe('strike');
    expect(text.querySelector('[style*="color"]')?.textContent).toBe('red');
    expect(text.querySelector('[style*="background-color"]')?.textContent).toBe('highlight');
    for (const effect of ['wave', 'shake', 'explode', 'bloom']) {
      expect(text.querySelector(`.markdown-effect-${effect}`)).not.toBeNull();
    }
    const spoiler = text.querySelector<HTMLButtonElement>('button.markdown-spoiler')!;
    expect(spoiler.getAttribute('aria-expanded')).toBe('false');
    spoiler.click();
    expect(spoiler.getAttribute('aria-expanded')).toBe('true');
    fixture.componentRef.setInput('message', {...message, message: '**Edited** <img src=x onerror="alert(1)"> <script>alert(1)</script>'});
    await fixture.whenStable();
    expect(text.querySelector('strong')?.textContent).toBe('Edited');
    expect(text.querySelector('img, script, [onerror]')).toBeNull();
    expect(text.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(text.querySelector('button.markdown-spoiler')).toBeNull();
  });

  it('shows the message author presence and updates it reactively', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', message);

    await fixture.whenStable();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.user-pfp .status-indicator')?.getAttribute('data-status')).toBe(
      'online',
    );

    user.update((value) => ({...value, status: 'away'}));
    await fixture.whenStable();

    expect(root.querySelector('.user-pfp .status-indicator')?.getAttribute('data-status')).toBe(
      'away',
    );
  });

  it('shows local post times beside authors and in the gutter for grouped messages', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    const today = new Date();
    today.setHours(13, 24, 0, 0);
    fixture.componentRef.setInput('message', {...message, createdAtMs: today.getTime()});
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.message-timestamp [aria-hidden]')?.textContent?.trim()).toBe(today.toLocaleTimeString(undefined, {timeStyle: 'short'}));
    expect(root.querySelector('time')?.getAttribute('datetime')).toBe(today.toISOString());

    const older = new Date(2020, 0, 2, 9, 5);
    fixture.componentRef.setInput('message', {...message, createdAtMs: older.getTime(), isEdited: true});
    await fixture.whenStable();
    expect(root.querySelector('.message-timestamp [aria-hidden]')?.textContent?.trim()).toBe(older.toLocaleString(undefined, {dateStyle: 'short', timeStyle: 'short'}));
    fixture.componentRef.setInput('sameUserAbove', true);
    await fixture.whenStable();
    expect(root.querySelector('.message-timestamp')).toBeNull();
    expect(root.querySelector('.user-pfp time [aria-hidden]')?.textContent?.trim()).toBe(older.toLocaleTimeString(undefined, {timeStyle: 'short'}));
    expect(root.querySelector('time .sr-only')?.textContent).toContain('2020');
  });

  it('does not invent a post time when the source timestamp is absent or invalid', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    for (const createdAtMs of [undefined, NaN, -1, Infinity, Number.MAX_SAFE_INTEGER]) {
      fixture.componentRef.setInput('message', {...message, createdAtMs});
      await fixture.whenStable();
      expect((fixture.nativeElement as HTMLElement).querySelector('time')).toBeNull();
    }
  });

  it('shows the original author and only links to source channels the viewer can read', async () => {
    const source = {userID: `profile05_${'a'.repeat(64)}`, channelID: `channel05_${'b'.repeat(64)}`,
      messageID: `post05_${'c'.repeat(64)}`, displayName: 'Original Alice', createdAtMs: 1788964200123};
    const channels = signal([{channelID: source.channelID, name: 'Original board', permissions: 1}]);
    TestBed.overrideProvider(MessageBoardService, {useValue: {userByID: (id: string) => id === source.userID ? null : user(),
      currentUser: () => null, boardChannels: channels, ensureChannelCatalog: vi.fn().mockResolvedValue(undefined)}});
    const fixture = TestBed.createComponent(DiscordMessageFormat);
    fixture.componentRef.setInput('message', {...message, isForwarded: true, forwardSource: source});
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const card = root.querySelector('.forwarded-message-card')!;
    expect(card.textContent).toContain('Original Alice');
    expect(card.querySelector('time')).not.toBeNull();
    expect(card.querySelector('.message-text')?.textContent).toBe('Hello');
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    card.querySelector<HTMLButtonElement>('.forwarded-source-link')!.click();
    expect(navigate).toHaveBeenCalledWith(['/message-boards'], expect.objectContaining({queryParams: {
      selectedChannelID: source.channelID, selectedMessageID: source.messageID, channelTab: 'messages',
    }}));
    channels.update(rows => rows.map(row => ({...row, permissions: 0})));
    await fixture.whenStable();
    expect(card.querySelector('.forwarded-source-link')).toBeNull();
    expect(card.textContent).not.toContain('Original board');
    expect(card.textContent).toContain('Private channel');
    fixture.debugElement.query(By.directive(CommunityForwardAttribution)).componentInstance.openSource();
    expect(navigate).toHaveBeenCalledTimes(1);
  });
});
