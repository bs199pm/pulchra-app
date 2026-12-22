import {MessageLifetimeActions} from './message-lifetime-actions';
import {needsVideoConversion} from '@core/services/video-url';
import {IMAGE_INPUT_ACCEPT, imageInputType, needsImagePreparation, prepareImageInput} from '@core/utils/image-input';
import {accountTransition} from '@core/services/standard-library-bridge';
import {AppNotificationService} from '@core/services/app-notification.service';
import type {ConversationMessageDraft, ConversationDraftAttachment} from '@core/services/message-drafts.service';
import {centralConversationPermissions} from '@core/services/api.service';
import {Component, input, output, DestroyRef, EventEmitter, ChangeDetectionStrategy, Input, Injector, OnDestroy, Output, computed, effect, inject, signal, linkedSignal, viewChild} from '@angular/core';
import {MAX_MESSAGE_ATTACHMENT_COUNT} from '@core/constants/message.constants';
import {ACCEPTED_MEDIA_MIME_TYPES, ACCEPTED_VIDEO_MIME_TYPES, VOICE_MESSAGE_MIME_TYPES, MediaService} from '@core/services/media.service';
import {ChannelService, type Channel} from '@core/services/channel.service';
import {MessageService} from '@core/services/message.service';
import {UUIDv4, UUIDv7} from '@core/types/id.types';
import {toUUIDv4} from '@core/utils/uuid.utils';
import {UserDisplayComponent} from '../user-display/user-display';
import {MessageComposer, type ComposerAttachment} from '../message-composer/message-composer.component';
import type {MessageTextEditorSelectionEvent} from '../message-text-editor/message-text-editor.component';
import {MentionUserSearchComponent} from '../mention-user-search/mention-user-search';
import {MentionChannelSearchComponent} from '../mention-channel-search/mention-channel-search';
import {MentionRoleSearchComponent} from '../mention-role-search/mention-role-search';
import {UserService, type PublicUserProfile} from '@core/services/user.service';
import {GifSearchComponent} from '../gif-search/gif-search';
import {PermissionService} from '@core/services/permission.service';
import {PunishmentService, type UserPunishment} from '@core/services/punishment.service';
import {RoleCatalogService, type RoleCatalogEntry} from '@core/services/role-catalog.service';

type MessageRestrictionExpiration =
  | { readonly kind: 'indefinite' }
  | { readonly kind: 'timed'; readonly expiresAt: number };

interface AttachmentPreview {
  preparation?: ConversationDraftAttachment['preparation'];
  id: number;
  file: File;
  kind: 'image' | 'video' | 'file';
  previewUrl?: string;
  spoilered: boolean;
}

interface ActiveMentionRange {
  start: number;
  end: number;
  caretPosition: number;
}

const ACCEPTED_MEDIA_MIME_TYPE_SET = new Set<string>(ACCEPTED_MEDIA_MIME_TYPES);
const MENTION_BOUNDARY_PATTERN = /^[\s.,!?;:)\]}]/u;

export interface ChannelTypingActivityEvent {
  channelID: UUIDv4;
  active: boolean;
}

/** Connects profile/DM permissions, mentions and File drafts to the shared composer. */
@Component({
  selector: 'send-message',
  templateUrl: './send-message.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [':host {display: block; width: 100%; min-width: 0;}'],
  imports: [MessageLifetimeActions, MessageComposer, MentionChannelSearchComponent, MentionRoleSearchComponent,
    MentionUserSearchComponent, UserDisplayComponent, GifSearchComponent],
})
export class SendMessageComponent implements OnDestroy {
  private readonly messageService = inject(MessageService);
  readonly permissions = inject(PermissionService);
  private readonly punishmentService = inject(PunishmentService);
  readonly channelService = inject(ChannelService);
  readonly userService = inject(UserService);
  readonly roleCatalog = inject(RoleCatalogService);

  readonly draftRecipient = input<string>();
  readonly checkingRecipient = input(false);
  readonly sendingFirstMessage = input(false);
  readonly firstMessageSubmit = output<Omit<ConversationMessageDraft, 'channelID'>>();
  readonly channelIDSignal = signal<UUIDv4 | undefined>(undefined);

