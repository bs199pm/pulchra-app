import {ServerConfigurationCard} from '@shared/components/server-configuration-card';
import {readServerConfiguration} from '@core/utils/server-configuration-link';
import {MediaService} from '@core/services/media.service';
import {OnceGallery} from '../once-gallery';
import {LinkPreviewCard} from '../../link-preview/link-preview.component';
import {CommunityInviteCard, standaloneCommunityInvite} from '../../community-invite-card/community-invite-card';
import {reportError} from '@core/services/report-error';
import {MessageActions} from '../../message-actions/message-actions.component';
import {MessageSurface} from '../../message-surface/message-surface.component';
import {MessageReaction} from '../../message-reaction/message-reaction.component';
import {
  effect, Injector, AfterViewChecked,
  Component,
  computed,
  ElementRef,
  inject,
  OnDestroy,
  signal,
  TemplateRef,
  ViewChild
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Clipboard } from '@angular/cdk/clipboard';
import { UserService } from '@core/services/user.service';
import {
  MessageService,
  type LocalMessageAttachmentPreview
} from '@core/services/message.service';
import { UUIDv7 } from '@core/types/id.types';
import { epochSecondToDateTime } from '@core/utils/datetime.utils';
import { MediaDisplayComponent } from '../../media-display/media-display';
import { UserDisplayComponent } from '../../user-display/user-display';
import {
  UserMessageFormatBaseComponent
} from '../user-message-format-base';
import {MessageRow} from '../../message-row/message-row.component';
import {
  OverlayService,
  OverlayRef,
  OverlayTemplateContext,
} from '../../../overlay';
import { GoogleIconComponent } from '../../google-icon/google-icon';
import { EmojiDisplayComponent } from '../../emoji-display/emoji-display';
import { EmojiPanelComponent, EmojiItem } from '../../emoji-panel/emoji-panel';
import { EmojiSelectorComponent } from '../../emoji-selector/emoji-selector';
import {
  ForwardMessageDialogComponent
} from '../../forward-message-dialog/forward-message-dialog';
import { ForwardedMessageCardComponent } from '../../forwarded-message-card/forwarded-message-card';
import {
  MobileForwardMessageDrawerComponent
} from '../../mobile-forward-message-drawer/mobile-forward-message-drawer';
import { MarkdownRendererComponent } from '../../markdown-renderer/markdown-renderer';
import {MessageComposer} from '../../message-composer/message-composer.component';
import { ReportDialogService } from '../../report-dialog/report-dialog.service';
import { PermissionService } from '@core/services/permission.service';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmDrawer, HlmDrawerImports } from '@spartan-ng/helm/drawer';
import { RoleCatalogService } from '@core/services/role-catalog.service';
import { ChannelService } from '@core/services/channel.service';
import type { ShareableContent } from '@core/services/content-sharing.service';
import { PostEmbedCardComponent } from '../../post-embed-card/post-embed-card';

interface ReactionDetailsData {
  emoji: string;
}

interface DisplayedReaction {
  emoji: string;
  count: number;
  isMine: boolean;
  identitiesVisible: boolean;
}

