import {VoiceHistoryEvent} from '../voice-history-event.component';
import {CommandDisplayedDirective} from '@core/directives/command-displayed.directive';
import {VISIBLE_CHANNEL_AT_LATEST, MessageViewport, type MessageReadingPosition, MESSAGE_PAGE_EDGE_PX, findMessageElement} from '../message-viewport';
import {MessageArrivalsDirective} from '../message-arrivals.directive';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {channelVoiceHistory, pinHistoryEvent, type VoiceEvent} from '../channel-voice-history';
import {DOCUMENT} from '@angular/common';
import {AppNotificationService} from '@core/services/app-notification.service';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  linkedSignal,
  signal,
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
  private lastTop = 0;
  private wheelingUp = false;
  private wheelFrame = 0;
  private wheelRemaining = 0;
  private wheelUntil = 0;
  private pendingPosition: MessageReadingPosition | null = null;
  private readonly heights = linkedSignal({source: this.channelID, computation: () => new Map<string, number>()});
  private readonly viewportHeight = signal(this.document.documentElement.clientHeight);
  private readonly estimatedHeight = linkedSignal<string, number | null>({source: this.channelID, computation: () => null});
  private readonly overscan = 8;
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
    return this.history.timeline(this.boardPosts(), pins.map(pinHistoryEvent), this.boards.hasOlderMessages());
  });
  // The host pages channel history, but session-local private replies also enter
  // this timeline. Page the combined view before creating message components.
  // Mount about one screen of ordinary posts on entry. Keep the initial
  // work bounded for media-heavy channels and use small steps for scrolling.
  private readonly renderBatchSize = 2;
  private readonly latestRowCount = linkedSignal({
    source: this.channelID, computation: () => Math.max(this.renderBatchSize,
      Math.min(16, Math.ceil(this.document.documentElement.clientHeight / 80))),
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
    this.pageStart() + Math.max(24, this.latestRowCount() + 2 * this.overscan) + this.extraViewportRows()));
  // Only text rows contribute to the base estimate. A tall card near the
  // bottom should not inflate the height of every unseen message.
  private rowHeight(row: BoardMessage | VoiceEvent): number {
    const measured = this.heights().get(row.messageID);
    if (measured !== undefined) return measured;
    const text = this.estimatedHeight() ?? 30;
    if ('system' in row) return text;
    const count = row.attachmentIDs?.length ?? 0;
    if (!count && !row.pendingBotCard && !row.embed) return text;
    const screen = this.viewportHeight();
    const frame = Math.min(360, Math.max(180, screen * 0.30));
    if (row.embed || row.pendingBotCard || count === 1) return text + frame;
    if (count === 2) return text + Math.min(280, Math.max(160, screen * 0.24));
    return text + screen * 0.40;
  }

  readonly padding = computed(() => {
    const rows = this.loadedMessages(), start = this.pageStart(), end = this.pageEnd();
    let top = 0, bottom = 0;
    for (let i = 0; i < start; i++) top += this.rowHeight(rows[i]);
    for (let i = end; i < rows.length; i++) bottom += this.rowHeight(rows[i]);
    return {top, bottom};
  });

  private measureRows(area: HTMLElement): void {
    let previousBottom: number | undefined;
    for (const row of area.querySelectorAll<HTMLElement>('[data-message-id]')) {
      const rect = row.getBoundingClientRect();
      const height = previousBottom === undefined ? rect.height : rect.bottom - previousBottom;
      if (height > 0) this.heights().set(row.dataset['messageId']!, height);
      previousBottom = rect.bottom;
    }
  }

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
  readonly displayItems = computed(() => {
    // Include both neighbours when grouping so moving the window does not
    // add an author header to a continuation or drop a date divider.
    const start = this.pageStart(), end = this.pageEnd();
    const from = Math.max(0, start - 1);
    return messageDisplayItems(this.loadedMessages().slice(from, end + 1))
      .slice(start - from, end - from)
      .map(item => ({...item, key: 'system' in item.message ? item.message.messageID :
        this.composer()?.timelineKey(item.message) ?? item.message.messageID}));
  });

  constructor() {
    afterRenderEffect(() => this.reconcileScroll());
    effect(onCleanup => {
      const area = this.messageArea()?.nativeElement;
      const content = this.messageContent()?.nativeElement;
      if (!area || !content || typeof ResizeObserver === 'undefined') return;
      let fillFrame = 0;
      const needsRows = () => area.isConnected && this.active() && this.initialized &&
        this.currentChannel === this.channelID() && (this.pageStart() > 0 || this.pageEnd() < this.loadedMessages().length) &&
        area.clientHeight > 0 && area.scrollHeight - this.padding().top - this.padding().bottom < area.clientHeight + 2 * MESSAGE_PAGE_EDGE_PX;
      const observer = new ResizeObserver(() => {
        if (!area.isConnected || !this.active() || !this.initialized || this.currentChannel !== this.channelID()) return;
        this.viewportHeight.set(this.document.documentElement.clientHeight);
        this.measureRows(area);
        // Freeze the estimate once the initial viewport is filled. Recomputing
        // it on every window shift would resize all unseen history at once.
        if (this.estimatedHeight() === null && this.viewport.followedLatest && !needsRows() &&
            area.clientHeight > 0 && this.messages().length >= this.overscan) {
          const plain = this.messages().filter(row => !('system' in row) && !row.pendingBotCard &&
            !row.embed && !row.attachmentIDs?.length && !row.linkPreview);
          if (plain.length) {
            const total = plain.reduce((sum, row) => sum + this.rowHeight(row), 0);
            this.estimatedHeight.set(total / plain.length);
          }
        }
        if (!fillFrame && needsRows()) {
          fillFrame = requestAnimationFrame(() => {
            fillFrame = 0;
            if (!needsRows()) return;
            if (this.viewport.followedLatest) this.latestRowCount.update(count => count + this.renderBatchSize);
            else if (this.pageEnd() < this.loadedMessages().length) this.extraViewportRows.update(count => count + this.renderBatchSize);
            else if (this.pageStart() > 0) void this.loadOlderMessages();
          });
        }
        this.updatePosition(true);
      });
      observer.observe(area); observer.observe(content);
      onCleanup(() => { observer.disconnect(); cancelAnimationFrame(fillFrame); });
    });
    inject(DestroyRef).onDestroy(() => { this.stopWheel(); this.cancelReadTimer(); this.viewport.destroy(); });
  }

  private reconcileScroll(): void {
    const channel = this.channelID();
    const active = this.active();
    const state = this.boards.messageLoadState();
    this.messages();
    this.padding();
    const target = this.selectedMessageID();
    const area = this.messageArea()?.nativeElement;
    // Read these even during loading so older-page completion resumes a pending jump.
    const more = this.boards.hasOlderMessages() || !!this.history.cursor();
    const loadingOlder = this.boards.olderMessagesLoading();
    const historyError = this.boards.olderMessagesError();
    if (!active) { this.stopWheel(); this.cancelReadTimer(); this.wasActive = false; this.viewport.smoothScrollTarget = null; return; }
    if (channel !== this.currentChannel || !this.wasActive) {
      this.cancelReadTimer();
      this.pendingPosition = null;
      this.stopWheel();
      this.wheelingUp = false;
      this.currentChannel = channel;
      this.wasActive = true;
      this.initialized = false;
      this.handledTarget = null;
      this.viewport.reset(target);
      this.returningPosition = target ? null : this.boards.readingPosition(channel);
      if (this.returningPosition) this.viewport.resume(this.returningPosition);
    }
    if (!area?.isConnected || state !== 'ready') { this.cancelReadTimer(); return; }
    this.measureRows(area);
    if (this.pendingPosition) {
      this.viewport.resume(this.pendingPosition);
      this.pendingPosition = null;
    }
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
    this.initialized = true;
    this.updatePosition(true);
  }

  onVisibilityChange(): void {
    if (this.document.hidden) this.cancelReadTimer();
    else if (this.active() && this.initialized) this.updatePosition();
  }

  onViewportInteraction(wheel?: WheelEvent): void {
    this.wheelingUp = !!wheel && wheel.deltaY < 0 && !wheel.ctrlKey;
    this.viewport.targetAnchor = null;
    const area = this.messageArea()?.nativeElement;
    // Leave fine-grained input, nested controls and browser zoom alone.
    if (!wheel?.cancelable || wheel.defaultPrevented || wheel.ctrlKey || wheel.shiftKey ||
        wheel.deltaMode !== 0 || Math.abs(wheel.deltaY) < 60 || wheel.deltaX ||
        !area || !this.active() || !this.initialized ||
        this.document.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.stopWheel();
      return;
    }
    wheel.preventDefault();
    // Carry only a short distance forward. Reverse immediately, and never
    // replay unused movement after reaching the edge of a history page.
    if (this.wheelRemaining * wheel.deltaY < 0) this.stopWheel();
    const limit = Math.floor(area.clientHeight * 2 / 3);
    this.wheelRemaining = Math.max(-limit, Math.min(limit, this.wheelRemaining + wheel.deltaY));
    const start = performance.now();
    this.wheelUntil = start + 64;
    if (this.wheelFrame) return;
    let last = start - 8;
    const advance = (now: number) => {
      this.wheelFrame = 0;
      const remaining = this.wheelRemaining;
      const step = now >= this.wheelUntil ? remaining :
        remaining * Math.max(1, now - last) / (this.wheelUntil - last);
      last = now;
      const before = area.scrollTop;
      area.scrollTop += step;
      const moved = area.scrollTop - before;
      // Save this frame's anchor before a window shift can restore the prior one.
      if (moved) this.onScroll();
      this.wheelRemaining = remaining - moved;
      if (!moved || Math.abs(this.wheelRemaining) < 1 || area.scrollTop <= 0 ||
          area.scrollTop + area.clientHeight >= area.scrollHeight) this.wheelRemaining = 0;
      else this.wheelFrame = requestAnimationFrame(advance);
    };
    this.wheelFrame = requestAnimationFrame(advance);
  }

  private stopWheel(): void {
    cancelAnimationFrame(this.wheelFrame);
    this.wheelFrame = this.wheelRemaining = 0;
  }

  onScroll(): void {
    const area = this.messageArea()?.nativeElement;
    if (!area || !this.active() || !this.initialized || this.currentChannel !== this.channelID()) return;
    this.viewport.restoreTarget(area);
    const previous = this.lastTop;
    if (area.scrollTop === previous && area.scrollHeight === this.measuredScrollHeight &&
        area.clientHeight === this.measuredClientHeight) return;
    // A coalesced wheel burst can cross a whole history page in one frame.
    // Leave a third of the last screen in view without limiting thumb drags.
    if (this.wheelingUp && area.clientHeight > 0) {
      const limit = Math.floor(area.clientHeight * 2 / 3);
      if (previous - area.scrollTop > limit) area.scrollTop = previous - limit;
    }
    this.updatePosition();
    // Restoring a reading anchor queues its own scroll event. Only travel
    // since the last measurement should advance the window or request history.
    if (area.scrollTop === previous || this.viewport.smoothScrollTarget !== null) return;
    if (area.scrollTop > previous && area.scrollHeight - area.clientHeight - area.scrollTop <= 1 &&
        this.pageEnd() < this.loadedMessages().length) {
      this.pendingPosition = {followedLatest: true, anchor: null};
      this.firstReadingID.set(null);
      return;
    }
    if (this.viewport.followedLatest && !this.selectedMessageID()) {
      this.firstReadingID.set(null);
      return;
    }

    const up = area.scrollTop < previous;
    const start = this.pageStart(), end = this.pageEnd(), rows = this.loadedMessages();
    const above = area.scrollTop - this.padding().top;
    const below = area.scrollHeight - area.scrollTop - area.clientHeight - this.padding().bottom;
    if ((up && start > 0 && above < MESSAGE_PAGE_EDGE_PX) ||
        (!up && end < rows.length && below < MESSAGE_PAGE_EDGE_PX)) {
      // A fling or thumb drag can skip the entire rendered window.
      let first = start, offset = above;
      while (first > 0 && offset < 0) offset += this.rowHeight(rows[--first]);
      while (first < rows.length - 1) {
        const height = this.rowHeight(rows[first]);
        if (offset < height) break;
        offset -= height;
        first++;
      }
      // When the viewport starts inside padding, the first mounted row
      // cannot anchor the new layout. Hold the destination row instead.
      if (above < 0 || first >= end) {
        this.pendingPosition = {followedLatest: false, anchor: {id: rows[first].messageID, offset: -offset}};
      }
      // Refill in small batches while the viewport is still covered. A seek
      // outside the window needs its destination mounted in one render.
      let next = Math.max(up ? 0 : start, first - this.overscan);
      const batch = this.overscan / 2;
      if (up && above >= 0) next = Math.max(start - batch, next);
      if (!up && below >= 0) next = Math.min(start + batch, next);
      this.firstReadingID.set(rows[next].messageID);
      if (!up && next <= start) this.extraViewportRows.update(count => count + this.renderBatchSize);
    } else if (!this.firstReadingID()) {
      this.firstReadingID.set(rows[start]?.messageID ?? null);
    }
    if (up && area.scrollTop <= MESSAGE_PAGE_EDGE_PX && this.pageStart() === 0 &&
        this.hasOlderMessages() && !this.boards.olderMessagesLoading() && !this.boards.olderMessagesError()) {
      void this.loadOlderMessages();
    }
  }

  onScrollEnd(): void {
    // Restoring a page can fire scrollend in the middle of a wheel burst.
    this.viewport.smoothScrollTarget = null;
    if (this.active() && this.initialized) this.updatePosition();
  }

  private updatePosition(restore = false): void {
    this.cancelReadTimer();
    const area = this.messageArea()?.nativeElement;
    // A board retained during management is not a viewed/read conversation.
    if (!area?.isConnected || this.currentChannel !== this.channelID() || this.returningPosition) return;
    // A queued scroll event can arrive after content grows but before ResizeObserver.
    // Keep following latest, but don't undo a wheel or thumb movement just
    // because offscreen rows also finished laying out since the last event.
    const resized = area.scrollHeight !== this.measuredScrollHeight || area.clientHeight !== this.measuredClientHeight;
    if (restore || (resized && (this.viewport.followedLatest || area.scrollTop === this.lastTop))) {
      this.viewport.restore(area);
    }
    this.lastTop = area.scrollTop;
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
    this.stopWheel();
    this.pendingPosition = null;
    // Smooth scrolling across unmounted history would animate through empty padding.
    smooth = smooth && this.pageEnd() === this.loadedMessages().length;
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
