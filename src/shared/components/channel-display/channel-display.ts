import {MessageDraftsService, type ConversationMessageDraft} from '@core/services/message-drafts.service';
import {ChannelMedia} from './channel-media';
import {ChannelParticipants} from './channel-participants';
import {ChannelSettings} from './channel-settings';
import {ChannelMessageSubmissionService} from './channel-message-submission.service';
import {reportError} from '@core/services/report-error';
import {ChannelHeader} from '../channel-header/channel-header.component';
import {CHANNEL_PAGES, isChannelPage, type ChannelPage, type ChannelPageOption} from '../channel-header/channel-pages';
export {isChannelPage, type ChannelPage} from '../channel-header/channel-pages';
import {MessageViewport, MESSAGE_PAGE_EDGE_PX, distanceFromMessageBottom, findMessageElement, type MessageScrollPosition} from './message-viewport';
import {
  AfterViewInit,
  afterNextRender,
  Component,
  computed,
  effect,
  EventEmitter,
  inject,
  Injector,
  Input,
  OnDestroy,
  Output,
  signal,
  TemplateRef,
  untracked,
  ViewChild,
  ViewEncapsulation,
} from '@angular/core';
import { DateTime } from 'luxon';
import { ConversationReadSupersededError } from '@core/services/api.service';
import {
  ChannelService
} from '@core/services/channel.service';
import type { ChannelKind } from '@core/services/channel.service';
import {directThreads} from '@core/services/direct-threads';
import {RealtimeService} from '@core/services/realtime.service';
import type { UUIDv4, UUIDv7 } from '@core/types/id.types';
import { toUUIDv4, toUUIDv7 } from '@core/utils/uuid.utils';
import {
  type ChannelMessagePageDirection,
  Message,
  MessageService
} from '@core/services/message.service';
import {
  UserService,
  type UserID,
} from '@core/services/user.service';
import { epochSecondToDateTime } from '@core/utils/datetime.utils';
import {
  UserMessageReplyActionClickEvent,
  UserMessageReplyClickEvent
} from '../user-message/user-message-format-base';
import { OverlayRef, OverlayService, OverlayTemplateContext } from '../../overlay';
import { TypingService } from '@core/services/typing.service';
import type { ChannelTypingActivityEvent } from '../send-message/send-message';
import { ChannelNameComponent } from "../channel-name/channel-name";
import { UserDisplayComponent } from '../user-display/user-display';
import { CallService } from '@core/services/call.service';
import { BlockService } from '@core/services/block.service';
import { ChannelMessagesTabComponent } from './channel-messages-tab/channel-messages-tab';
import { ChannelCallTabComponent } from './channel-call-tab/channel-call-tab';
import { ChannelPinsTabComponent } from './channel-pins-tab/channel-pins-tab';
import { ChannelUsersTabComponent } from './channel-users-tab/channel-users-tab';
import { ChannelMediaTabComponent } from './channel-media-tab/channel-media-tab';
import {
  ChannelSettingsTabComponent,
} from './channel-settings-tab/channel-settings-tab';
import type { ChannelMessageDisplayItem } from './channel-display.models';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { BrnTabsContent } from '@spartan-ng/brain/tabs';

interface ChannelMessagePageLoadRequest {
  cursor?: string;
  aroundMessageID?: UUIDv7;
  direction?: ChannelMessagePageDirection;
  replace?: boolean;
  previousScrollPosition?: MessageScrollPosition;
}

interface ScheduledMessageScroll {
  destroy(): void;
}


const CHANNEL_MESSAGE_PAGE_SIZE = 50;
const BOARD_CHANNEL_SETTINGS_PERMISSIONS = [
  'channel.name.update',
  'channel.description.update',
  'channel.icon.update',
  'channel.calling.update',
  'channel.anonymous_mode.update',
  'channel.nsfw.update',
] as const;
const FOLLOW_LATEST_MESSAGE_THRESHOLD_PX = 300;

export function canEditChannel(
  kind: ChannelKind | undefined,
  isOwner: boolean,
  hasPermission: (permission: string) => boolean
): boolean {
  return kind === 'board'
    ? BOARD_CHANNEL_SETTINGS_PERMISSIONS.some(hasPermission)
    : isOwner;
}

export function canDeleteChannel(
  kind: ChannelKind | undefined,
  isOwner: boolean,
  hasPermission: (permission: string) => boolean
): boolean {
  return kind === 'board' ? hasPermission('channel.delete') : isOwner;
}

export function canViewChannelAudience(
  kind: ChannelKind | undefined,
  hasPermission: (permission: string) => boolean
): boolean {
  return kind !== 'board' || hasPermission('channel_audience.list');
}

export function canViewChannelMedia(
  kind: ChannelKind | undefined,
  hasPermission: (permission: string) => boolean
): boolean {
  return kind !== 'board' || [
    'channel_media.list',
    'media.view',
    'media.download',
  ].every(hasPermission);
}

export function messageAuthorUserIDs(messages: readonly Message[]): UserID[] {
  const userIDs = new Set<UserID>();

  messages.forEach(message => {
    if (!message.isAnonymous && !message.isBlocked && message.userID) {
      userIDs.add(message.userID);
      for (const member of message.membership?.userIDs ?? []) userIDs.add(member);
    }

    const forwardedMessage = message.forwardedMessage;
    if (
      forwardedMessage
      && !forwardedMessage.originalIsAnonymous
      && !forwardedMessage.originalIsBlocked
      && forwardedMessage.originalUserID
    ) {
      userIDs.add(forwardedMessage.originalUserID);
    }
  });

  return [...userIDs];
}


