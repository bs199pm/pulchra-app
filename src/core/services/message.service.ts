import {timedMessages} from '@core/utils/timed-messages';
import {readLinkPreview, type LinkPreview} from '@core/utils/link-preview';
import {reportError} from './report-error';
import { Injectable, OnDestroy, Optional, type Signal, computed, signal } from '@angular/core';
import { DateTime } from 'luxon';
import { merge, Subject, Subscription } from 'rxjs';

import { ApiError, ApiService, ConversationReadSupersededError } from './api.service';
import { RealtimeEvent, RealtimeService } from './realtime.service';
import { UUIDv4, UUIDv7 } from '../types/id.types';
import { EpochSecond } from '../types/datetime.types';
import { toUUID, toUUIDv4, toUUIDv7 } from '../utils/uuid.utils';
import { nowEpochSecond, toEpochSecond } from '../utils/datetime.utils';
export { MAX_MESSAGE_ATTACHMENT_COUNT } from '../constants/message.constants';
import { MAX_MESSAGE_ATTACHMENT_COUNT } from '../constants/message.constants';
import { type UserID } from './user.service';
import { ChannelService } from './channel.service';
import type {BoardForwardSource} from '../interfaces/message-board';
import {parseCommunityForwardSource} from './forwarded-message';

export interface Message {
  localGalleryCount?: number;
  retryDelivery?: () => Promise<void>;
  expiresAtMs?: number;
  galleryIDs?: readonly string[];
  membership?: {action: 'added' | 'removed' | 'left'; historyDays?: number|null; batchId?: string|null; userIDs: readonly UserID[]};
  pinTarget?: UUIDv7;
  linkPreview?: LinkPreview;
  silentMentions?: boolean;
  messageID?: UUIDv7;
  messageSequence?: number;
  acceptedAtMs?: number;
  channelID: UUIDv4;
  userID?: UserID;
  isAnonymous?: boolean;
  isBlocked?: boolean;
  isOwnMessage?: boolean;
  parentMessageID?: UUIDv7;
  timestamp: EpochSecond;
  message: string;
  isEdited: boolean;
  editedOn?: EpochSecond;
  attachmentIDs?: UUIDv4[];
  mentionedUserIDs?: UserID[];
  mentionedRoleIDs?: string[];
  localAttachmentPreviews?: LocalMessageAttachmentPreview[];
  forwardedMessage?: ForwardedMessage;
  sharedPostID?: UUIDv7;
  sharedPostOwnerID?: UserID;
  reactions?: Record<string, UserID[]>;
  reactionSummaries?: Record<string, AnonymousReactionSummary>;
  deliveryStatus: MessageDeliveryStatus;
  
  // Pin information
  isPinned?: boolean;
  pinnedBy?: UserID; // Optional central pin attribution
  pinnedOn?: EpochSecond; // Optional central pin attribution
}

export interface AnonymousReactionSummary {
  count: number;
  isOwnReaction: boolean;
}

export interface MessageReactionAction {
  emoji: string;
  active: boolean;
}

export interface LocalMessageAttachmentPreview {
  url: string;
  mimeType: string;
  fileName: string;
  spoilered?: boolean;
}

export interface ForwardedMessageSource {
  captureProtection?: boolean;
  restricted: boolean;
  channelID?: UUIDv4;
  messageID?: UUIDv7;
  channelName?: string;
  profileUserID?: UserID;
  privateSource?: true;
}

export interface ForwardedMessage {
  linkPreview?: LinkPreview;
  communitySource?: BoardForwardSource | null;
  originalUserID?: UserID;
  originalIsAnonymous?: boolean;
  originalIsBlocked?: boolean;
  originalIsOwnMessage?: boolean;
  originalTimestamp: EpochSecond;
  message: string;
  attachmentIDs?: UUIDv4[];
  source: ForwardedMessageSource;
}

export type MessageDeliveryStatus = 'pending' | 'delivered' | 'failed';

const MESSAGE_DELIVERY_STATUSES = [
  'pending',
  'delivered',
  'failed'
] as const satisfies readonly MessageDeliveryStatus[];
// The protocol includes hybrid author proofs with each returned message.
const MESSAGE_BATCH_GET_LIMIT = 12;
const MESSAGE_BATCH_GET_MAX_ATTEMPTS = 4;
const MESSAGE_BATCH_GET_INITIAL_RETRY_DELAY_MILLISECONDS = 250;
const MESSAGE_BATCH_GET_RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

export interface ListChannelMessagesRequest {
  limit?: number;
  cursor?: string;
  aroundMessageID?: string;
  afterSequence?: number;
}

export interface ListChannelMessagesResponse {
  items: Message[];
  cursor: string | null;
  olderCursor?: string | null;
  newerCursor?: string | null;
}

interface MessageSequenceDeltaResponse {
  items: unknown[];
  afterSequence: number;
  latestSequence: number;
  hasMore: boolean;
  gap: { reason: string; minimumSequence?: number } | null;
}

export interface BatchMessageReference {
  channelID: string;
  messageID: string;
}

export type ChannelMessagePageDirection = 'older' | 'newer';

export interface CreateMessageRequest {
  expiresInSeconds?: number;
  viewOnce?: number[];
  linkPreview?: LinkPreview;
  silentMentions?: boolean;
  communityForward?: BoardForwardSource | null;
  parentMessageID?: string;
  message?: string;
  attachmentIDs?: string[];
  reactions?: Record<string, string[]>;
  isPinned?: boolean;
  sharedPostID?: string;
  sharedPostOwnerID?: string;
}

export interface UpdateMessageRequest {
  message?: string;
  attachmentIDs?: string[] | null;
  reactions?: Record<string, string[]> | null;
  reaction?: MessageReactionAction;
  isPinned?: boolean;
}

export interface ForwardMessageRequest {
  destinationChannelID: string;
  message?: string;
}

interface CreateMessageParams {
  expiresAtMs?: number;
  galleryIDs?: readonly string[];
  membership?: Message['membership'];
  pinTarget?: string;
  linkPreview?: LinkPreview;
  silentMentions?: boolean;
  messageID?: string;
  messageSequence?: number;
  acceptedAtMs?: number;
  channelID: string;
  userID?: string;
  isAnonymous?: boolean;
  isBlocked?: boolean;
  isOwnMessage?: boolean;
  parentMessageID?: string;
  timestamp?: number | DateTime;
  message?: string;
  isEdited?: boolean;
  editedOn?: number | DateTime;
  attachmentIDs?: string[];
  mentionedUserIDs?: string[];
  mentionedRoleIDs?: string[];
  localAttachmentPreviews?: LocalMessageAttachmentPreview[];
  forwardedMessage?: unknown;
  sharedPostID?: string;
  sharedPostOwnerID?: string;
  reactions?: Record<string, string[]>;
  reactionSummaries?: unknown;
  deliveryStatus?: string;
  isPinned?: boolean;
  pinnedBy?: string;
  pinnedOn?: number | DateTime;
}

interface CachedChannelMessagePage {
  olderCursor: string | null;
  newerCursor: string | null;
  initialPageLoaded: boolean;
  windowMode: 'latest' | 'anchored';
  anchorMessageID?: UUIDv7;
}

interface LoadChannelMessagePageOptions {
  direction?: ChannelMessagePageDirection;
  replace?: boolean;
}

@Injectable({
  providedIn: 'root'
})
export class MessageService implements OnDestroy {
  private readonly messagesSignal = timedMessages<Message[]>();
  private readonly channelMessagePagesSignal = signal<
    Readonly<Record<string, CachedChannelMessagePage>>
  >({});
  private readonly channelMessagePageLoadPromises =
    new Map<string, Promise<ListChannelMessagesResponse>>();
  // Keep the sidebar's latest reads separate from open/anchored chat windows.
  private readonly previewPages = new Map<string, Promise<ListChannelMessagesResponse>>();
  private readonly realtimeEventSubscription = new Subscription();
  private readonly appliedMessageSequences = new Map<string, number>();
  private readonly messageCatchUpPromises = new Map<string, Promise<void>>();
  private readonly pendingProfileRefreshes = new Map<string, {ids: Set<string>; refresh: boolean; refreshChannel?: boolean}>();
  private readonly profileRefreshes = new Map<string, string>();
  private cacheEpoch = 0;
  private readonly channelEpochs = new Map<string, number>();
  private readonly accessEpochs = new Map<string, number>();

  readonly messages = this.messagesSignal.asReadonly();
  private readonly acceptedSends = new Subject<Message>();
  readonly messageSent = this.acceptedSends.asObservable();

  readonly messageCount = computed(() => this.messagesSignal().length);

  constructor(
    private readonly apiService: ApiService,
    @Optional() private readonly realtimeService?: RealtimeService,
    @Optional() private readonly channelService?: ChannelService
  ) {
    this.subscribeToRealtimeEvents(realtimeService);
    this.realtimeEventSubscription.add(this.apiService.sessionChanged.subscribe(() => this.clearMessages()));
  }

  addMessage(message: Message): void {
    this.validateMessage(message);

    if (
      message.messageID &&
      this.messagesSignal().some(
        existingMessage => existingMessage.messageID === message.messageID
      )
    ) {
      throw new Error(`Message already exists: ${message.messageID}`);
    }

    this.messagesSignal.update(messages => [...messages, message]);
  }

  upsertMessage(message: Message): void {
    this.validateMessage(message);

    if (!message.messageID) {
      this.addMessage(message);
      return;
    }

    this.messagesSignal.update(messages => {
      const existingIndex = messages.findIndex(
        existingMessage => existingMessage.messageID === message.messageID
      );

      if (existingIndex === -1) {
        return [...messages, message];
      }

      return messages.map(existingMessage =>
        existingMessage.messageID === message.messageID
          ? message
          : existingMessage
      );
    });
    this.recordMessageSequence(message);
  }

  cacheMessagePreviewsFromApi(values: readonly unknown[]): Message[] {
    const messages = values.map(value => this.toMessageFromApi(value));
    messages.forEach(message => this.upsertMessage(message));
    return messages.map(message => this.cloneMessage(message));
  }

