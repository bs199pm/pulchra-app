import {VoiceHistoryEvent} from '../voice-history-event.component';
import {CommandDisplayedDirective} from '@core/directives/command-displayed.directive';
import {VISIBLE_CHANNEL_AT_LATEST, MessageViewport, type MessageReadingPosition, MESSAGE_PAGE_EDGE_PX, findMessageElement} from '../message-viewport';
import {MessageArrivalsDirective} from '../message-arrivals.directive';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {channelVoiceHistory, pinHistoryEvent} from '../channel-voice-history';
import {DOCUMENT} from '@angular/common';
import {AppNotificationService} from '@core/services/app-notification.service';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  linkedSignal,
  afterRenderEffect,
  DestroyRef,
  ElementRef,
  output,
  viewChild,
  effect,
  inject,
  input,
} from '@angular/core';
import {HlmAlertImports} from '@spartan-ng/helm/alert';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmEmptyImports} from '@spartan-ng/helm/empty';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import type {BoardMessage} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {MessageDraftsService} from '@core/services/message-drafts.service';
import {LoginService} from '@core/services/login.service';
import {GoogleIcon} from '@shared/components/google-icon/google-icon.component';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideHash} from '@ng-icons/lucide';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import {SendMessage} from '@shared/components/send-message/send-message.component';
import {UserMessage} from '@shared/components/user-message/user-message.component';
import {UsersTyping} from '@shared/components/users-typing/users-typing.component';
import {ChannelEvent} from '@shared/components/channel-event/channel-event.component';
import {messageDisplayItems} from '../message-display-items';