@Component({
  selector: 'channel-display',
  providers: [ChannelMessageSubmissionService],
  templateUrl: './channel-display.html',
  styleUrl: './channel-display.css',
  encapsulation: ViewEncapsulation.None,
  imports: [
    ChannelHeader,
    ChannelNameComponent,
    UserDisplayComponent,
    ChannelMessagesTabComponent,
    ChannelCallTabComponent,
    ChannelPinsTabComponent,
    ChannelUsersTabComponent,
    ChannelMediaTabComponent,
    ChannelSettingsTabComponent,
    HlmAlertImports,
    HlmAlertDialogImports,
    HlmButtonImports,
    HlmSpinnerImports,
    HlmTabsImports,
    BrnTabsContent,
  ],
})
export class ChannelDisplayComponent implements AfterViewInit, OnDestroy {
  readonly submission = inject(ChannelMessageSubmissionService);
  readonly channelService = inject(ChannelService);
  private readonly drafts = inject(MessageDraftsService);
  readonly messageService = inject(MessageService);
  readonly userService = inject(UserService);
  readonly blockService = inject(BlockService);
  private readonly typingService = inject(TypingService);
  private readonly overlays = inject(OverlayService);
  private readonly injector = inject(Injector);
  readonly callService = inject(CallService);

  private readonly channelIDSignal = signal<UUIDv4 | undefined>(undefined);
  readonly media = new ChannelMedia(this.channelIDSignal);
  readonly targetMessageID = signal<UUIDv7 | undefined>(undefined);
  private readonly viewport = new MessageViewport<UUIDv7>(FOLLOW_LATEST_MESSAGE_THRESHOLD_PX, 'center', 'downward-intent');
  readonly highlightedMessageID = computed(() => this.viewport.highlightedMessageID() ?? undefined);
  private readonly loadingChannelMessageIDs = signal<readonly UUIDv4[]>([]);
  private readonly channelMessageLoadDirections = signal<Readonly<
    Record<string, ChannelMessagePageDirection | 'initial'>
  >>({});
  private readonly channelMessageLoadErrors = signal<Readonly<Record<string, string>>>({});
  private readonly loadedPinnedMessageChannelIDs = signal<readonly UUIDv4[]>([]);
  private readonly loadingPinnedMessageChannelIDs = signal<readonly UUIDv4[]>([]);
  private readonly pinnedMessageLoadErrors = signal<Readonly<Record<string, string>>>({});
  private readonly channelAwaitingInitialScroll = signal<UUIDv4 | undefined>(undefined);
  private scrollPromptRef?: OverlayRef<void>;
  private scheduledMessageScroll?: ScheduledMessageScroll;
  private observedNewestMessageChannelID?: UUIDv4;
  private observedNewestMessage?: Message;
  readonly showScrollPrompt = this.viewport.showJumpToLatest;
  readonly messageFileDragActive = signal(false);
  private messageFileDragDepth = 0;

  readonly currentPage = signal<ChannelPage>('messages');
  private readonly typingChannelViewEffect = effect(() => {
    this.typingService.setViewedChannel(
      this.currentPage() === 'messages' ? this.channelIDSignal() : undefined
    );
  });
  private readonly callPageEffect = effect(() => {
    const channelID = this.channelIDSignal();
    const callingEnabled = this.channel()?.callingEnabled ?? false;
    const joinedInChannel = this.callService.joinedCall()?.channelID === channelID;
    const viewingCall = this.currentPage() === 'vc'
      && !!channelID
      && (callingEnabled || joinedInChannel);

    untracked(() => {
      if (viewingCall) {
        this.callService.watchChannel(channelID);
      } else {
        this.callService.stopWatching();
      }
    });
  });

  @ViewChild(ChannelMessagesTabComponent)
  private readonly messagesTabComponent?: ChannelMessagesTabComponent;
  @ViewChild(ChannelPinsTabComponent)
  private readonly pinsTabComponent?: ChannelPinsTabComponent;

  private get messageAreaElement(): HTMLElement | undefined {
    return this.messagesTabComponent?.messageArea
      ?? this.pinsTabComponent?.messageArea;
  }
  @ViewChild('scrollPrompt', { static: true })
  private readonly scrollPromptTemplate!: TemplateRef<OverlayTemplateContext<undefined, void>>;

  @Input() set channelID(value: string | UUIDv4 | null | undefined) {
    const channelID = value ? toUUIDv4(value) : undefined;
    const channelChanged = channelID !== this.channelIDSignal();

    this.channelIDSignal.set(channelID);

    if (channelChanged) {
      this.viewport.reset(this.targetMessageID() ?? null);
      this.viewport.resetPrompt();
      this.channelAwaitingInitialScroll.set(channelID);
      this.viewport.followedLatest = !this.targetMessageID();
      this.applyCurrentPage('messages');
      if (channelID) {
        void this.channelService.loadChannelByID(channelID).catch(error => {reportError(error,'channel-display.ts:350');
          console.error('Failed to refresh channel permissions.', error);
        });
      }
    }

    this.settings.resetForChannel();
    this.participants.resetForChannel();
  }

  @Input() set selectedMessageID(value: string | UUIDv7 | null | undefined) {
    const messageID = value ? toUUIDv7(value) : undefined;
    if (messageID === this.targetMessageID()) {
      return;
    }

    this.targetMessageID.set(messageID);
    const channelID = this.channelIDSignal();
    this.channelAwaitingInitialScroll.set(channelID);
    this.viewport.followedLatest = !messageID;
    this.viewport.resetPrompt();
    if (channelID) {
      this.clearChannelMessageLoadError(channelID);
    }
    if (messageID) {
      this.applyCurrentPage('messages');
    }
  }

  @Input() set channelTab(value: ChannelPage | string | null | undefined) {
    this.applyCurrentPage(isChannelPage(value) ? value : 'messages');
  }

  @Input() showHeader = true;

  @Output() readonly channelTabChange = new EventEmitter<ChannelPage>();
  @Output() readonly selectedMessageIDChange =
    new EventEmitter<UUIDv7 | undefined>();
  @Output() readonly directMessageIgnored = new EventEmitter<UUIDv4>();
  @Output() readonly groupDirectMessageLeft = new EventEmitter<UUIDv4>();

  readonly channelPages: readonly ChannelPageOption[] = CHANNEL_PAGES.map(page => ({
    ...page,
    isEnabled: () => {
      switch (page.id) {
        case 'vc': return (this.channel()?.callingEnabled ?? false)
          || this.callService.joinedCall()?.channelID === this.channelIDSignal();
        case 'users': return canViewChannelAudience(this.channel()?.kind,
          permission => this.hasEffectiveChannelPermission(permission));
        case 'media': return canViewChannelMedia(this.channel()?.kind,
          permission => this.hasEffectiveChannelPermission(permission));
        case 'settings': return this.channel()?.kind !== 'board'
          || this.currentUserCanEditChannel() || this.currentUserCanDeleteChannel()
          || this.currentUserCanManageChannelPermissions();
        default: return true;
      }
    },
  }));