  replaceMessage(messageToReplace: Message, replacementMessage: Message): void {
    this.validateMessage(replacementMessage);

    this.messagesSignal.update(messages => {
      let replacementInserted = false;

      const nextMessages = messages.reduce<Message[]>((result, existingMessage) => {
        if (existingMessage === messageToReplace) {
          if (!this.messageListIncludesMessage(result, replacementMessage)) {
            result.push(replacementMessage);
          }

          replacementInserted = true;
          return result;
        }

        if (this.messagesHaveSamePersistedID(existingMessage, replacementMessage)) {
          if (!replacementInserted) {
            result.push(replacementMessage);
            replacementInserted = true;
          }

          return result;
        }

        result.push(existingMessage);
        return result;
      }, []);

      return replacementInserted
        ? nextMessages
        : [...nextMessages, replacementMessage];
    });
  }

  setMessageDeliveryStatus(messageToUpdate: Message, deliveryStatus: MessageDeliveryStatus): void {
    const normalizedDeliveryStatus = this.toDeliveryStatus(deliveryStatus);

    this.messagesSignal.update(messages =>
      messages.map(message => {
        if (
          message === messageToUpdate
          || this.messagesHaveSamePersistedID(message, messageToUpdate)
        ) {
          return {
            ...message,
            deliveryStatus: normalizedDeliveryStatus
          };
        }

        return message;
      })
    );
  }

  removeMessage(messageID: UUIDv7): void {
    this.messagesSignal.update(messages =>
      messages.filter(message => message.messageID !== messageID)
    );
  }

  removeLocalMessage(messageToRemove: Message): void {
    if (messageToRemove.messageID) {
      throw new Error('Persisted messages must be removed by messageID.');
    }

    this.messagesSignal.update(messages =>
      messages.filter(message => message !== messageToRemove)
    );
  }

  editMessageText(messageID: UUIDv7, messageText: string): void {
    const normalizedMessageID = toUUIDv7(messageID);
    const normalizedMessageText = this.toMessageText(messageText);

    this.messagesSignal.update(messages =>
      messages.map(message => {
        if (message.messageID !== normalizedMessageID) {
          return message;
        }

        const updatedMessage = {
          ...message,
          message: normalizedMessageText,
          ...(message.message !== normalizedMessageText
            ? {
              isEdited: true,
              editedOn: nowEpochSecond() as EpochSecond
            }
            : {})
        };

        this.validateMessage(updatedMessage);

        return updatedMessage;
      })
    );
  }

  addReaction(messageID: UUIDv7, emoji: string, userID: Message['userID']): void {
    if (!userID) {
      throw new Error('Reaction user ID is required.');
    }
    const normalizedMessageID = toUUIDv7(messageID);
    const { reactionEmoji, reactionUserID } = this.toReactionEntry(emoji, userID);

    this.messagesSignal.update(messages =>
      messages.map(message => {
        if (message.messageID !== normalizedMessageID) {
          return message;
        }

        if (message.isAnonymous) {
          const current = message.reactionSummaries?.[reactionEmoji];
          if (current?.isOwnReaction) {
            return message;
          }
          return {
            ...message,
            reactionSummaries: {
              ...(message.reactionSummaries ?? {}),
              [reactionEmoji]: {
                count: (current?.count ?? 0) + 1,
                isOwnReaction: true
              }
            }
          };
        }

        return {
          ...message,
          reactions: this.toReactionRecord({
            ...(message.reactions ?? {}),
            [reactionEmoji]: [
              ...(message.reactions?.[reactionEmoji] ?? []),
              reactionUserID
            ]
          })
        };
      })
    );
  }

  removeReaction(messageID: UUIDv7, emoji: string, userID: Message['userID']): void {
    if (!userID) {
      throw new Error('Reaction user ID is required.');
    }
    const normalizedMessageID = toUUIDv7(messageID);
    const { reactionEmoji, reactionUserID } = this.toReactionEntry(emoji, userID);

    this.messagesSignal.update(messages =>
      messages.map(message => {
        if (message.messageID !== normalizedMessageID) {
          return message;
        }

        if (message.isAnonymous) {
          const current = message.reactionSummaries?.[reactionEmoji];
          if (!current?.isOwnReaction) {
            return message;
          }
          const nextSummaries = { ...(message.reactionSummaries ?? {}) };
          if (current.count > 1) {
            nextSummaries[reactionEmoji] = {
              count: current.count - 1,
              isOwnReaction: false
            };
          } else {
            delete nextSummaries[reactionEmoji];
          }
          return {
            ...message,
            reactionSummaries: Object.keys(nextSummaries).length > 0
              ? nextSummaries
              : undefined
          };
        }

        const reactions = { ...(message.reactions ?? {}) };
        const remainingUserIDs = (reactions[reactionEmoji] ?? []).filter(
          existingUserID => existingUserID !== reactionUserID
        );

        if (remainingUserIDs.length > 0) {
          reactions[reactionEmoji] = remainingUserIDs;
        } else {
          delete reactions[reactionEmoji];
        }

        return {
          ...message,
          reactions: this.toReactionRecord(reactions)
        };
      })
    );
  }

  pinMessage(
    messageID: UUIDv7,
    pinnedBy: Message['userID'],
    pinnedOn?: number | DateTime
  ): void {
    if (!pinnedBy) {
      throw new Error('Pinning user ID is required.');
    }
    const normalizedMessageID = toUUIDv7(messageID);
    const normalizedPinnedBy = toUUID(pinnedBy);
    const normalizedPinnedOn = pinnedOn !== undefined
      ? toEpochSecond(pinnedOn) as EpochSecond
      : nowEpochSecond() as EpochSecond;

    this.messagesSignal.update(messages =>
      messages.map(message => {
        if (message.messageID !== normalizedMessageID) {
          return message;
        }

        return {
          ...message,
          isPinned: true,
          pinnedBy: normalizedPinnedBy,
          pinnedOn: normalizedPinnedOn
        };
      })
    );
  }

  unpinMessage(messageID: UUIDv7): void {
    const normalizedMessageID = toUUIDv7(messageID);

    this.messagesSignal.update(messages =>
      messages.map(message => {
        if (message.messageID !== normalizedMessageID) {
          return message;
        }

        return {
          ...message,
          isPinned: false,
          pinnedBy: undefined,
          pinnedOn: undefined
        };
      })
    );
  }

  getMessageByID(messageID: UUIDv7): Message | undefined {
    return this.messagesSignal().find(message => message.messageID === messageID);
  }

  messagesForChannel(channelID: UUIDv4): Signal<Message[]> {
    const normalizedChannelID = toUUIDv4(channelID);

    return computed(() =>
      this.messagesSignal().filter(
        message => message.channelID === normalizedChannelID
      )
    );
  }

  hasLoadedChannelMessages(channelID: string): boolean {
    const normalizedChannelID = toUUIDv4(channelID);

    return this.channelMessagePagesSignal()[normalizedChannelID]?.initialPageLoaded ?? false;
  }

  hasMoreChannelMessages(channelID: string): boolean {
    return this.hasMoreOlderChannelMessages(channelID);
  }

  hasMoreOlderChannelMessages(channelID: string): boolean {
    const normalizedChannelID = toUUIDv4(channelID);
    const cursor = this.channelMessagePagesSignal()[normalizedChannelID]?.olderCursor;

    return cursor !== undefined && cursor !== null;
  }

  hasMoreNewerChannelMessages(channelID: string): boolean {
    const normalizedChannelID = toUUIDv4(channelID);
    const cursor = this.channelMessagePagesSignal()[normalizedChannelID]?.newerCursor;

    return cursor !== undefined && cursor !== null;
  }

  getNextChannelMessagesCursor(channelID: string): string | undefined {
    return this.getOlderChannelMessagesCursor(channelID);
  }

  getOlderChannelMessagesCursor(channelID: string): string | undefined {
    const normalizedChannelID = toUUIDv4(channelID);

    return this.channelMessagePagesSignal()[normalizedChannelID]?.olderCursor ?? undefined;
  }

  getNewerChannelMessagesCursor(channelID: string): string | undefined {
    const normalizedChannelID = toUUIDv4(channelID);

    return this.channelMessagePagesSignal()[normalizedChannelID]?.newerCursor ?? undefined;
  }

  isChannelMessageWindowAtLatest(channelID: string): boolean {
    const normalizedChannelID = toUUIDv4(channelID);
    const page = this.channelMessagePagesSignal()[normalizedChannelID];

    return !!page?.initialPageLoaded
      && page.newerCursor === null;
  }

  isChannelMessageWindowAnchoredAt(channelID: string, messageID: string): boolean {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedMessageID = toUUIDv7(messageID);
    const page = this.channelMessagePagesSignal()[normalizedChannelID];

    return !!page?.initialPageLoaded
      && page.windowMode === 'anchored'
      && page.anchorMessageID === normalizedMessageID;
  }

  clearMessages(): void {
    this.cacheEpoch += 1;
    this.channelEpochs.clear();
    this.accessEpochs.clear();
    this.pendingProfileRefreshes.clear();
    this.profileRefreshes.clear();
    this.messagesSignal.set([]);
    this.channelMessagePagesSignal.set({});
    this.channelMessagePageLoadPromises.clear();
    this.previewPages.clear();
    this.appliedMessageSequences.clear();
    this.messageCatchUpPromises.clear();
  }

  private channelStamp(channel: string): string {
    return `${this.cacheEpoch}:${this.channelEpochs.get(channel) ?? 0}`;
  }

  private assertChannelStamp(channel: string, stamp: string): void {
    if (stamp !== this.channelStamp(channel)) throw new ConversationReadSupersededError();
  }