@Component({
  selector: 'discord-message-format',
  templateUrl: './discord-message-format.html',
  styleUrl: './discord-message-format.css',
  imports: [ServerConfigurationCard, OnceGallery,
    MessageActions, MessageSurface, EmojiPanelComponent,
    MessageReaction,
    UserDisplayComponent,
    MediaDisplayComponent,
    LinkPreviewCard,
    CommunityInviteCard,
    NgTemplateOutlet,
    MessageRow,
    GoogleIconComponent,
    HlmButtonImports,
    HlmDrawerImports,
    HlmSpinnerImports,
    EmojiDisplayComponent,
    EmojiSelectorComponent,
    ForwardedMessageCardComponent,
    MobileForwardMessageDrawerComponent,
    MarkdownRendererComponent,
    MessageComposer,
    PostEmbedCardComponent,
  ],
})
export class DiscordMessageFormatComponent
  extends UserMessageFormatBaseComponent
  implements AfterViewChecked, OnDestroy {
  readonly collapsedMessageLineLimit = 15;
  readonly longPressDuration = 500;
  readonly longPressHapticDuration = 10;

  readonly userService = inject(UserService);
  readonly messageService = inject(MessageService);
  readonly channelService = inject(ChannelService);
  readonly roleCatalog = inject(RoleCatalogService);
  private readonly clipboard = inject(Clipboard);
  private readonly overlays = inject(OverlayService);
  private readonly reportDialogService = inject(ReportDialogService);
  private readonly permissions = inject(PermissionService);

  private messageTextElement?: HTMLElement;
  private messageTextMeasurerElement?: HTMLElement;
  private messageTextMeasureValueElement?: HTMLElement;
  private messageTextMeasureButtonElement?: HTMLElement;
  private messageTextResizeObserver?: ResizeObserver;
  private measurementQueued = false;
  private isDestroyed = false;
  private lastMeasuredMessageID?: UUIDv7;
  private lastMeasuredMessageText?: string;
  private longPressTimeout: ReturnType<typeof setTimeout> | null = null;
  private longPressPointerID: number | null = null;
  private longPressStartX = 0;
  private longPressStartY = 0;
  private longPressTriggerElement?: HTMLElement;
  private longPressActionsRef?: OverlayRef<unknown>;
  private reactionLongPressTimeout: ReturnType<typeof setTimeout> | null = null;
  private reactionLongPressPointerID: number | null = null;
  private reactionLongPressStartX = 0;
  private reactionLongPressStartY = 0;
  private reactionLongPressTriggerElement?: HTMLElement;
  private reactionDetailsRef?: OverlayRef<unknown>;
  private suppressedReactionClick?: string;
  private suppressedReactionClickTimeout: ReturnType<typeof setTimeout> | null = null;

  @ViewChild('messageText') private readonly messageTextRef?: ElementRef<HTMLElement>;
  @ViewChild('messageTextMeasurer')
  private readonly messageTextMeasurerRef?: ElementRef<HTMLElement>;
  @ViewChild('messageTextMeasureValue')
  private readonly messageTextMeasureValueRef?: ElementRef<HTMLElement>;
  @ViewChild('messageTextMeasureButton')
  private readonly messageTextMeasureButtonRef?: ElementRef<HTMLElement>;
  @ViewChild('messageContainer', {read: ElementRef})
  private readonly messageContainerRef?: ElementRef<HTMLElement>;
  @ViewChild('messageActionsPopover')
  private readonly messageActionsPopoverRef?: TemplateRef<OverlayTemplateContext>;
  @ViewChild('reactionDetailsPopover')
  private readonly reactionDetailsPopoverRef?: TemplateRef<
    OverlayTemplateContext<ReactionDetailsData>
  >;
  @ViewChild('reactionDetailsDrawer')
  private readonly reactionDetailsDrawerRef?: HlmDrawer;
  @ViewChild('mobileForwardDrawer')
  private readonly mobileForwardDrawerRef?: MobileForwardMessageDrawerComponent;

  readonly isMessageExpanded = signal(false);
  readonly isMessageOverflowing = signal(false);
  readonly collapsedMessageText = signal('');
  readonly pinActionPending = signal(false);
  readonly deleteActionPending = signal(false);
  readonly reactionActionPending = signal(false);
  readonly isEditing = signal(false);
  readonly editingMessageText = signal('');
  readonly editActionPending = signal(false);
  readonly editError = signal<string | undefined>(undefined);
  readonly longPressActionsOpen = signal(false);
  readonly selectedReactionEmoji = signal<string | undefined>(undefined);

  readonly message = computed(() => {
    const inputMessage = this.selectedMessage();

    if (inputMessage) {
      return inputMessage;
    }

    const messageID = this.selectedMessageID();

    if (!messageID) {
      return undefined;
    }

    return this.messageService.getMessageByID(messageID);
  });

  private readonly injector = inject(Injector);
  private readonly expireAttachments = effect(() => {
    const message = this.message();
    if (!message?.expiresAtMs) return;
    for (const id of message.attachmentIDs ?? []) {
      this.injector.get(MediaService).expireMediaAsset(id, message.expiresAtMs);
    }
  });

  readonly parentMessageID = computed(() => this.message()?.parentMessageID);

  readonly parentMessage = computed(() => {
    const parentMessageID = this.parentMessageID();

    if (!parentMessageID) {
      return undefined;
    }

    return this.messageService.getMessageByID(parentMessageID);
  });

  readonly attachmentIDs = computed(() => {
    const message = this.message();
    return message?.forwardedMessage ? [] : (message?.attachmentIDs ?? []).filter((_,index)=>index !== message?.linkPreview?.image_attachment_index);
  });

  readonly localAttachmentPreviews = computed(() => {
    const message = this.message();
    return message?.forwardedMessage ? [] : message?.localAttachmentPreviews ?? [];
  });

  private readonly revealedLocalAttachmentUrls = signal<ReadonlySet<string>>(new Set());

  isLocalAttachmentSpoilerConcealed(preview: LocalMessageAttachmentPreview): boolean {
    return !!preview.spoilered && !this.revealedLocalAttachmentUrls().has(preview.url);
  }

  revealLocalAttachmentSpoiler(event: Event, url: string): void {
    event.preventDefault();
    event.stopPropagation();
    this.revealedLocalAttachmentUrls.update(urls => new Set([...urls, url]));
  }

  readonly forwardedMessage = computed(() => this.message()?.forwardedMessage);
  readonly sharedServer = computed(() => readServerConfiguration(this.message()?.message ?? ''));
  readonly communityInvite = computed(() => standaloneCommunityInvite(this.message()?.message ?? ''));
  readonly sharedPostID = computed(() => this.message()?.sharedPostID);

  readonly shareableMessage = computed<ShareableContent | undefined>(() => {
    const message = this.message();
    return message ? { kind: 'message', message } : undefined;
  });

  readonly displayedMessageText = computed(() => {
    const messageText = this.message()?.message ?? '';

    if (this.isMessageExpanded() || !this.isMessageOverflowing()) {
      return messageText;
    }

    return this.collapsedMessageText();
  });

  readonly messageTimestampMs = computed(() => {
    const timestamp = this.message()?.timestamp;
    return timestamp === undefined ? undefined : timestamp * 1000;
  });

  readonly isOwnMessage = computed(() =>
    this.message()?.isOwnMessage === true
      || (
        !this.message()?.isAnonymous
        && this.message()?.userID === this.userService.myUser()?.userID
      )
  );

  readonly canEditMessage = computed(() => {
    const message = this.message();

    return !!message?.messageID
      && message.deliveryStatus === 'delivered'
      && this.hasEffectiveChannelPermission(
        this.isOwnMessage() ? 'message.text.update' : 'message.text.update.any'
      );
  });

  readonly displayedEditedTimestamp = computed(() => {
    const editedOn = this.message()?.editedOn;

    return editedOn === undefined
      ? ''
      : epochSecondToDateTime(editedOn, 'local').toFormat("M/d/yyyy 'at' h:mm a");
  });

  readonly canDeleteMessage = computed(() => {
    const message = this.message();

    if (message?.isBlocked) {
      return false;
    }
    if (!message?.messageID) {
      return this.isOwnMessage() && message?.deliveryStatus === 'failed';
    }
    return this.hasEffectiveChannelPermission(
      this.isOwnMessage() ? 'message.delete' : 'message.delete.any'
    );
  });

  readonly canReportMessage = computed(() => {
    const message = this.message();

    return !this.isOwnMessage()
      && !!message?.messageID
      && message.deliveryStatus === 'delivered'
      && this.permissions.can('report.create');
  });

  readonly canAddReaction = computed(() =>
    !!this.message()?.messageID && this.hasEffectiveChannelPermission('message.reaction.create')
  );

  readonly canReplyToMessage = computed(() =>
    !!this.message()?.messageID
      && this.hasEffectiveChannelPermission('message.reply.create')
  );

  readonly canForwardMessage = computed(() =>
    !!this.message()?.messageID
      && this.hasEffectiveChannelPermission('message.forward')
  );

  readonly canTogglePinnedState = computed(() =>
    !!this.message()?.messageID
      && this.hasEffectiveChannelPermission(this.message()?.isPinned ? 'message.unpin' : 'message.pin')
  );

  canToggleReaction(reaction: DisplayedReaction): boolean {
    return this.hasEffectiveChannelPermission(
      reaction.isMine ? 'message.reaction.delete' : 'message.reaction.create'
    );
  }

  private hasEffectiveChannelPermission(action: string): boolean {
    const selected=this.message()?.channelID,central=selected?this.channelService.getChannelByID(selected):undefined;
    if((central?.kind==='dm'||central?.kind==='profile_chat')&&selected?.startsWith('scope_'))return central.currentUserPermissions?.includes(action)===true;
    if (!this.permissions.can(action)) {
      return false;
    }

    const channelID = this.message()?.channelID;
    const channel = channelID ? this.channelService.getChannelByID(channelID) : undefined;
    return (channel?.kind !== 'board' && channel?.kind !== 'profile_chat' && channel?.kind !== 'dm')
      || channel.currentUserPermissions?.includes(action) === true;
  }

  readonly selectedReactionUserIDs = computed(() => {
    const emoji = this.selectedReactionEmoji();
    const userIDs = emoji ? this.message()?.reactions?.[emoji] ?? [] : [];
    const myUserID = this.userService.myUser()?.userID;

    if (!myUserID || !userIDs.includes(myUserID)) {
      return userIDs;
    }

    return [myUserID, ...userIDs.filter(userID => userID !== myUserID)];
  });

  readonly displayedReactions = computed<DisplayedReaction[]>(() => {
    const message = this.message();
    if (!message) {
      return [];
    }
    if (message.isAnonymous || message.reactionSummaries) {
      return Object.entries(message.reactionSummaries ?? {}).map(([emoji, summary]) => ({
        emoji,
        count: summary.count,
        isMine: summary.isOwnReaction,
        identitiesVisible: false
      }));
    }

    const myUserID = this.userService.myUser()?.userID;
    return Object.entries(message.reactions ?? {}).map(([emoji, userIDs]) => ({
      emoji,
      count: userIDs.length,
      isMine: !!myUserID && userIDs.includes(myUserID),
      identitiesVisible: true
    }));
  });

  ngAfterViewChecked(): void {
    const messageTextElement = this.messageTextRef?.nativeElement;

    if (messageTextElement !== this.messageTextElement) {
      this.observeMessageTextElement(messageTextElement);
    }

    this.messageTextMeasurerElement = this.messageTextMeasurerRef?.nativeElement;
    this.messageTextMeasureValueElement = this.messageTextMeasureValueRef?.nativeElement;
    this.messageTextMeasureButtonElement = this.messageTextMeasureButtonRef?.nativeElement;

    const messageID = this.message()?.messageID;
    const messageText = this.message()?.message;

    if (messageID !== this.lastMeasuredMessageID || messageText !== this.lastMeasuredMessageText) {
      this.lastMeasuredMessageID = messageID;
      this.lastMeasuredMessageText = messageText;
      this.queueMessageOverflowMeasurement();
    }
  }

  ngOnDestroy(): void {
    this.isDestroyed = true;
    this.cancelLongPressTracking();
    this.cancelReactionLongPressTracking();
    this.clearSuppressedReactionClick();
    this.longPressActionsRef?.close();
    this.reactionDetailsRef?.close();
    this.reactionDetailsDrawerRef?.close();
    this.messageTextResizeObserver?.disconnect();
  }

  onMessagePointerDown(event: PointerEvent): void {
    const isLongPressTarget = this.isMessageLongPressTarget(event.target);

    if (
      this.message()?.isBlocked ||
      event.pointerType !== 'touch'
      || !event.isPrimary
      || event.button !== 0
      || this.isEditing()
      || (this.isInteractiveTarget(event.target) && !isLongPressTarget)
    ) {
      return;
    }

    this.cancelLongPressTracking();
    this.longPressPointerID = event.pointerId;
    this.longPressStartX = event.clientX;
    this.longPressStartY = event.clientY;
    this.longPressTriggerElement = event.currentTarget as HTMLElement;

    // Preview buttons need to receive the eventual click for a normal tap.
    // The message container still receives their bubbled pointer events for
    // long-press tracking, but pointer capture would retarget the click away
    // from the button.
    if (!isLongPressTarget) {
      this.longPressTriggerElement.setPointerCapture?.(event.pointerId);
    }

    this.longPressTimeout = setTimeout(() => {
      this.longPressTimeout = null;
      this.openLongPressActions();
    }, this.longPressDuration);
  }

  onMessagePointerMove(event: PointerEvent): void {
    if (event.pointerId !== this.longPressPointerID || !this.longPressTimeout) {
      return;
    }

    const movement = Math.hypot(
      event.clientX - this.longPressStartX,
      event.clientY - this.longPressStartY
    );

    if (movement > 10) {
      this.cancelLongPressTracking();
    }
  }

  onMessagePointerEnd(event: PointerEvent): void {
    if (event.pointerId === this.longPressPointerID) {
      this.cancelLongPressTracking();
    }
  }

  onMessageContextMenu(event: MouseEvent): void {
    if (this.longPressTimeout || this.longPressActionsOpen()) {
      event.preventDefault();
    }
  }

  private openLongPressActions(): void {
    const anchor = this.messageContainerRef?.nativeElement ?? this.longPressTriggerElement;
    const content = this.messageActionsPopoverRef;

    if (this.message()?.isBlocked || !anchor || !content || this.longPressActionsRef) {
      return;
    }

    const ref = this.overlays.openPopover(content, {
      anchor,
      placement: 'top',
      alignment: 'end',
      offset: 8,
      closeOnOutsideClick: true,
      closeOnBackdrop: true,
      closeOnEscape: true,
      hasBackdrop: true,
      backdrop: {
        darken: true,
        opacity: 0.64,
        blur: 6,
      },
      backdropSpotlightAnchor: anchor,
      ariaLabel: 'Message actions',
    });

    this.longPressActionsRef = ref;
    this.longPressActionsOpen.set(true);
    this.triggerLongPressHaptic();

    ref.afterClosed.subscribe(() => {
      if (this.longPressActionsRef === ref) {
        this.longPressActionsRef = undefined;
        this.longPressActionsOpen.set(false);
      }
    });
  }

  private triggerLongPressHaptic(): void {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
      return;
    }

    navigator.vibrate(this.longPressHapticDuration);
  }

  private cancelLongPressTracking(): void {
    if (this.longPressTimeout) {
      clearTimeout(this.longPressTimeout);
      this.longPressTimeout = null;
    }

    if (
      this.longPressTriggerElement
      && this.longPressPointerID !== null
      && this.longPressTriggerElement.hasPointerCapture?.(this.longPressPointerID)
    ) {
      this.longPressTriggerElement.releasePointerCapture(this.longPressPointerID);
    }

    this.longPressPointerID = null;
    this.longPressTriggerElement = undefined;
  }

  private isInteractiveTarget(target: EventTarget | null): boolean {
    return target instanceof Element && !!target.closest(
      'button, a, input, textarea, select, video, audio, [contenteditable="true"], [role="button"]'
    );
  }

  private isMessageLongPressTarget(target: EventTarget | null): boolean {
    return target instanceof Element
      && !!target.closest('[data-message-long-press-target]');
  }

  onReactionPointerDown(event: PointerEvent, emoji: string): void {
    if (!event.isPrimary || event.button !== 0 || this.reactionActionPending()) {
      return;
    }

    this.clearSuppressedReactionClick();
    this.cancelReactionLongPressTracking();
    this.reactionLongPressPointerID = event.pointerId;
    this.reactionLongPressStartX = event.clientX;
    this.reactionLongPressStartY = event.clientY;
    this.reactionLongPressTriggerElement = event.currentTarget as HTMLElement;
    this.reactionLongPressTriggerElement.setPointerCapture?.(event.pointerId);

    this.reactionLongPressTimeout = setTimeout(() => {
      this.reactionLongPressTimeout = null;

      if (this.openReactionDetails(emoji, this.reactionLongPressTriggerElement)) {
        this.suppressReactionClick(emoji);
        this.triggerLongPressHaptic();
      }
    }, this.longPressDuration);
  }

  onReactionPointerMove(event: PointerEvent): void {
    if (
      event.pointerId !== this.reactionLongPressPointerID
      || !this.reactionLongPressTimeout
    ) {
      return;
    }

    const movement = Math.hypot(
      event.clientX - this.reactionLongPressStartX,
      event.clientY - this.reactionLongPressStartY
    );

    if (movement > 10) {
      this.cancelReactionLongPressTracking();
    }
  }

  onReactionPointerEnd(event: PointerEvent): void {
    if (event.pointerId === this.reactionLongPressPointerID) {
      this.cancelReactionLongPressTracking();
      this.scheduleSuppressedReactionClickClear();
    }
  }

  onReactionContextMenu(event: MouseEvent): void {
    if (this.reactionLongPressTimeout || this.suppressedReactionClick) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  async onReactionClick(event: MouseEvent, emoji: string): Promise<void> {
    if (this.suppressedReactionClick === emoji) {
      event.preventDefault();
      event.stopPropagation();
      this.clearSuppressedReactionClick();
      return;
    }

    await this.toggleReaction(emoji);
  }

  onReactionDetailsDrawerClosed(): void {
    if (!this.reactionDetailsRef) {
      this.selectedReactionEmoji.set(undefined);
    }
  }

  isMyReactionUser(userID: string): boolean {
    return userID === this.userService.myUser()?.userID;
  }

  private openReactionDetails(emoji: string, anchor?: HTMLElement): boolean {
    if (!anchor || !(this.message()?.reactions?.[emoji]?.length)) {
      return false;
    }

    if (this.isMobileViewport()) {
      if (!this.reactionDetailsDrawerRef) {
        return false;
      }

      this.selectedReactionEmoji.set(emoji);
      this.reactionDetailsDrawerRef.open();
      return true;
    }

    const content = this.reactionDetailsPopoverRef;

    if (!content) {
      return false;
    }

    this.reactionDetailsRef?.close();
    this.selectedReactionEmoji.set(emoji);

    const ref = this.overlays.openPopover(content, {
      anchor,
      data: { emoji },
      placement: 'top',
      alignment: 'center',
      fallbackPlacements: ['bottom', 'left', 'right'],
      offset: 8,
      width: '280px',
      maxWidth: 'calc(100vw - 32px)',
      maxHeight: 'min(360px, calc(100vh - 32px))',
      closeOnOutsideClick: true,
      closeOnEscape: true,
      ariaLabel: `${emoji} reaction details`,
    });

    this.reactionDetailsRef = ref;

    ref.afterClosed.subscribe(() => {
      if (this.reactionDetailsRef === ref) {
        this.reactionDetailsRef = undefined;
        this.selectedReactionEmoji.set(undefined);
      }
    });

    return true;
  }

  private isMobileViewport(): boolean {
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 639px)').matches;
  }

  private cancelReactionLongPressTracking(): void {
    if (this.reactionLongPressTimeout) {
      clearTimeout(this.reactionLongPressTimeout);
      this.reactionLongPressTimeout = null;
    }

    if (
      this.reactionLongPressTriggerElement
      && this.reactionLongPressPointerID !== null
      && this.reactionLongPressTriggerElement.hasPointerCapture?.(
        this.reactionLongPressPointerID
      )
    ) {
      this.reactionLongPressTriggerElement.releasePointerCapture(
        this.reactionLongPressPointerID
      );
    }

    this.reactionLongPressPointerID = null;
    this.reactionLongPressTriggerElement = undefined;
  }

  private suppressReactionClick(emoji: string): void {
    this.clearSuppressedReactionClick();
    this.suppressedReactionClick = emoji;
  }

  private scheduleSuppressedReactionClickClear(): void {
    if (!this.suppressedReactionClick) {
      return;
    }

    if (this.suppressedReactionClickTimeout) {
      clearTimeout(this.suppressedReactionClickTimeout);
    }

    this.suppressedReactionClickTimeout = setTimeout(() => {
      this.suppressedReactionClick = undefined;
      this.suppressedReactionClickTimeout = null;
    });
  }

  private clearSuppressedReactionClick(): void {
    if (this.suppressedReactionClickTimeout) {
      clearTimeout(this.suppressedReactionClickTimeout);
      this.suppressedReactionClickTimeout = null;
    }

    this.suppressedReactionClick = undefined;
  }

  toggleMessageExpansion(): void {
    this.isMessageExpanded.update(isExpanded => !isExpanded);
    this.queueMessageOverflowMeasurement();
  }

  onReplyClick(originalEvent: MouseEvent): void {
    const message = this.message();
    const parentMessageID = message?.parentMessageID;

    if (!message?.messageID || !parentMessageID) {
      return;
    }

    this.replyClick.emit({
      messageID: message.messageID,
      parentMessageID,
      originalEvent
    });
  }

  onReplyActionClick(originalEvent: MouseEvent): void {
    const message = this.message();

    if (!message?.messageID || !this.canReplyToMessage()) {
      return;
    }

    this.replyActionClick.emit({
      messageID: message.messageID,
      originalEvent
    });
  }

  openForwardDialog(): void {
    const message = this.message();

    if (!message?.messageID || !this.canForwardMessage()) {
      return;
    }

    if (this.isMobileViewport()) {
      this.mobileForwardDrawerRef?.open();
      return;
    }

    this.overlays.openDialog(ForwardMessageDialogComponent, {
      panelClass: 'forward-message-overlay',
      width: 'min(520px, calc(100vw - 32px))',
      maxHeight: 'calc(100vh - 32px)',
      ariaLabel: 'Forward message',
      data: { content: { kind: 'message', message } },
    });
  }

  attachmentGridClass(attachments: readonly unknown[]): string {
    return `attachment-grid count-${attachments.length}`;
  }

  isImageAttachmentPreview(mimeType: string): boolean {
    return mimeType.startsWith('image/');
  }

  copyMessageText(): void {
    const messageText = this.message()?.message;

    if (messageText === undefined) {
      return;
    }

    if (!this.clipboard.copy(messageText)) {
      console.error('Failed to copy message text.');
    }
  }

  reportMessage(): void {
    const message = this.message();

    if (!message?.messageID || !this.canReportMessage()) {
      return;
    }

    this.reportDialogService.open({
      contentType: 'message',
      contentID: message.messageID,
      subjectLabel: 'this message',
    });
  }

  startEditing(): void {
    const message = this.message();

    if (!message || !this.canEditMessage() || this.editActionPending()) {
      return;
    }

    this.editingMessageText.set(message.message);
    this.editError.set(undefined);
    this.isEditing.set(true);
  }

  cancelEditing(): void {
    if (this.editActionPending()) {
      return;
    }

    this.isEditing.set(false);
    this.editingMessageText.set('');
    this.editError.set(undefined);
  }

  onEditingMessageTextChange(messageText: string): void {
    this.editingMessageText.set(messageText);
    this.editError.set(undefined);
  }

  async submitMessageEdit(messageText: string): Promise<void> {
    const message = this.message();

    if (
      !message?.messageID
      || !this.canEditMessage()
      || !this.isEditing()
      || this.editActionPending()
    ) {
      return;
    }

    if (messageText === message.message) {
      this.cancelEditing();
      return;
    }

    if (
      !messageText.trim()
      && (message.attachmentIDs?.length ?? 0) === 0
      && !message.forwardedMessage
      && !message.sharedPostID
    ) {
      this.editError.set('Message text cannot be empty.');
      return;
    }

    this.editActionPending.set(true);
    this.editError.set(undefined);

    try {
      await this.messageService.updateMessageInApi(
        message.channelID,
        message.messageID,
        { message: messageText }
      );
      this.isEditing.set(false);
      this.editingMessageText.set('');
    } catch (error) {reportError(error,'discord-message-format.ts:864');
      this.editError.set(
        error instanceof Error && error.message
          ? error.message
          : 'Failed to edit message.'
      );
      console.error('Failed to edit message.', error);
    } finally {
      this.editActionPending.set(false);
    }
  }

  async toggleMessagePinnedState(): Promise<void> {
    const message = this.message();

    if (!message?.messageID || !this.canTogglePinnedState() || this.pinActionPending()) {
      return;
    }

    this.pinActionPending.set(true);

    try {
      await this.messageService.updateMessageInApi(
        message.channelID,
        message.messageID,
        { isPinned: !message.isPinned }
      );
    } catch (error) {reportError(error,'discord-message-format.ts:891');
      console.error(`Failed to ${message.isPinned ? 'unpin' : 'pin'} message.`, error);
    } finally {
      this.pinActionPending.set(false);
    }
  }

  async deleteMessage(): Promise<void> {
    const message = this.message();

    if (!message || !this.canDeleteMessage() || this.deleteActionPending()) {
      return;
    }

    if (!message.messageID) {
      this.emitLocalMessageDelete(message);
      return;
    }

    this.deleteActionPending.set(true);

    try {
      await this.messageService.deleteMessageFromApi(
        message.channelID,
        message.messageID
      );
    } catch (error) {reportError(error,'discord-message-format.ts:917');
      console.error('Failed to delete message.', error);
    } finally {
      this.deleteActionPending.set(false);
    }
  }

  async addReaction(emoji: EmojiItem): Promise<void> {
    await this.setReactionState(emoji.emoji, true);
  }

  async toggleReaction(emoji: string): Promise<void> {
    const userID = this.userService.myUser()?.userID;
    const message = this.message();
    const hasReaction = message?.isAnonymous || !!message?.reactionSummaries
      ? message.reactionSummaries?.[emoji]?.isOwnReaction === true
      : !!userID && (message?.reactions?.[emoji] ?? []).includes(userID);

    await this.setReactionState(emoji, !hasReaction);
  }

  hasMyReaction(reactionUserIDs: readonly string[]): boolean {
    const userID = this.userService.myUser()?.userID;
    return !!userID && reactionUserIDs.includes(userID);
  }

  private async setReactionState(emoji: string, shouldReact: boolean): Promise<void> {
    const message = this.message();
    const userID = this.userService.myUser()?.userID;

    if (
      !message?.messageID
      || !userID
      || this.reactionActionPending()
      || !this.hasEffectiveChannelPermission(
        shouldReact ? 'message.reaction.create' : 'message.reaction.delete'
      )
    ) {
      return;
    }

    const existingReactionUserIDs = message.reactions?.[emoji] ?? [];
    const alreadyReacted = message.isAnonymous || !!message.reactionSummaries
      ? message.reactionSummaries?.[emoji]?.isOwnReaction === true
      : existingReactionUserIDs.includes(userID);

    if (alreadyReacted === shouldReact) {
      return;
    }

    this.reactionActionPending.set(true);
    this.applyLocalReactionState(message.messageID, emoji, userID, shouldReact);

    try {
      await this.messageService.updateMessageInApi(
        message.channelID,
        message.messageID,
        {
          reaction: { emoji, active: shouldReact },
        }
      );
    } catch (error) {reportError(error,'discord-message-format.ts:978');
      this.applyLocalReactionState(message.messageID, emoji, userID, !shouldReact);
      console.error(`Failed to ${shouldReact ? 'add' : 'remove'} message reaction.`, error);
    } finally {
      this.reactionActionPending.set(false);
    }
  }

  private applyLocalReactionState(
    messageID: UUIDv7,
    emoji: string,
    userID: Parameters<MessageService['addReaction']>[2],
    shouldReact: boolean
  ): void {
    if (shouldReact) {
      this.messageService.addReaction(messageID, emoji, userID);
      return;
    }

    this.messageService.removeReaction(messageID, emoji, userID);
  }

  protected override onMessageIDChanged(
    _previousMessageID: UUIDv7 | undefined,
    _nextMessageID: UUIDv7 | undefined
  ): void {
    this.cancelLongPressTracking();
    this.cancelReactionLongPressTracking();
    this.clearSuppressedReactionClick();
    this.longPressActionsRef?.close();
    this.reactionDetailsRef?.close();
    this.reactionDetailsDrawerRef?.close();
    this.selectedReactionEmoji.set(undefined);
    this.isMessageExpanded.set(false);
    this.isMessageOverflowing.set(false);
    this.isEditing.set(false);
    this.editingMessageText.set('');
    this.editError.set(undefined);
  }

  private observeMessageTextElement(messageTextElement?: HTMLElement): void {
    this.messageTextResizeObserver?.disconnect();
    this.messageTextResizeObserver = undefined;
    this.messageTextElement = messageTextElement;

    if (messageTextElement && typeof ResizeObserver !== 'undefined') {
      this.messageTextResizeObserver = new ResizeObserver(() => {
        this.queueMessageOverflowMeasurement();
      });
      this.messageTextResizeObserver.observe(messageTextElement);
    }

    this.queueMessageOverflowMeasurement();
  }

  private queueMessageOverflowMeasurement(): void {
    if (this.measurementQueued) {
      return;
    }

    this.measurementQueued = true;

    queueMicrotask(() => {
      this.measurementQueued = false;

      if (this.isDestroyed) {
        return;
      }

      this.updateMessageOverflowState();
    });
  }

  private updateMessageOverflowState(): void {
    if (!this.messageTextElement) {
      this.isMessageOverflowing.set(false);
      this.collapsedMessageText.set('');
      return;
    }

    const messageText = this.message()?.message ?? '';
    const isOverflowing = !this.messageFitsCollapsedLineLimit(messageText, false);

    this.isMessageOverflowing.set(isOverflowing);

    if (isOverflowing) {
      this.collapsedMessageText.set(this.truncatedMessageText(messageText));
      return;
    }

    this.collapsedMessageText.set(messageText);
  }

  private truncatedMessageText(messageText: string): string {
    let low = 0;
    let high = messageText.length;
    let best = '...';

    while (low <= high) {
      const midpoint = Math.floor((low + high) / 2);
      const candidate = this.truncatedMessageCandidate(messageText, midpoint);

      if (this.messageFitsCollapsedLineLimit(candidate, true)) {
        best = candidate;
        low = midpoint + 1;
      } else {
        high = midpoint - 1;
      }
    }

    return best;
  }

  private truncatedMessageCandidate(messageText: string, length: number): string {
    return `${messageText.slice(0, length).trimEnd()}...`;
  }

  private messageFitsCollapsedLineLimit(messageText: string, includeButton: boolean): boolean {
    if (
      !this.messageTextMeasurerElement ||
      !this.messageTextMeasureValueElement ||
      !this.messageTextMeasureButtonElement
    ) {
      return true;
    }

    this.messageTextMeasurerElement.style.width = `${this.messageTextElement?.clientWidth ?? 0}px`;
    this.messageTextMeasureValueElement.textContent = messageText;
    this.messageTextMeasureButtonElement.style.display = includeButton ? '' : 'none';

    const lineHeight = this.messageTextLineHeight(this.messageTextMeasurerElement);
    const maximumCollapsedHeight = lineHeight * this.collapsedMessageLineLimit;
    const renderedHeight = this.messageTextMeasurerElement.getBoundingClientRect().height;

    return renderedHeight <= maximumCollapsedHeight + 1;
  }

  private messageTextLineHeight(messageTextElement: HTMLElement): number {
    const styles = getComputedStyle(messageTextElement);
    const lineHeight = Number.parseFloat(styles.lineHeight);

    if (Number.isFinite(lineHeight)) {
      return lineHeight;
    }

    const fontSize = Number.parseFloat(styles.fontSize);

    return Number.isFinite(fontSize) ? fontSize * 1.1 : 17.6;
  }
}