  readonly activeChannelID = computed(() => this.channelIDSignal());

  readonly channel = computed(() => {
    const channelID = this.channelIDSignal();

    if (!channelID) {
      return undefined;
    }

    return this.channelService.getChannelByID(channelID);
  });

  readonly displayedPage = computed<ChannelPage>(() => {
    const requestedPage = this.currentPage();
    const pageOption = this.channelPages.find(option => option.id === requestedPage);
    return pageOption?.isEnabled?.() === false ? 'messages' : requestedPage;
  });

  readonly channelOwnerUserID = computed(() =>
    this.channel()?.ownerUserID ?? this.channel()?.createdByUserID
  );

  readonly directMessageAcceptanceRequired = computed(() =>
    this.channel()?.kind === 'dm'
    && this.channel()?.currentUserAccepted === false
  );

  readonly directMessageSenderName = computed(() => {
    const senderUserID = this.channelOwnerUserID();
    const sender = senderUserID
      ? this.userService.getUserByID(senderUserID)
      : undefined;

    return sender?.username ?? sender?.displayName ?? 'this user';
  });

  readonly currentUserIsChannelOwner = computed(() =>
    !!this.channelOwnerUserID()
    && this.channelOwnerUserID() === this.userService.myUser()?.userID
  );

  readonly currentUserCanEditChannel = computed(() =>
    canEditChannel(
      this.channel()?.kind,
      this.currentUserIsChannelOwner(),
      permission => this.hasEffectiveChannelPermission(permission)
    )
  );

  readonly currentUserCanDeleteChannel = computed(() =>
    canDeleteChannel(
      this.channel()?.kind,
      this.currentUserIsChannelOwner(),
      permission => this.hasEffectiveChannelPermission(permission)
    )
  );

  readonly settings = new ChannelSettings(
    this.channel, this.currentUserCanEditChannel, this.currentUserCanDeleteChannel,
  );

  readonly currentUserCanManageChannelPermissions = computed(() =>
    this.channel()?.kind === 'board'
    && this.hasEffectiveChannelPermission('channel.permissions.manage')
  );

  readonly currentUserCanManagePrivateChannel = computed(() =>
    this.channel()?.restricted === true && this.currentUserIsChannelOwner()
  );

  readonly participants = new ChannelParticipants(
    this.channel, this.channelOwnerUserID, this.currentUserCanManagePrivateChannel,
  );

  private readonly realtime = inject(RealtimeService, {optional:true});
  private readonly threadIDs = computed(() => {
    const id = this.channelIDSignal();
    if (!id) return [];
    if (this.channel()?.dmType !== 'direct') return [id];
    const group = directThreads(this.channelService.dmChannels()).find(rows => rows.some(row => row.channelID === id));
    return [id, ...(group ?? []).filter(row => row.channelID !== id).map(row => row.channelID)];
  }, {equal:(a,b) => a.length === b.length && a.every((id,i) => id === b[i])});

  private readonly loadRelatedThreads = effect(onCleanup => {
    const others = this.threadIDs().slice(1);
    if (!others.length || this.currentPage() !== 'messages') return;
    untracked(() => {
      for (const id of others) {
        this.loadChannelMessagePage(id, {replace:true});
        const release = this.realtime?.retainProfileChannel(id);
        if (release) onCleanup(release);
      }
    });
  });

  readonly channelMessages = computed(() => {
    const channelID = this.channelIDSignal();

    if (!channelID) {
      return [];
    }

    const ids = this.threadIDs();
    if (ids.length === 1) return this.messageService.messagesForChannel(channelID)();
    return ids.flatMap(id => this.messageService.messagesForChannel(id)()).sort((a,b) =>
      (a.acceptedAtMs ?? a.timestamp * 1000) - (b.acceptedAtMs ?? b.timestamp * 1000)
      || a.channelID.localeCompare(b.channelID) || (a.messageSequence ?? 0) - (b.messageSequence ?? 0));
  });

  private readonly loadMessageAuthorSummariesEffect = effect(() => {
    if (this.channel()?.archivedDirect) return;
    const messages = this.channelMessages();

    untracked(() => this.loadMessageAuthorSummaries(messages));
  });

  readonly channelMessagesLoaded = computed(() => {
    const channelID = this.channelIDSignal();

    return !!channelID && this.messageService.hasLoadedChannelMessages(channelID);
  });

  readonly channelMessagesLoading = computed(() => {
    const channelID = this.channelIDSignal();

    return !!channelID && this.loadingChannelMessageIDs().includes(channelID);
  });

  readonly channelMessagesLoadingNewer = computed(() => {
    const channelID = this.channelIDSignal();

    return !!channelID
      && this.channelMessageLoadDirections()[channelID] === 'newer';
  });

  readonly channelMessagesLoadError = computed(() => {
    const channelID = this.channelIDSignal();

    return channelID ? this.channelMessageLoadErrors()[channelID] : undefined;
  });

  readonly channelPinnedMessagesLoaded = computed(() => {
    const channelID = this.channelIDSignal();

    return !!channelID && this.loadedPinnedMessageChannelIDs().includes(channelID);
  });

  readonly channelPinnedMessagesLoadError = computed(() => {
    const channelID = this.channelIDSignal();

    return channelID ? this.pinnedMessageLoadErrors()[channelID] : undefined;
  });

  readonly channelPinnedMessages = computed(() => {
    const channelID = this.channelIDSignal();

    if (!channelID || !this.loadedPinnedMessageChannelIDs().includes(channelID)) {
      return [];
    }

    return this.messageService.messages()
      .filter(message => message.channelID === channelID && message.isPinned)
      .sort((firstMessage, secondMessage) => {
        const pinnedOnDifference = (secondMessage.pinnedOn ?? 0) - (firstMessage.pinnedOn ?? 0);

        return pinnedOnDifference !== 0
          ? pinnedOnDifference
          : (secondMessage.messageID ?? '').localeCompare(firstMessage.messageID ?? '');
      });
  });