  private invalidateChannel(channel: string, retainVisibleHistory = false): void {
    this.previewPages.delete(channel);
    this.channelEpochs.set(channel, (this.channelEpochs.get(channel) ?? 0) + 1);
    if (!retainVisibleHistory) {
      this.accessEpochs.set(channel, (this.accessEpochs.get(channel) ?? 0) + 1);
      this.messagesSignal.update(messages => messages.filter(message => message.channelID !== channel));
      this.channelMessagePagesSignal.update(pages => {
        const next = {...pages}; delete next[channel]; return next;
      });
    }
    for (const key of this.channelMessagePageLoadPromises.keys()) if (key.startsWith(`${channel}:`)) this.channelMessagePageLoadPromises.delete(key);
    this.appliedMessageSequences.delete(channel);
    this.pendingProfileRefreshes.delete(channel);
  }

  recordChannelSequenceWatermarks(
    channels: readonly { channelID: string; latestMessageSequence?: number }[]
  ): void {
    channels.forEach(channel => {
      if (channel.latestMessageSequence === undefined) {
        return;
      }
      const channelID = toUUIDv4(channel.channelID);
      const sequence = this.toMessageSequence(
        channel.latestMessageSequence,
        'Channel latest message sequence'
      );
      this.appliedMessageSequences.set(
        channelID,
        Math.max(this.appliedMessageSequences.get(channelID) ?? 0, sequence)
      );
    });
  }

  invalidateChannelMessageWindow(channelID: string): void {
    const normalizedChannelID = toUUIDv4(channelID);
    this.channelMessagePagesSignal.update(cachedPages => {
      const { [normalizedChannelID]: _removedPage, ...remainingPages } = cachedPages;
      return remainingPages;
    });
  }

  async listChannelMessagesFromApi(
    channelID: string,
    request: ListChannelMessagesRequest = {}
  ): Promise<ListChannelMessagesResponse> {
    const normalizedChannelID = toUUIDv4(channelID);
    const payload = await this.apiService.get<{
      items: unknown[];
      cursor: string | null;
      olderCursor?: string | null;
      newerCursor?: string | null;
    }>(
      `/channels/${normalizedChannelID}/messages`,
      { query: this.toPaginationQuery(request) }
    );

    const olderCursor = payload.olderCursor ?? payload.cursor;

    return {
      items: payload.items.map(item => this.toMessageFromApi(item)),
      cursor: olderCursor,
      olderCursor,
      newerCursor: payload.newerCursor ?? null
    };
  }

  async catchUpChannelMessages(
    channelID: string,
    afterSequence: number
  ): Promise<void> {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedAfterSequence = this.toMessageSequence(
      afterSequence,
      'Message catch-up sequence'
    );
    const existing = this.messageCatchUpPromises.get(normalizedChannelID);
    if (existing) {
      return existing;
    }

    const catchUp = this.runMessageCatchUp(
      normalizedChannelID,
      normalizedAfterSequence
    ).finally(() => {
      if (this.messageCatchUpPromises.get(normalizedChannelID) === catchUp) {
        this.messageCatchUpPromises.delete(normalizedChannelID);
      }
    });
    this.messageCatchUpPromises.set(normalizedChannelID, catchUp);
    return catchUp;
  }

  async listPinnedChannelMessagesFromApi(
    channelID: string,
    request: ListChannelMessagesRequest = {}
  ): Promise<ListChannelMessagesResponse> {
    const normalizedChannelID = toUUIDv4(channelID);
    const payload = await this.apiService.get<{ items: unknown[]; cursor: string | null }>(
      `/channels/${normalizedChannelID}/messages/pinned`,
      { query: this.toPaginationQuery(request) }
    );

    const items = payload.items.map(item => this.toMessageFromApi(item));
    if (items.some(message => message.channelID !== normalizedChannelID || !message.isPinned)) {
      throw new Error('Pinned messages API returned an invalid message.');
    }

    return {
      items,
      cursor: payload.cursor
    };
  }

  async loadAllPinnedChannelMessagesFromApi(
    channelID: string,
    request: ListChannelMessagesRequest = {}
  ): Promise<Message[]> {
    const normalizedChannelID = toUUIDv4(channelID);
    const messages: Message[] = [];
    let cursor: string | undefined = request.cursor;

    do {
      const response = await this.listPinnedChannelMessagesFromApi(normalizedChannelID, {
        ...request,
        cursor
      });

      messages.push(...response.items);
      cursor = response.cursor ?? undefined;
    } while (cursor);

    return messages.map(message => this.cloneMessage(message));
  }

  async directMessagePreviewPage(channelID: UUIDv4, refresh = false): Promise<readonly Message[]> {
    const active = this.channelMessagePageLoadPromises.get(channelID + '::');
    if (active) return (await active).items;
    if (!refresh && this.isChannelMessageWindowAtLatest(channelID)) {
      return this.messagesSignal().filter(row => row.channelID === channelID);
    }
    const page = this.listChannelMessagesFromApi(channelID, {limit: 50});
    this.previewPages.set(channelID, page);
    if (this.previewPages.size > 20) this.previewPages.delete(this.previewPages.keys().next().value!);
    try {
      const {items} = await page;
      if (items.some(row => row.expiresAtMs || row.galleryIDs?.length || row.forwardedMessage)
          && this.previewPages.get(channelID) === page) this.previewPages.delete(channelID);
      return items;
    } catch (error) {
      if (this.previewPages.get(channelID) === page) this.previewPages.delete(channelID);
      throw error;
    }
  }

  async loadChannelMessagePageFromApi(
    channelID: string,
    request: ListChannelMessagesRequest = {},
    options: LoadChannelMessagePageOptions = {}
  ): Promise<ListChannelMessagesResponse> {
    const session = this.apiService.sessionToken();
    const normalizedChannelID = toUUIDv4(channelID);
    const stamp = this.channelStamp(normalizedChannelID);
    const cursor = this.toOptionalCursor(request.cursor);
    const aroundMessageID = request.aroundMessageID
      ? toUUIDv7(request.aroundMessageID)
      : undefined;
    const loadKey = `${normalizedChannelID}:${cursor ?? ''}:${aroundMessageID ?? ''}`;
    const existingPromise = this.channelMessagePageLoadPromises.get(loadKey);

    if (existingPromise) {
      return existingPromise.then(response => this.cloneMessageListResponse(response));
    }

    const preview = !cursor && !aroundMessageID && request.limit === 50
      ? this.previewPages.get(normalizedChannelID) : undefined;
    if (preview) this.previewPages.delete(normalizedChannelID);
    const loadPromise = (preview ?? this.listChannelMessagesFromApi(normalizedChannelID, {
      ...request,
      cursor,
      ...(aroundMessageID ? { aroundMessageID } : {})
    }))
      .then(response => {
        this.assertCurrentSession(session);
        this.assertChannelStamp(normalizedChannelID, stamp);
        if (response.items.some(message => message.channelID !== normalizedChannelID)) {
          throw new Error('Channel messages API returned an item for a different channel.');
        }

        this.cacheChannelMessagePage(normalizedChannelID, response, {
          cursor,
          aroundMessageID,
          direction: options.direction,
          replace: options.replace ?? aroundMessageID !== undefined
        });
        return response;
      })
      .finally(() => {
        if (this.channelMessagePageLoadPromises.get(loadKey) === loadPromise) this.channelMessagePageLoadPromises.delete(loadKey);
      });

    this.channelMessagePageLoadPromises.set(loadKey, loadPromise);

    return loadPromise.then(response => this.cloneMessageListResponse(response));
  }

  async loadChannelMessagesFromApi(
    channelID: string,
    request: ListChannelMessagesRequest = {}
  ): Promise<Message[]> {
    const normalizedChannelID = toUUIDv4(channelID);
    const stamp = this.channelStamp(normalizedChannelID);
    const messages = await this.loadMessagePagesFromApi(normalizedChannelID, request);
    this.assertChannelStamp(normalizedChannelID, stamp);

    this.messagesSignal.update(existingMessages => [
      ...existingMessages.filter(message => message.channelID !== normalizedChannelID),
      ...messages
    ]);

    return messages.map(message => this.cloneMessage(message));
  }

  async loadMessagesFromApi(
    channelIDs: readonly string[],
    request: ListChannelMessagesRequest = {}
  ): Promise<Message[]> {
    const normalizedChannelIDs = Array.from(
      new Set(channelIDs.map(channelID => toUUIDv4(channelID)))
    );

    if (normalizedChannelIDs.length === 0) {
      this.messagesSignal.set([]);
      return [];
    }

    const messages: Message[] = [];

    for (const channelID of normalizedChannelIDs) {
      messages.push(...await this.loadMessagePagesFromApi(channelID, request));
    }

    const channelIDSet = new Set(normalizedChannelIDs);

    this.messagesSignal.update(existingMessages => [
      ...existingMessages.filter(message => !channelIDSet.has(message.channelID)),
      ...messages
    ]);

    return messages.map(message => this.cloneMessage(message));
  }

  async loadMessageByID(channelID: string, messageID: string): Promise<Message> {
    const normalizedChannelID = toUUIDv4(channelID);
    const stamp = this.channelStamp(normalizedChannelID);
    const normalizedMessageID = toUUIDv7(messageID);
    const payload = await this.apiService.get<{ message: unknown }>(
      `/channels/${normalizedChannelID}/messages/${normalizedMessageID}`
    );
    this.assertChannelStamp(normalizedChannelID, stamp);
    const message = this.toMessageFromApi(payload.message);

    this.upsertMessage(message);

    return this.cloneMessage(message);
  }