  private readonly directConversation = computed(() => {
    const id = this.channelIDSignal();
    const channel = id?.startsWith('scope_') ? this.channelService.getChannelByID(id) : undefined;
    return channel?.kind === 'dm' ? channel : undefined;
  });
  readonly canMentionUsers = computed(() => this.directConversation()
    ? this.canCreateMessage() : this.permissions.can('message.user_mention.create'));
  readonly conversationMentionUsers = computed(() => {
    const channel = this.directConversation();
    if (!channel) return undefined;
    const ids = new Set(this.channelService.channelMembers()
      .filter(member => member.channelID === channel.channelID).map(member => member.userID));
    const peer = this.channelService.directMessagePictureUserID(channel, this.userService.myUser()?.userID);
    if (peer) ids.add(peer);
    return this.userService.users().filter(user => ids.has(user.userID));
  });

  readonly composer = viewChild(MessageComposer);

  @Output() readonly draftChange = new EventEmitter<ConversationMessageDraft>();
  @Output() readonly messageSubmit = new EventEmitter<ConversationMessageDraft>();
  @Output() readonly typingActivity = new EventEmitter<ChannelTypingActivityEvent>();

  readonly maxMessageAttachmentCount = MAX_MESSAGE_ATTACHMENT_COUNT;
  private readonly destroyRef = inject(DestroyRef);
  private readonly notifications = inject(AppNotificationService);
  private readonly injector = inject(Injector);
  readonly acceptedAttachmentTypes = [IMAGE_INPUT_ACCEPT, ...ACCEPTED_VIDEO_MIME_TYPES].join(',');
  readonly messageText = signal('');
  readonly silentMentions = signal(false);