  readonly messageDraft = computed(() => {
    const channelID = this.channelIDSignal();

    if (!channelID) {
      return undefined;
    }

    return this.drafts.conversationSnapshot(channelID);
  });

  readonly typingUserIDs = computed(() => {
    const channelID = this.channelIDSignal();

    if (!channelID || this.channel()?.anonymousMode) {
      return [];
    }

    return this.channelService.getTypingUserIDsByChannel(channelID);
  });

  readonly anonymousTypingCount = computed(() => {
    const channelID = this.channelIDSignal();
    if (!channelID || !this.channel()?.anonymousMode) {
      return 0;
    }
    return this.typingService.getAnonymousTypingCount(channelID);
  });

  directMessageInteractionBlocked(): boolean {
    const otherUserID = this.participants.peerUserID();
    return !!otherUserID && this.blockService.isInteractionBlocked(otherUserID);
  }

  private readonly loadChannelAccessForUsersPageEffect = effect(() => {
    const channel = this.channel();

    if (this.displayedPage() !== 'users' || !channel) {
      return;
    }

    if (channel.kind === 'board') {
      untracked(() => this.participants.loadAudience(channel.channelID));
      return;
    }

    if (channel.restricted) {
      untracked(() => this.participants.loadMembers(channel.channelID));
    }
  });

  readonly headerPeerUserID = computed(() => {
    const channel = this.channel();
    return channel?.kind === 'dm' && channel.dmType === 'direct'
      ? this.channelService.directMessagePictureUserID(channel, this.userService.myUser()?.userID) : undefined;
  });

  private readonly loadDirectMessageHeaderMembersEffect = effect(() => {
    const channel = this.channel();
    if (
      channel?.kind !== 'dm'
    ) {
      return;
    }

    untracked(() => this.participants.loadMembers(channel.channelID));
  });

  private readonly loadChannelMediaForMediaPageEffect = effect(() => {
    const channelID = this.channelIDSignal();

    if (
      this.displayedPage() !== 'media'
      || !channelID
      || this.media.loaded()
    ) {
      return;
    }

    untracked(() => this.media.loadPage(channelID));
  });

  private readonly loadChannelMessagesForMessagesPageEffect = effect(() => {
    const channelID = this.channelIDSignal();
    const targetMessageID = this.targetMessageID();
    const channelAwaitingInitialScroll = this.channelAwaitingInitialScroll();

    if (
      this.currentPage() !== 'messages'
      || !channelID
      || channelAwaitingInitialScroll !== channelID
    ) {
      return;
    }

    const requestedWindowLoaded = targetMessageID
      ? this.messageService.isChannelMessageWindowAnchoredAt(channelID, targetMessageID)
      : this.messageService.isChannelMessageWindowAtLatest(channelID);
    const messagesLoading = this.loadingChannelMessageIDs().includes(channelID);
    const loadError = this.channelMessageLoadErrors()[channelID];

    untracked(() => {
      if (requestedWindowLoaded) {
        if (targetMessageID) {
          this.scheduleTargetMessageScroll(channelID, targetMessageID);
        } else {
          this.scheduleInitialMessageScroll(channelID);
        }
      } else if (!messagesLoading && !loadError) {
        this.loadChannelMessagePage(channelID, {
          ...(targetMessageID ? { aroundMessageID: targetMessageID } : {}),
          replace: true
        });
      }
    });
  });

  private readonly loadPinnedMessagesForPinsPageEffect = effect(() => {
    const channelID = this.channelIDSignal();

    if (
      this.currentPage() !== 'pins'
      || !channelID
      || this.loadedPinnedMessageChannelIDs().includes(channelID)
      || this.loadingPinnedMessageChannelIDs().includes(channelID)
      || this.pinnedMessageLoadErrors()[channelID]
    ) {
      return;
    }

    untracked(() => this.loadPinnedMessages(channelID));
  });

  readonly channelMessageDisplayItems = computed(() => {
    // Only combine adjacent admissions by the same actor in a short burst.
    // Keep the original operations intact for paging and read markers.
    const timeline: Message[] = [];
    for (const message of this.channelMessages()) {
      const last = timeline.at(-1);
      if (last?.membership?.action === 'added' && message.membership?.action === 'added'
          && last.userID === message.userID && last.membership.batchId
          && last.membership.batchId === message.membership.batchId
          && last.membership.historyDays === message.membership.historyDays) {
        timeline[timeline.length - 1] = {...last, membership: {
          ...last.membership, userIDs: [...last.membership.userIDs, ...message.membership.userIDs],
        }};
      } else {
        timeline.push(message);
      }
    }
    return this.toChannelMessageDisplayItems(timeline);
  });

  readonly channelPinnedMessageDisplayItems = computed(() => {
    return this.toChannelMessageDisplayItems(this.channelPinnedMessages());
  });

  private toChannelMessageDisplayItems(
    messages: readonly Message[]
  ): ChannelMessageDisplayItem[] {
    return messages.map((message, index): ChannelMessageDisplayItem => {
      const previousMessage = messages[index - 1];
      const nextMessage = messages[index + 1];
      const dateChangedAbove = previousMessage
        ? !this.messagesAreOnSameDay(previousMessage, message)
        : false;
      const dateChangedBelow = nextMessage
        ? !this.messagesAreOnSameDay(message, nextMessage)
        : false;

      return {
        message,
        sameUserAbove: !!previousMessage
          && !message.pinTarget && !previousMessage.pinTarget && !message.membership && !previousMessage.membership
          && !dateChangedAbove
          && !previousMessage.isAnonymous
          && !message.isAnonymous
          && !previousMessage.isBlocked
          && !message.isBlocked
          && previousMessage.userID === message.userID,
        sameUserBelow: !!nextMessage
          && !message.pinTarget && !nextMessage.pinTarget && !message.membership && !nextMessage.membership
          && !dateChangedBelow
          && !nextMessage.isAnonymous
          && !message.isAnonymous
          && !nextMessage.isBlocked
          && !message.isBlocked
          && nextMessage.userID === message.userID,
        dateChangeEventName: dateChangedAbove
          ? this.formatChannelDateEvent(message)
          : undefined
      };
    });
  }