  async loadMessagesByIDBatch(
    references: readonly BatchMessageReference[]
  ): Promise<Message[]> {
    const normalizedReferences = Array.from(
      new Map(references.map(reference => {
        const normalizedReference = {
          channelID: toUUIDv4(reference.channelID),
          messageID: toUUIDv7(reference.messageID),
        };
        return [
          `${normalizedReference.channelID}:${normalizedReference.messageID}`,
          normalizedReference,
        ];
      })).values()
    );

    if (normalizedReferences.length === 0) {
      return [];
    }
    if (normalizedReferences.length > MESSAGE_BATCH_GET_LIMIT) {
      throw new Error(
        `Batch message requests cannot exceed ${MESSAGE_BATCH_GET_LIMIT} items.`
      );
    }

    const session = this.apiService.sessionToken();
    const messages: Message[] = [];
    const stamps = new Map(normalizedReferences.map(reference => [reference.channelID, this.channelStamp(reference.channelID)]));
    let remaining = normalizedReferences;
    while (remaining.length > 0) {
      const payload = await this.withMessageBatchRetry(() => {
        this.assertCurrentSession(session);
        for (const [channel, stamp] of stamps) this.assertChannelStamp(channel, stamp);
        return this.apiService.post<{ items: unknown[]; unprocessedKeys?: BatchMessageReference[] }>(
          '/messages/batch-get', { items: remaining.map(item=>({...item,...(item.channelID.startsWith('scope_')?{sequence:this.messagesSignal().find(row=>row.channelID===item.channelID&&row.messageID===item.messageID)?.messageSequence}:{})})) }
        );
      });
      this.assertCurrentSession(session);
      for (const [channel, stamp] of stamps) this.assertChannelStamp(channel, stamp);
      if (!Array.isArray(payload.items) || (payload.unprocessedKeys !== undefined && !Array.isArray(payload.unprocessedKeys))) {
        throw new Error('Batch messages API returned an invalid list.');
      }
      const requested = new Set(remaining.map(reference => `${reference.channelID}:${reference.messageID}`));
      const received = new Set<string>();
      for (const item of payload.items) {
        const message = this.toMessageFromApi(item);
        const key = `${message.channelID}:${message.messageID}`;
        if (!message.messageID || !requested.has(key) || received.has(key)) {
          throw new Error('Batch messages API returned an unrequested or duplicate message.');
        }
        received.add(key);
        messages.push(message);
      }
      const pending = (payload.unprocessedKeys ?? []).map(reference => ({
        channelID: toUUIDv4(reference.channelID), messageID: toUUIDv7(reference.messageID),
      }));
      for (const reference of pending) {
        const key = `${reference.channelID}:${reference.messageID}`;
        if (!requested.has(key) || received.has(key)) {
          throw new Error('Batch messages API returned an invalid deferred message.');
        }
        received.add(key);
      }
      if (pending.length >= remaining.length) {
        throw new Error('Batch messages API made no progress.');
      }
      remaining = pending;
    }
    this.assertCurrentSession(session);
    for (const [channel, stamp] of stamps) this.assertChannelStamp(channel, stamp);
    messages.forEach(message => this.upsertMessage(message));
    return messages.map(message => this.cloneMessage(message));
  }

  async createMessageInApi(
    channelID: string,
    request: CreateMessageRequest,
    options: { upsert?: boolean; idempotencyKey?: string } = {}
  ): Promise<Message> {
    const normalizedChannelID = toUUIDv4(channelID);
    // An inbox update can supersede a history read while our own send is in flight.
    const epoch = this.cacheEpoch;
    const access = this.accessEpochs.get(normalizedChannelID);
    const payload = await this.apiService.post<{ message: unknown }>(
      `/channels/${normalizedChannelID}/messages`,
      this.toCreateMessagePayload(request),
      options.idempotencyKey ? {headers: {'Idempotency-Key': options.idempotencyKey}} : undefined
    );
    if (epoch !== this.cacheEpoch || access !== this.accessEpochs.get(normalizedChannelID)) {
      throw new ConversationReadSupersededError();
    }
    const sent = this.toMessageFromApi(payload.message);
    // A watch echo can beat the local receipt. Keep its confirmed timestamp and reactions.
    const message = sent.acceptedAtMs == null
      ? this.messagesSignal().find(row => row.acceptedAtMs != null && this.messagesHaveSamePersistedID(row, sent)) ?? sent
      : sent;
    this.recordSentMessageRead(message);

    if (options.upsert ?? true) {
      this.upsertMessage(message);
    }

    this.previewPages.delete(normalizedChannelID);
    this.acceptedSends.next(message);
    return this.cloneMessage(message);
  }

  async forwardMessageInApi(
    sourceChannelID: string,
    sourceMessageID: string,
    request: ForwardMessageRequest
  ): Promise<Message> {
    const normalizedSourceChannelID = toUUIDv4(sourceChannelID);
    const normalizedSourceMessageID = toUUIDv7(sourceMessageID);
    const payload = await this.apiService.post<{ message: unknown }>(
      `/channels/${normalizedSourceChannelID}/messages/${normalizedSourceMessageID}/forward`,
      {
        destinationChannelID: toUUIDv4(request.destinationChannelID),
        ...(request.message !== undefined
          ? { message: this.toMessageText(request.message) }
          : {})
      }
    );
    const message = this.toMessageFromApi(payload.message);
    this.recordSentMessageRead(message);

    this.upsertMessage(message);

    return this.cloneMessage(message);
  }

  async updateMessageInApi(
    channelID: string,
    messageID: string,
    request: UpdateMessageRequest
  ): Promise<Message> {
    const normalizedChannelID = toUUIDv4(channelID);
    const stamp = this.channelStamp(normalizedChannelID);
    const normalizedMessageID = toUUIDv7(messageID);
    const previous = this.getMessageByID(normalizedMessageID);
    const thumbnailIndex = previous?.linkPreview?.image_attachment_index;
    if (request.message !== undefined && request.attachmentIDs === undefined && thumbnailIndex != null) {
      request = {...request, attachmentIDs: (previous?.attachmentIDs ?? []).filter((_, index) => index !== thumbnailIndex)};
    }
    const payload = await this.apiService.patch<{ message: unknown }>(
      `/channels/${normalizedChannelID}/messages/${normalizedMessageID}`,
      this.toUpdateMessagePayload(request)
    );
    this.assertChannelStamp(normalizedChannelID, stamp);
    const message = this.toMessageFromApi(payload.message);

    this.upsertMessage(message);

    return this.cloneMessage(message);
  }

  async deleteMessageFromApi(channelID: string, messageID: string): Promise<void> {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedMessageID = toUUIDv7(messageID);

    await this.apiService.delete<void>(
      `/channels/${normalizedChannelID}/messages/${normalizedMessageID}`
    );
    this.removeMessage(normalizedMessageID);
  }

  createMessage(params: CreateMessageParams & { messageID: string }): Message & { messageID: UUIDv7 };
  createMessage(params: CreateMessageParams): Message;
  createMessage(params: CreateMessageParams): Message {
    const isAnonymous = this.toBoolean(
      params.isAnonymous ?? false,
      'Message anonymous state'
    );
    const isOwnMessage = this.toBoolean(
      params.isOwnMessage ?? false,
      'Message ownership state'
    );
    const isBlocked = this.toBoolean(
      params.isBlocked ?? false,
      'Message blocked state'
    );
    const message = {
      messageID: params.messageID
        ? toUUIDv7(params.messageID)
        : undefined,
      messageSequence: params.messageSequence,
      ...(params.acceptedAtMs != null ? {acceptedAtMs:params.acceptedAtMs} : {}),
      ...(params.membership ? {membership:params.membership} : {}),
      ...(params.pinTarget ? {pinTarget:toUUIDv7(params.pinTarget)} : {}),
      channelID: toUUIDv4(params.channelID),
      userID: params.userID !== undefined ? toUUID(params.userID) : undefined,
      ...(isAnonymous ? { isAnonymous: true, isOwnMessage } : params.galleryIDs?.length ? {isOwnMessage} : {}),
      ...(isBlocked ? { isBlocked: true } : {}),
      parentMessageID: params.parentMessageID
        ? toUUIDv7(params.parentMessageID)
        : undefined,
      timestamp: params.timestamp !== undefined
        ? toEpochSecond(params.timestamp) as EpochSecond
        : nowEpochSecond() as EpochSecond,
      message: this.toMessageText(params.message ?? ''),
      linkPreview: isBlocked ? undefined : readLinkPreview(params.linkPreview, params.message ?? '', params.attachmentIDs ?? []),
      ...(params.silentMentions !== undefined ? {silentMentions: this.toBoolean(params.silentMentions, 'Silent mentions')} : {}),
      isEdited: this.toBoolean(params.isEdited ?? false, 'Message edited state'),
      editedOn: params.editedOn !== undefined
        ? toEpochSecond(params.editedOn) as EpochSecond
        : undefined,
      expiresAtMs: params.expiresAtMs,
      galleryIDs: isBlocked ? undefined : params.galleryIDs,
      attachmentIDs: params.attachmentIDs
        ? this.toAttachmentIDs(params.attachmentIDs)
        : undefined,
      mentionedUserIDs: params.mentionedUserIDs
        ? params.mentionedUserIDs.map(userID => toUUID(userID))
        : undefined,
      mentionedRoleIDs: params.mentionedRoleIDs
        ? this.toRoleIDs(params.mentionedRoleIDs)
        : undefined,
      localAttachmentPreviews: params.localAttachmentPreviews
        ? this.toLocalAttachmentPreviews(params.localAttachmentPreviews)
        : undefined,
      forwardedMessage: params.forwardedMessage !== undefined
        ? this.toForwardedMessage(params.forwardedMessage)
        : undefined,
      sharedPostID: params.sharedPostID !== undefined
        ? toUUIDv7(params.sharedPostID)
        : undefined,
      sharedPostOwnerID: params.sharedPostOwnerID !== undefined ? toUUID(params.sharedPostOwnerID) : undefined,
      reactions: params.reactions
        ? this.toReactionRecord(params.reactions)
        : undefined,
      reactionSummaries: params.reactionSummaries !== undefined
        ? this.toReactionSummaries(params.reactionSummaries)
        : undefined,
      deliveryStatus: this.toDeliveryStatus(params.deliveryStatus ?? 'delivered'),
      isPinned: params.isPinned,
      pinnedBy: params.pinnedBy
        ? toUUID(params.pinnedBy)
        : undefined,
      pinnedOn: params.pinnedOn !== undefined
        ? toEpochSecond(params.pinnedOn) as EpochSecond
        : undefined
    } satisfies Message;

    this.validateMessage(message);

    return message;
  }