  setSilentMentions(value: boolean): void {
    this.silentMentions.set(value);
    this.emitDraftChange();
  }
  readonly mentionQuery = signal<string | undefined>(undefined);
  readonly channelMentionQuery = signal<string | undefined>(undefined);
  readonly expiresInSeconds = linkedSignal((): number | undefined => {
    this.channelIDSignal();
    this.draftRecipient();
    return undefined;
  });
  readonly viewOnce = linkedSignal(() => {
    this.channelIDSignal();
    this.draftRecipient();
    return false;
  });
  readonly galleryAllowed = computed(() => this.attachmentPreviews().length > 0 && this.attachmentPreviews().every(item => item.kind !== 'file'));
  toggleGallery(): void {
    this.viewOnce.update(enabled => !enabled);
    this.attachmentPreviews.update(items => items.map(item => ({...item, spoilered:false})));
    this.emitDraftChange();
  }
  readonly attachmentPreviews = signal<AttachmentPreview[]>([]);
  readonly attachments = computed<ConversationDraftAttachment[]>(() =>
    this.attachmentPreviews().map(attachment => ({
      file: attachment.file,
      ...(attachment.preparation ? {preparation: attachment.preparation} : {}),
      ...(this.viewOnce() ? {viewOnce:true} : {}),
      spoilered: attachment.spoilered
    }))
  );
  readonly composerAttachments = computed(() => this.attachmentPreviews().map<ComposerAttachment>(attachment => {
    const info = attachment.preparation?.metadata();
    return {
      id: String(attachment.id), displayName: info?.filename ?? attachment.file.name,
      mediaType: info?.mimeType ?? attachment.file.type,
      processing: !!attachment.preparation && !info,
      uploadStatus: info === null ? 'Preparation failed. Remove and retry.' : 'Processing…',
      previewDataUrl: info?.poster ?? attachment.previewUrl, previewKind: !info?.poster && attachment.kind === 'video' ? 'video' : 'image',
      spoilered: attachment.spoilered,
    };
  }));
  readonly restrictionDescription = computed(() => {
    const expiration = this.messageRestrictionExpiration();
    if (expiration?.kind === 'timed') return `Messaging returns in ${this.messageRestrictionCountdown()}.`;
    if (expiration) return 'This restriction remains until a moderator removes it.';
    return this.channelMessageCreateDenied() ? "You don't have permission to send messages in this channel."
      : 'Your messaging privileges are currently restricted.';
  });
  removeComposerAttachment(id: string): void { this.removeAttachment(Number(id)); }
  setComposerAttachmentSpoiler(event: {id: string; spoilered: boolean}): void {
    this.setAttachmentSpoilered(Number(event.id), event.spoilered);
  }
  readonly canCreateMessage = computed(() =>
    this.hasEffectiveChannelPermission('message.create')
  );
  readonly channelMessageCreateDenied = computed(() => {
    if (!this.permissions.can('message.create')) {
      return false;
    }

    const channelID = this.channelIDSignal();
    const channel = channelID ? this.channelService.getChannelByID(channelID) : undefined;
    return (channel?.kind === 'board' || channel?.kind === 'profile_chat')
      && channel.currentUserPermissions?.includes('message.create') !== true;
  });
  private readonly currentEpochSecond = signal(Math.floor(Date.now() / 1000));
  readonly messageRestrictionExpiration = computed<MessageRestrictionExpiration | null>(
    () => {
      if (this.canCreateMessage()) {
        return null;
      }

      const activePunishmentIDs = new Set(
        this.permissions.enforcement().activePunishmentIDs,
      );
      const applicablePunishments = this.punishmentService.ownPunishments().filter(
        punishment => this.removesMessagingPrivilege(
          punishment,
          activePunishmentIDs,
        ),
      );

      if (applicablePunishments.length === 0) {
        return null;
      }
      if (applicablePunishments.some(punishment => punishment.expiresAt === undefined)) {
        return { kind: 'indefinite' };
      }

      return {
        kind: 'timed',
        expiresAt: Math.max(...applicablePunishments.map(
          punishment => punishment.expiresAt as number,
        )),
      };
    },
  );
  readonly messageRestrictionCountdown = computed(() => {
    const expiration = this.messageRestrictionExpiration();
    if (!expiration || expiration.kind !== 'timed') {
      return null;
    }

    return this.countdownLabel(
      Math.max(0, expiration.expiresAt - this.currentEpochSecond()),
    );
  });
  readonly canSendVoiceMessage = computed(() => !!this.directConversation() && this.canCreateMessage()
    && this.hasEffectiveChannelPermission('message.attachment.add') && this.hasEffectiveChannelPermission('media.attach'));
  readonly canAddAttachments = computed(() =>
    this.hasEffectiveChannelPermission('message.attachment.add')
      && this.hasEffectiveChannelPermission('media.attach')
      && ['media.upload.image', 'media.upload.video'].some(action=>this.hasEffectiveChannelPermission(action))
  );
  readonly canSetSpoiler = computed(() =>
    this.hasEffectiveChannelPermission('media.spoiler.set')
  );
  readonly canUseGifPicker = computed(() =>
    !this.checkingRecipient() && this.canCreateMessage()
      && this.permissions.canAny(['gif.search', 'gif.trending.list'])
  );
  readonly canSend = computed(() => {
    if (this.checkingRecipient() || (this.viewOnce() && !this.galleryAllowed())) return false;
    const messageText = this.messageText();
    const attachments = this.attachmentPreviews();

    if (
      !this.canCreateMessage()
      || attachments.some(item => item.preparation && !item.preparation.metadata())
      || (!messageText.trim() && attachments.length === 0)
      || (!!this.replyToMessageIDSignal()
        && !this.hasEffectiveChannelPermission('message.reply.create'))
      || (/<@[0-9a-f-]{36}>/iu.test(messageText)
        && !this.canMentionUsers())
      || (/<#[0-9a-f-]{36}>/iu.test(messageText)
        && !this.permissions.can('message.channel_mention.create'))
      || (/<@&[a-z][a-z0-9_]{2,49}>/u.test(messageText)
        && !this.permissions.can('message.role_mention.create'))
      || (attachments.some(attachment => attachment.spoilered) && !this.canSetSpoiler())
    ) {
      return false;
    }

    return attachments.every(attachment => this.canAttachFile(attachment.file));
  });
  private readonly replyToMessageIDSignal = signal<UUIDv7 | undefined>(undefined);
  private activeMentionRange?: ActiveMentionRange;

  readonly replyToMessage = computed(() => {
    const replyToMessageID = this.replyToMessageIDSignal();

    if (!replyToMessageID) {
      return undefined;
    }

    return this.messageService.getMessageByID(replyToMessageID);
  });
  private nextAttachmentPreviewID = 0;

  constructor() {
    effect(onCleanup => {
      const expiration = this.messageRestrictionExpiration();
      if (!expiration || expiration.kind !== 'timed') {
        return;
      }

      this.currentEpochSecond.set(Math.floor(Date.now() / 1000));
      const intervalID = setInterval(() => {
        this.currentEpochSecond.set(Math.floor(Date.now() / 1000));
      }, 1000);
      onCleanup(() => clearInterval(intervalID));
    });
  }

  @Input() set channelID(value: string | UUIDv4 | null | undefined) {
    this.clearActiveMention();
    this.channelIDSignal.set(value ? toUUIDv4(value) : undefined);
  }

  @Input() set messageDraft(value: ConversationMessageDraft | null | undefined) {
    const text = value?.messageText ?? '';
    if (text !== this.messageText()) this.clearActiveMention();
    this.messageText.set(text);
    this.silentMentions.set(value?.silentMentions ?? false);
    this.replyToMessageIDSignal.set(value?.replyToMessageID);
    this.setAttachmentFiles(value?.attachments ?? []);
  }