  private readonly followNewestChannelMessageEffect = effect(() => {
    const channelID = this.channelIDSignal();
    const messages = this.channelMessages();
    const newestMessage = messages.at(-1);
    const currentPage = this.currentPage();
    const channelAwaitingInitialScroll = this.channelAwaitingInitialScroll();

    untracked(() => {
      if (this.observedNewestMessageChannelID !== channelID) {
        this.observedNewestMessageChannelID = channelID;
        this.observedNewestMessage = newestMessage;
        return;
      }

      const newestMessageChanged = this.messagesRepresentDifferentPosts(
        this.observedNewestMessage,
        newestMessage
      );

      this.observedNewestMessage = newestMessage;

      if (
        currentPage === 'messages'
        && channelAwaitingInitialScroll === undefined
        && newestMessage !== undefined
        && newestMessageChanged
        && this.viewport.followedLatest
        && !!channelID
        && this.messageService.isChannelMessageWindowAtLatest(channelID)
      ) {
        this.scheduleFollowLatestMessage(channelID);
      }
    });
  });

  ngAfterViewInit(): void {
    this.scrollPromptRef = this.overlays.openPrompt<unknown, undefined, void>(
      this.scrollPromptTemplate,
      {
        visibleWhen: () => this.currentPage() === 'messages' && this.showScrollPrompt(),
        position: 'bottom',
        offsetY: -72,
        panelClass: 'channel-scroll-prompt-panel',
        ariaLabel: 'Jump to latest messages',
      }
    );
  }

  ngOnDestroy(): void {
    this.typingService.setViewedChannel(undefined);
    this.scrollPromptRef?.close();
    this.scheduledMessageScroll?.destroy();
    this.viewport.destroy();
    this.settings.destroy();
    this.callService.stopWatching();
  }

  private messagesAreOnSameDay(firstMessage: Message, secondMessage: Message): boolean {
    return epochSecondToDateTime(firstMessage.timestamp, 'local').hasSame(
      epochSecondToDateTime(secondMessage.timestamp, 'local'),
      'day'
    );
  }

  private formatChannelDateEvent(message: Message): string {
    const eventDate = epochSecondToDateTime(message.timestamp, 'local');

    return eventDate.hasSame(DateTime.local(), 'day')
      ? 'Today'
      : eventDate.toFormat('M/d/yyyy');
  }

  handleReplyClick(event: UserMessageReplyClickEvent): void {
    const messageArea = this.messageAreaElement;

    if (!messageArea) {
      return;
    }

    const originalMessageElement = findMessageElement(messageArea, event.parentMessageID);

    if (!originalMessageElement) {
      const channelID = this.channelIDSignal();
      if (channelID) {
        this.targetMessageID.set(event.parentMessageID);
        this.selectedMessageIDChange.emit(event.parentMessageID);
        this.channelAwaitingInitialScroll.set(channelID);
        this.viewport.followedLatest = false;
        this.viewport.resetPrompt();
        this.clearChannelMessageLoadError(channelID);
      }
      return;
    }

    this.scrollMessageIntoView(messageArea, originalMessageElement);
    this.viewport.highlight(event.parentMessageID);
  }

  handleReplyActionClick(event: UserMessageReplyActionClickEvent): void {
    const message = this.messageService.getMessageByID(event.messageID);

    if (!message) {
      return;
    }

    const existingDraft =
      this.drafts.conversationSnapshot(message.channelID);

    this.drafts.updateConversation({
      channelID: message.channelID,
      messageText: existingDraft?.messageText ?? '',
      ...(existingDraft?.silentMentions ? {silentMentions: true} : {}),
      attachments: existingDraft?.attachments ?? [],
      replyToMessageID: message.messageID
    });
  }

  handleDraftChange(event: ConversationMessageDraft): void {
    this.drafts.updateConversation(event);
  }

  handleTypingActivity(event: ChannelTypingActivityEvent): void {
    if (event.active && this.directMessageInteractionBlocked()) {
      return;
    }

    if (event.active) {
      this.typingService.recordActivity(event.channelID);
    } else {
      this.typingService.stopTyping(event.channelID);
    }
  }

  handleMessageSubmit(event: ConversationMessageDraft): void {
    if (
      this.directMessageInteractionBlocked()
      || this.channelService.getChannelByID(event.channelID)
        ?.currentUserAccepted === false
    ) {
      return;
    }

    this.typingService.stopTyping(event.channelID);
    void this.submission.submit(event, () => {
      queueMicrotask(() => this.scrollToLatestMessage());
    });
  }

  handleMessageDragEnter(event: DragEvent): void {
    if (!this.messageDragContainsFiles(event)) {
      return;
    }

    event.preventDefault();
    this.messageFileDragDepth += 1;
    this.messageFileDragActive.set(true);
  }

  handleMessageDragOver(event: DragEvent): void {
    if (!this.messageDragContainsFiles(event)) {
      return;
    }

    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
  }

  handleMessageDragLeave(event: DragEvent): void {
    if (!this.messageFileDragActive()) {
      return;
    }

    event.preventDefault();
    this.messageFileDragDepth = Math.max(0, this.messageFileDragDepth - 1);
    if (this.messageFileDragDepth === 0) {
      this.messageFileDragActive.set(false);
    }
  }

  handleMessageDrop(event: DragEvent): void {
    if (!this.messageDragContainsFiles(event)) {
      return;
    }

    event.preventDefault();
    const files = event.dataTransfer?.files ?? null;

    this.resetMessageFileDrag();
    this.messagesTabComponent?.addSelectedAttachments(files);
  }

  handleMessageAreaScroll(): void {
    const messageArea = this.messageAreaElement;

    if (
      !messageArea
      || this.channelAwaitingInitialScroll() !== undefined
    ) {
      return;
    }

    this.updateScrollPromptVisibility();

    const channelID = this.channelIDSignal();
    if (
      channelID
      && messageArea.scrollTop <= MESSAGE_PAGE_EDGE_PX
      && this.threadIDs().some(id => this.messageService.hasMoreOlderChannelMessages(id))
    ) {
      this.loadOlderChannelMessages(messageArea);
      return;
    }

    if (distanceFromMessageBottom(messageArea) <= MESSAGE_PAGE_EDGE_PX) {
      this.loadNewerChannelMessages();
    }
  }