  ngOnDestroy(): void {
    this.messagesSignal.set([]);
    this.realtimeEventSubscription.unsubscribe();
  }

  validateMessage(message: Message): void {
    const deliveryStatus = this.toDeliveryStatus(message.deliveryStatus ?? 'delivered');

    if (message.messageID) {
      toUUIDv7(message.messageID);
    } else if (deliveryStatus === 'delivered') {
      throw new Error('Delivered messages must include a messageID.');
    }

    if (
      message.messageSequence !== undefined
      && (!Number.isSafeInteger(message.messageSequence) || message.messageSequence < 1)
    ) {
      throw new Error('Message sequence must be a positive safe integer.');
    }

    toUUIDv4(message.channelID);
    if (message.isBlocked) {
      if (message.userID !== undefined || message.isAnonymous) {
        throw new Error('Blocked messages cannot expose an identity.');
      }
    } else if (message.isAnonymous) {
      if (message.userID !== undefined) {
        throw new Error('Anonymous messages cannot expose a user ID.');
      }
    } else if (message.userID === undefined) {
      throw new Error('Identified messages must include a user ID.');
    } else {
      toUUID(message.userID);
    }

    this.toBoolean(message.isOwnMessage ?? false, 'Message ownership state');
    toEpochSecond(message.timestamp);
    const messageText = this.toMessageText(message.message);
    const attachmentIDs = this.toAttachmentIDs(message.attachmentIDs);
    this.toLocalAttachmentPreviews(message.localAttachmentPreviews);

    const forwardedMessage = message.forwardedMessage !== undefined
      ? this.toForwardedMessage(message.forwardedMessage)
      : undefined;
    const sharedPostID = message.sharedPostID !== undefined
      ? toUUIDv7(message.sharedPostID)
      : undefined;

    if (
      message.isBlocked
      && (
        !!messageText
        || !!attachmentIDs
        || !!forwardedMessage
        || !!sharedPostID
        || !!message.reactions
        || !!message.reactionSummaries
        || message.pinnedBy !== undefined
      )
    ) {
      throw new Error('Blocked messages cannot expose message content or identities.');
    }

    if (
      deliveryStatus === 'delivered'
      && !messageText.trim()
      && !attachmentIDs
      && !message.galleryIDs?.length
      && !forwardedMessage
      && !sharedPostID
      && !message.isBlocked
    ) {
      throw new Error('Message must include text or an attachment.');
    }

    if (message.parentMessageID) {
      toUUIDv7(message.parentMessageID);
    }

    if (message.reactions) {
      this.toReactionRecord(message.reactions);
    }
    if (message.reactionSummaries) {
      this.toReactionSummaries(message.reactionSummaries);
    }
    if (message.reactions && message.reactionSummaries) {
      throw new Error('Message cannot expose reaction identities and anonymous summaries together.');
    }
    if (message.isAnonymous && message.reactions) {
      throw new Error('Anonymous messages cannot expose reaction user IDs.');
    }
    if (!message.isAnonymous && message.reactionSummaries) {
      throw new Error('Identified messages cannot use anonymous reaction summaries.');
    }

    this.validateEditInfo(message);
    this.validatePinInfo(message);
  }

  private toMessageText(value: string): string {
    if (typeof value !== 'string') {
      throw new Error('Message must be a string.');
    }

    return value;
  }

  private toAttachmentIDs(attachmentIDs?: string[]): UUIDv4[] | undefined {
    if (attachmentIDs === undefined) {
      return undefined;
    }

    if (!Array.isArray(attachmentIDs)) {
      throw new Error('Attachment IDs must be an array.');
    }

    const uniqueAttachmentIDs = Array.from(
      new Set(attachmentIDs.map(attachmentID => toUUIDv4(attachmentID)))
    );

    if (uniqueAttachmentIDs.length > MAX_MESSAGE_ATTACHMENT_COUNT) {
      throw new Error(
        `Message cannot include more than ${MAX_MESSAGE_ATTACHMENT_COUNT} attachments.`
      );
    }

    return uniqueAttachmentIDs.length > 0
      ? uniqueAttachmentIDs
      : undefined;
  }

  private toLocalAttachmentPreviews(
    previews?: LocalMessageAttachmentPreview[]
  ): LocalMessageAttachmentPreview[] | undefined {
    if (previews === undefined) {
      return undefined;
    }

    if (!Array.isArray(previews)) {
      throw new Error('Local attachment previews must be an array.');
    }

    if (previews.length > MAX_MESSAGE_ATTACHMENT_COUNT) {
      throw new Error(
        `Message cannot include more than ${MAX_MESSAGE_ATTACHMENT_COUNT} attachment previews.`
      );
    }

    const normalizedPreviews = previews.map(preview => {
      const url = preview?.url?.trim();
      const mimeType = preview?.mimeType?.trim();

      if (!url || !mimeType) {
        throw new Error('Local attachment previews must include a URL and MIME type.');
      }

      if (preview.spoilered !== undefined && typeof preview.spoilered !== 'boolean') {
        throw new Error('Local attachment preview spoilered flags must be booleans.');
      }

      return {
        url,
        mimeType,
        fileName: preview.fileName?.trim() || 'Message attachment',
        ...(preview.spoilered !== undefined
          ? { spoilered: preview.spoilered }
          : {})
      };
    });

    return normalizedPreviews.length > 0 ? normalizedPreviews : undefined;
  }

  private cloneMessage(message: Message): Message {
    return {
      ...message,
      attachmentIDs: message.attachmentIDs
        ? [...message.attachmentIDs]
        : undefined,
      localAttachmentPreviews: message.localAttachmentPreviews
        ? message.localAttachmentPreviews.map(preview => ({ ...preview }))
        : undefined,
      forwardedMessage: message.forwardedMessage
        ? {
          ...message.forwardedMessage,
          attachmentIDs: message.forwardedMessage.attachmentIDs
            ? [...message.forwardedMessage.attachmentIDs]
            : undefined,
          source: { ...message.forwardedMessage.source }
        }
        : undefined,
      reactions: message.reactions
        ? Object.fromEntries(
          Object.entries(message.reactions).map(([emoji, userIDs]) => [
            emoji,
            [...userIDs]
          ])
        )
        : undefined,
      reactionSummaries: message.reactionSummaries
        ? Object.fromEntries(
          Object.entries(message.reactionSummaries).map(([emoji, summary]) => [
            emoji,
            { ...summary }
          ])
        )
        : undefined
    };
  }

  private messageListIncludesMessage(messages: readonly Message[], candidateMessage: Message): boolean {
    return messages.some(message =>
      message === candidateMessage
      || this.messagesHaveSamePersistedID(message, candidateMessage)
    );
  }

  private messagesHaveSamePersistedID(firstMessage: Message, secondMessage: Message): boolean {
    return !!firstMessage.messageID
      && !!secondMessage.messageID
      && firstMessage.messageID === secondMessage.messageID;
  }

  private async loadMessagePagesFromApi(
    channelID: UUIDv4,
    request: ListChannelMessagesRequest
  ): Promise<Message[]> {
    const messages: Message[] = [];
    let cursor: string | undefined = request.cursor;

    do {
      const response = await this.listChannelMessagesFromApi(channelID, {
        ...request,
        cursor
      });

      messages.push(...response.items);
      cursor = response.cursor ?? undefined;
    } while (cursor);

    return this.sortMessagesChronologically(messages);
  }

  private cacheChannelMessagePage(
    channelID: UUIDv4,
    response: ListChannelMessagesResponse,
    request: {
      cursor?: string;
      aroundMessageID?: UUIDv7;
      direction?: ChannelMessagePageDirection;
      replace: boolean;
    }
  ): void {
    this.messagesSignal.update(existingMessages => {
      const otherChannelMessages = existingMessages.filter(
        message => message.channelID !== channelID
      );
      const currentChannelMessages = existingMessages.filter(
        message => message.channelID === channelID
      );

      return [
        ...otherChannelMessages,
        ...this.sortMessagesChronologically(
          request.replace
            ? response.items
            : this.mergeMessages(currentChannelMessages, response.items)
        )
      ];
    });

    this.channelMessagePagesSignal.update(cachedPages => {
      const cachedPage = cachedPages[channelID];
      const isInitialWindow = request.cursor === undefined;
      const direction = request.direction
        ?? this.directionForCursor(cachedPage, request.cursor);
      const olderCursor = response.olderCursor ?? response.cursor;
      const newerCursor = response.newerCursor ?? null;

      return {
        ...cachedPages,
        [channelID]: isInitialWindow
          ? {
            olderCursor,
            newerCursor,
            initialPageLoaded: true,
            windowMode: request.aroundMessageID ? 'anchored' : 'latest',
            ...(request.aroundMessageID
              ? { anchorMessageID: request.aroundMessageID }
              : {})
          }
          : {
            olderCursor: direction === 'older'
              ? olderCursor
              : cachedPage?.olderCursor ?? null,
            newerCursor: direction === 'newer'
              ? newerCursor
              : cachedPage?.newerCursor ?? null,
            initialPageLoaded: cachedPage?.initialPageLoaded ?? false,
            windowMode: cachedPage?.windowMode ?? 'latest',
            ...(cachedPage?.anchorMessageID
              ? { anchorMessageID: cachedPage.anchorMessageID }
              : {})
          }
      };
    });
  }

  private directionForCursor(
    cachedPage: CachedChannelMessagePage | undefined,
    cursor: string | undefined
  ): ChannelMessagePageDirection | undefined {
    if (!cursor) {
      return undefined;
    }
    if (cursor === cachedPage?.newerCursor) {
      return 'newer';
    }
    return 'older';
  }

  private mergeMessages(
    currentMessages: readonly Message[],
    nextMessages: readonly Message[]
  ): Message[] {
    const mergedMessages = [...currentMessages];

    nextMessages.forEach(nextMessage => {
      const existingIndex = nextMessage.messageID
        ? mergedMessages.findIndex(message => message.messageID === nextMessage.messageID)
        : -1;

      if (existingIndex === -1) {
        mergedMessages.push(nextMessage);
      } else {
        mergedMessages[existingIndex] = nextMessage;
      }
    });

    return mergedMessages;
  }