  ngOnDestroy(): void {
    this.emitTypingActivity(false);
    this.clearAttachments();
  }

  private removesMessagingPrivilege(
    punishment: UserPunishment,
    activePunishmentIDs: ReadonlySet<string>,
  ): boolean {
    return punishment.status === 'active'
      && activePunishmentIDs.has(punishment.punishmentID)
      && punishment.type === 'privilege_removal'
      && punishment.restrictions.includes('send_messages');
  }

  private hasEffectiveChannelPermission(action: string): boolean {
    if (this.draftRecipient()) return centralConversationPermissions(true, false).includes(action);
    const selected=this.channelIDSignal(),central=selected?this.channelService.getChannelByID(selected):undefined;
    if((central?.kind==='dm'||central?.kind==='profile_chat')&&selected?.startsWith('scope_'))return central.currentUserPermissions?.includes(action)===true;
    if (!this.permissions.can(action)) {
      return false;
    }

    const channelID = this.channelIDSignal();
    if (!channelID) {
      return true;
    }

    const channel = this.channelService.getChannelByID(channelID);
    if (!channel) {
      return false;
    }

    return (channel.kind !== 'board' && channel.kind !== 'profile_chat')
      || channel.currentUserPermissions?.includes(action) === true;
  }

  private countdownLabel(totalSeconds: number): string {
    if (totalSeconds <= 0) {
      return 'any moment';
    }

    const days = Math.floor(totalSeconds / 86_400);
    const hours = Math.floor(totalSeconds % 86_400 / 3_600);
    const minutes = Math.floor(totalSeconds % 3_600 / 60);
    const seconds = totalSeconds % 60;

    if (days > 0) {
      return `${days}d ${hours}h ${minutes}m ${seconds}s`;
    }
    if (hours > 0) {
      return `${hours}h ${minutes}m ${seconds}s`;
    }
    if (minutes > 0) {
      return `${minutes}m ${seconds}s`;
    }
    return `${seconds}s`;
  }

  onMessageTextChange(messageText: string): void {
    this.messageText.set(messageText);
    this.emitDraftChange();
    this.emitTypingActivity(!!messageText.trim());
  }

  onMessageEditorSelectionChange(event: MessageTextEditorSelectionEvent): void {
    if (event.selectionStart !== event.selectionEnd) {
      this.clearActiveMention();
      return;
    }

    const textBeforeCaret = event.value.slice(0, event.selectionStart);
    const mentionMatch =
      /(^|[^\p{L}\p{N}@#<])([@#])([^@#<>\r\n]{0,80})$/u.exec(textBeforeCaret);

    if (!mentionMatch) {
      this.clearActiveMention();
      return;
    }

    const mentionKind = mentionMatch[2] as '@' | '#';
    const canCreateMention = mentionKind === '@'
      ? (this.canMentionUsers() || this.permissions.can('message.role_mention.create'))
      : this.permissions.can('message.channel_mention.create');
    if (!canCreateMention) {
      this.clearActiveMention();
      return;
    }
    const rawQuery = mentionMatch[3];
    const trailingPunctuationLength = /[.,!?;:)\]}]$/u.test(rawQuery) ? 1 : 0;
    const query = rawQuery.slice(
      0,
      trailingPunctuationLength ? -trailingPunctuationLength : undefined
    );

    if (!query.trim() && !(mentionKind === '@' && rawQuery === '' && this.directConversation())) {
      this.clearActiveMention();
      return;
    }

    const mentionStart = event.selectionStart - rawQuery.length - 1;
    const completedRoleMention = mentionKind === '@'
      && this.permissions.can('message.role_mention.create')
      ? this.completedCachedRoleMention(rawQuery)
      : undefined;
    const completedUserMention = mentionKind === '@'
      && this.canMentionUsers()
      ? this.completedCachedUserMention(rawQuery)
      : undefined;
    const completedMention = mentionKind === '@'
      ? completedRoleMention ?? completedUserMention
      : this.completedCachedChannelMention(rawQuery);

    if (completedMention) {
      this.activeMentionRange = {
        start: mentionStart,
        end: mentionStart + completedMention.length + 1,
        caretPosition: event.selectionStart
      };
      if (mentionKind === '@') {
        if ('role' in completedMention.value) {
          this.selectMentionRole(completedMention.value as RoleCatalogEntry);
        } else {
          this.selectMentionUser(completedMention.value as Partial<PublicUserProfile>);
        }
      } else {
        this.selectMentionChannel(completedMention.value as Channel);
      }
      return;
    }

