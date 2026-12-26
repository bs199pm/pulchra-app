import {MessageLifetimeActions} from './message-lifetime-actions';
import {mediaDuration} from '@core/utils/gallery-duration';
import {MAX_MESSAGE_ATTACHMENT_COUNT} from '@core/constants/message.constants';
import {reportError} from '@core/services/report-error';
import {BOT_COMMAND_CATALOG_CHANGES} from '@core/services/bot-command-catalog-changes';
import {afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, Injector, input, OnDestroy, output, signal, untracked, viewChild} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {channelMentionPalette, isCommunityRoleID, mentionQueryAt, type MentionQuery} from '../../utils/message-mentions';
import type {MessageTextEditorSelectionEvent} from '../message-text-editor/message-text-editor.component';
import {AppNotificationService} from '@core/services/app-notification.service';
import type {AttachmentId, PostId} from '@core/interfaces/app-api-0.5';
import type {BoardMessage} from '@core/interfaces/message-board';
import {attachmentUpload, type AttachmentUpload, TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
import {AttachmentImportError, MessageBoardService} from '@core/services/message-board.service';
import {MessageComposer} from '../message-composer/message-composer.component';
import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {roleIconUrl} from '@core/interfaces/role-icon';
import {MediaDisplay} from '../media-display/media-display.component';
import {UserDisplay} from '../user-display/user-display.component';
import {GoogleIcon} from '../google-icon/google-icon.component';
import {BotCommandsService, isEntityOption, type BotCommand, type BotCommandArguments, type BotCommandSubmission} from '@core/services/bot-commands.service';
import {CommandChoicePicker} from './command-choice-picker.component';
import {BotCommandTimelineService} from '@core/services/bot-command-timeline.service';
import {BoardMessageDraft, MessageDraftsService} from '@core/services/message-drafts.service';
import {botCommandQuery} from '@core/interfaces/bot-command-path';
import {UserService as AccountUserService, type UserID} from '@core/services/user.service';

/** Connects the shared composer to the community message-board transport. */
@Component({
  selector: 'send-message',
  imports: [MessageLifetimeActions, MessageComposer, MediaDisplay, UserDisplay, GoogleIcon, HlmButtonImports, HlmInputGroupImports, HlmTooltipImports, HlmSelectImports, CommandChoicePicker],
  templateUrl: './send-message.component.html',
  styles: [':host {display: block; width: 100%; min-width: 0;}'],
  styleUrl: './send-message.component.scss',
  host: {
    '(document:focusin)': 'updateCommandFocus($event.target)',
    '(document:focusout)': 'updateCommandFocus($event.relatedTarget)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SendMessage implements OnDestroy {
  readonly recording = computed(() => this.composer()?.recorder.recording() ?? 'idle');
  readonly canRecord = computed(() => !this.editing() && !this.disabled() && !this.selectedCommand()
    && !this.viewOnce() && !this.sending() && !this.attachmentLimitReached() && this.boards.ui.unlocked()
    && this.boards.canSendMessages() && this.boards.canShareMedia(this.channelID()));

  addRecording(file: File): void {
    this.queueAttachments(this.channelID(), this.draft(), [attachmentUpload(file)]);
  }

  pasteImages(event: ClipboardEvent): void {
    const data = event.clipboardData;
    if (!data || this.disabled() || this.editing() || this.sending() || this.selectedCommand()
        || !this.boards.ui.unlocked() || !this.boards.canSendMessages() || !this.boards.canShareMedia(this.channelID())) return;
    let images = Array.from(data.files).filter(file => file.type.startsWith('image/'));
    if (!images.length) {
      images = Array.from(data.items).filter(item => item.kind === 'file')
        .map(item => item.getAsFile()).filter((file): file is File => !!file && file.type.startsWith('image/'));
    }
    if (!images.length) return;
    event.preventDefault();
    this.queueAttachments(this.channelID(), this.draft(), images.map(attachmentUpload));
  }

  private readonly appNotifications = inject(AppNotificationService);
  private readonly catalogChanges = inject(BOT_COMMAND_CATALOG_CHANGES);
  private catalogRead?: AbortController;
  private readonly botCommands = inject(BotCommandsService);
  readonly commands = signal<readonly BotCommand[]>([]);
  readonly commandsLoading = signal(false);
  readonly commandsError = signal('');
  private readonly drafts = inject(MessageDraftsService);
  private readonly editDraft = new BoardMessageDraft();
  private readonly draft = computed(() => this.editing() ? this.editDraft : this.drafts.forBoard(this.channelID()));
  get expiresInSeconds() { return this.draft().expiresInSeconds; }
  get viewOnce() { return this.draft().viewOnce; }
  get selectedCommand() { return this.draft().command; }
  get focusedCommandOption() { return this.draft().focusedCommandOption; }
  readonly activeCommandOption = computed(() => this.selectedCommand()?.options.find(option => option.name === this.focusedCommandOption()) ?? null);
  get commandValues() { return this.draft().commandValues; }
  readonly commandTextLimit = 2000;
  readonly commandOptionDescription = (description: string) => description.replace(/\s*\(up to 2,?000 UTF-8 bytes\)/giu, '');
  readonly commandTextInfo = computed(() => {
    const option = this.activeCommandOption();
    if (option?.kind !== 'string' || option.choices) return null;
    const text = this.commandValues()[option.name] ?? '';
    return {characters: Array.from(text).length, tooLong: new TextEncoder().encode(text).length > this.commandTextLimit};
  });
  readonly booleanCommandLabel = (value: string) => value === 'true' ? 'Yes' : value === 'false' ? 'No' : 'Choose…';
  readonly isEntityOption = isEntityOption;
  readonly commandIndex = signal(0);
  readonly commandSort = signal<'alphabetical' | 'recent' | 'used'>('alphabetical');
  readonly commandSortOptions = [
    {value: 'alphabetical', label: 'Alphabetically'}, {value: 'recent', label: 'Most recent'}, {value: 'used', label: 'Most used'},
  ] as const;
  readonly commandListID = `bot-command-options-${crypto.randomUUID()}`;
  readonly commandQuery = computed(() => !this.editing() && !this.selectedCommand() ? botCommandQuery(this.messageText()) : null);
  readonly commandOptions = computed(() => {
    const mode = this.commandSort();
    const descending = (a = 0n, b = 0n) => a === b ? 0 : a > b ? -1 : 1;
    return this.commands().filter(c => c.name.includes(this.commandQuery() ?? '')).sort((a, b) =>
      (mode === 'used' ? descending(a.uses, b.uses) : 0)
      || (mode !== 'alphabetical' ? descending(a.lastUsed, b.lastUsed) : 0)
      || a.name.localeCompare(b.name) || a.bot.localeCompare(b.bot));
  });
  private readonly timeline = inject(BotCommandTimelineService);
  readonly commandStatus = computed(() => this.timeline.status(this.channelID()));
  timelineMessages(channelID = this.channelID()): readonly BoardMessage[] { return this.timeline.timeline(channelID); }
  timelineKey(message: BoardMessage): string { return this.timeline.key(message); }
  private get pendingCommand(): BotCommandSubmission | null { return this.draft().pendingCommand; }
  private set pendingCommand(value: BotCommandSubmission | null) { this.draft().pendingCommand = value; }
  readonly commandArguments = computed<BotCommandArguments | null>(() => {
    const selected = this.selectedCommand();
    if (!selected) return null;
    const values = this.commandValues();
    const result: BotCommandArguments = {};
    for (const option of selected.options) {
      const value = values[option.name] ?? '';
      if (!value.trim()) {if (option.required) return null; continue;}
      if (option.choices) {
        const choice = option.choices.find(choice => String(choice.value) === value);
        if (!choice) return null;
        result[option.name] = choice.value;
      } else if (isEntityOption(option)) {
        const pattern = option.kind === 'user' ? /^pid_[a-z2-7]{51}[aq]$/ : option.kind === 'role' ? /^role_[a-z2-7]{51}[aq]$/
          : option.kind === 'category' ? /^cg_[a-f0-9]{32}$/ : /^scope_[a-z2-7]{51}[aq]$/;
        if (!pattern.test(value)) return null;
        result[option.name] = value;
      } else if (option.kind === 'integer') {
        if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value))) return null;
        result[option.name] = Number(value);
      } else if (option.kind === 'boolean') {
        if (value !== 'true' && value !== 'false') return null;
        result[option.name] = value === 'true';
      } else {
        if (new TextEncoder().encode(value).length > this.commandTextLimit) return null;
        result[option.name] = value;
      }
    }
    return result;
  });
  readonly channelID = input.required<string>();
  readonly editing = input(false);
  readonly initialText = input('');
  readonly disabled = input(false);
  readonly messageTextChange = output<string>();
  readonly editCancelled = output<void>();
  readonly replyTo = input<BoardMessage | null>(null);
  readonly replyCancelled = output<void>();
  readonly messageSubmit = output<string>();
  readonly boards = inject(MessageBoardService);
  private readonly accountProfiles = inject(AccountUserService);
  private readonly composer = viewChild(MessageComposer);
  private readonly roleCatalog = inject(CommunityRoleCatalogService);
  private readonly communityComposer = computed(() => this.channelID().startsWith('scope_') &&
    this.boards.boardChannels().some(channel => channel.channelID === this.channelID() && !channel.internal));
  readonly mentionRoles = computed(() => this.communityComposer()
    ? this.roleCatalog.roles()
        .filter(role => isCommunityRoleID(role.id))
        .map(role => ({role: role.id, displayName: role.name, color: role.color, iconUrl: roleIconUrl(role.icon_image)})) : []);
  readonly mentionUsers = computed(() => {
    if (!this.communityComposer()) return [];
    const current = this.boards.currentUser();
    return this.boards.communityUsers().map(user => {
      const self = user.userID === current?.userID;
      const profile = self ? this.accountProfiles.myUser()
        : this.accountProfiles.getUserByID(user.userID as UserID);
      const username = [profile?.username, self ? current?.username : undefined, user.username]
        .find(name => name && name !== user.userID) ?? '';
      return {...user, username, displayName: profile?.displayName || user.displayName || username};
    });
  });
  readonly mentionChannels = computed(() => this.communityComposer()
    ? this.boards.boardChannels().filter(channel => !channel.internal && ((channel.permissions ?? 1) & 1) !== 0) : []);
  readonly mentionQuery = signal<MentionQuery | null>(null);
  readonly mentionIndex = signal(0);
  private mentionSelectionKey = '';
  private dismissedMentionKey = '';
  readonly mentionListID = `mention-options-${crypto.randomUUID()}`;
  readonly mentionOptions = computed(() => {
    const query = this.mentionQuery();
    if (!query) return [];
    const options = query.kind === '@'
      ? [...this.mentionUsers().map(user => ({id: user.userID, label: user.displayName || user.username || 'Unknown user',
          username: user.username ?? '', kind: '@' as const})),
        ...this.mentionRoles().map(role => ({id: role.role, label: role.displayName,
          username: '', kind: '@&' as const, iconUrl: role.iconUrl, palette: channelMentionPalette(role.color)}))]
      : this.mentionChannels().map(channel => ({id: channel.channelID, label: channel.name, username: '', kind: '#' as const,
          iconID: channel.stillMediaID ?? channel.mediaID, palette: channelMentionPalette(channel.mentionColor)}));
    const search = query.query.toLocaleLowerCase();
    const matches = options.filter(option => option.label.toLocaleLowerCase().includes(search) || option.username.toLocaleLowerCase().includes(search))
      .sort((a, b) => Number(b.label.toLocaleLowerCase().startsWith(search)) - Number(a.label.toLocaleLowerCase().startsWith(search))
        || a.label.localeCompare(b.label));
    // Limit each section independently so users cannot crowd out all roles.
    return ['@', '@&', '#'].flatMap(kind => matches.filter(option => option.kind === kind).slice(0, 8));
  });
  readonly mentionGroups = computed(() => {
    const options = this.mentionOptions().map((option, index) => ({option, index}));
    return [{kind: '@', label: 'Users'}, {kind: '@&', label: 'Roles'}, {kind: '#', label: 'Channels'}]
      .map(group => ({...group, options: options.filter(entry => entry.option.kind === group.kind)}))
      .filter(group => group.options.length > 0);
  });
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly picker = inject(TRUSTED_OPAQUE_HANDLE_PICKER);
  private typingChannel: string | null = null;
  private typingStartTimer: number | null = null;
  private refreshOpenCommands?: (force?: boolean) => void;
  private lastTypingPublish = 0;
  private typingIdleTimer: number | null = null;

  get messageText() { return this.draft().text; }
  get silentMentions() { return this.draft().silentMentions; }
  get pickingAttachments() { return this.draft().pickingAttachments; }
  get importingAttachment() { return this.draft().importingAttachment; }
  get sending() { return this.draft().sending; }
  readonly composerAttachments = computed(() => [...this.attachments(), ...this.draft().pendingAttachments().map(item => ({id: item.id, displayName: item.displayName, mediaType: 'application/octet-stream', spoilered: item.spoilered, processing: true, uploadProgress: item.uploadProgress, uploadStatus: item.uploadStatus}))]);
  readonly attachmentLimitReached = computed(() => this.composerAttachments().length >= MAX_MESSAGE_ATTACHMENT_COUNT);
  get attachments() { return this.draft().attachments; }
  readonly attachmentIDs = computed(() => this.attachments().map((attachment) => attachment.id as AttachmentId));
  private readonly removingAttachments = signal<ReadonlySet<string>>(new Set());
  readonly canSend = computed(
    () =>
      this.recording() === 'idle' && this.boards.ui.unlocked() && !this.importingAttachment() && !this.sending() && !this.removingAttachments().size &&
      this.boards.canSendMessages() && (!this.viewOnce() || this.attachments().length > 0) &&
      (this.attachments().length === 0 || this.boards.canShareMedia(this.channelID())) &&
      (!this.selectedCommand() || (this.commandArguments() !== null && this.attachments().length === 0 && !this.replyTo())) &&
      (this.messageText().trim().length > 0 || this.attachments().length > 0) &&
      this.messageText().length <= 4096,
  );

  constructor() {
    effect(onCleanup => {
      const channelID = this.channelID(), draft = this.draft();
      onCleanup(() => {
        // Changing boards keeps its draft; locking or changing accounts hides it.
        if (this.drafts.forBoard(channelID) !== draft) {
          for (const pending of draft.pendingAttachments()) pending.controller.abort();
        }
      });
    });
    effect(onCleanup => {
      const channel = this.channelID();
      this.commands.set([]);
      this.commandsError.set('');
      this.commandsLoading.set(false);
      // Read on entering the composer and reopening commands. Typing filters
      // the current snapshot; no peer catalog subscription is retained.
      if (this.editing() || !/^scope_[a-z2-7]{51}[aq]$/.test(channel) || this.boards.ui.changingCommunity?.()
          || !this.boards.ui.unlocked()) return;
      let current = true, loading = false, queued = false, catalogDirty = true;
      const refresh = async (catalogChanged = true) => {
        if (!current || this.boards.ui.changingCommunity?.()) return;
        catalogDirty ||= catalogChanged;
        if (loading) {queued = true; return;}
        queued = false;
        loading = true; this.commandsLoading.set(true);
        const controller = new AbortController();
        this.catalogRead = controller;
        let catalogReady = false;
        try {
          if (!catalogDirty) {
            if (untracked(() => this.commandSort()) !== 'alphabetical') {
              const commands = await this.botCommands.withUsage(channel, untracked(() => this.commands()));
              if (current && !controller.signal.aborted) this.commands.set(commands);
            }
            return;
          }
          catalogDirty=false;
          const result = await this.botCommands.catalog(channel, (commands, complete) => {
            catalogReady = complete;
            if (current) {this.commands.set(commands); this.commandsError.set(''); this.commandsLoading.set(false);}
          }, untracked(() => this.commandSort() !== 'alphabetical'), controller.signal);
          if (current) {this.commands.set(result.commands); this.commandsError.set(result.canUse ? '' : 'You cannot use bot commands in this channel.');}
        } catch (caughtError) {
          if (controller.signal.aborted) return;
          reportError(caughtError,'send-message.component.ts:202');
          if (current && !catalogReady) {this.commands.set([]); this.commandsError.set('Bot commands could not be loaded.');}
        } finally {
          if (this.catalogRead === controller) this.catalogRead = undefined;
          loading = false;
          if (current) {
            this.commandsLoading.set(false);
            if (queued) void refresh(false);
          }
        }
      };
      this.refreshOpenCommands = () => {void refresh(true);};
      const subscription = new AbortController();
      this.commandsLoading.set(true);
      void this.catalogChanges(channel, subscription.signal, () => {if (current) void refresh();}, () => {
        if (!current) return;
        this.catalogRead?.abort();
        queued=false;
        this.commands.set([]);
        this.commandsLoading.set(false);
        this.commandsError.set('Bot commands could not be loaded.');
      });
      onCleanup(() => {current = false; subscription.abort(); this.catalogRead?.abort(); this.refreshOpenCommands = undefined;});
    });
    effect(() => { this.channelID(); this.mentionQuery.set(null); });
    effect(() => {
      if (this.editing()) this.messageText.set(this.initialText());
    });
  }

  dismissEphemeralReply(id: string): void {
    void this.timeline.dismiss(id);
  }

  sortCommands(mode: 'alphabetical' | 'recent' | 'used'): void {
    this.commandSort.set(mode);
    this.refreshOpenCommands?.(true);
    this.commandIndex.set(0);
    this.host.nativeElement.querySelector('.command-suggestions [role="listbox"]')?.scrollTo?.({top: 0});
  }

  updateMentionQuery(event: MessageTextEditorSelectionEvent): void {
    this.mentionSelectionKey = JSON.stringify([event.value, event.selectionStart, event.selectionEnd]);
    const query = this.mentionSelectionKey !== this.dismissedMentionKey && event.selectionStart === event.selectionEnd
      ? mentionQueryAt(event.value, event.selectionStart) : null;
    const previous = this.mentionQuery();
    this.mentionQuery.set(query);
    if (previous?.query !== query?.query || previous?.kind !== query?.kind) this.mentionIndex.set(0);
    if (query?.completed && query.query) {
      const exact = this.mentionOptions().filter(option => [option.label, option.username]
        .some(name => name.toLocaleLowerCase() === query.query.toLocaleLowerCase()));
      if (exact.length === 1) this.selectMention(exact[0].id);
    }
  }

  selectMention(id: string): void {
    const query = this.mentionQuery();
    const option = this.mentionOptions().find(option => option.id === id);
    if (!query || !option || this.disabled()) return;
    const suffix = this.messageText().slice(query.end);
    const replacement = `<${option.kind}${option.id}>${/^\s|^[.,!?;:)\]}]/u.test(suffix) ? '' : ' '}`;
    this.mentionQuery.set(null);
    this.composer()?.replaceRange(query.start, query.end, replacement);
  }

  mentionKeydown(event: KeyboardEvent): void {
    if (this.commandQuery() !== null && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const options = this.commandOptions();
      if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault();
        const index = (this.commandIndex() + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
        this.commandIndex.set(index);
        document.getElementById(`${this.commandListID}-${index}`)?.scrollIntoView?.({block: 'nearest'});
        return;
      }
      if (options.length && (event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
        event.preventDefault(); this.selectCommand(options[Math.min(this.commandIndex(), options.length - 1)]); return;
      }
    }
    if (!this.mentionQuery() || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') { event.preventDefault(); this.dismissedMentionKey = this.mentionSelectionKey; this.mentionQuery.set(null); return; }
    const options = this.mentionOptions();
    if (!options.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const index = (this.mentionIndex() + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      this.mentionIndex.set(index);
      document.getElementById(`${this.mentionListID}-${index}`)?.scrollIntoView?.({block: 'nearest'});
    } else if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
      event.preventDefault(); this.selectMention(options[Math.min(this.mentionIndex(), options.length - 1)].id);
    }
  }

  async submitMessage(message = this.messageText()): Promise<void> {
    console.log("[TRACE] send-message.component - submitMessage()");
    if (this.disabled()) return;
    if (this.editing()) {
      this.messageSubmit.emit(message);
      return;
    }
    if (!this.canSend()) return;
    if (this.selectedCommand()) {await this.submitCommand(); return;}
    const draft = this.draft(), attachments = this.attachments(), reply = this.replyTo(), silent = this.silentMentions();
    draft.replyTo.set(reply);
    const spoilers = attachments.filter(attachment => attachment.spoilered).map(attachment => attachment.id as AttachmentId);
    const preview = !draft.expiresInSeconds() && !draft.viewOnce() && this.boards.canRenderLinks(this.channelID()) ? this.composer()?.previewDraft() : null;
    // Hand the immutable payload to the timeline before clearing the editor.
    const lifetime: [number[]?, number?] = draft.viewOnce() || draft.expiresInSeconds()
      ? [draft.viewOnce() ? attachments.map(item => item.galleryDurationMs!) : undefined, draft.expiresInSeconds()]
      : [];
    const sending = this.boards.sendMessage(message, (reply?.messageID as PostId | undefined) ?? null,
      attachments.map(attachment => attachment.id as AttachmentId), spoilers, silent,
      preview?{...preview.preview,image_attachment_index:null}:undefined,preview?.image, ...lifetime);
    draft.expiresInSeconds.set(undefined);
    draft.viewOnce.set(false);
    draft.clear();
    this.stopTyping();
    this.replyCancelled.emit();
    this.messageSubmit.emit(message);
    await sending;
  }

  updateMessageText(value: string): void {
    const commandsWereOpen = this.commandQuery() !== null;
    if (this.selectedCommand() && value !== `/${this.selectedCommand()!.name}`) this.cancelCommand();
    this.commandIndex.set(0);
    this.messageText.set(value);
    if (!commandsWereOpen && this.commandQuery() !== null) this.refreshOpenCommands?.();
    this.messageTextChange.emit(value);
    if (this.editing()) return;
    if (value.trim().length === 0) {
      this.stopTyping();
      return;
    }
    const channel = this.channelID();
    if (this.typingChannel !== channel) this.stopTyping();
    this.typingChannel = channel;
    if (this.lastTypingPublish === 0 && this.typingStartTimer === null) {
      // A paste followed by Send needs no transient start/stop announcements.
      this.typingStartTimer = window.setTimeout(() => {
        this.typingStartTimer = null;
        if (this.channelID() !== channel || this.disabled() || !this.messageText().trim()) return;
        this.lastTypingPublish = Date.now();
        this.boards.updateTyping(channel, true);
      }, 300);
    } else if (this.lastTypingPublish > 0 && Date.now() - this.lastTypingPublish >= 2_000) {
      this.boards.updateTyping(channel, true);
      this.lastTypingPublish = Date.now();
    }
    if (this.typingIdleTimer !== null) window.clearTimeout(this.typingIdleTimer);
    this.typingIdleTimer = window.setTimeout(() => this.stopTyping(), 3_000);
  }

  selectCommand(command: BotCommand): void {
    if (this.disabled() || this.editing()) return;
    this.catalogRead?.abort();
    this.selectedCommand.set(command); this.commandValues.set({}); this.pendingCommand = null;
    this.messageText.set(`/${command.name}`); this.mentionQuery.set(null); this.stopTyping();
    this.focusedCommandOption.set(null);
    this.focusCommandEditor();
  }

  cancelCommand(): void {
    this.selectedCommand.set(null); this.commandValues.set({}); this.pendingCommand = null;
    this.focusedCommandOption.set(null);
    this.focusCommandEditor();
  }

  private focusCommandEditor(): void {
    afterNextRender(() => {
      const root = this.host.nativeElement;
      const editor = this.selectedCommand()
        ? root.querySelector<HTMLElement>('.command-input input, .command-input [role="combobox"]') ?? root.querySelector<HTMLElement>('[aria-label="Send message"]')
        : root.querySelector<HTMLElement>('message-text-editor [role="textbox"]');
      editor?.focus();
    }, {injector: this.injector});
  }

  updateCommandFocus(target: EventTarget | null): void {
    const command = this.selectedCommand();
    if (!command) return;
    const ownerDocument = this.host.nativeElement.ownerDocument;
    const option = target instanceof Node ? command.options.find(option => {
      const id = this.commandListID + '-arg-' + option.name;
      return ownerDocument.getElementById(id)?.contains(target)
        || ownerDocument.getElementById(id + '-popup')?.contains(target);
    }) : null;
    this.focusedCommandOption.set(option?.name ?? null);
  }

  commandEditorKeydown(event: KeyboardEvent): void {
    if (event.isComposing || this.sending() || this.disabled()) return;
    if (event.key === 'Backspace' && !event.ctrlKey && !event.metaKey && !event.altKey && event.target instanceof HTMLElement) {
      const fields = [...this.host.nativeElement.querySelectorAll<HTMLElement>('.command-value')];
      const index = fields.findIndex(field => field.contains(event.target as Node));
      const option = this.selectedCommand()?.options[index];
      if (!option || !this.boards.canSendMessages()) return;
      const choice = !!option.choices || isEntityOption(option) || option.kind === 'boolean';
      if (choice && event.target.closest('[aria-expanded="true"]')) return;
      if (!choice && (!(event.target instanceof HTMLInputElement) || event.target.value || event.target.validity.badInput)) return;
      event.preventDefault(); event.stopPropagation();
      // Holding Backspace must not erase choices or skip through empty arguments.
      if (event.repeat) return;
      if (choice && (this.commandValues()[option.name] ?? '') !== '') {
        this.setCommandOption(option.name, '');
        return;
      }
      const previous = fields[index - 1]?.querySelector<HTMLElement>('input, [role="combobox"]');
      previous?.focus();
      if (previous instanceof HTMLInputElement && previous.type === 'text') {
        previous.setSelectionRange(previous.value.length, previous.value.length);
      }
      return;
    }
    // Let the select own Enter/Escape so choosing a value cannot send or cancel the command.
    if (event.target instanceof Element && event.target.closest('hlm-select, command-choice-picker')) {
      event.stopPropagation(); return;
    }
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); this.cancelCommand();
    } else if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation(); void this.submitMessage();
    }
  }

  setCommandOption(name: string, value: string): void {
    this.commandValues.update(values => ({...values, [name]: value})); this.pendingCommand = null;
  }

  private async submitCommand(): Promise<void> {
    console.log("[TRACE] send-message.component - submitCommand()");
    const command = this.selectedCommand(), values = this.commandArguments(), channel = this.channelID();
    if (!command || !values) return;
    const draft = this.draft();
    this.pendingCommand ??= this.botCommands.prepare(channel, command, values);
    const request = this.pendingCommand;
    draft.sending.set(true);
    try {
      if (!await this.timeline.submit(request, channel, command)) return;
      if (draft.pendingCommand === request) {
        draft.text.set(''); draft.command.set(null); draft.commandValues.set({});
        draft.focusedCommandOption.set(null); draft.pendingCommand = null;
      }
      if (!this.destroyRef.destroyed && this.draft() === draft) { this.focusCommandEditor(); this.stopTyping(); }
    } finally {draft.sending.set(false);}
  }

  stopTyping(): void {
    if (this.typingIdleTimer !== null) {
      window.clearTimeout(this.typingIdleTimer);
      this.typingIdleTimer = null;
    }
    if (this.typingStartTimer !== null) window.clearTimeout(this.typingStartTimer);
    this.typingStartTimer = null;
    if (this.typingChannel && this.lastTypingPublish > 0) this.boards.updateTyping(this.typingChannel, false);
    this.typingChannel = null;
    this.lastTypingPublish = 0;
  }

  ngOnDestroy(): void {
    this.stopTyping();
  }

  async addAttachment(): Promise<void> {
    const draft = this.draft(), channelID = this.channelID();
    if (this.editing() || this.disabled() || draft.pickingAttachments() || this.attachmentLimitReached() || !this.boards.canSendMessages() || !this.boards.canShareMedia(channelID)) return;
    draft.pickingAttachments.set(true);
    try {
      const uploads = await this.picker.pickAttachments();
      this.queueAttachments(channelID, draft, uploads);
    } catch (error) {
      reportError(error, 'send-message:pickAttachments');
      this.appNotifications.sendAppNotification({level: 'error', message: 'Pulchra could not open those files.', important: true});
    } finally {
      draft.pickingAttachments.set(false);
    }
  }

  private queueAttachments(channelID: string, draft: BoardMessageDraft, uploads: AttachmentUpload[]): void {
    const remaining = MAX_MESSAGE_ATTACHMENT_COUNT - draft.attachments().length - draft.pendingAttachments().length;
    draft.pendingAttachments.update(items => [...items, ...uploads.slice(0, Math.max(0, remaining)).map(upload => ({
      ...upload, id: crypto.randomUUID(), spoilered: false, controller: new AbortController(),
    }))]);
    if (uploads.length > remaining) this.appNotifications.sendAppNotification({level: 'error', message: `You can attach up to ${MAX_MESSAGE_ATTACHMENT_COUNT} files per message.`, important: true});
    void this.uploadPendingAttachments(channelID, draft);
  }

  private async uploadPendingAttachments(channelID: string, draft: BoardMessageDraft): Promise<void> {
    if (draft.importingAttachment()) return;
    draft.importingAttachment.set(true);
    try {
      while (draft.pendingAttachments().length) {
        const pending = draft.pendingAttachments()[0], signal = pending.controller.signal;
        try {
          const selection = await pending.upload(signal, uploadProgress => {
            if (!signal.aborted) draft.pendingAttachments.update(items => items.map(item =>
              item.id === pending.id ? {...item, uploadProgress} : item));
          });
          signal.throwIfAborted();
          if (selection.kind === 'cancelled') continue;
          if (selection.kind === 'unavailable' || !selection.sourceFile) throw new Error('File unavailable');
          if (this.drafts.forBoard(channelID) !== draft) await this.drafts.waitForBoard(channelID, draft);
          signal.throwIfAborted();
          const displayName = selection.displayName ?? pending.displayName;
          const mediaType = selection.mediaType ?? 'application/octet-stream';
          const gallery = draft.viewOnce();
          const galleryDurationMs = gallery ? await mediaDuration(selection.sourceFile) : undefined;
          const imported = await this.boards.importAttachment(selection.sourceFile, selection.declaredSize, displayName, mediaType, channelID, signal, () => this.drafts.waitForBoard(channelID, draft), (uploadProgress, uploadStatus) => {
            if (!signal.aborted) draft.pendingAttachments.update(items => items.map(item =>
              item.id === pending.id ? {...item, uploadProgress, uploadStatus} : item));
          }, gallery || !!draft.expiresInSeconds());
          signal.throwIfAborted();
          if (imported === null) throw new Error('Import failed');
          const spoilered = draft.pendingAttachments().find(item => item.id === pending.id)?.spoilered ?? false;
          draft.attachments.update(items => Object.freeze([...items, {id: imported.id, displayName: imported.displayName, mediaType: imported.mediaType, previewDataUrl: selection.previewDataUrl, ...(gallery?{galleryDurationMs}:{}), spoilered: !gallery && spoilered}]));
          if (!selection.previewDataUrl) void imported.poster?.then(previewDataUrl => {
            if (previewDataUrl && !signal.aborted) draft.attachments.update(items => Object.freeze(items.map(item =>
              item.id === imported.id ? {...item, previewDataUrl} : item)));
          });
        } catch (error) {
          if (!signal.aborted) {
            reportError(error, 'send-message:uploadAttachment');
            this.appNotifications.sendAppNotification({level: 'error', message: error instanceof AttachmentImportError ? error.message : 'Pulchra could not import that file.', important: true});
          }
        } finally {
          draft.pendingAttachments.update(items => items.filter(item => item.id !== pending.id));
        }
      }
    } finally {
      draft.importingAttachment.set(false);
    }
  }

  async removeAttachment(attachmentID: string): Promise<void> {
    const draft=this.draft(),pending=draft.pendingAttachments().find(item=>item.id===attachmentID);
    if(pending){pending.controller.abort();draft.pendingAttachments.update(items=>items.filter(item=>item.id!==attachmentID));return;}
    if(this.sending()||this.removingAttachments().has(attachmentID))return;
    this.removingAttachments.update(ids=>new Set(ids).add(attachmentID));
    try{
      if(await this.boards.discardStagedAttachment(attachmentID,this.channelID()))draft.attachments.update(items=>Object.freeze(items.filter(item=>item.id!==attachmentID)));
    }finally{this.removingAttachments.update(ids=>{const next=new Set(ids);next.delete(attachmentID);return next;});}
  }

  setAttachmentSpoilered(attachmentID: string, spoilered: boolean): void {
    this.draft().pendingAttachments.update(items => items.map(item => item.id === attachmentID ? {...item, spoilered} : item));
    this.attachments.update(values => Object.freeze(values.map(attachment =>
      attachment.id === attachmentID ? {...attachment, spoilered} : attachment)));
  }

}