  private sortMessagesChronologically(messages: readonly Message[]): Message[] {
    return [...messages].sort((firstMessage, secondMessage) => {
      if (
        firstMessage.messageSequence !== undefined
        && secondMessage.messageSequence !== undefined
      ) {
        const sequenceDifference = firstMessage.messageSequence - secondMessage.messageSequence;
        if (sequenceDifference !== 0) {
          return sequenceDifference;
        }
      }

      const timestampDifference = firstMessage.timestamp - secondMessage.timestamp;

      if (timestampDifference !== 0) {
        return timestampDifference;
      }

      return (firstMessage.messageID ?? '').localeCompare(secondMessage.messageID ?? '');
    });
  }

  private cloneMessageListResponse(
    response: ListChannelMessagesResponse
  ): ListChannelMessagesResponse {
    return {
      items: response.items.map(message => this.cloneMessage(message)),
      cursor: response.cursor,
      olderCursor: response.olderCursor,
      newerCursor: response.newerCursor
    };
  }

  private toOptionalCursor(value: string | undefined): string | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (!value.trim()) {
      throw new Error('Channel messages cursor cannot be empty.');
    }

    return value;
  }

  private subscribeToRealtimeEvents(realtimeService?: RealtimeService): void {
    if (!realtimeService) {
      return;
    }
    this.realtimeEventSubscription.add(merge(realtimeService.onEvent('direct.channel.changed'), realtimeService.onEvent('direct.inbox.changed'),
      realtimeService.onEvent('channel.access.revoked'), realtimeService.onEvent('channel.deleted')).subscribe(event => {
      const channel = event.channelID;
      if (!channel) return;
      if(event.type==='channel.access.revoked'||event.type==='channel.deleted')this.messagesSignal.update(messages=>messages.map(message=>message.forwardedMessage?.source.channelID===channel?{...message,forwardedMessage:undefined}:message));
      // An inbox watermark signals new content, not revoked membership. Keep
      // the open conversation visible while its authenticated refresh runs.
      // Unopened caches and actual access changes still clear immediately.
      this.invalidateChannel(channel, event.type === 'direct.inbox.changed'
        && this.channelService?.selectedChannel()?.channelID === channel);
      if ((event.type === 'direct.channel.changed' || event.type === 'direct.inbox.changed')
        && this.channelService?.selectedChannel()?.channelID === channel) {
        this.pendingProfileRefreshes.set(channel, {ids: new Set(), refresh: true, refreshChannel: event.type !== 'direct.inbox.changed'});
        void this.refreshProfileChat(channel);
      }
    }));

    this.realtimeEventSubscription.add(merge(realtimeService.onEvent('profile.chat.changed'), realtimeService.onEvent('direct.chat.changed')).subscribe(event => {
      const payload = this.toRealtimePayloadObject(event.payload);
      if (!event.channelID || !payload || !Array.isArray(payload['messageIDs'])) return;
      const channel = event.channelID;
      const pending = this.pendingProfileRefreshes.get(channel) ?? {ids: new Set<string>(), refresh: false};
      this.previewPages.delete(channel);
      for (const id of payload['messageIDs']) if (typeof id === 'string') pending.ids.add(id);
      if (pending.ids.size > 64) { pending.ids.clear(); pending.refresh = true; }
      pending.refresh ||= payload['refresh'] === true;
      this.pendingProfileRefreshes.set(channel, pending);
      void this.refreshProfileChat(channel);
    }));

    this.realtimeEventSubscription.add(
      realtimeService.onEvent('message.created').subscribe(event => {
        if (event.channelID) this.previewPages.delete(event.channelID);
        void this.upsertRealtimeMessageWithCatchUp(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('message.updated').subscribe(event => {
        if (event.channelID) this.previewPages.delete(event.channelID);
        this.upsertRealtimeMessage(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('message.deleted').subscribe(event => {
        if (event.channelID) this.previewPages.delete(event.channelID);
        this.removeRealtimeMessage(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('user.blocked').subscribe(event => {
        this.previewPages.clear();
        this.maskBlockedUserMessages(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('user.unblocked').subscribe(event => {
        this.previewPages.clear();
        void this.restoreUnblockedUserMessages(event);
      })
    );
  }

  private async refreshProfileChat(channel: string): Promise<void> {
    if (this.profileRefreshes.has(channel)) return;
    const session = this.apiService.sessionToken();
    this.profileRefreshes.set(channel, session);
    try {
      while (session === this.apiService.sessionToken()) {
        const pending = this.pendingProfileRefreshes.get(channel);
        if (!pending) break;
        this.pendingProfileRefreshes.delete(channel);
        if (pending.refresh) {
          if (pending.refreshChannel !== false) await this.channelService?.loadChannelByID(channel, {force: true});
          this.assertCurrentSession(session);
          for (const message of this.messagesSignal()) if (message.channelID === channel && message.messageID && !message.pinTarget && !message.membership) pending.ids.add(message.messageID);
          const refreshed=await this.loadChannelMessagePageFromApi(channel);
          for(const message of refreshed.items)if(message.messageID)pending.ids.delete(message.messageID);
        }
        const ids = [...pending.ids];
        for (let start = 0; start < ids.length; start += MESSAGE_BATCH_GET_LIMIT) {
          const batch = ids.slice(start, start + MESSAGE_BATCH_GET_LIMIT);
          const messages = await this.loadMessagesByIDBatch(batch.map(messageID => ({channelID: channel, messageID})));
          if (session !== this.apiService.sessionToken()) return;
          const present = new Set(messages.map(message => message.messageID as string));
          for (const id of batch) if (!present.has(id)) this.removeMessage(toUUIDv7(id));
        }
      }
    } catch (error) {reportError(error,'message.service.ts:1549');
      if (session === this.apiService.sessionToken() && error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        this.invalidateChannel(channel);
      }
      if (session === this.apiService.sessionToken()) this.realtimeService?.reconcileOnNextEvent(channel);
    }
    finally {
      if (this.profileRefreshes.get(channel) === session) {
        this.profileRefreshes.delete(channel);
        // A new inbox revision can invalidate an older in-flight read. Consume
        // its queued refresh immediately rather than waiting for a lease renewal.
        if (session === this.apiService.sessionToken() && this.pendingProfileRefreshes.has(channel)) void this.refreshProfileChat(channel);
      }
    }
  }

  private assertCurrentSession(session: string): void {
    if (session !== this.apiService.sessionToken()) throw new ApiError('The account session changed.', 401, 'locked', '', null);
  }

  private recordSentMessageRead(message: Message): void {
    if (message.messageSequence !== undefined) {
      this.channelService?.recordSentMessageRead(
        message.channelID,
        message.messageSequence
      );
    }
  }

  private maskBlockedUserMessages(event: RealtimeEvent): void {
    const payload = this.toRealtimePayloadObject(event.payload);
    const rawUserID = payload?.['userID'];
    if (payload?.['interactionBlocked'] !== true || typeof rawUserID !== 'string') {
      return;
    }

    let blockedUserID: UserID;
    try {
      blockedUserID = toUUID(rawUserID);
    } catch (caughtError) {reportError(caughtError,'message.service.ts:1588');
      return;
    }

    this.messagesSignal.update(messages => messages.map(message => {
      if (!message.isAnonymous && message.userID === blockedUserID) {
        return {
          ...(message.messageID ? { messageID: message.messageID } : {}),
          ...(message.messageSequence !== undefined
            ? { messageSequence: message.messageSequence }
            : {}),
          channelID: message.channelID,
          ...(message.parentMessageID ? { parentMessageID: message.parentMessageID } : {}),
          timestamp: message.timestamp,
          message: '',
          isEdited: false,
          isBlocked: true,
          ...(message.isPinned !== undefined ? { isPinned: message.isPinned } : {}),
          ...(message.pinnedOn !== undefined ? { pinnedOn: message.pinnedOn } : {}),
          deliveryStatus: message.deliveryStatus,
        };
      }

      if (
        !message.isAnonymous
        && message.forwardedMessage?.originalUserID === blockedUserID
      ) {
        return {
          ...message,
          forwardedMessage: {
            originalIsBlocked: true,
            originalTimestamp: message.forwardedMessage.originalTimestamp,
            message: '',
            source: { restricted: true },
          },
        };
      }

      return message;
    }));
  }

  private async restoreUnblockedUserMessages(event: RealtimeEvent): Promise<void> {
    const payload = this.toRealtimePayloadObject(event.payload);
    const rawUserID = payload?.['userID'];
    if (payload?.['interactionBlocked'] !== false || typeof rawUserID !== 'string') {
      return;
    }

    try {
      toUUID(rawUserID);
    } catch (caughtError) {reportError(caughtError,'message.service.ts:1639');
      return;
    }

    const blockedMessages = this.messagesSignal().filter(
      (message): message is Message & { messageID: UUIDv7 } =>
        message.messageID !== undefined
        && (
          message.isBlocked === true
          || message.forwardedMessage?.originalIsBlocked === true
        )
    );

    for (let index = 0; index < blockedMessages.length; index += MESSAGE_BATCH_GET_LIMIT) {
      const batch = blockedMessages.slice(index, index + MESSAGE_BATCH_GET_LIMIT);
      const restoredMessages = await this.loadMessagesByIDBatch(batch)
        .catch((caughtError) => {reportError(caughtError,'message.service.ts:1654');return undefined;});
      if (!restoredMessages) {
        continue;
      }

      const restoredMessageIDs = new Set(
        restoredMessages.flatMap(message => message.messageID ? [message.messageID] : [])
      );
      batch.forEach(message => {
        if (!restoredMessageIDs.has(message.messageID)) {
          this.removeMessage(message.messageID);
        }
      });
    }
  }



  private async withMessageBatchRetry<T>(operation: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await operation();
      } catch (error) {reportError(error,'message.service.ts:1675');
        const retryable = error instanceof ApiError
          && MESSAGE_BATCH_GET_RETRYABLE_STATUSES.has(error.status);
        if (!retryable || attempt >= MESSAGE_BATCH_GET_MAX_ATTEMPTS - 1) {
          throw error;
        }

        await this.wait(
          MESSAGE_BATCH_GET_INITIAL_RETRY_DELAY_MILLISECONDS * (2 ** attempt)
        );
      }
    }
  }

  private wait(milliseconds: number): Promise<void> {
    return new Promise(resolve => {
      setTimeout(resolve, milliseconds);
    });
  }

  private upsertRealtimeMessage(event: RealtimeEvent): void {
    const payload = this.toRealtimePayloadObject(event.payload);

    if (!payload || !Object.hasOwn(payload, 'message')) {
      return;
    }

    const message = this.toMessageFromApi(payload['message']);
    const cachedPage = this.channelMessagePagesSignal()[message.channelID];
    if (
      cachedPage?.windowMode === 'anchored'
      && !this.getMessageByID(message.messageID as UUIDv7)
    ) {
      return;
    }

    this.upsertMessage(message);
  }

  private async upsertRealtimeMessageWithCatchUp(event: RealtimeEvent): Promise<void> {
    const payload = this.toRealtimePayloadObject(event.payload);
    if (!payload || !Object.hasOwn(payload, 'message')) {
      return;
    }
    const message = this.toMessageFromApi(payload['message']);
    const sequence = message.messageSequence;
    // The SDK stream already advances the host's ordered cursor, including
    // control records. Message sequence numbers need not be consecutive.
    if (sequence !== undefined && !message.channelID.startsWith('scope_')) {
      const appliedSequence = this.appliedMessageSequences.get(message.channelID) ?? 0;
      if (sequence > appliedSequence + 1) {
        await this.catchUpChannelMessages(message.channelID, appliedSequence);
      }
    }
    this.upsertRealtimeMessage(event);
  }

  private async runMessageCatchUp(
    channelID: UUIDv4,
    initialAfterSequence: number
  ): Promise<void> {
    let afterSequence = initialAfterSequence;
    while (true) {
      const payload = await this.apiService.get<MessageSequenceDeltaResponse>(
        `/channels/${channelID}/messages`,
        { query: { afterSequence, limit: 100 } }
      );
      if (
        !payload
        || !Array.isArray(payload.items)
        || !Number.isSafeInteger(payload.afterSequence)
        || !Number.isSafeInteger(payload.latestSequence)
        || typeof payload.hasMore !== 'boolean'
      ) {
        throw new Error('Message catch-up API returned an invalid response.');
      }
      if (payload.gap) {
        await this.loadChannelMessagesFromApi(channelID);
        const latestSequence = this.messagesSignal()
          .filter(message => message.channelID === channelID)
          .reduce(
            (latest, message) => Math.max(latest, message.messageSequence ?? 0),
            0
          );
        this.appliedMessageSequences.set(
          channelID,
          Math.max(latestSequence, payload.latestSequence)
        );
        return;
      }

      const messages = payload.items.map(item => this.toMessageFromApi(item));
      let expectedSequence = afterSequence + 1;
      for (const message of messages) {
        if (message.channelID !== channelID || (channelID.startsWith('scope_')
          ? !Number.isSafeInteger(message.messageSequence) || message.messageSequence! < expectedSequence
          : message.messageSequence !== expectedSequence)) {
          await this.loadChannelMessagesFromApi(channelID);
          this.appliedMessageSequences.set(channelID, payload.latestSequence);
          return;
        }
        this.upsertMessage(message);
        expectedSequence = message.messageSequence! + 1;
      }
      afterSequence = payload.afterSequence;
      this.appliedMessageSequences.set(
        channelID,
        Math.max(this.appliedMessageSequences.get(channelID) ?? 0, afterSequence)
      );
      if (!payload.hasMore) {
        return;
      }
    }
  }

  private recordMessageSequence(message: Message): void {
    if (message.messageSequence === undefined) {
      return;
    }
    this.appliedMessageSequences.set(
      message.channelID,
      Math.max(
        this.appliedMessageSequences.get(message.channelID) ?? 0,
        message.messageSequence
      )
    );
  }

  private removeRealtimeMessage(event: RealtimeEvent): void {
    const payload = this.toRealtimePayloadObject(event.payload);
    const messageID = payload?.['messageID'] ?? event.messageID;

    if (typeof messageID !== 'string') {
      return;
    }

    this.removeMessage(toUUIDv7(messageID));
  }

  private toRealtimePayloadObject(
    payload: unknown
  ): Record<string, unknown> | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return undefined;
    }

    return payload as Record<string, unknown>;
  }

  private toPaginationQuery(
    request: ListChannelMessagesRequest
  ): Record<string, string | number | undefined> {
    return {
      limit: request.limit,
      cursor: request.cursor,
      ...(request.aroundMessageID !== undefined
        ? { aroundMessageID: toUUIDv7(request.aroundMessageID) }
        : {}),
      ...(request.afterSequence !== undefined
        ? {
          afterSequence: this.toMessageSequence(
            request.afterSequence,
            'Message catch-up sequence'
          )
        }
        : {})
    };
  }

  private toMessageSequence(value: number, label: string): number {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`${label} must be a non-negative safe integer.`);
    }
    return value;
  }

  private toCreateMessagePayload(request: CreateMessageRequest): CreateMessageRequest {
    return {
      ...(request.expiresInSeconds ? {expiresInSeconds:request.expiresInSeconds} : {}),
      ...(request.viewOnce ? {viewOnce:request.viewOnce} : {}),
      ...(request.linkPreview ? {linkPreview: readLinkPreview(request.linkPreview, request.message ?? '', request.attachmentIDs ?? [])} : {}),
      ...(request.silentMentions !== undefined ? {silentMentions: this.toBoolean(request.silentMentions, 'Silent mentions')} : {}),
      ...(request.communityForward !== undefined ? {communityForward: parseCommunityForwardSource(request.communityForward)} : {}),
      ...(request.parentMessageID !== undefined
        ? { parentMessageID: toUUIDv7(request.parentMessageID) }
        : {}),
      ...(request.message !== undefined
        ? { message: this.toMessageText(request.message) }
        : {}),
      ...(request.attachmentIDs !== undefined
        ? { attachmentIDs: this.toAttachmentIDs(request.attachmentIDs) ?? [] }
        : {}),
      ...(request.reactions !== undefined
        ? { reactions: this.toReactionRecord(request.reactions) ?? {} }
        : {}),
      ...(request.isPinned !== undefined
        ? { isPinned: this.toBoolean(request.isPinned, 'Message pinned state') }
        : {}),
      ...(request.sharedPostID !== undefined
        ? { sharedPostID: toUUIDv7(request.sharedPostID) }
        : {}),
      ...(request.sharedPostOwnerID !== undefined ? {sharedPostOwnerID: toUUID(request.sharedPostOwnerID)} : {})
    };
  }

  private toUpdateMessagePayload(request: UpdateMessageRequest): UpdateMessageRequest {
    return {
      ...(request.message !== undefined
        ? { message: this.toMessageText(request.message) }
        : {}),
      ...(request.attachmentIDs !== undefined
        ? {
          attachmentIDs: request.attachmentIDs === null
            ? null
            : this.toAttachmentIDs(request.attachmentIDs) ?? []
        }
        : {}),
      ...(request.reaction !== undefined
        ? { reaction: this.toReactionAction(request.reaction) }
        : {}),
      ...(request.reactions !== undefined
        ? {
          reactions: request.reactions === null
            ? null
            : this.toReactionRecord(request.reactions) ?? {}
        }
        : {}),
      ...(request.isPinned !== undefined
        ? { isPinned: this.toBoolean(request.isPinned, 'Message pinned state') }
        : {})
    };
  }

  private toMessageFromApi(value: unknown): Message {
    if (!value || typeof value !== 'object') {
      throw new Error('Message API returned an invalid message.');
    }

    const message = value as Partial<Message>;

    return this.createMessage({
      expiresAtMs: message.expiresAtMs,
      galleryIDs: message.galleryIDs,
      messageID: message.messageID as string,
      pinTarget: message.pinTarget,
      membership: message.membership,
      ...(message.messageSequence !== undefined
        ? { messageSequence: message.messageSequence as number }
        : {}),
      channelID: message.channelID as string,
      ...(message.userID !== undefined ? { userID: message.userID as string } : {}),
      isAnonymous: message.isAnonymous ?? false,
      isBlocked: message.isBlocked ?? false,
      isOwnMessage: message.isOwnMessage ?? false,
      timestamp: message.timestamp as number,
      acceptedAtMs: message.acceptedAtMs,
      message: message.message as string,
      linkPreview: readLinkPreview(message.linkPreview, message.message ?? '', message.attachmentIDs ?? []),
      ...(message.silentMentions !== undefined ? {silentMentions: message.silentMentions} : {}),
      ...(message.isEdited !== undefined
        ? { isEdited: message.isEdited }
        : {}),
      ...(message.editedOn !== undefined
        ? { editedOn: message.editedOn as number }
        : {}),
      ...(message.parentMessageID !== undefined
        ? { parentMessageID: message.parentMessageID as string }
        : {}),
      ...(message.attachmentIDs !== undefined
        ? { attachmentIDs: message.attachmentIDs as string[] }
        : {}),
      ...(message.mentionedUserIDs !== undefined
        ? { mentionedUserIDs: message.mentionedUserIDs as string[] }
        : {}),
      ...(message.mentionedRoleIDs !== undefined
        ? { mentionedRoleIDs: message.mentionedRoleIDs as string[] }
        : {}),
      ...(message.forwardedMessage !== undefined
        ? { forwardedMessage: message.forwardedMessage }
        : {}),
      ...(message.sharedPostID !== undefined
        ? { sharedPostID: message.sharedPostID as string }
        : {}),
      ...(message.sharedPostOwnerID !== undefined ? {sharedPostOwnerID: message.sharedPostOwnerID as string} : {}),
      ...(message.reactions !== undefined
        ? { reactions: message.reactions as Record<string, string[]> }
        : {}),
      ...(message.reactionSummaries !== undefined
        ? { reactionSummaries: message.reactionSummaries }
        : {}),
      ...(message.deliveryStatus !== undefined
        ? { deliveryStatus: message.deliveryStatus }
        : {}),
      ...(message.isPinned !== undefined
        ? { isPinned: message.isPinned }
        : {}),
      ...(message.pinnedBy !== undefined
        ? { pinnedBy: message.pinnedBy as string }
        : {}),
      ...(message.pinnedOn !== undefined
        ? { pinnedOn: message.pinnedOn as number }
        : {})
    });
  }

  private toReactionRecord(
    reactions: Record<string, string[]>
  ): Record<string, UserID[]> | undefined {
    const result: Record<string, UserID[]> = {};

    for (const [emoji, userIDs] of Object.entries(reactions)) {
      const trimmedEmoji = emoji.trim();

      if (!trimmedEmoji) {
        throw new Error('Reaction emoji cannot be empty.');
      }

      const uniqueUserIDs = Array.from(
        new Set(userIDs.map(userID => toUUID(userID)))
      );

      if (uniqueUserIDs.length > 0) {
        result[trimmedEmoji] = uniqueUserIDs;
      }
    }

    return Object.keys(result).length > 0
      ? result
      : undefined;
  }

  private toRoleIDs(roleIDs: readonly string[]): string[] {
    const rolePattern = /^[a-z][a-z0-9_]{2,49}$/;
    if (roleIDs.some(roleID => !rolePattern.test(roleID))) {
      throw new Error('Message role mentions contain an invalid role identifier.');
    }
    return [...new Set(roleIDs)];
  }

  private toReactionSummaries(
    value: unknown
  ): Record<string, AnonymousReactionSummary> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Reaction summaries must be an object.');
    }

    const summaries: Record<string, AnonymousReactionSummary> = {};
    for (const [emoji, rawSummary] of Object.entries(value)) {
      const normalizedEmoji = emoji.trim();
      if (!normalizedEmoji) {
        throw new Error('Reaction emoji cannot be empty.');
      }
      if (!rawSummary || typeof rawSummary !== 'object' || Array.isArray(rawSummary)) {
        throw new Error('Reaction summary must be an object.');
      }
      const summary = rawSummary as Record<string, unknown>;
      if (!Number.isSafeInteger(summary['count']) || (summary['count'] as number) < 1) {
        throw new Error('Reaction summary count must be a positive safe integer.');
      }
      if (typeof summary['isOwnReaction'] !== 'boolean') {
        throw new Error('Reaction summary ownership must be a boolean.');
      }
      summaries[normalizedEmoji] = {
        count: summary['count'] as number,
        isOwnReaction: summary['isOwnReaction']
      };
    }

    return Object.keys(summaries).length > 0 ? summaries : undefined;
  }

  private toReactionAction(value: MessageReactionAction): MessageReactionAction {
    if (!value || typeof value !== 'object') {
      throw new Error('Reaction action must be an object.');
    }
    const emoji = value.emoji?.trim();
    if (!emoji) {
      throw new Error('Reaction emoji cannot be empty.');
    }
    return {
      emoji,
      active: this.toBoolean(value.active, 'Reaction action state')
    };
  }

  private toForwardedMessage(value: unknown): ForwardedMessage {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Forwarded message must be an object.');
    }

    const forwarded = value as Record<string, unknown>;
    const communitySource = forwarded['communitySource'] !== undefined
      ? parseCommunityForwardSource(forwarded['communitySource']) : undefined;
    const originalIsBlocked = this.toBoolean(
      (forwarded['originalIsBlocked'] as boolean | undefined) ?? false,
      'Forwarded message blocked state'
    );
    const message = this.toMessageText(forwarded['message'] as string);
    const attachmentIDs = forwarded['attachmentIDs'] !== undefined
      ? this.toAttachmentIDs(forwarded['attachmentIDs'] as string[])
      : undefined;

    if (!message.trim() && !attachmentIDs && !originalIsBlocked) {
      throw new Error('Forwarded message must include text or an attachment.');
    }

    const originalIsAnonymous = this.toBoolean(
      (forwarded['originalIsAnonymous'] as boolean | undefined) ?? false,
      'Forwarded message anonymous state'
    );
    const originalUserID = forwarded['originalUserID'];
    const originalIsOwnMessage = this.toBoolean(
      (forwarded['originalIsOwnMessage'] as boolean | undefined) ?? false,
      'Forwarded message ownership state'
    );
    if (originalIsAnonymous && originalUserID !== undefined) {
      throw new Error('Anonymous forwarded messages cannot expose a user ID.');
    }
    if (originalIsBlocked && (originalIsAnonymous || originalUserID !== undefined)) {
      throw new Error('Blocked forwarded messages cannot expose an identity.');
    }
    if (communitySource !== undefined && (originalIsAnonymous || originalIsBlocked || originalUserID !== undefined)) {
      throw new Error('Community attribution cannot claim an account author proof.');
    }
    if (!originalIsAnonymous && !originalIsBlocked && originalUserID === undefined && communitySource === undefined) {
      throw new Error('Identified forwarded messages must include a user ID.');
    }

    return {
      ...(communitySource !== undefined ? {communitySource} : {}),
      ...(originalUserID !== undefined
        ? { originalUserID: toUUID(originalUserID as string) }
        : {}),
      ...(originalIsAnonymous
        ? { originalIsAnonymous: true, originalIsOwnMessage }
        : {}),
      ...(originalIsBlocked ? { originalIsBlocked: true } : {}),
      originalTimestamp: toEpochSecond(
        forwarded['originalTimestamp'] as number
      ) as EpochSecond,
      message,
      attachmentIDs,
      linkPreview: originalIsBlocked ? undefined : readLinkPreview(forwarded['linkPreview'], message, attachmentIDs ?? []),
      source: this.toForwardedMessageSource(forwarded['source'])
    };
  }

  private toForwardedMessageSource(value: unknown): ForwardedMessageSource {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Forwarded message source must be an object.');
    }

    const source = value as Record<string, unknown>;
    const restricted = this.toBoolean(
      source['restricted'] as boolean,
      'Forwarded message source restricted state'
    );
    const hasSourceMetadata = source['channelID'] !== undefined
      || source['messageID'] !== undefined
      || source['channelName'] !== undefined
      || source['profileUserID'] !== undefined
      || source['privateSource'] !== undefined;

    if (restricted && hasSourceMetadata) {
      throw new Error('Restricted forwarded message source metadata must be redacted.');
    }

    if (restricted) {
      return { restricted: true };
    }

    const channelName = source['channelName'];
    if (source['privateSource'] !== undefined && source['privateSource'] !== true) {
      throw new Error('Private forwarded source marker must be true.');
    }
    if (channelName !== undefined && typeof channelName !== 'string') {
      throw new Error('Forwarded message source channel name must be a string.');
    }

    return {
      restricted: false,
      channelID: toUUIDv4(source['channelID'] as string),
      messageID: toUUIDv7(source['messageID'] as string),
      ...(source['captureProtection'] === true ? {captureProtection: true} : {}),
      ...(source['privateSource'] === true ? { privateSource: true as const } : {}),
      ...(source['profileUserID'] !== undefined ? { profileUserID: toUUID(source['profileUserID'] as string) } : {}),
      ...(channelName !== undefined ? { channelName } : {})
    };
  }

  private toReactionEntry(
    emoji: string,
    userID: string
  ): { reactionEmoji: string; reactionUserID: UserID } {
    const reactions = this.toReactionRecord({ [emoji]: [userID] });

    if (!reactions) {
      throw new Error('Reaction must include a user.');
    }

    const [[reactionEmoji, [reactionUserID]]] = Object.entries(reactions);

    return { reactionEmoji, reactionUserID };
  }

  private toBoolean(value: boolean, label: string): boolean {
    if (typeof value !== 'boolean') {
      throw new Error(`${label} must be a boolean.`);
    }

    return value;
  }

  private toDeliveryStatus(value: string): MessageDeliveryStatus {
    if (typeof value !== 'string') {
      throw new Error(`Unsupported message delivery status. Received: ${value}`);
    }

    const normalizedValue = value.trim().toLowerCase();

    if (MESSAGE_DELIVERY_STATUSES.includes(normalizedValue as MessageDeliveryStatus)) {
      return normalizedValue as MessageDeliveryStatus;
    }

    throw new Error(`Unsupported message delivery status. Received: ${value}`);
  }

  private validatePinInfo(message: Message): void {
    if (message.isPinned !== undefined && typeof message.isPinned !== 'boolean') {
      throw new Error('Message pinned state must be a boolean.');
    }

    if (message.pinnedBy !== undefined) {
      toUUID(message.pinnedBy);
    }

    if (message.pinnedOn !== undefined) {
      toEpochSecond(message.pinnedOn);
    }

    // The host returns pin attribution in separate history entries.
    if (!message.isPinned || message.channelID.startsWith('scope_')) {
      return;
    }

    if (!message.pinnedBy && !message.isAnonymous && !message.isBlocked) {
      throw new Error('Pinned messages must include pinnedBy.');
    }

    if (message.pinnedOn === undefined) {
      throw new Error('Pinned messages must include pinnedOn.');
    }
  }

  private validateEditInfo(message: Message): void {
    this.toBoolean(message.isEdited, 'Message edited state');

    if (message.editedOn !== undefined) {
      toEpochSecond(message.editedOn);
    }

    if (message.isEdited && message.editedOn === undefined && !message.channelID.startsWith('scope_')) {
      throw new Error('Edited messages must include editedOn.');
    }

    if (!message.isEdited && message.editedOn !== undefined) {
      throw new Error('Unedited messages cannot include editedOn.');
    }
  }
}