  handleMessageContentResize(): void {
    const channelID = this.channelIDSignal();
    const messageArea = this.messageAreaElement;

    if (
      !channelID
      || !messageArea
      || this.currentPage() !== 'messages'
      || this.channelAwaitingInitialScroll() !== undefined
      || (this.viewport.followedLatest && !this.messageService.isChannelMessageWindowAtLatest(channelID))
    ) {
      return;
    }

    this.viewport.restore(messageArea);
    if (this.viewport.followedLatest) {
      this.showScrollPrompt.set(false);
      this.markNewestChannelMessageRead();
    }
  }

  updateScrollPromptVisibility(): void {
    const messageArea = this.messageAreaElement;

    if (!messageArea) {
      return;
    }

    const channelID = this.channelIDSignal();
    const atLatest = !!channelID
      && this.messageService.isChannelMessageWindowAtLatest(channelID);

    this.viewport.updatePosition(messageArea, atLatest);

    if (this.viewport.followedLatest) {
      this.markNewestChannelMessageRead();
    }

  }

  retryChannelMessagesLoad(): void {
    const channelID = this.channelIDSignal();

    if (!channelID) {
      return;
    }

    this.clearChannelMessageLoadError(channelID);

    const targetMessageID = this.targetMessageID();
    const requestedWindowLoaded = targetMessageID
      ? this.messageService.isChannelMessageWindowAnchoredAt(channelID, targetMessageID)
      : this.messageService.isChannelMessageWindowAtLatest(channelID);
    if (!requestedWindowLoaded) {
      this.channelAwaitingInitialScroll.set(channelID);
      this.loadChannelMessagePage(channelID, {
        ...(targetMessageID ? { aroundMessageID: targetMessageID } : {}),
        replace: true
      });
      return;
    }

    const messageArea = this.messageAreaElement;

    if (messageArea) {
      this.loadOlderChannelMessages(messageArea);
    }
  }

  retryPinnedMessagesLoad(): void {
    const channelID = this.channelIDSignal();

    if (!channelID) {
      return;
    }

    this.clearPinnedMessageLoadError(channelID);
    this.loadPinnedMessages(channelID);
  }

  scrollToLatestMessage(): void {
    const channelID = this.channelIDSignal();
    if (!channelID) {
      return;
    }

    this.viewport.resetPrompt();

    if (!this.messageService.isChannelMessageWindowAtLatest(channelID)) {
      this.targetMessageID.set(undefined);
      this.selectedMessageIDChange.emit(undefined);
      this.channelAwaitingInitialScroll.set(channelID);
      this.viewport.followedLatest = true;
      this.clearChannelMessageLoadError(channelID);
      this.loadChannelMessagePage(channelID, { replace: true });
      return;
    }

    const messageArea = this.messageAreaElement;
    if (!messageArea) {
      return;
    }
    this.viewport.jumpToLatest(messageArea, true);
  }

  private loadOlderChannelMessages(messageArea: HTMLElement): void {
    for (const channelID of this.threadIDs()) this.loadOlderThread(channelID, messageArea);
  }

  private loadOlderThread(channelID: UUIDv4, messageArea: HTMLElement): void {

    if (
      !channelID
      || this.loadingChannelMessageIDs().includes(channelID)
      || !this.messageService.hasLoadedChannelMessages(channelID)
      || !this.messageService.hasMoreOlderChannelMessages(channelID)
    ) {
      return;
    }

    const cursor = this.messageService.getOlderChannelMessagesCursor(channelID);

    if (!cursor) {
      return;
    }

    this.loadChannelMessagePage(channelID, {
      cursor,
      direction: 'older',
      previousScrollPosition: this.viewport.capturePosition(messageArea)
    });
  }

  private loadNewerChannelMessages(): void {
    const channelID = this.channelIDSignal();
    if (
      !channelID
      || this.loadingChannelMessageIDs().includes(channelID)
      || !this.messageService.hasLoadedChannelMessages(channelID)
      || !this.messageService.hasMoreNewerChannelMessages(channelID)
    ) {
      return;
    }

    const cursor = this.messageService.getNewerChannelMessagesCursor(channelID);
    if (!cursor) {
      return;
    }

    this.loadChannelMessagePage(channelID, {
      cursor,
      direction: 'newer'
    });
  }

  private loadChannelMessagePage(
    channelID: UUIDv4,
    request: ChannelMessagePageLoadRequest = {}
  ): void {
    if (this.loadingChannelMessageIDs().includes(channelID)) {
      return;
    }

    this.loadingChannelMessageIDs.update(channelIDs => [...channelIDs, channelID]);
    this.channelMessageLoadDirections.update(directions => ({
      ...directions,
      [channelID]: request.direction ?? 'initial'
    }));
    this.clearChannelMessageLoadError(channelID);

    void this.messageService.loadChannelMessagePageFromApi(channelID, {
      limit: CHANNEL_MESSAGE_PAGE_SIZE,
      ...(request.cursor !== undefined ? { cursor: request.cursor } : {}),
      ...(request.aroundMessageID !== undefined
        ? { aroundMessageID: request.aroundMessageID }
        : {})
    }, {
      direction: request.direction,
      replace: request.replace
    })
      .then(() => {
        if (request.replace) {
          this.loadedPinnedMessageChannelIDs.update(channelIDs =>
            channelIDs.filter(loadedChannelID => loadedChannelID !== channelID)
          );
        }
        if (request.previousScrollPosition) {
          this.scheduleOlderMessagesScrollRestore(channelID, request.previousScrollPosition);
        }
      })
      .catch(error => {reportError(error,'channel-display.ts:1704');
        // Keep the invalidated response out of the cache. Clearing loading in
        // finally lets the current window load again without a false access error.
        if (error instanceof ConversationReadSupersededError) return;
        this.setChannelMessageLoadError(
          channelID,
          this.toErrorMessage(error, 'Failed to load channel messages.')
        );
      })
      .finally(() => {
        this.loadingChannelMessageIDs.update(channelIDs =>
          channelIDs.filter(loadingChannelID => loadingChannelID !== channelID)
        );
        this.channelMessageLoadDirections.update(directions => {
          const { [channelID]: _removedDirection, ...remainingDirections } = directions;
          return remainingDirections;
        });
      });
  }