    this.activeMentionRange = {
      start: mentionStart,
      end: event.selectionStart - trailingPunctuationLength,
      caretPosition: event.selectionStart
    };
    if (mentionKind === '@') {
      this.channelMentionQuery.set(undefined);
      this.mentionQuery.set(query);
    } else {
      this.mentionQuery.set(undefined);
      this.channelMentionQuery.set(query);
    }
  }

  selectMentionUser(user: Partial<PublicUserProfile>): void {
    if (!this.canMentionUsers()) {
      return;
    }

    const userID = user.userID;
    const mentionRange = this.activeMentionRange;

    if (!userID || !mentionRange) {
      return;
    }

    const currentText = this.messageText();
    const typedMentionText = currentText.slice(
      mentionRange.start + 1,
      mentionRange.caretPosition
    );
    const completedMentionLength = this.completedMentionLength(
      typedMentionText,
      [user.username, user.displayName]
    );
    const mentionEnd = completedMentionLength === undefined
      ? mentionRange.end
      : mentionRange.start + completedMentionLength + 1;
    const textAfterMention = currentText.slice(mentionEnd);
    const hasFollowingBoundary = MENTION_BOUNDARY_PATTERN.test(textAfterMention);
    const replacement = `<@${userID}>${hasFollowingBoundary ? '' : ' '}`;
    const nextMessageText = currentText.slice(0, mentionRange.start)
      + replacement
      + textAfterMention;
    const nextCaretPosition = mentionRange.caretPosition > mentionEnd
      ? mentionRange.caretPosition + replacement.length - (mentionEnd - mentionRange.start)
      : mentionRange.start + replacement.length + (hasFollowingBoundary ? 1 : 0);

    this.clearActiveMention();

    const composer = this.composer();
    if (composer) {
      composer.replaceRange(
        mentionRange.start,
        mentionEnd,
        replacement,
        nextCaretPosition
      );
      return;
    }

    this.onMessageTextChange(nextMessageText);
  }

  selectMentionChannel(channel: Channel): void {
    if (!this.permissions.can('message.channel_mention.create')) {
      return;
    }

    const mentionRange = this.activeMentionRange;
    const accessibleChannel = this.channelService.boardChannels().find(
      candidate => candidate.channelID === channel.channelID
    );

    if (!mentionRange || !accessibleChannel) {
      return;
    }

    const currentText = this.messageText();
    const typedMentionText = currentText.slice(
      mentionRange.start + 1,
      mentionRange.caretPosition
    );
    const completedMentionLength = this.completedMentionLength(
      typedMentionText,
      [accessibleChannel.name]
    );
    const mentionEnd = completedMentionLength === undefined
      ? mentionRange.end
      : mentionRange.start + completedMentionLength + 1;
    const textAfterMention = currentText.slice(mentionEnd);
    const hasFollowingBoundary = MENTION_BOUNDARY_PATTERN.test(textAfterMention);
    const replacement =
      `<#${accessibleChannel.channelID}>${hasFollowingBoundary ? '' : ' '}`;
    const nextMessageText = currentText.slice(0, mentionRange.start)
      + replacement
      + textAfterMention;
    const nextCaretPosition = mentionRange.caretPosition > mentionEnd
      ? mentionRange.caretPosition + replacement.length - (mentionEnd - mentionRange.start)
      : mentionRange.start + replacement.length + (hasFollowingBoundary ? 1 : 0);

    this.clearActiveMention();

    const composer = this.composer();
    if (composer) {
      composer.replaceRange(
        mentionRange.start,
        mentionEnd,
        replacement,
        nextCaretPosition
      );
      return;
    }

    this.onMessageTextChange(nextMessageText);
  }

  selectMentionRole(role: RoleCatalogEntry): void {
    if (!this.permissions.can('message.role_mention.create')) {
      return;
    }

    const mentionRange = this.activeMentionRange;
    const catalogRole = this.roleCatalog.getRole(role.role);
    if (!mentionRange || !catalogRole) {
      return;
    }

    const currentText = this.messageText();
    const typedMentionText = currentText.slice(
      mentionRange.start + 1,
      mentionRange.caretPosition
    );
    const completedMentionLength = this.completedMentionLength(
      typedMentionText,
      [catalogRole.role, catalogRole.displayName]
    );
    const mentionEnd = completedMentionLength === undefined
      ? mentionRange.end
      : mentionRange.start + completedMentionLength + 1;
    const textAfterMention = currentText.slice(mentionEnd);
    const hasFollowingBoundary = MENTION_BOUNDARY_PATTERN.test(textAfterMention);
    const replacement = `<@&${catalogRole.role}>${hasFollowingBoundary ? '' : ' '}`;
    const nextMessageText = currentText.slice(0, mentionRange.start)
      + replacement
      + textAfterMention;
    const nextCaretPosition = mentionRange.caretPosition > mentionEnd
      ? mentionRange.caretPosition + replacement.length - (mentionEnd - mentionRange.start)
      : mentionRange.start + replacement.length + (hasFollowingBoundary ? 1 : 0);

    this.clearActiveMention();
    const composer = this.composer();
    if (composer) {
      composer.replaceRange(
        mentionRange.start,
        mentionEnd,
        replacement,
        nextCaretPosition
      );
      return;
    }
    this.onMessageTextChange(nextMessageText);
  }

  onTextareaBlur(): void {
    this.emitTypingActivity(false);
  }

  onPaste(event: ClipboardEvent): void {
    const clipboardData = event.clipboardData;

    if (!clipboardData) {
      return;
    }

    const itemFiles = Array.from(clipboardData.items)
      .filter(item => item.kind === 'file')
      .map(item => item.getAsFile())
      .filter((file): file is File => !!file);
    const clipboardFiles = itemFiles.length > 0
      ? itemFiles
      : Array.from(clipboardData.files);
    const acceptedFiles = clipboardFiles.filter(file =>
      this.isAcceptedMediaFile(file) && this.canAttachFile(file)
    );
    const remainingAttachmentCount =
      this.maxMessageAttachmentCount - this.attachments().length;

    if (acceptedFiles.length === 0 || remainingAttachmentCount <= 0) {
      return;
    }

    event.preventDefault();
    this.addSelectedAttachments(acceptedFiles);
  }

  addAttachments(): void {
    if (!this.canAddAttachments() || this.attachments().length >= this.maxMessageAttachmentCount) {
      return;
    }

    const fileInput = document.createElement('input');

    fileInput.type = 'file';
    fileInput.multiple = true;
    fileInput.accept = this.acceptedAttachmentTypes;
    fileInput.addEventListener('change', () => {
      this.addSelectedAttachments(fileInput.files);
    }, { once: true });

    fileInput.click();
  }

  async addSelectedAttachments(files: FileList | readonly File[] | null): Promise<void> {
    let selectedFiles = Array.from(files ?? [])
      .filter(file => this.isAcceptedMediaFile(file) && this.canAttachFile(file));

    if (selectedFiles.length === 0) {
      return;
    }

    if (selectedFiles.some(needsImagePreparation)) {
      const channel = this.channelIDSignal(), session = accountTransition;
      const current = () => !this.destroyRef.destroyed && this.channelIDSignal() === channel && session === accountTransition;
      const prepared: File[] = [];
      for (const file of selectedFiles.slice(0, this.maxMessageAttachmentCount - this.attachments().length)) {
        try { prepared.push(await prepareImageInput(file, 2560)); }
        catch { if (current()) this.notifications.sendAppNotification({level: 'error', message: 'Could not prepare this image.'}); }
        if (!current()) return;
      }
      selectedFiles = prepared.filter(file => this.canAttachFile(file));
    }
    const remainingAttachmentCount = this.maxMessageAttachmentCount - this.attachments().length;
    const scope = this.channelIDSignal();
    const nextAttachments = selectedFiles
      .slice(0, remainingAttachmentCount)
      .map(file => {
        const preview = this.createAttachmentPreview(file);
        if (scope && this.directConversation() && (preview.kind === 'image' || needsVideoConversion(file.type))) {
          preview.preparation = this.injector.get(MediaService).prepareConversationMedia(scope, file);
        }
        return preview;
      });

    this.attachmentPreviews.update(attachments => [
      ...attachments,
      ...nextAttachments
    ]);
    this.emitDraftChange();
  }

  removeAttachment(attachmentID: number): void {
    const attachmentToRemove = this.attachmentPreviews()
      .find(attachment => attachment.id === attachmentID);

    if (!attachmentToRemove) {
      return;
    }

    attachmentToRemove.preparation?.cancel();
    this.revokeAttachmentPreviewUrl(attachmentToRemove);
    this.attachmentPreviews.update(attachments =>
      attachments.filter(attachment => attachment.id !== attachmentID)
    );
    this.emitDraftChange();
  }

  setAttachmentSpoilered(attachmentID: number, spoilered: boolean): void {
    if (spoilered && !this.canSetSpoiler()) {
      return;
    }

    this.attachmentPreviews.update(attachments =>
      attachments.map(attachment =>
        attachment.id === attachmentID
          ? { ...attachment, spoilered }
          : attachment
      )
    );
    this.emitDraftChange();
  }

  clearReplyTarget(): void {
    this.replyToMessageIDSignal.set(undefined);
    this.emitDraftChange();
  }

  submitMessage(messageText: string): void {
    const channelID = this.channelIDSignal();
    const attachments = this.attachments();

    if (!this.canSend() || this.sendingFirstMessage()) return;

    const content = {
      messageText,
      ...(this.composer()?.previewDraft() ? {linkPreview:this.composer()!.previewDraft()!} : {}),
      attachments: [...attachments],
      ...(this.expiresInSeconds() ? {expiresInSeconds:this.expiresInSeconds()} : {}),
      ...(this.silentMentions() ? {silentMentions: true} : {}),
      ...(this.replyToMessageIDSignal()
        ? { replyToMessageID: this.replyToMessageIDSignal() }
        : {})
    };
    if (!channelID) {
      if (this.draftRecipient()) this.firstMessageSubmit.emit(content);
      return;
    }
    this.messageSubmit.emit({channelID, ...content});
    this.expiresInSeconds.set(undefined);
    this.viewOnce.set(false);
    this.emitTypingActivity(false);

    this.messageText.set('');
    this.silentMentions.set(false);
    this.clearActiveMention();
    this.replyToMessageIDSignal.set(undefined);
    this.clearAttachments();
  }

  submitGifMessage(gifUrl: string): void {
    const channelID = this.channelIDSignal();
    const messageText = gifUrl.trim();

    if (!messageText || this.checkingRecipient() || !this.canCreateMessage() || this.sendingFirstMessage()) return;
    if (!channelID) {
      if (this.draftRecipient()) this.firstMessageSubmit.emit({messageText, attachments: []});
      return;
    }

    this.messageSubmit.emit({
      channelID,
      messageText,
      attachments: []
    });
  }

  private createAttachmentPreview(file: File): AttachmentPreview {
    const kind = this.toAttachmentPreviewKind(file);

    return {
      id: this.nextAttachmentPreviewID++,
      file,
      kind,
      spoilered: false,
      previewUrl: kind === 'file' ? undefined : URL.createObjectURL(file)
    };
  }

  private toAttachmentPreviewKind(file: File): AttachmentPreview['kind'] {
    if (file.type.startsWith('image/')) {
      return 'image';
    }

    if (file.type.startsWith('video/')) {
      return 'video';
    }

    return 'file';
  }

  private isAcceptedMediaFile(file: File): boolean {
    return !!imageInputType(file.name, file.type) || ACCEPTED_MEDIA_MIME_TYPE_SET.has(file.type.trim().toLowerCase()) || this.isVoiceMessage(file);
  }

  private clearAttachments(): void {
    this.attachmentPreviews().forEach(attachment => this.revokeAttachmentPreviewUrl(attachment));
    this.attachmentPreviews.set([]);
  }

  private emitDraftChange(): void {
    const channelID = this.channelIDSignal();

    if (!channelID) {
      return;
    }

    this.draftChange.emit({
      channelID,
      messageText: this.messageText(),
      attachments: [...this.attachments()],
      ...(this.silentMentions() ? {silentMentions: true} : {}),
      ...(this.replyToMessageIDSignal()
        ? { replyToMessageID: this.replyToMessageIDSignal() }
        : {})
    });
  }

  private clearActiveMention(): void {
    this.activeMentionRange = undefined;
    this.mentionQuery.set(undefined);
    this.channelMentionQuery.set(undefined);
  }

  private completedCachedUserMention(
    rawQuery: string
  ): { value: Partial<PublicUserProfile>; length: number } | undefined {
    const users = this.conversationMentionUsers() ?? this.userService.users();
    const exactUsernameMatches = users.filter(user =>
      this.isCompletedMentionName(rawQuery, user.username)
    );

    if (exactUsernameMatches.length === 1) {
      return {
        value: exactUsernameMatches[0],
        length: exactUsernameMatches[0].username.length
      };
    }

    const displayNameMatches = users
      .filter(user => this.isCompletedMentionName(rawQuery, user.displayName))
      .map(user => ({
        user,
        length: user.displayName.trim().length
      }));
    const longestDisplayNameLength = Math.max(
      0,
      ...displayNameMatches.map(match => match.length)
    );
    const longestDisplayNameMatches = displayNameMatches.filter(
      match => match.length === longestDisplayNameLength
    );

    return longestDisplayNameMatches.length === 1
      ? {
        value: longestDisplayNameMatches[0].user,
        length: longestDisplayNameMatches[0].length
      }
      : undefined;
  }

  private completedCachedChannelMention(
    rawQuery: string
  ): { value: Channel; length: number } | undefined {
    const exactMatches = this.channelService.boardChannels()
      .filter(channel => this.isCompletedMentionName(rawQuery, channel.name))
      .map(channel => ({
        value: channel,
        length: channel.name.trim().length
      }));
    const longestNameLength = Math.max(0, ...exactMatches.map(match => match.length));
    const longestMatches = exactMatches.filter(match => match.length === longestNameLength);

    return longestMatches.length === 1 ? longestMatches[0] : undefined;
  }

  private completedCachedRoleMention(
    rawQuery: string
  ): { value: RoleCatalogEntry; length: number } | undefined {
    const exactMatches = this.roleCatalog.roles()
      .filter(role =>
        this.isCompletedMentionName(rawQuery, role.role)
        || this.isCompletedMentionName(rawQuery, role.displayName)
      )
      .map(role => ({
        value: role,
        length: Math.max(
          this.isCompletedMentionName(rawQuery, role.role) ? role.role.length : 0,
          this.isCompletedMentionName(rawQuery, role.displayName)
            ? role.displayName.trim().length
            : 0
        )
      }));
    const longestLength = Math.max(0, ...exactMatches.map(match => match.length));
    const longestMatches = exactMatches.filter(match => match.length === longestLength);
    return longestMatches.length === 1 ? longestMatches[0] : undefined;
  }

  private completedMentionLength(
    rawQuery: string,
    names: readonly (string | undefined)[]
  ): number | undefined {
    const completedNames = names
      .flatMap(name => this.isCompletedMentionName(rawQuery, name)
        ? [name!.trim().length]
        : []);

    return completedNames.length > 0 ? Math.max(...completedNames) : undefined;
  }

  private isCompletedMentionName(rawQuery: string, name: string | undefined): boolean {
    const trimmedName = name?.trim();

    if (
      !trimmedName
      || rawQuery.length <= trimmedName.length
      || rawQuery.slice(0, trimmedName.length).toLowerCase() !== trimmedName.toLowerCase()
    ) {
      return false;
    }

    return MENTION_BOUNDARY_PATTERN.test(rawQuery.slice(trimmedName.length));
  }

  private emitTypingActivity(active: boolean): void {
    const channelID = this.channelIDSignal();
    if (channelID && this.hasEffectiveChannelPermission('channel.typing.update')) {
      this.typingActivity.emit({ channelID, active });
    }
  }

  private isVoiceMessage(file: File): boolean {
    return VOICE_MESSAGE_MIME_TYPES.some(type => type === file.type);
  }

  private canAttachFile(file: File): boolean {
    if (this.isVoiceMessage(file)) return this.canSendVoiceMessage();
    if (
      !this.hasEffectiveChannelPermission('message.attachment.add')
      || !this.hasEffectiveChannelPermission('media.attach')
    ) {
      return false;
    }

    return imageInputType(file.name, file.type)
      ? this.hasEffectiveChannelPermission('media.upload.image')
      : file.type.startsWith('video/') && this.hasEffectiveChannelPermission('media.upload.video');
  }

  private setAttachmentFiles(attachments: ConversationDraftAttachment[]): void {
    if (this.attachmentFilesAreSame(attachments)) {
      return;
    }

    this.clearAttachments();
    this.viewOnce.set(attachments.some(attachment => attachment.viewOnce));
    this.attachmentPreviews.set(attachments.map(attachment => ({
      ...this.createAttachmentPreview(attachment.file),
      preparation: attachment.preparation,
      spoilered: attachment.spoilered
    })));
  }

  private attachmentFilesAreSame(attachments: ConversationDraftAttachment[]): boolean {
    const existingAttachments = this.attachments();

    return attachments.length === existingAttachments.length
      && attachments.every((attachment, index) =>
        attachment.file === existingAttachments[index].file
        && attachment.preparation === existingAttachments[index].preparation
        && !!attachment.viewOnce === !!existingAttachments[index].viewOnce
        && attachment.spoilered === existingAttachments[index].spoilered
      );
  }

  private revokeAttachmentPreviewUrl(attachment: AttachmentPreview): void {
    if (attachment.previewUrl) {
      URL.revokeObjectURL(attachment.previewUrl);
    }
  }

}