@Component({
  selector: 'channel-messages-tab',
  host: {'(document:visibilitychange)': 'onVisibilityChange()'},
  imports: [VoiceHistoryEvent,
    MessageArrivalsDirective,
    NotificationSeenDirective,
    CommandDisplayedDirective,
    HlmAlertImports,
    HlmButtonImports,
    HlmEmptyImports,
    HlmSpinnerImports,
    SkeletonLayout,
    GoogleIcon,
    NgIcon,
    MediaDisplay,
    SendMessage,
    UserMessage,
    UsersTyping,
    ChannelEvent,
  ],
  templateUrl: './channel-messages-tab.component.html',
  providers: [provideIcons({lucideHash})],
  styleUrls: ['../message-presentation.css', './channel-messages-tab.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelMessagesTab {
  protected readonly notificationCommunity = inject(PrototypeCoordinator).activeCommunity;
  private readonly appNotifications = inject(AppNotificationService);
  readonly boards = inject(MessageBoardService);
  private readonly document = inject(DOCUMENT);
  private readonly login = inject(LoginService);
  readonly channelID = input.required<string>();
  readonly selectedMessageID = input<string | null>(null);
  readonly active = input(true);
  readonly emptyHeading = input<string | null>(null);
  readonly messageSelected = output<string | null>();
  readonly messageArea = viewChild<ElementRef<HTMLElement>>('messageArea');
  private readonly composer = viewChild(SendMessage);
  hasUnsavedChanges(): boolean {const composer = this.composer(); return !!composer && (!!composer.messageText().trim() || composer.attachments().length > 0 || !!this.replyingTo());}
  isPending(): boolean {const composer = this.composer(); return !!composer && (composer.importingAttachment() || composer.sending());}
  readonly messageContent = viewChild<ElementRef<HTMLElement>>('messageContent');
  private readonly viewport = new MessageViewport();
  readonly highlightedMessageID = this.viewport.highlightedMessageID;
  readonly atBottom = this.viewport.atBottom;
  readonly showJumpToLatest = this.viewport.showJumpToLatest;
  readonly newMessageCount = this.viewport.newMessageCount;
  private currentChannel: string | null = null;
  private initialized = false;
  private measuredScrollHeight = 0;
  private measuredClientHeight = 0;
  private returningPosition: MessageReadingPosition | null = null;
  private wasActive = false;
  private handledTarget: string | null = null;
  private readonly visibleAtLatest = inject(VISIBLE_CHANNEL_AT_LATEST);
  private readTimer: ReturnType<typeof setTimeout> | null = null;
  private newerFrame = 0;
  readonly channel = computed(() => this.boards.selectedChannel());
  readonly emptyAnimatedIcon = viewChild<MediaDisplay>('emptyAnimatedIcon');
  private readonly drafts = inject(MessageDraftsService);
  private readonly draft = computed(() => this.drafts.forBoard(this.channelID()));
  get replyingTo() { return this.draft().replyTo; }
  private readonly boardPosts = computed(() =>
    this.composer()?.timelineMessages(this.channelID()) ?? this.boards.messages().filter((message) => message.channelID === this.channelID()),
  );
  private readonly history = channelVoiceHistory(() => this.active() && !this.login.shielded() &&
    this.channel()?.channelID === this.channelID() && this.boards.messageLoadState() === 'ready' ? this.channelID() : null);
  private readonly loadedMessages = computed(() => {
    const pins = this.channel()?.channelID === this.channelID() ? this.boards.pinEvents?.() ?? [] : [];
    return this.history.timeline(this.boardPosts(), pins.map(pinHistoryEvent));
  });
  // The host pages channel history, but session-local private replies also enter
  // this timeline. Page the combined view before creating message components.
  // Start with a small batch. ResizeObserver adds rows until the viewport and
  // its scroll buffer are full, including on tall displays or after resizing.
  private readonly renderBatchSize = 2;
  private readonly latestRowCount = linkedSignal({
    source: this.channelID, computation: () => this.renderBatchSize,
  });
  private readonly firstReadingID = linkedSignal<string, string | null>({
    source: this.channelID, computation: () => null,
  });
  private readonly extraViewportRows = linkedSignal({source: this.channelID, computation: () => 0});
  private readonly pageStart = computed(() => {
    const rows = this.loadedMessages(), first = this.firstReadingID();
    const latest = Math.max(0, rows.length - this.latestRowCount());
    const anchor = first ? rows.findIndex(row => row.messageID === first) : -1;
    return anchor < 0 ? latest : Math.min(latest, anchor);
  });
  // Keep the measured viewport plus overscan mounted as its leading row moves.
  // Host pages stay in memory so reversing direction does not refetch history.
  private readonly pageEnd = computed(() => Math.min(this.loadedMessages().length,
    this.pageStart() + Math.max(24, this.latestRowCount() + 8) + this.extraViewportRows()));
  readonly messages = computed(() => this.loadedMessages().slice(this.pageStart(), this.pageEnd()));
  private readonly loadedIDs = computed(() => this.loadedMessages().map(row => row.messageID));
  readonly hasOlderMessages = computed(() => this.pageStart() > 0 || this.boards.hasOlderMessages() || !!this.history.cursor());
  async loadOlderMessages(): Promise<void> {
    const channel = this.channelID(), start = this.pageStart();
    if (start > 0) {
      this.firstReadingID.set(this.loadedMessages()[Math.max(0, start - this.renderBatchSize)].messageID);
      return;
    }
    const first = this.loadedMessages()[0]?.messageID;
    const leading = this.firstReadingID();
    await this.fetchOlderMessages(channel);
    if (channel === this.channelID() && leading === this.firstReadingID() &&
        first && this.loadedMessages()[0]?.messageID !== first) {
      const previous = this.loadedIDs().indexOf(first);
      this.firstReadingID.set(this.loadedMessages()[Math.max(0, previous - this.renderBatchSize)]?.messageID ?? null);
    }
  }
  private async fetchOlderMessages(channel: string): Promise<void> {
    await this.history.loadOlder();
    if (channel !== this.channelID()) return;
    if (this.boards.hasOlderMessages()) await this.boards.loadOlderMessages();
  }
  readonly displayItems = computed(() => messageDisplayItems(this.messages()).map(item => ({...item,
    key: 'system' in item.message ? item.message.messageID : this.composer()?.timelineKey(item.message) ?? item.message.messageID})));

  constructor() {
    afterRenderEffect(() => this.reconcileScroll());
    effect(onCleanup => {
      const area = this.messageArea()?.nativeElement;
      const content = this.messageContent()?.nativeElement;
      if (!area || !content || typeof ResizeObserver === 'undefined') return;
      let fillFrame = 0;
      const needsRows = () => area.isConnected && this.active() && this.initialized &&
        this.currentChannel === this.channelID() && (this.pageStart() > 0 || this.pageEnd() < this.loadedMessages().length) &&
        area.clientHeight > 0 && area.scrollHeight < area.clientHeight + MESSAGE_PAGE_EDGE_PX;
      const observer = new ResizeObserver(() => {
        if (!area.isConnected || !this.active() || !this.initialized || this.currentChannel !== this.channelID()) return;
        if (!fillFrame && needsRows()) {
          fillFrame = requestAnimationFrame(() => {
            fillFrame = 0;
            if (!needsRows()) return;
            if (this.viewport.followedLatest) this.latestRowCount.update(count => count + this.renderBatchSize);
            else if (this.pageEnd() < this.loadedMessages().length) this.extraViewportRows.update(count => count + this.renderBatchSize);
            else if (this.pageStart() > 0) void this.loadOlderMessages();
          });
        }
        this.viewport.restore(area);
        this.updatePosition();
      });
      observer.observe(area); observer.observe(content);
      onCleanup(() => { observer.disconnect(); cancelAnimationFrame(fillFrame); });
    });
    inject(DestroyRef).onDestroy(() => { this.cancelReadTimer(); cancelAnimationFrame(this.newerFrame); this.viewport.destroy(); });
  }

  private reconcileScroll(): void {
    const channel = this.channelID();
    const active = this.active();
    const state = this.boards.messageLoadState();
    this.messages();
    const target = this.selectedMessageID();
    const area = this.messageArea()?.nativeElement;
    // Read these even during loading so older-page completion resumes a pending jump.
    const more = this.boards.hasOlderMessages() || !!this.history.cursor();
    const loadingOlder = this.boards.olderMessagesLoading();
    const historyError = this.boards.olderMessagesError();
    if (!active) { this.cancelReadTimer(); this.wasActive = false; this.viewport.smoothScrollTarget = null; return; }
    if (channel !== this.currentChannel || !this.wasActive) {
      this.cancelReadTimer();
      this.currentChannel = channel;
      this.wasActive = true;
      this.initialized = false;
      this.handledTarget = null;
      this.viewport.reset(target);
      this.returningPosition = target ? null : this.boards.readingPosition(channel);
      if (this.returningPosition) this.viewport.resume(this.returningPosition);
    }
    if (!area?.isConnected || state !== 'ready') { this.cancelReadTimer(); return; }
    const wanted = target && target !== this.handledTarget ? target :
      (!this.returningPosition?.followedLatest && this.returningPosition?.anchor?.id);
    if (wanted && !this.messageElement(wanted)) {
      const index = this.loadedIDs().indexOf(wanted);
      if (index >= 0) {
        this.firstReadingID.set(this.loadedMessages()[Math.max(0, index - this.renderBatchSize)].messageID);
        return;
      }
    }
    if (!target && this.returningPosition?.anchor && !this.returningPosition.followedLatest
        && !this.messageElement(this.returningPosition.anchor.id) && more && !historyError) {
      if (!loadingOlder) void this.fetchOlderMessages(channel);
      return;
    }
    this.returningPosition = null;
    if (target && this.handledTarget !== target) {
      this.viewport.targetAnchor = null;
      this.viewport.smoothScrollTarget = null;
      const row = this.messageElement(target);
      if (row) {
        this.viewport.showTarget(area, target);
        this.handledTarget = target;
        this.initialized = true;
        this.viewport.observeMessages(this.loadedIDs());
        this.updatePosition();
      } else if (more) {
        if (!loadingOlder && !historyError) void this.fetchOlderMessages(channel);
      } else {
        this.handledTarget = target;
        this.appNotifications.sendAppNotification({level: 'error', message: 'That message is unavailable in this channel. It may have been deleted or is not synced yet.'});
        this.initialized = true;
        this.viewport.followedLatest = true;
        this.viewport.scrollToLatest(area);
        this.updatePosition();
      }
      return;
    }
    if (!target) { this.handledTarget = null; this.viewport.targetAnchor = null; }
    this.viewport.observeMessages(this.loadedIDs());
    this.viewport.restore(area);
    this.initialized = true;
    this.updatePosition();
  }

  onVisibilityChange(): void {
    if (this.document.hidden) this.cancelReadTimer();
    else if (this.active() && this.initialized) this.updatePosition();
  }

  onViewportInteraction(wheel?: WheelEvent): void {
    this.viewport.targetAnchor = null;
    if (wheel && wheel.deltaY > 0) {
      this.queueNewerRows();
    } else {
      cancelAnimationFrame(this.newerFrame);
      this.newerFrame = 0;
    }
  }

  // Refill ahead of continued downward travel between wheel events. Waiting
  // for the physical bottom clips the remainder of a large wheel delta.
  private queueNewerRows(): void {
    if (this.newerFrame || this.pageEnd() >= this.loadedMessages().length) return;
    const channel = this.channelID();
    this.newerFrame = requestAnimationFrame(() => {
      this.newerFrame = 0;
      const area = this.messageArea()?.nativeElement;
      if (!area?.isConnected || !this.active() || this.channelID() !== channel ||
          this.pageEnd() >= this.loadedMessages().length ||
          area.scrollHeight - area.clientHeight - area.scrollTop > Math.max(240, area.clientHeight / 2)) return;
      const rows = area.querySelectorAll<HTMLElement>('[data-message-id]');
      const lastToRemove = rows[this.renderBatchSize - 1];
      if (lastToRemove && lastToRemove.getBoundingClientRect().bottom <= area.getBoundingClientRect().top) {
        this.firstReadingID.set(this.loadedMessages()[this.pageStart() + this.renderBatchSize].messageID);
      } else {
        this.extraViewportRows.update(count => count + this.renderBatchSize);
      }
      this.queueNewerRows();
    });
  }

  onScroll(): void {
    if (!this.active() || !this.initialized || this.currentChannel !== this.channelID()) return;
    const targetArea = this.messageArea()?.nativeElement;
    if (targetArea) this.viewport.restoreTarget(targetArea);
    this.updatePosition();
    if (this.viewport.followedLatest && !this.selectedMessageID()) {
      this.firstReadingID.set(null);
    } else if (!this.firstReadingID()) {
      this.firstReadingID.set(this.messages()[0]?.messageID ?? null);
    }
    const area = this.messageArea()?.nativeElement;
    if (area && !this.viewport.followedLatest && this.viewport.smoothScrollTarget === null) {
      if (area.scrollTop <= MESSAGE_PAGE_EDGE_PX && !this.boards.olderMessagesError()) {
        void this.loadOlderMessages();
      } else if (this.pageEnd() < this.loadedMessages().length &&
                 area.scrollHeight - area.clientHeight - area.scrollTop <= MESSAGE_PAGE_EDGE_PX) {
        this.queueNewerRows();
      }
    }
  }

  onScrollEnd(): void {
    this.viewport.smoothScrollTarget = null;
    if (this.active() && this.initialized) this.updatePosition();
  }

  private updatePosition(): void {
    this.cancelReadTimer();
    const area = this.messageArea()?.nativeElement;
    // A board retained during management is not a viewed/read conversation.
    if (!area?.isConnected || this.currentChannel !== this.channelID() || this.returningPosition) return;
    // A queued scroll event can arrive after content grows but before ResizeObserver.
    // Restore the previous reading intent before interpreting that new geometry.
    if (area.scrollHeight !== this.measuredScrollHeight || area.clientHeight !== this.measuredClientHeight) {
      this.viewport.restore(area);
    }
    this.measuredScrollHeight = area.scrollHeight;
    this.measuredClientHeight = area.clientHeight;
    this.viewport.updatePosition(area, this.pageEnd() === this.loadedMessages().length);
    this.boards.rememberReadingPosition(this.channelID(), this.viewport.readingPosition());
    if (this.viewport.followedLatest) {
      const last = this.boards.messages().filter(message => message.channelID === this.channelID() && message.state === 'ready').at(-1);
      if (this.active() && !this.document.hidden && !this.login.shielded() && last?.sequence) {
        const channel = this.channelID();
        this.visibleAtLatest.set(channel);
        // Read receipts are durable writes. Coalesce them after conversation
        // activity instead of making each arrival compete with the next send.
        this.readTimer = setTimeout(() => {
          this.readTimer = null;
          if (!area.isConnected || !this.active() || this.document.hidden || this.login.shielded()
              || channel !== this.channelID() || !this.viewport.followedLatest) return;
          const rows = this.boards.messages().filter(message => message.channelID === channel);
          if (rows.some(message => message.state === 'pending')
              || rows.filter(message => message.state === 'ready').at(-1)?.messageID !== last.messageID) return;
          void this.boards.markChannelRead(channel, last.messageID);
        }, 2000);
      }
    }

  }

  private cancelReadTimer(): void {
    this.visibleAtLatest.update(id => id === this.currentChannel ? null : id);
    if (this.readTimer !== null) clearTimeout(this.readTimer);
    this.readTimer = null;
  }

  private messageElement(id: string): HTMLElement | undefined {
    return findMessageElement(this.messageArea()?.nativeElement, id);
  }

  jumpToLatest(smooth = false): void {
    // A pending send may finish after the user has opened another channel tab.
    if (!this.active()) return;
    this.firstReadingID.set(null);
    this.handledTarget = this.selectedMessageID();
    this.messageSelected.emit(null);
    const area = this.messageArea()?.nativeElement;
    if (area) this.viewport.jumpToLatest(area, smooth);
    this.updatePosition();
  }

  jumpToMessage(id: string): void {
    this.handledTarget = null;
    this.messageSelected.emit(id);
  }

  beginReply(message: BoardMessage): void {
    this.replyingTo.set(message);
  }

  dismissPrivateReply(id: string): void {
    this.composer()?.dismissEphemeralReply(id);
  }
}