  private loadMessageAuthorSummaries(messages: readonly Message[]): void {
    const missingAuthorUserIDs = messageAuthorUserIDs(messages).filter(
      userID => !this.userService.getUserByID(userID)
    );

    if (missingAuthorUserIDs.length === 0) {
      return;
    }

    void this.userService.loadUserSummaries(missingAuthorUserIDs).catch(error => {reportError(error,'channel-display.ts:1753');
      console.error('Failed to load message author profiles.', error);
    });
  }

  private loadPinnedMessages(channelID: UUIDv4): void {
    if (this.loadingPinnedMessageChannelIDs().includes(channelID)) {
      return;
    }

    this.loadingPinnedMessageChannelIDs.update(channelIDs => [...channelIDs, channelID]);
    this.clearPinnedMessageLoadError(channelID);

    void this.messageService.loadAllPinnedChannelMessagesFromApi(channelID, {
      limit: CHANNEL_MESSAGE_PAGE_SIZE
    })
      .then(pinnedMessages => {
        const pinnedMessageIDs = new Set(
          pinnedMessages.flatMap(message => message.messageID ? [message.messageID] : [])
        );

        this.messageService.messages().forEach(message => {
          if (
            message.channelID === channelID
            && message.isPinned
            && message.messageID
            && !pinnedMessageIDs.has(message.messageID)
          ) {
            this.messageService.unpinMessage(message.messageID);
          }
        });
        pinnedMessages.forEach(message => this.messageService.upsertMessage(message));
        this.loadedPinnedMessageChannelIDs.update(channelIDs =>
          channelIDs.includes(channelID) ? channelIDs : [...channelIDs, channelID]
        );
      })
      .catch(error => {reportError(error,'channel-display.ts:1766');
        this.setPinnedMessageLoadError(
          channelID,
          this.toErrorMessage(error, 'Failed to load pinned messages.')
        );
      })
      .finally(() => {
        this.loadingPinnedMessageChannelIDs.update(channelIDs =>
          channelIDs.filter(loadingChannelID => loadingChannelID !== channelID)
        );
      });
  }

  private scheduleInitialMessageScroll(channelID: UUIDv4): void {
    this.scheduleMessageScroll(() => {
      if (this.channelIDSignal() !== channelID || this.currentPage() !== 'messages') {
        return;
      }

      const messageArea = this.messageAreaElement;

      if (messageArea) {
        this.viewport.followedLatest = true;
        this.viewport.restore(messageArea);
        this.channelAwaitingInitialScroll.set(undefined);
        this.showScrollPrompt.set(false);
        this.markNewestChannelMessageRead();
      }
    });
  }

  private scheduleTargetMessageScroll(channelID: UUIDv4, messageID: UUIDv7): void {
    this.scheduleMessageScroll(() => {
      if (
        this.channelIDSignal() !== channelID
        || this.currentPage() !== 'messages'
        || this.targetMessageID() !== messageID
      ) {
        return;
      }

      const messageArea = this.messageAreaElement;
      const messageElement = findMessageElement(messageArea, messageID);
      if (!messageArea || !messageElement) {
        return;
      }

      this.viewport.showTarget(messageArea, messageID, false);
      this.channelAwaitingInitialScroll.set(undefined);
      this.updateScrollPromptVisibility();
    });
  }

  private scheduleFollowLatestMessage(channelID: UUIDv4 | undefined): void {
    if (!channelID) {
      return;
    }

    this.scheduleMessageScroll(() => {
      if (
        this.channelIDSignal() !== channelID
        || this.currentPage() !== 'messages'
        || !this.viewport.followedLatest
      ) {
        return;
      }

      const messageArea = this.messageAreaElement;

      if (messageArea) {
        this.viewport.restore(messageArea);
        this.showScrollPrompt.set(false);
        this.markNewestChannelMessageRead();
      }
    });
  }

  private markNewestChannelMessageRead(): void {
    if (this.currentPage() !== 'messages') return;
    for (const channelID of this.threadIDs()) {
      const newest = this.messageService.messagesForChannel(channelID)().at(-1);
      if (newest?.messageSequence === undefined || !this.messageService.isChannelMessageWindowAtLatest(channelID)) continue;
      void this.channelService.markChannelReadInApi(channelID, newest.messageSequence)
        .catch(error => reportError(error,'channel-display.ts:1902'));
    }
  }

  private scheduleOlderMessagesScrollRestore(
    channelID: UUIDv4,
    previousScrollPosition: MessageScrollPosition
  ): void {
    this.scheduleMessageScroll(() => {
      if (!this.threadIDs().includes(channelID) || this.currentPage() !== 'messages') {
        return;
      }

      const messageArea = this.messageAreaElement;

      if (!messageArea) {
        return;
      }

      this.viewport.restorePosition(messageArea, previousScrollPosition);
      this.updateScrollPromptVisibility();
    });
  }

  private messagesRepresentDifferentPosts(
    previousMessage: Message | undefined,
    currentMessage: Message | undefined
  ): boolean {
    if (previousMessage === currentMessage) {
      return false;
    }

    if (!previousMessage || !currentMessage) {
      return true;
    }

    return !previousMessage.messageID
      || !currentMessage.messageID
      || previousMessage.messageID !== currentMessage.messageID;
  }

  private scheduleMessageScroll(callback: () => void): void {
    this.scheduledMessageScroll?.destroy();

    const runCallback = () => {
      this.scheduledMessageScroll = undefined;
      callback();
    };

    this.scheduledMessageScroll = this.injector
      ? afterNextRender(
        { write: runCallback },
        { injector: this.injector, manualCleanup: true }
      )
      : this.scheduleMessageScrollFallback(runCallback);
  }

  private scheduleMessageScrollFallback(callback: () => void): ScheduledMessageScroll {
    const timeout = setTimeout(callback);

    return {
      destroy: () => clearTimeout(timeout)
    };
  }

  private clearChannelMessageLoadError(channelID: UUIDv4): void {
    this.channelMessageLoadErrors.update(errorsByChannelID => {
      const { [channelID]: _removedError, ...remainingErrors } = errorsByChannelID;

      return remainingErrors;
    });
  }

  private setChannelMessageLoadError(channelID: UUIDv4, errorMessage: string): void {
    this.channelMessageLoadErrors.update(errorsByChannelID => ({
      ...errorsByChannelID,
      [channelID]: errorMessage
    }));
  }

  private invalidatePinnedMessages(channelID: UUIDv4): void {
    this.loadedPinnedMessageChannelIDs.update(channelIDs =>
      channelIDs.filter(loadedChannelID => loadedChannelID !== channelID)
    );
    this.clearPinnedMessageLoadError(channelID);
  }

  private clearPinnedMessageLoadError(channelID: UUIDv4): void {
    this.pinnedMessageLoadErrors.update(errorsByChannelID => {
      const { [channelID]: _removedError, ...remainingErrors } = errorsByChannelID;

      return remainingErrors;
    });
  }

  private setPinnedMessageLoadError(channelID: UUIDv4, errorMessage: string): void {
    this.pinnedMessageLoadErrors.update(errorsByChannelID => ({
      ...errorsByChannelID,
      [channelID]: errorMessage
    }));
  }

  private scrollMessageIntoView(messageArea: HTMLElement, messageElement: HTMLElement): void {
    const messageAreaRect = messageArea.getBoundingClientRect();
    const messageRect = messageElement.getBoundingClientRect();

    if (
      messageRect.top >= messageAreaRect.top &&
      messageRect.bottom <= messageAreaRect.bottom
    ) {
      return;
    }

    const scrollDelta = messageRect.top < messageAreaRect.top
      ? messageRect.top - messageAreaRect.top
      : messageRect.bottom - messageAreaRect.bottom;

    messageArea.scrollTo({
      top: messageArea.scrollTop + scrollDelta,
      behavior: 'smooth'
    });
  }

  jumpToPinnedMessage(message: Message): void {
    const channelID = this.channelIDSignal();
    if (!channelID || !message.messageID || message.channelID !== channelID) {
      return;
    }

    this.jumpToChannelMessage(message.messageID);
  }

  jumpToChannelMessage(id: UUIDv7): void {
    const channelID = this.channelIDSignal();
    if (!channelID) return;
    this.targetMessageID.set(id);
    this.selectedMessageIDChange.emit(id);
    this.channelAwaitingInitialScroll.set(channelID);
    this.viewport.followedLatest = false;
    this.viewport.resetPrompt();
    this.clearChannelMessageLoadError(channelID);
    if (this.applyCurrentPage('messages')) this.channelTabChange.emit('messages');
  }

  jumpToMediaMessage(messageID: UUIDv7): void {
    const channelID = this.channelIDSignal();
    if (!channelID) {
      return;
    }

    this.targetMessageID.set(messageID);
    this.selectedMessageIDChange.emit(messageID);
    this.channelAwaitingInitialScroll.set(channelID);
    this.viewport.followedLatest = false;
    this.viewport.resetPrompt();
    this.clearChannelMessageLoadError(channelID);
    this.applyCurrentPage('messages');
    this.channelTabChange.emit('messages');
  }

  setCurrentPage(page: ChannelPage): void {
    const pageChanged = this.applyCurrentPage(page);

    if (pageChanged) {
      this.channelTabChange.emit(this.currentPage());
    }
  }

  private applyCurrentPage(page: ChannelPage): boolean {
    const pageOption = this.channelPages.find(option => option.id === page);
    if (pageOption?.isEnabled?.() === false) {
      page = 'messages';
    }
    const previousPage = this.currentPage();
    const pageChanged = previousPage !== page;

    this.currentPage.set(page);
    this.settings.clearMessages();
    this.resetMessageFileDrag();

    if (page === 'pins' && pageChanged) {
      const channelID = this.channelIDSignal();

      if (channelID) {
        this.invalidatePinnedMessages(channelID);
      }
    }

    if (page === 'users' && pageChanged && this.channel()?.kind === 'board') {
      const channelID = this.channelIDSignal();
      if (channelID) {
        this.participants.invalidateAudience(channelID);
      }
    }

    if (page !== 'messages') {
      this.viewport.resetPrompt();
    } else if (pageChanged) {
      const channelID = this.channelIDSignal();
      if (previousPage === 'pins' && channelID) {
        this.messageService.invalidateChannelMessageWindow(channelID);
      }
      this.channelAwaitingInitialScroll.set(this.channelIDSignal());
      this.viewport.followedLatest = !this.targetMessageID();
      this.viewport.resetPrompt();
    }

    return pageChanged;
  }

  private messageDragContainsFiles(event: DragEvent): boolean {
    return this.currentPage() === 'messages'
      && !this.directMessageInteractionBlocked()
      && Array.from(event.dataTransfer?.types ?? []).includes('Files');
  }

  private resetMessageFileDrag(): void {
    this.messageFileDragDepth = 0;
    this.messageFileDragActive.set(false);
  }

  private hasEffectiveChannelPermission(permission: string): boolean {
    const channel = this.channel();
    return channel?.currentUserPermissions?.includes(permission) === true;
  }

  private toErrorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
  }

  async deleteActiveChannel(): Promise<void> {
    if (await this.settings.deleteChannel()) this.setCurrentPage('messages');
  }

  async ignoreDirectMessageFromSettings(): Promise<void> {
    const channelID = await this.settings.ignoreDirectMessage();
    if (channelID) this.directMessageIgnored.emit(channelID);
  }

  async leaveGroupDirectMessage(): Promise<void> {
    const channelID = await this.settings.leaveGroupDirectMessage();
    if (channelID) this.groupDirectMessageLeft.emit(channelID);
  }

  async ignoreDirectMessage(): Promise<void> {
    const channelID = await this.participants.ignoreDirectMessage();
    if (channelID) this.directMessageIgnored.emit(channelID);
  }
}
