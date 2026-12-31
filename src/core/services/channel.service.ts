import {reportError} from './report-error';
import {
  Injectable,
  OnDestroy,
  Optional,
  type Signal,
  computed,
  signal
} from '@angular/core';
import { DateTime } from 'luxon';
import { Subject, Subscription } from 'rxjs';

import { ApiError, ApiService, ConversationReadSupersededError, centralConversationPermissions } from './api.service';
import { RealtimeEvent, RealtimeService } from './realtime.service';
import { Brand } from '../types/brand.types';
import { UUIDv4, UUIDv7 } from '../types/id.types';
import { EpochSecond } from '../types/datetime.types';
import { toUUID, toUUIDv4, toUUIDv7 } from '../utils/uuid.utils';
import {
  epochSecondToDateTime,
  epochSecondToISO,
  nowEpochSecond,
  toEpochSecond
} from '../utils/datetime.utils';
import {
  CHANNEL_DESCRIPTION_MAX_LENGTH,
  CHANNEL_NAME_MAX_LENGTH,
  CHANNEL_TYPING_PRUNE_INTERVAL_MILLISECONDS,
  CHANNEL_TYPING_TIMEOUT_SECONDS,
  DEFAULT_CHANNEL_TIMESTAMP_ZONE
} from '../constants/channel.constants';
import { type UserID } from './user.service';

export type ChannelName = Brand<string, 'channel-name'>;
export type ChannelGroupName = Brand<string, 'channel-group-name'>;
export type ChannelKind = 'board' | 'dm' | 'profile_chat';
export type DMType = 'direct' | 'group';
export type ChannelGroupOwnerType = 'system' | 'user';

const CHANNEL_DETAIL_CACHE_TTL_MILLISECONDS = 60 * 1000;
const CHANNEL_MEMBERS_CACHE_TTL_MILLISECONDS = 5 * 60 * 1000;

export interface Channel {
  channelID: UUIDv4;
  kind: ChannelKind;
  dmType?: DMType;
  /** Other participant, derived by the native backend from current membership. */
  directPeerUserID?: UserID | null;
  awaitingDirectPeer?: boolean;
  archivedDirect?: boolean;
  groupPictureUserIDs?: readonly UserID[];
  profileUserID?: UserID;
  channelGroupID?: UUIDv4;
  creationTimestamp: EpochSecond | null;
  position: number;
  name: ChannelName;
  description?: string;
  mediaID?: UUIDv4;
  restricted?: boolean;
  callingEnabled: boolean;
  anonymousMode: boolean;
  nsfw: boolean;
  createdByUserID?: UserID;
  ownerUserID?: UserID;
  latestMessageSequence?: number;
  currentUserAccepted?: boolean;
  currentUserIgnoredAtMessageSequence?: number;
  currentUserPermissions?: readonly string[];
}

export type ChannelPermissionSubjectType = 'role' | 'user';

export interface ChannelPermissionOverwrite {
  channelID: UUIDv4;
  subjectType: ChannelPermissionSubjectType;
  subjectID: string;
  allow: readonly string[];
  deny: readonly string[];
  updatedBy: UserID;
  updatedAt: EpochSecond;
}

export interface ListChannelPermissionOverwritesResponse {
  items: ChannelPermissionOverwrite[];
  availablePermissions: string[];
}

export interface ChannelGroup {
  channelGroupID: UUIDv4;
  name: ChannelGroupName;
  description?: string;
  position: number;
  ownerType: ChannelGroupOwnerType;
  ownerUserID?: UserID;
  creationTimestamp: EpochSecond;
}

export interface ChannelReadState {
  userID: UserID;
  channelID: UUIDv4;
  lastReadSequence: number;
  latestMentionSequence: number;
  latestMentionMessageID?: UUIDv7;
  updatedAt: EpochSecond | null;
  /** Exact host count; null means history is still catching up. */
  unreadCount?: number | null;
  localThrough?: number;
}

export interface ChannelMember {
  channelMemberID: string;
  channelID: UUIDv4;
  userID: UserID;
  creationTimestamp: EpochSecond | null;
  accepted?: boolean;
  acceptedAt?: EpochSecond;
  ignoredAtMessageSequence?: number;
  historyAccessMode?: ChannelHistoryAccessMode;
  historyVisibleFrom?: EpochSecond;
  historyLookbackDays?: number;
  minimumMessageSequence?: number;
}

export type ChannelHistoryAccessMode = 'all' | 'days' | 'from_now';

export type ChannelHistoryAccessRequest =
  | { mode: 'all' }
  | { mode: 'from_now' }
  | { mode: 'days'; days: number };

export interface ListChannelsRequest {
  limit?: number;
  cursor?: string;
  kind?: ChannelKind;
  profileUserID?: string;
}

export interface ListChannelsResponse {
  items: Channel[];
  cursor: string | null;
}

export interface ListChannelReadStatesResponse {
  items: ChannelReadState[];
  cursor: string | null;
}

export interface CreateChannelRequest {
  channelID?: string;
  kind?: ChannelKind;
  dmType?: DMType;
  profileUserID?: string;
  channelGroupID?: string;
  name: string;
  description?: string;
  mediaID?: string;
  restricted?: boolean;
  callingEnabled?: boolean;
  anonymousMode?: boolean;
  nsfw?: boolean;
  position?: number;
}

export interface UpdateChannelRequest {
  name?: string;
  description?: string | null;
  mediaID?: string | null;
  callingEnabled?: boolean;
  anonymousMode?: boolean;
  nsfw?: boolean;
  position?: number;
  channelGroupID?: string | null;
}

export interface ListChannelGroupsRequest {
  limit?: number;
  cursor?: string;
}

export interface ListChannelGroupsResponse {
  items: ChannelGroup[];
  cursor: string | null;
}

export interface CreateChannelGroupRequest {
  channelGroupID?: string;
  name: string;
  description?: string;
  position?: number;
}

export interface UpdateChannelGroupRequest {
  name?: string;
  description?: string | null;
  position?: number;
}

export interface DeleteChannelGroupOptions {
  deleteChildChannels?: boolean;
}

export interface ListChannelMembersRequest {
  limit?: number;
  cursor?: string;
}

export interface ListChannelMembersResponse {
  items: ChannelMember[];
  cursor: string | null;
}

export interface ListChannelAudienceRequest {
  limit?: number;
  cursor?: string;
}

export interface ListChannelAudienceResponse {
  items: UserID[];
  cursor: string | null;
}

export interface PendingChannelInvitation { userID: UserID; pending: true; }

export interface AddChannelMemberRequest {
  batchId?: string;
  userID: string;
  channelMemberID?: string;
  historyAccess?: ChannelHistoryAccessRequest;
}

// Temporary client-side activity state.
export interface ChannelTypingUser {
  channelID: UUIDv4;
  userID: UserID;
  sourceID: string;
  revision: number;
  lastTypingTimestamp: EpochSecond;
}

export type ChannelCacheInvalidation = {kind: 'reset'} | {kind: 'removed'; channelID: UUIDv4};

@Injectable({
  providedIn: 'root'
})
export class ChannelService implements OnDestroy {
  private readonly cacheInvalidations = new Subject<ChannelCacheInvalidation>();
  readonly cacheInvalidated = this.cacheInvalidations.asObservable();
  private readonly apiService: ApiService;
  private readonly channelsSignal = signal<Channel[]>([]);
  private readonly channelGroupsSignal = signal<ChannelGroup[]>([]);
  private readonly channelMembersSignal = signal<ChannelMember[]>([]);
  private readonly invitedDirectPeers = signal<ReadonlyMap<string, UserID>>(new Map());
  private readonly channelReadStatesSignal = signal<ChannelReadState[]>([]);
  private readonly channelTypingUsersSignal = signal<ChannelTypingUser[]>([]);
  private readonly selectedChannelIDSignal = signal<UUIDv4 | undefined>(undefined);
  private readonly realtimeEventSubscription = new Subscription();
  private readonly channelDetailLoadedAt = new Map<UUIDv4, number>();
  private readonly channelDetailLoadPromises = new Map<UUIDv4, Promise<Channel>>();
  private readonly channelMembersLoadedAt = new Map<UUIDv4, number>();
  private readonly channelMemberLoadPromises = new Map<UUIDv4, Promise<ChannelMember[]>>();
  private cacheGeneration = 0;
  private channelEventRevision = 0;
  private readonly channelEventRevisions = new Map<string, number>();
  private directRefreshNeeded = false;
  private directRefreshPromise?: Promise<void>;
  private readonly channelReadStateWrites = new Map<
    string,
    { sequence: number; promise: Promise<ChannelReadState | undefined> }
  >();
  private readonly pendingChannelReadSequencesSignal = signal<ReadonlyMap<string, number>>(
    new Map()
  );
  private readonly sentMessageReadSequencesSignal = signal<ReadonlyMap<string, number>>(
    new Map()
  );
  private readonly realtimeMentionSequencesSignal = signal<ReadonlyMap<string, number>>(
    new Map()
  );

  private readonly typingPruneIntervalID: ReturnType<typeof setInterval>;

  readonly channels = this.channelsSignal.asReadonly();
  readonly channelGroups = this.channelGroupsSignal.asReadonly();
  readonly channelMembers = this.channelMembersSignal.asReadonly();
  readonly channelReadStates = this.channelReadStatesSignal.asReadonly();
  readonly channelTypingUsers = this.channelTypingUsersSignal.asReadonly();
  readonly selectedChannel = computed(() => {
    const selectedChannelID = this.selectedChannelIDSignal();

    return selectedChannelID !== undefined
      ? this.getChannelByID(selectedChannelID)
      : undefined;
  });

  readonly channelCount = computed(() => this.channelsSignal().length);
  readonly boardChannels = computed(() =>
    this.channelsSignal().filter(channel => channel.kind === 'board')
  );
  readonly dmChannels = computed(() =>
    this.channelsSignal().filter(channel =>
      channel.kind === 'dm'
      && (
        channel.currentUserIgnoredAtMessageSequence === undefined
        || (channel.latestMessageSequence ?? 0)
          > channel.currentUserIgnoredAtMessageSequence
      )
    )
  );
  readonly profileChatChannels = computed(() =>
    this.channelsSignal().filter(channel => channel.kind === 'profile_chat')
  );
  readonly channelGroupCount = computed(() => this.channelGroupsSignal().length);
  readonly channelMemberCount = computed(() => this.channelMembersSignal().length);
  readonly channelTypingUserCount = computed(() => this.channelTypingUsersSignal().length);

  constructor(
    apiService: ApiService,
    @Optional() private readonly realtimeService?: RealtimeService
  ) {
    this.apiService = apiService;
    this.realtimeEventSubscription.add(apiService.sessionChanged.subscribe(() => this.clearChannels()));
    this.subscribeToRealtimeEvents(realtimeService);
    this.typingPruneIntervalID = setInterval(() => {
      this.pruneStaleTypingUsers();
    }, CHANNEL_TYPING_PRUNE_INTERVAL_MILLISECONDS);
  }

  ngOnDestroy(): void {
    clearInterval(this.typingPruneIntervalID);
    this.realtimeEventSubscription.unsubscribe();
    this.cacheInvalidations.complete();
  }

  createChannel(params: {
    channelID: string;
    kind?: ChannelKind;
    dmType?: DMType;
    directPeerUserID?: string | null;
    awaitingDirectPeer?: boolean;
    archivedDirect?: boolean;
    groupPictureUserIDs?: readonly string[];
    profileUserID?: string;
    channelGroupID?: string;
    name: string;
    description?: string;
    mediaID?: string;
    restricted?: boolean;
    callingEnabled?: boolean;
    anonymousMode?: boolean;
    nsfw?: boolean;
    createdByUserID?: string;
    ownerUserID?: string;
    creationTimestamp?: number | DateTime | null;
    position?: number;
    latestMessageSequence?: number;
    currentUserAccepted?: boolean;
    currentUserIgnoredAtMessageSequence?: number;
    currentUserPermissions?: readonly string[];
  }): Channel {
    const kind = params.kind ?? 'board';
    const creationTimestamp = params.creationTimestamp === null ? null : params.creationTimestamp !== undefined
      ? toEpochSecond(params.creationTimestamp) as EpochSecond
      : nowEpochSecond() as EpochSecond;
    const channel: Channel = {
      channelID: toUUIDv4(params.channelID),
      kind,
      creationTimestamp,
      position: this.toChannelPosition(params.position ?? creationTimestamp ?? 0),
      name: this.toChannelName(params.name),
      description: params.description?.trim() || undefined,
      ...(params.mediaID !== undefined
        ? { mediaID: toUUIDv4(params.mediaID) }
        : {}),
      ...(kind !== 'board' && params.restricted !== undefined
        ? { restricted: params.restricted }
        : {}),
      callingEnabled: params.callingEnabled ?? false,
      anonymousMode: params.anonymousMode ?? false,
      nsfw: params.nsfw ?? false
    };

    if (params.dmType !== undefined) {
      channel.dmType = params.dmType;
    }
    if (params.groupPictureUserIDs && params.dmType === 'group') {
      channel.groupPictureUserIDs = params.groupPictureUserIDs.map(toUUID);
    }
    if (params.directPeerUserID !== undefined) {
      if (kind !== 'dm' || params.dmType !== 'direct') throw new Error('Only direct conversations have a direct peer.');
      channel.directPeerUserID = params.directPeerUserID === null ? null : toUUID(params.directPeerUserID);
      if (params.archivedDirect) channel.archivedDirect = true;
      if (params.awaitingDirectPeer) channel.awaitingDirectPeer = true;
    }
    if (params.profileUserID !== undefined) {
      channel.profileUserID = toUUID(params.profileUserID);
    }
    if (params.channelGroupID !== undefined) {
      channel.channelGroupID = toUUIDv4(params.channelGroupID);
    }

    if (params.latestMessageSequence !== undefined) {
      channel.latestMessageSequence = this.toMessageSequence(
        params.latestMessageSequence,
        'Channel latest message sequence'
      );
    }
    if (params.currentUserAccepted !== undefined) {
      channel.currentUserAccepted = this.toBoolean(
        params.currentUserAccepted,
        'Current user DM acceptance flag'
      );
    }
    if (params.currentUserIgnoredAtMessageSequence !== undefined) {
      channel.currentUserIgnoredAtMessageSequence = this.toMessageSequence(
        params.currentUserIgnoredAtMessageSequence,
        'Current user ignored-at message sequence'
      );
    }
    if (params.currentUserPermissions !== undefined) {
      channel.currentUserPermissions = this.toStringArray(
        params.currentUserPermissions,
        'Current user channel permissions'
      );
    }

    if (params.createdByUserID !== undefined) {
      channel.createdByUserID = toUUID(params.createdByUserID);
    }
    if (params.ownerUserID !== undefined) {
      channel.ownerUserID = toUUID(params.ownerUserID);
    }

    return channel;
  }

  addChannel(channel: Channel): void {
    this.validateChannel(channel);

    this.channelsSignal.update(channels => {
      if (channels.some(existingChannel => existingChannel.channelID === channel.channelID)) {
        throw new Error(`Channel already exists: ${channel.channelID}`);
      }

      return this.sortChannels([...channels, channel]);
    });
  }

  upsertChannel(channel: Channel): void {
    this.validateChannel(channel);

    this.channelsSignal.update(channels => {
      const exists = channels.some(
        existingChannel => existingChannel.channelID === channel.channelID
      );

      if (!exists) {
        return this.sortChannels([...channels, channel]);
      }

      return this.sortChannels(channels.map(existingChannel => {
        if (existingChannel.channelID !== channel.channelID) {
          return existingChannel;
        }

        return {
          ...channel,
          ...(channel.latestMessageSequence === undefined
            && existingChannel.latestMessageSequence !== undefined
            ? { latestMessageSequence: existingChannel.latestMessageSequence }
            : {}),
          ...(channel.currentUserAccepted === undefined
            && existingChannel.currentUserAccepted !== undefined
            ? { currentUserAccepted: existingChannel.currentUserAccepted }
            : {}),
          ...(channel.currentUserIgnoredAtMessageSequence === undefined
            && existingChannel.currentUserIgnoredAtMessageSequence !== undefined
            ? {
              currentUserIgnoredAtMessageSequence:
                existingChannel.currentUserIgnoredAtMessageSequence
            }
            : {}),
          ...(channel.currentUserPermissions === undefined
            && existingChannel.currentUserPermissions !== undefined
            ? { currentUserPermissions: existingChannel.currentUserPermissions }
            : {})
        };
      }));
    });
  }

  directMessagePictureUserID(channel: Channel, viewer: UserID | undefined): UserID | undefined {
    if (channel.kind !== 'dm' || channel.dmType !== 'direct' || channel.archivedDirect) return undefined;
    const peer = channel.directPeerUserID ?? this.invitedDirectPeers().get(channel.channelID)
      ?? (viewer && this.channelMembers().find(member => member.channelID === channel.channelID && member.userID !== viewer)?.userID);
    return peer !== viewer ? peer : undefined;
  }

  removeChannel(channelID: UUIDv4): void {
    const normalizedChannelID = toUUIDv4(channelID);
    if (this.invitedDirectPeers().has(normalizedChannelID)) {
      this.invitedDirectPeers.update(peers => {
        const next = new Map(peers);
        next.delete(normalizedChannelID);
        return next;
      });
    }
    this.channelEventRevisions.set(normalizedChannelID, ++this.channelEventRevision);
    this.channelDetailLoadedAt.delete(normalizedChannelID);
    this.channelDetailLoadPromises.delete(normalizedChannelID);
    this.channelMembersLoadedAt.delete(normalizedChannelID);
    this.channelMemberLoadPromises.delete(normalizedChannelID);

    this.channelsSignal.update(channels =>
      channels.filter(channel => channel.channelID !== normalizedChannelID)
    );

    this.channelMembersSignal.update(channelMembers =>
      channelMembers.filter(
        channelMember => channelMember.channelID !== normalizedChannelID
      )
    );

    this.channelReadStatesSignal.update(readStates =>
      readStates.filter(readState => readState.channelID !== normalizedChannelID)
    );
    this.realtimeMentionSequencesSignal.update(mentionSequences => {
      const nextMentionSequences = new Map(mentionSequences);
      nextMentionSequences.delete(normalizedChannelID);
      return nextMentionSequences;
    });

    this.channelTypingUsersSignal.update(channelTypingUsers =>
      channelTypingUsers.filter(
        channelTypingUser => channelTypingUser.channelID !== normalizedChannelID
      )
    );

    this.cacheInvalidations.next({kind: 'removed', channelID: normalizedChannelID});

    if (this.selectedChannelIDSignal() === normalizedChannelID) {
      this.clearSelectedChannel();
    }
  }

  getChannelByID(channelID: UUIDv4): Channel | undefined {
    const normalizedChannelID = toUUIDv4(channelID);

    return this.channelsSignal().find(
      channel => channel.channelID === normalizedChannelID
    );
  }

  channelByID(channelID: UUIDv4): Signal<Channel | undefined> {
    const normalizedChannelID = toUUIDv4(channelID);

    return computed(() => this.getChannelByID(normalizedChannelID));
  }

  unreadCountForChannel(channelID: string): number {
    const normalizedChannelID = toUUIDv4(channelID);
    const nativeState=this.channelReadStatesSignal().find(state=>state.channelID===normalizedChannelID);
    if(nativeState?.unreadCount!==undefined){
      const pending=this.pendingChannelReadSequencesSignal().get(normalizedChannelID);
      if(pending!==undefined&&nativeState.localThrough!==undefined&&pending>=nativeState.localThrough)return 0;
      return nativeState.unreadCount??0;
    }
    const channel = this.getChannelByID(normalizedChannelID);
    // Host sequences include non-message events. Wait for the verified DM count.
    if (channel?.kind === 'dm' && normalizedChannelID.startsWith('scope_')) return 0;
    const latestSequence = channel?.latestMessageSequence ?? 0;
    const lastReadSequence = nativeState?.lastReadSequence ?? 0;
    const pendingReadSequence = this.pendingChannelReadSequencesSignal().get(
      normalizedChannelID
    ) ?? 0;
    const sentMessageReadSequence = this.sentMessageReadSequencesSignal().get(
      normalizedChannelID
    ) ?? 0;

    return Math.max(
      0,
      latestSequence - Math.max(
        lastReadSequence,
        pendingReadSequence,
        sentMessageReadSequence
      )
    );
  }

  channelUnreadCount(channelID: string): Signal<number> {
    const normalizedChannelID = toUUIDv4(channelID);
    return computed(() => this.unreadCountForChannel(normalizedChannelID));
  }

  hasUnreadChannels(kind: Extract<ChannelKind, 'board' | 'dm'>): boolean {
    const channels = kind === 'board' ? this.boardChannels() : this.dmChannels();
    return channels.some(channel => this.unreadCountForChannel(channel.channelID) > 0);
  }

  hasUnreadMentionForChannel(channelID: string): boolean {
    const normalizedChannelID = toUUIDv4(channelID);
    const readState = this.channelReadStatesSignal().find(
      candidate => candidate.channelID === normalizedChannelID
    );
    const latestMentionSequence = Math.max(
      readState?.latestMentionSequence ?? 0,
      this.realtimeMentionSequencesSignal().get(normalizedChannelID) ?? 0
    );
    const pendingReadSequence = this.pendingChannelReadSequencesSignal().get(
      normalizedChannelID
    ) ?? 0;
    const sentMessageReadSequence = this.sentMessageReadSequencesSignal().get(
      normalizedChannelID
    ) ?? 0;

    return latestMentionSequence > Math.max(
      readState?.lastReadSequence ?? 0,
      pendingReadSequence,
      sentMessageReadSequence
    );
  }

  channelHasUnreadMention(channelID: string): Signal<boolean> {
    const normalizedChannelID = toUUIDv4(channelID);
    return computed(() => this.hasUnreadMentionForChannel(normalizedChannelID));
  }

  advanceChannelLatestMessageSequence(channelID: string, messageSequence: number): void {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedSequence = this.toMessageSequence(messageSequence, 'Message sequence');
    this.channelsSignal.update(channels => channels.map(channel =>
      channel.channelID === normalizedChannelID
        ? {
          ...channel,
          latestMessageSequence: Math.max(
            channel.latestMessageSequence ?? 0,
            normalizedSequence
          )
        }
        : channel
    ));
  }

  recordSentMessageRead(channelID: string, messageSequence: number): void {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedSequence = this.toMessageSequence(messageSequence, 'Message sequence');

    this.advanceChannelLatestMessageSequence(normalizedChannelID, normalizedSequence);
    this.sentMessageReadSequencesSignal.update(readSequences => {
      const existingSequence = readSequences.get(normalizedChannelID) ?? 0;
      if (existingSequence >= normalizedSequence) {
        return readSequences;
      }

      const nextReadSequences = new Map(readSequences);
      nextReadSequences.set(normalizedChannelID, normalizedSequence);
      return nextReadSequences;
    });
  }

  setSelectedChannel(channel: Channel): void {
    this.validateChannel(channel);

    const normalizedChannelID = toUUIDv4(channel.channelID);

    if (this.getChannelByID(normalizedChannelID) === undefined) {
      throw new Error(`Cannot select unknown channel: ${normalizedChannelID}`);
    }

    this.selectedChannelIDSignal.set(normalizedChannelID);
  }

  clearSelectedChannel(): void {
    this.selectedChannelIDSignal.set(undefined);
  }

  async listChannels(
    request: ListChannelsRequest = {}
  ): Promise<ListChannelsResponse> {
    const payload = await this.apiService.get<{ items: unknown[]; cursor: string | null }>(
      '/channels',
      { query: this.toPaginationQuery(request) }
    );

    return {
      items: payload.items.map(item => this.toChannelFromApi(item)),
      cursor: payload.cursor
    };
  }

  async loadChannelsFromApi(request: ListChannelsRequest = {}): Promise<Channel[]> {
    const generation = this.cacheGeneration;
    const readRevision = this.channelEventRevision;
    const session = this.apiService.sessionToken();
    const channels: Channel[] = [];
    const openingInbox = request.kind === 'dm' && !request.cursor && !this.channelsSignal().some(row => row.kind === 'dm');
    let cursor: string | undefined = request.cursor;

    do {
      const response = await this.listChannels({
        ...request,
        cursor
      });
      if (generation !== this.cacheGeneration || session !== this.apiService.sessionToken()) {
        throw new ApiError('The account session changed.', 401, 'locked', '', null);
      }

      channels.push(...response.items);
      // The DM catalog carries the same authorized state as a detail lookup.
      // Opening a row need not scan the catalog again from page one.
      if (request.kind === 'dm' && (openingInbox || !response.cursor)) {
        for (const channel of openingInbox ? response.items : channels) {
          if ((this.channelEventRevisions.get(channel.channelID) ?? 0) <= readRevision) {
            this.channelDetailLoadedAt.set(channel.channelID, Date.now());
          }
        }
      }
      cursor = response.cursor ?? undefined;
      // Show authorized pages as they arrive. Only the complete scan can
      // establish removals, and newer realtime changes always take precedence.
      if (openingInbox && cursor) {
        this.channelsSignal.update(existing => {
          const known = new Set(existing.map(row => row.channelID));
          const additions = response.items.filter(row => !known.has(row.channelID)
            && (this.channelEventRevisions.get(row.channelID) ?? 0) <= readRevision);
          return additions.length ? this.sortChannels([...existing, ...additions]) : existing;
        });
      }
    } while (cursor);

    const requestedKind = request.kind ?? 'board';
    const requestedProfileUserID = request.profileUserID !== undefined
      ? toUUID(request.profileUserID)
      : undefined;
    const changedDuringRead = this.channelsSignal().filter(channel => channel.kind === requestedKind
      && (requestedKind !== 'profile_chat' || requestedProfileUserID === undefined || channel.profileUserID === requestedProfileUserID)
      && (this.channelEventRevisions.get(channel.channelID) ?? 0) > readRevision);
    const sortedChannels = this.sortChannels([
      ...channels.filter(channel => (this.channelEventRevisions.get(channel.channelID) ?? 0) <= readRevision),
      ...changedDuringRead
    ]);
    this.channelsSignal.update(existingChannels => this.sortChannels([
      ...existingChannels.filter(channel =>
        channel.kind !== requestedKind
        || (
          requestedKind === 'profile_chat'
          && requestedProfileUserID !== undefined
          && channel.profileUserID !== requestedProfileUserID
        )
      ),
      ...sortedChannels
    ]));

    return sortedChannels.map(channel => this.cloneChannel(channel));
  }

  async refreshDirectChannels(options: {backgroundReadStates?: boolean} = {}): Promise<void> {
    if (options.backgroundReadStates && this.directRefreshPromise) return this.directRefreshPromise;
    this.directRefreshNeeded = true;
    if (this.directRefreshPromise) return this.directRefreshPromise;
    const generation = this.cacheGeneration;
    const pending = (async () => {
      while (this.directRefreshNeeded && generation === this.cacheGeneration) {
        this.directRefreshNeeded = false;
        const previous = this.dmChannels();
        const channels = await this.loadChannelsFromApi({kind: 'dm'});
        if (generation !== this.cacheGeneration) return;
        const present = new Set(channels.map(channel => channel.channelID));
        for (const channel of previous) if (!present.has(channel.channelID)) {
          this.removeChannel(channel.channelID);
          this.realtimeService?.publish({type: 'channel.access.revoked', channelID: channel.channelID,
            occurredAt: Math.floor(Date.now() / 1000), payload: {channelID: channel.channelID}});
        }
        for (const channel of channels) this.channelMembersLoadedAt.delete(channel.channelID);
        if (channels.length && !this.directRefreshNeeded) {
          const states = this.loadChannelReadStatesFromApi({kind: 'dm'}, channels.map(row => row.channelID));
          if (options.backgroundReadStates) {
            void states.catch(error => reportError(error, 'channel.dm-read-states'));
          } else {
            await states;
          }
        }
      }
    })();
    this.directRefreshPromise = pending;
    try { await pending; }
    finally { if (this.directRefreshPromise === pending) this.directRefreshPromise = undefined; }
  }

  async listChannelGroups(
    request: ListChannelGroupsRequest = {}
  ): Promise<ListChannelGroupsResponse> {
    const payload = await this.apiService.get<{ items: unknown[]; cursor: string | null }>(
      '/channel-groups',
      { query: this.toPaginationQuery(request) }
    );

    return {
      items: payload.items.map(item => this.toChannelGroupFromApi(item)),
      cursor: payload.cursor
    };
  }

  async loadChannelGroupsFromApi(
    request: ListChannelGroupsRequest = {}
  ): Promise<ChannelGroup[]> {
    const channelGroups: ChannelGroup[] = [];
    let cursor: string | undefined = request.cursor;

    do {
      const response = await this.listChannelGroups({ ...request, cursor });
      channelGroups.push(...response.items);
      cursor = response.cursor ?? undefined;
    } while (cursor);

    const sortedGroups = this.sortChannelGroups(channelGroups);
    this.channelGroupsSignal.set(sortedGroups);
    return sortedGroups.map(group => this.cloneChannelGroup(group));
  }

  async createChannelGroupInApi(
    request: CreateChannelGroupRequest
  ): Promise<ChannelGroup> {
    const payload = await this.apiService.post<{ channelGroup: unknown }>(
      '/channel-groups',
      this.toCreateChannelGroupPayload(request)
    );
    const channelGroup = this.toChannelGroupFromApi(payload.channelGroup);
    this.upsertChannelGroup(channelGroup);
    return this.cloneChannelGroup(channelGroup);
  }

  async updateChannelGroupInApi(
    channelGroupID: string,
    request: UpdateChannelGroupRequest
  ): Promise<ChannelGroup> {
    const normalizedGroupID = toUUIDv4(channelGroupID);
    const payload = await this.apiService.patch<{ channelGroup: unknown }>(
      `/channel-groups/${normalizedGroupID}`,
      this.toUpdateChannelGroupPayload(request)
    );
    const channelGroup = this.toChannelGroupFromApi(payload.channelGroup);
    this.upsertChannelGroup(channelGroup);
    return this.cloneChannelGroup(channelGroup);
  }

  async deleteChannelGroupFromApi(
    channelGroupID: string,
    options: DeleteChannelGroupOptions = {}
  ): Promise<void> {
    const normalizedGroupID = toUUIDv4(channelGroupID);
    const deleteChildChannels = options.deleteChildChannels ?? false;
    await this.apiService.delete<void>(
      `/channel-groups/${normalizedGroupID}`,
      { query: { deleteChannels: deleteChildChannels } }
    );
    this.channelsSignal.update(channels => this.sortChannels(
      deleteChildChannels
        ? channels.filter(channel => channel.channelGroupID !== normalizedGroupID)
        : channels.map(channel => {
          if (channel.channelGroupID !== normalizedGroupID) {
            return channel;
          }
          const { channelGroupID: _channelGroupID, ...ungroupedChannel } = channel;
          return ungroupedChannel;
        })
    ));
    this.channelGroupsSignal.update(groups =>
      groups.filter(group => group.channelGroupID !== normalizedGroupID)
    );
  }

  async loadChannelByID(
    channelID: string,
    options: { force?: boolean } = {}
  ): Promise<Channel> {
    const normalizedChannelID = toUUIDv4(channelID);
    const cachedChannel = this.getChannelByID(normalizedChannelID);
    const loadedAt = this.channelDetailLoadedAt.get(normalizedChannelID) ?? 0;
    if (
      !options.force
      && cachedChannel
      && Date.now() - loadedAt < CHANNEL_DETAIL_CACHE_TTL_MILLISECONDS
    ) {
      return this.cloneChannel(cachedChannel);
    }
    const existingLoad = this.channelDetailLoadPromises.get(normalizedChannelID);
    if (existingLoad) {
      return existingLoad.then(channel => this.cloneChannel(channel));
    }

    const generation = this.cacheGeneration;
    const readRevision = this.channelEventRevision;
    const request = cachedChannel?.kind === 'profile_chat' && cachedChannel.profileUserID
      ? this.apiService.get<{items: {channelID?: string}[]}>('/channels', {query: {kind:'profile_chat',profileUserID:cachedChannel.profileUserID}})
        .then(page => {
          const channel=page.items.find(item=>item.channelID===normalizedChannelID);
          if(!channel)throw new ApiError('Profile chat unavailable.',404,'not_found','/channels',null);
          return {channel};
        })
      : this.apiService.get<{channel:unknown}>(`/channels/${normalizedChannelID}`);
    const loadPromise = request
      .then(payload => {
        const channel = this.toChannelFromApi(payload.channel);
        if (generation === this.cacheGeneration && (this.channelEventRevisions.get(normalizedChannelID) ?? 0) > readRevision) {
          const current = this.getChannelByID(normalizedChannelID);
          if (!current) throw new ConversationReadSupersededError();
          return this.cloneChannel(current);
        }
        if (generation === this.cacheGeneration) {
          this.upsertChannel(channel);
          this.channelDetailLoadedAt.set(normalizedChannelID, Date.now());
        }
        return channel;
      })
      .finally(() => {
        if (this.channelDetailLoadPromises.get(normalizedChannelID) === loadPromise) {
          this.channelDetailLoadPromises.delete(normalizedChannelID);
        }
      });
    this.channelDetailLoadPromises.set(normalizedChannelID, loadPromise);

    return loadPromise.then(channel => this.cloneChannel(channel));
  }

  async listChannelReadStates(
    request: ListChannelsRequest = {},
    directScopeIds?: readonly string[]
  ): Promise<ListChannelReadStatesResponse> {
    const payload = await this.apiService.get<{ items: unknown[]; cursor: string | null }>(
      '/channel-read-states',
      { query: this.toPaginationQuery(request), directScopeIds }
    );

    return {
      items: payload.items.map(item => this.toChannelReadStateFromApi(item)),
      cursor: payload.cursor
    };
  }

  async loadChannelReadStatesFromApi(
    request: ListChannelsRequest = {},
    directScopeIds?: readonly string[]
  ): Promise<ChannelReadState[]> {
    const generation = this.cacheGeneration;
    const session = this.apiService.sessionToken();
    const readStates: ChannelReadState[] = [];
    let cursor: string | undefined = request.cursor;

    do {
      const response = await this.listChannelReadStates({ ...request, cursor }, directScopeIds);
      if (generation !== this.cacheGeneration || session !== this.apiService.sessionToken()) {
        throw new ApiError('The account session changed.', 401, 'locked', '', null);
      }
      readStates.push(...response.items);
      cursor = response.cursor ?? undefined;
    } while (cursor);

    for (const state of readStates) this.upsertChannelReadState(state);
    this.sentMessageReadSequencesSignal.update(readSequences => {
      const nextReadSequences = new Map(readSequences);
      readStates.forEach(readState => {
        if ((nextReadSequences.get(readState.channelID) ?? 0) <= readState.lastReadSequence) {
          nextReadSequences.delete(readState.channelID);
        }
      });
      return nextReadSequences;
    });
    this.realtimeMentionSequencesSignal.update(mentionSequences => {
      const nextMentionSequences = new Map(mentionSequences);
      readStates.forEach(readState => {
        nextMentionSequences.set(
          readState.channelID,
          Math.max(
            nextMentionSequences.get(readState.channelID) ?? 0,
            readState.latestMentionSequence
          )
        );
      });
      return nextMentionSequences;
    });
    return readStates.map(readState => ({ ...readState }));
  }

  private readonly departingConversations = new Set<string>();

  async markChannelReadInApi(
    channelID: string,
    lastReadSequence: number
  ): Promise<ChannelReadState | undefined> {
    const normalizedChannelID = toUUIDv4(channelID);
    if (this.departingConversations.has(normalizedChannelID)) return undefined;
    const normalizedSequence = this.toMessageSequence(
      lastReadSequence,
      'Last read sequence'
    );
    const existingState = this.channelReadStatesSignal().find(
      readState => readState.channelID === normalizedChannelID
    );

    if (existingState && existingState.lastReadSequence >= normalizedSequence) {
      return { ...existingState };
    }

    const existingWrite = this.channelReadStateWrites.get(normalizedChannelID);
    if (existingWrite && existingWrite.sequence >= normalizedSequence) {
      return existingWrite.promise;
    }

    const writePromise = this.apiService.patch<{ readState: unknown }>(
        `/channels/${normalizedChannelID}/read-state`,
        { lastReadSequence: normalizedSequence }
      )
      .then(payload => {
        const readState = this.toChannelReadStateFromApi(payload.readState);
        this.upsertChannelReadState(readState);
        return { ...readState };
      })
      .finally(() => {
        if (this.channelReadStateWrites.get(normalizedChannelID)?.promise === writePromise) {
          this.channelReadStateWrites.delete(normalizedChannelID);
          this.pendingChannelReadSequencesSignal.update(pendingSequences => {
            const nextPendingSequences = new Map(pendingSequences);
            nextPendingSequences.delete(normalizedChannelID);
            return nextPendingSequences;
          });
        }
      });

    this.channelReadStateWrites.set(normalizedChannelID, {
      sequence: normalizedSequence,
      promise: writePromise
    });
    this.pendingChannelReadSequencesSignal.update(pendingSequences => {
      const nextPendingSequences = new Map(pendingSequences);
      nextPendingSequences.set(normalizedChannelID, normalizedSequence);
      return nextPendingSequences;
    });
    return writePromise;
  }

  async markAllChannelsReadInApi(
    kind: Extract<ChannelKind, 'board' | 'dm'>
  ): Promise<void> {
    const channels = kind === 'board' ? this.boardChannels() : this.dmChannels();
    const unreadChannels = channels.filter(
      channel => this.unreadCountForChannel(channel.channelID) > 0
    );

    await Promise.allSettled(unreadChannels.map(channel =>
      this.markChannelReadInApi(
        channel.channelID,
        channel.latestMessageSequence ?? this.channelReadStatesSignal()
          .find(state => state.channelID === channel.channelID)?.localThrough ?? 0
      )
    ));
  }

  async createChannelInApi(request: CreateChannelRequest): Promise<Channel> {
    const payload = await this.apiService.post<{ channel: unknown; member?: unknown }>(
      '/channels',
      this.toCreateChannelPayload(request)
    );
    const apiChannel = this.toChannelFromApi(payload.channel);
    const channel = apiChannel.kind === 'dm'
      && apiChannel.currentUserAccepted === undefined
      ? { ...apiChannel, currentUserAccepted: true }
      : apiChannel;

    this.upsertChannel(channel);
    if (payload.member !== undefined) {
      this.upsertChannelMember(this.toChannelMemberFromApi(payload.member));
    }

    return this.cloneChannel(channel);
  }

  async updateChannelInApi(
    channelID: string,
    request: UpdateChannelRequest
  ): Promise<Channel> {
    const normalizedChannelID = toUUIDv4(channelID);
    const payload = await this.apiService.patch<{ channel: unknown }>(
      `/channels/${normalizedChannelID}`,
      this.toUpdateChannelPayload(request)
    );
    const channel = this.toChannelFromApi(payload.channel);

    this.upsertChannel(channel);

    return this.cloneChannel(channel);
  }

  async deleteChannelFromApi(channelID: string): Promise<void> {
    const normalizedChannelID = toUUIDv4(channelID);

    await this.apiService.delete<void>(`/channels/${normalizedChannelID}`);
    this.removeChannel(normalizedChannelID);
  }

  async listChannelPermissionOverwritesFromApi(
    channelID: string
  ): Promise<ListChannelPermissionOverwritesResponse> {
    const normalizedChannelID = toUUIDv4(channelID);
    const payload = await this.apiService.get<{
      items: unknown[];
      availablePermissions: unknown;
    }>(`/channels/${normalizedChannelID}/permission-overwrites`);
    return {
      items: payload.items.map(item => this.toChannelPermissionOverwriteFromApi(item)),
      availablePermissions: this.toStringArray(
        payload.availablePermissions,
        'Available channel permissions'
      )
    };
  }

  async putChannelPermissionOverwriteInApi(
    channelID: string,
    subjectType: ChannelPermissionSubjectType,
    subjectID: string,
    overwrite: { allow: readonly string[]; deny: readonly string[] }
  ): Promise<ChannelPermissionOverwrite> {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedSubjectID = this.normalizeChannelPermissionSubjectID(
      subjectType,
      subjectID
    );
    const payload = await this.apiService.put<{ overwrite: unknown }>(
      `/channels/${normalizedChannelID}/permission-overwrites/`
        + `${subjectType}/${encodeURIComponent(normalizedSubjectID)}`,
      {
        allow: this.toStringArray(overwrite.allow, 'Allowed channel permissions'),
        deny: this.toStringArray(overwrite.deny, 'Denied channel permissions')
      }
    );
    return this.toChannelPermissionOverwriteFromApi(payload.overwrite);
  }

  async deleteChannelPermissionOverwriteFromApi(
    channelID: string,
    subjectType: ChannelPermissionSubjectType,
    subjectID: string
  ): Promise<void> {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedSubjectID = this.normalizeChannelPermissionSubjectID(
      subjectType,
      subjectID
    );
    await this.apiService.delete<void>(
      `/channels/${normalizedChannelID}/permission-overwrites/`
        + `${subjectType}/${encodeURIComponent(normalizedSubjectID)}`
    );
  }

  async acceptChannelMembershipInApi(channelID: string): Promise<ChannelMember> {
    const normalizedChannelID = toUUIDv4(channelID);
    const payload = await this.apiService.patch<{ member: unknown }>(
      `/channels/${normalizedChannelID}/membership`,
      { accepted: true }
    );
    const channelMember = this.toChannelMemberFromApi(payload.member);

    this.upsertChannelMember(channelMember);
    // A catalog/detail read started before this signed response must not restore
    // pending membership after acceptance. Reuse the existing event read fence.
    this.channelEventRevisions.set(normalizedChannelID,++this.channelEventRevision);
    this.channelDetailLoadPromises.delete(normalizedChannelID);
    this.channelsSignal.update(channels=>channels.map(channel=>channel.channelID===normalizedChannelID?{
      ...channel,currentUserAccepted:channelMember.accepted,currentUserIgnoredAtMessageSequence:channelMember.ignoredAtMessageSequence,
      currentUserPermissions:centralConversationPermissions(channelMember.accepted===true,channel.ownerUserID===channelMember.userID),
    }:channel));
    await this.loadChannelByID(normalizedChannelID,{force:true});

    return this.cloneChannelMember(channelMember);
  }

  async ignoreChannelMembershipInApi(channelID: string): Promise<void> {
    const normalizedChannelID = toUUIDv4(channelID);
    const payload = await this.apiService.patch<{ member: unknown }>(
      `/channels/${normalizedChannelID}/membership`,
      { ignored: true }
    );
    const channelMember = this.toChannelMemberFromApi(payload.member);

    this.upsertChannelMember(channelMember);
    this.channelEventRevisions.set(normalizedChannelID,++this.channelEventRevision);
    this.channelDetailLoadPromises.delete(normalizedChannelID);
    this.channelsSignal.update(channels =>
      channels.map(channel =>
        channel.channelID === normalizedChannelID
          ? {
            ...channel,
            currentUserIgnoredAtMessageSequence:
              channelMember.ignoredAtMessageSequence
              ?? channel.latestMessageSequence
              ?? 0
          }
          : channel
      )
    );
    if (this.selectedChannelIDSignal() === normalizedChannelID) {
      this.clearSelectedChannel();
    }
  }

  async listChannelMembersFromApi(
    channelID: string,
    request: ListChannelMembersRequest = {}
  ): Promise<ListChannelMembersResponse> {
    const normalizedChannelID = toUUIDv4(channelID);
    const payload = await this.apiService.get<{ items: unknown[]; cursor: string | null }>(
      `/channels/${normalizedChannelID}/members`,
      { query: this.toPaginationQuery(request) }
    );

    return {
      items: payload.items.map(item => this.toChannelMemberFromApi(item)),
      cursor: payload.cursor
    };
  }

  async listChannelAudienceFromApi(
    channelID: string,
    request: ListChannelAudienceRequest = {}
  ): Promise<ListChannelAudienceResponse> {
    const normalizedChannelID = toUUIDv4(channelID);
    const payload = await this.apiService.get<{ items: unknown[]; cursor: string | null }>(
      `/channels/${normalizedChannelID}/audience`,
      { query: this.toPaginationQuery(request) }
    );

    return {
      items: payload.items.map(item => this.toChannelAudienceUserIDFromApi(item)),
      cursor: payload.cursor
    };
  }

  async loadChannelAudienceFromApi(
    channelID: string,
    request: ListChannelAudienceRequest = {}
  ): Promise<UserID[]> {
    const normalizedChannelID = toUUIDv4(channelID);
    const userIDs: UserID[] = [];
    let cursor: string | undefined = request.cursor;

    do {
      const response = await this.listChannelAudienceFromApi(normalizedChannelID, {
        ...request,
        cursor
      });
      userIDs.push(...response.items);
      cursor = response.cursor ?? undefined;
    } while (cursor);

    return [...new Set(userIDs)];
  }

  async loadChannelMembersFromApi(
    channelID: string,
    request: ListChannelMembersRequest = {}
  ): Promise<ChannelMember[]> {
    const normalizedChannelID = toUUIDv4(channelID);
    const loadedAt = this.channelMembersLoadedAt.get(normalizedChannelID) ?? 0;
    if (
      request.cursor === undefined
      && Date.now() - loadedAt < CHANNEL_MEMBERS_CACHE_TTL_MILLISECONDS
    ) {
      return this.channelMembersSignal()
        .filter(member => member.channelID === normalizedChannelID)
        .map(member => this.cloneChannelMember(member));
    }
    const existingLoad = request.cursor === undefined
      ? this.channelMemberLoadPromises.get(normalizedChannelID)
      : undefined;
    if (existingLoad) {
      return existingLoad.then(members =>
        members.map(member => this.cloneChannelMember(member))
      );
    }

    const generation = this.cacheGeneration;
    const loadPromise = this.loadAllChannelMembers(
      normalizedChannelID,
      request,
      generation
    ).finally(() => {
      if (this.channelMemberLoadPromises.get(normalizedChannelID) === loadPromise) {
        this.channelMemberLoadPromises.delete(normalizedChannelID);
      }
    });
    if (request.cursor === undefined) {
      this.channelMemberLoadPromises.set(normalizedChannelID, loadPromise);
    }
    return loadPromise.then(members =>
      members.map(member => this.cloneChannelMember(member))
    );
  }

  private async loadAllChannelMembers(
    normalizedChannelID: UUIDv4,
    request: ListChannelMembersRequest,
    generation: number
  ): Promise<ChannelMember[]> {
    const members: ChannelMember[] = [];
    let cursor: string | undefined = request.cursor;

    do {
      const response = await this.listChannelMembersFromApi(normalizedChannelID, {
        ...request,
        cursor
      });

      members.push(...response.items);
      cursor = response.cursor ?? undefined;
    } while (cursor);

    if (generation === this.cacheGeneration) {
      this.channelMembersSignal.update(channelMembers => [
        ...channelMembers.filter(
          channelMember => channelMember.channelID !== normalizedChannelID
        ),
        ...members
      ]);
      if (request.cursor === undefined) {
        this.channelMembersLoadedAt.set(normalizedChannelID, Date.now());
      }
    }

    return members;
  }

  async addChannelMemberInApi(
    channelID: string,
    request: AddChannelMemberRequest
  ): Promise<ChannelMember | PendingChannelInvitation> {
    const normalizedChannelID = toUUIDv4(channelID);
    const generation = this.cacheGeneration;
    const payload = await this.apiService.post<{ member?: unknown; invitation?: PendingChannelInvitation }>(
      `/channels/${normalizedChannelID}/members`,
      this.toAddChannelMemberPayload(request)
    );
    const invitation = payload.invitation;
    if (invitation?.pending === true && invitation.userID === toUUID(request.userID)) {
      if (generation === this.cacheGeneration && this.getChannelByID(normalizedChannelID)?.dmType === 'direct') {
        this.invitedDirectPeers.update(peers => new Map(peers).set(normalizedChannelID, invitation.userID));
      }
      return invitation;
    }
    const channelMember = this.toChannelMemberFromApi(payload.member);

    this.upsertChannelMember(channelMember);

    return this.cloneChannelMember(channelMember);
  }

  async removeChannelMemberFromApi(channelID: string, userID: string): Promise<void> {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedUserID = toUUID(userID);

    await this.apiService.delete<void>(
      `/channels/${normalizedChannelID}/members/${normalizedUserID}`
    );

    const channelMember = this.getChannelMember(normalizedChannelID, normalizedUserID);

    if (channelMember) {
      this.removeChannelMember(channelMember.channelMemberID);
    }
  }

  async leaveGroupDirectMessageInApi(
    channelID: string,
    userID: string
  ): Promise<void> {
    const normalizedChannelID = toUUIDv4(channelID);
    const channel = this.getChannelByID(normalizedChannelID);
    if (channel?.kind !== 'dm' || channel.dmType !== 'group') {
      throw new Error('Only group direct messages can be left.');
    }

    this.departingConversations.add(normalizedChannelID);
    try {
      // Finish the existing read receipt before revoking our own scope access.
      await this.channelReadStateWrites.get(normalizedChannelID)?.promise;
      await this.removeChannelMemberFromApi(normalizedChannelID, userID);
      this.removeChannel(normalizedChannelID);
    } finally {
      this.departingConversations.delete(normalizedChannelID);
    }
  }

  clearChannels(): void {
    this.invitedDirectPeers.set(new Map());
    this.cacheGeneration += 1;
    this.channelEventRevisions.clear();
    this.channelEventRevision = 0;
    this.directRefreshNeeded = false;
    this.directRefreshPromise = undefined;
    this.channelsSignal.set([]);
    this.channelGroupsSignal.set([]);
    this.channelMembersSignal.set([]);
    this.channelReadStatesSignal.set([]);
    this.channelReadStateWrites.clear();
    this.channelDetailLoadedAt.clear();
    this.channelDetailLoadPromises.clear();
    this.channelMembersLoadedAt.clear();
    this.channelMemberLoadPromises.clear();
    this.pendingChannelReadSequencesSignal.set(new Map());
    this.sentMessageReadSequencesSignal.set(new Map());
    this.realtimeMentionSequencesSignal.set(new Map());
    this.channelTypingUsersSignal.set([]);
    this.cacheInvalidations.next({kind: 'reset'});
    this.clearSelectedChannel();
  }

  cacheMessagingBootstrapPage(
    channelValues: readonly unknown[],
    memberValues: readonly unknown[],
    readStateValues: readonly unknown[],
    completeMemberChannelIDs: readonly string[]
  ): void {
    channelValues.map(value => this.toChannelFromApi(value))
      .forEach(channel => this.upsertChannel(channel));
    memberValues.map(value => this.toChannelMemberFromApi(value))
      .forEach(member => this.upsertChannelMember(member));
    readStateValues.map(value => this.toChannelReadStateFromApi(value))
      .forEach(readState => this.upsertChannelReadState(readState));
    const loadedAt = Date.now();
    completeMemberChannelIDs.forEach(channelID =>
      this.channelMembersLoadedAt.set(toUUIDv4(channelID), loadedAt)
    );
  }

  createChannelMember(params: {
    channelMemberID: string;
    channelID: string;
    userID: string;
    creationTimestamp?: number | DateTime | null;
    accepted?: boolean;
    acceptedAt?: number | DateTime;
    ignoredAtMessageSequence?: number;
    historyAccessMode?: ChannelHistoryAccessMode;
    historyVisibleFrom?: number | DateTime;
    historyLookbackDays?: number;
    minimumMessageSequence?: number;
  }): ChannelMember {
    return {
      channelMemberID: this.toChannelMemberID(params.channelMemberID),
      channelID: toUUIDv4(params.channelID),
      userID: toUUID(params.userID),
      creationTimestamp: params.creationTimestamp === null ? null : params.creationTimestamp !== undefined
        ? toEpochSecond(params.creationTimestamp) as EpochSecond
        : nowEpochSecond() as EpochSecond,
      ...(params.accepted !== undefined
        ? { accepted: this.toBoolean(params.accepted, 'Channel member accepted flag') }
        : {}),
      ...(params.acceptedAt !== undefined
        ? { acceptedAt: toEpochSecond(params.acceptedAt) as EpochSecond }
        : {}),
      ...(params.ignoredAtMessageSequence !== undefined
        ? {
          ignoredAtMessageSequence: this.toMessageSequence(
            params.ignoredAtMessageSequence,
            'Channel member ignored-at message sequence'
          )
        }
        : {}),
      ...(params.historyAccessMode !== undefined
        ? { historyAccessMode: params.historyAccessMode }
        : {}),
      ...(params.historyVisibleFrom !== undefined
        ? {
          historyVisibleFrom: toEpochSecond(
            params.historyVisibleFrom
          ) as EpochSecond
        }
        : {}),
      ...(params.historyLookbackDays !== undefined
        ? { historyLookbackDays: params.historyLookbackDays }
        : {}),
      ...(params.minimumMessageSequence !== undefined
        ? { minimumMessageSequence: params.minimumMessageSequence }
        : {})
    };
  }

  addChannelMember(channelMember: ChannelMember): void {
    this.validateChannelMember(channelMember);

    this.channelMembersSignal.update(channelMembers => {
      if (
        channelMembers.some(
          existingChannelMember =>
            existingChannelMember.channelMemberID === channelMember.channelMemberID
        )
      ) {
        throw new Error(
          `Channel member already exists: ${channelMember.channelMemberID}`
        );
      }

      if (
        channelMembers.some(
          existingChannelMember =>
            existingChannelMember.channelID === channelMember.channelID &&
            existingChannelMember.userID === channelMember.userID
        )
      ) {
        throw new Error(
          `User is already a member of channel: ${channelMember.userID}`
        );
      }

      return [...channelMembers, channelMember];
    });
  }

  upsertChannelMember(channelMember: ChannelMember): void {
    this.validateChannelMember(channelMember);

    this.channelMembersSignal.update(channelMembers => {
      const duplicateMembership = channelMembers.find(
        existingChannelMember =>
          existingChannelMember.channelID === channelMember.channelID &&
          existingChannelMember.userID === channelMember.userID &&
          existingChannelMember.channelMemberID !== channelMember.channelMemberID
      );

      if (duplicateMembership) {
        throw new Error(
          `User is already a member of channel: ${channelMember.userID}`
        );
      }

      const exists = channelMembers.some(
        existingChannelMember =>
          existingChannelMember.channelMemberID === channelMember.channelMemberID
      );

      if (!exists) {
        return [...channelMembers, channelMember];
      }

      return channelMembers.map(existingChannelMember =>
        existingChannelMember.channelMemberID === channelMember.channelMemberID
          ? channelMember
          : existingChannelMember
      );
    });
  }

  removeChannelMember(channelMemberID: string): void {
    const normalizedChannelMemberID = this.toChannelMemberID(channelMemberID);
    const channelMember = this.getChannelMemberByID(normalizedChannelMemberID);

    this.channelMembersSignal.update(channelMembers =>
      channelMembers.filter(
        existingChannelMember =>
          existingChannelMember.channelMemberID !== normalizedChannelMemberID
      )
    );

    if (!channelMember) {
      return;
    }

    this.clearUserTyping(channelMember.channelID, channelMember.userID);
  }

  getChannelMemberByID(channelMemberID: string): ChannelMember | undefined {
    const normalizedChannelMemberID = this.toChannelMemberID(channelMemberID);

    return this.channelMembersSignal().find(
      channelMember => channelMember.channelMemberID === normalizedChannelMemberID
    );
  }

  getChannelMember(channelID: UUIDv4, userID: UserID): ChannelMember | undefined {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedUserID = toUUID(userID);

    return this.channelMembersSignal().find(
      channelMember =>
        channelMember.channelID === normalizedChannelID &&
        channelMember.userID === normalizedUserID
    );
  }

  canAccessChannel(userID: UserID, channel: Channel): boolean {
    this.validateChannel(channel);

    if (channel.kind === 'board') {
      return channel.currentUserPermissions?.includes('channel.view') ?? false;
    }
    if (!channel.restricted) {
      return true;
    }

    return this.getChannelMember(channel.channelID, userID) !== undefined;
  }

  createChannelTypingUser(params: {
    channelID: string;
    userID: string;
    sourceID?: string;
    revision?: number;
    lastTypingTimestamp?: number | DateTime;
  }): ChannelTypingUser {
    const normalizedUserID = toUUID(params.userID);

    return {
      channelID: toUUIDv4(params.channelID),
      userID: normalizedUserID,
      sourceID: params.sourceID ?? normalizedUserID,
      revision: params.revision ?? 0,
      lastTypingTimestamp: params.lastTypingTimestamp !== undefined
        ? toEpochSecond(params.lastTypingTimestamp) as EpochSecond
        : nowEpochSecond() as EpochSecond
    };
  }

  setUserTyping(
    channelID: UUIDv4,
    userID: UserID,
    sourceID: string = userID,
    revision = 0
  ): void {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedUserID = toUUID(userID);
    const normalizedSourceID = sourceID.trim();
    if (!normalizedSourceID) {
      throw new Error('Typing source ID must be a non-empty string.');
    }
    if (!Number.isSafeInteger(revision) || revision < 0) {
      throw new Error('Typing revision must be a non-negative safe integer.');
    }
    const lastTypingTimestamp = nowEpochSecond() as EpochSecond;

    this.channelTypingUsersSignal.update(channelTypingUsers => {
      const existing = channelTypingUsers.find(
        channelTypingUser =>
          channelTypingUser.channelID === normalizedChannelID &&
          channelTypingUser.userID === normalizedUserID &&
          channelTypingUser.sourceID === normalizedSourceID
      );

      if (!existing) {
        return [
          ...channelTypingUsers,
          {
            channelID: normalizedChannelID,
            userID: normalizedUserID,
            sourceID: normalizedSourceID,
            revision,
            lastTypingTimestamp
          }
        ];
      }

      if (existing.revision > revision) {
        return channelTypingUsers;
      }

      return channelTypingUsers.map(channelTypingUser =>
        channelTypingUser.channelID === normalizedChannelID &&
        channelTypingUser.userID === normalizedUserID &&
        channelTypingUser.sourceID === normalizedSourceID
          ? {
              ...channelTypingUser,
              revision,
              lastTypingTimestamp
            }
          : channelTypingUser
      );
    });
  }

  clearUserTyping(channelID: UUIDv4, userID: UserID): void {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedUserID = toUUID(userID);

    this.channelTypingUsersSignal.update(channelTypingUsers =>
      channelTypingUsers.filter(
        channelTypingUser =>
          !(
            channelTypingUser.channelID === normalizedChannelID &&
            channelTypingUser.userID === normalizedUserID
          )
      )
    );
  }

  clearUserTypingSource(
    channelID: UUIDv4,
    userID: UserID,
    sourceID: string,
    revision: number
  ): void {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedUserID = toUUID(userID);
    const normalizedSourceID = sourceID.trim();

    this.channelTypingUsersSignal.update(channelTypingUsers =>
      channelTypingUsers.filter(channelTypingUser =>
        channelTypingUser.channelID !== normalizedChannelID
        || channelTypingUser.userID !== normalizedUserID
        || channelTypingUser.sourceID !== normalizedSourceID
        || channelTypingUser.revision > revision
      )
    );
  }

  clearChannelTypingUsers(channelID: UUIDv4): void {
    const normalizedChannelID = toUUIDv4(channelID);

    this.channelTypingUsersSignal.update(channelTypingUsers =>
      channelTypingUsers.filter(
        channelTypingUser => channelTypingUser.channelID !== normalizedChannelID
      )
    );
  }

  clearUserTypingInAllChannels(userID: UserID): void {
    const normalizedUserID = toUUID(userID);

    this.channelTypingUsersSignal.update(channelTypingUsers =>
      channelTypingUsers.filter(
        channelTypingUser => channelTypingUser.userID !== normalizedUserID
      )
    );
  }

  clearAllTypingUsers(): void {
    this.channelTypingUsersSignal.set([]);
  }

  getTypingUsersByChannel(channelID: UUIDv4): ChannelTypingUser[] {
    const normalizedChannelID = toUUIDv4(channelID);

    return this.channelTypingUsersSignal().filter(
      channelTypingUser => channelTypingUser.channelID === normalizedChannelID
    );
  }

  getTypingUserIDsByChannel(channelID: UUIDv4): UserID[] {
    return Array.from(new Set(
      this.getTypingUsersByChannel(channelID).map(
        channelTypingUser => channelTypingUser.userID
      )
    ));
  }

  typingUsersByChannel(channelID: UUIDv4): Signal<ChannelTypingUser[]> {
    const normalizedChannelID = toUUIDv4(channelID);

    return computed(() => this.getTypingUsersByChannel(normalizedChannelID));
  }

  typingUserIDsByChannel(channelID: UUIDv4): Signal<UserID[]> {
    const normalizedChannelID = toUUIDv4(channelID);

    return computed(() => this.getTypingUserIDsByChannel(normalizedChannelID));
  }

  isUserTyping(channelID: UUIDv4, userID: UserID): boolean {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedUserID = toUUID(userID);

    return this.channelTypingUsersSignal().some(
      channelTypingUser =>
        channelTypingUser.channelID === normalizedChannelID &&
        channelTypingUser.userID === normalizedUserID
    );
  }

  userIsTyping(channelID: UUIDv4, userID: UserID): Signal<boolean> {
    const normalizedChannelID = toUUIDv4(channelID);
    const normalizedUserID = toUUID(userID);

    return computed(() =>
      this.isUserTyping(normalizedChannelID, normalizedUserID)
    );
  }

  pruneStaleTypingUsers(): void {
    const cutoffTimestamp = nowEpochSecond() - CHANNEL_TYPING_TIMEOUT_SECONDS;

    this.channelTypingUsersSignal.update(channelTypingUsers =>
      channelTypingUsers.filter(
        channelTypingUser =>
          channelTypingUser.lastTypingTimestamp >= cutoffTimestamp
      )
    );
  }


  validateChannel(channel: Channel): void {
    toUUIDv4(channel.channelID);
    if(channel.creationTimestamp!==null)toEpochSecond(channel.creationTimestamp);
    this.toChannelName(channel.name);
    if (channel.kind !== 'board') {
      if (channel.restricted === undefined) {
        throw new Error('Non-board channels require a restricted flag.');
      }
      this.toBoolean(channel.restricted, 'Channel restricted flag');
    }
    this.toBoolean(channel.callingEnabled, 'Channel calling enabled flag');
    this.toBoolean(channel.anonymousMode ?? false, 'Channel anonymous mode flag');
    this.toBoolean(channel.nsfw ?? false, 'Channel NSFW flag');
    this.validateChannelKindFields(channel);

    if (channel.createdByUserID !== undefined) {
      toUUID(channel.createdByUserID);
    }
    if (channel.ownerUserID !== undefined) {
      toUUID(channel.ownerUserID);
    }

    if (channel.latestMessageSequence !== undefined) {
      this.toMessageSequence(
        channel.latestMessageSequence,
        'Channel latest message sequence'
      );
    }
    if (channel.currentUserAccepted !== undefined) {
      this.toBoolean(
        channel.currentUserAccepted,
        'Current user DM acceptance flag'
      );
    }
    if (channel.currentUserIgnoredAtMessageSequence !== undefined) {
      this.toMessageSequence(
        channel.currentUserIgnoredAtMessageSequence,
        'Current user ignored-at message sequence'
      );
    }

    if (channel.mediaID !== undefined) {
      toUUIDv4(channel.mediaID);
    }

    if (
      channel.description !== undefined &&
      channel.description.trim().length > CHANNEL_DESCRIPTION_MAX_LENGTH
    ) {
      throw new Error(
        `Channel description cannot be longer than ${CHANNEL_DESCRIPTION_MAX_LENGTH} characters.`
      );
    }

    this.toChannelPosition(channel.position);
  }

  validateChannelGroup(channelGroup: ChannelGroup): void {
    toUUIDv4(channelGroup.channelGroupID);
    this.toChannelGroupName(channelGroup.name);
    this.toChannelPosition(channelGroup.position);
    toEpochSecond(channelGroup.creationTimestamp);
    if (!['system', 'user'].includes(channelGroup.ownerType)) {
      throw new Error('Channel group owner type is invalid.');
    }
    if (channelGroup.ownerType === 'user' && channelGroup.ownerUserID === undefined) {
      throw new Error('User-owned channel groups require an owner user ID.');
    }
    if (channelGroup.ownerUserID !== undefined) {
      toUUID(channelGroup.ownerUserID);
    }
    if (
      channelGroup.description !== undefined
      && channelGroup.description.trim().length > CHANNEL_DESCRIPTION_MAX_LENGTH
    ) {
      throw new Error(
        `Channel group description cannot be longer than ${CHANNEL_DESCRIPTION_MAX_LENGTH} characters.`
      );
    }
  }

  private toChannelMemberID(value:string):string {
    if(/^scope_[a-z2-7]{51}[aq]:pid_[a-z2-7]{51}[aq]$/.test(value))return value;
    return toUUIDv4(value);
  }

  validateChannelMember(channelMember: ChannelMember): void {
    if(channelMember.channelMemberID.includes(':')&&channelMember.channelMemberID!==`${channelMember.channelID}:${channelMember.userID}`)throw new Error('Invalid conversation member key.');
    this.toChannelMemberID(channelMember.channelMemberID);
    toUUIDv4(channelMember.channelID);
    toUUID(channelMember.userID);
    if(channelMember.creationTimestamp!==null)toEpochSecond(channelMember.creationTimestamp);
    if (channelMember.accepted !== undefined) {
      this.toBoolean(channelMember.accepted, 'Channel member accepted flag');
    }
    if (channelMember.acceptedAt !== undefined) {
      toEpochSecond(channelMember.acceptedAt);
    }
    if (channelMember.ignoredAtMessageSequence !== undefined) {
      this.toMessageSequence(
        channelMember.ignoredAtMessageSequence,
        'Channel member ignored-at message sequence'
      );
    }
    if (
      channelMember.historyAccessMode !== undefined
      && !['all', 'days', 'from_now'].includes(channelMember.historyAccessMode)
    ) {
      throw new Error('Channel member history access mode is invalid.');
    }
    if (channelMember.historyVisibleFrom !== undefined) {
      toEpochSecond(channelMember.historyVisibleFrom);
    }
    if (
      channelMember.historyLookbackDays !== undefined
      && (
        !Number.isSafeInteger(channelMember.historyLookbackDays)
        || channelMember.historyLookbackDays < 1
        || channelMember.historyLookbackDays > 3650
      )
    ) {
      throw new Error('Channel member history lookback days are invalid.');
    }
    if (channelMember.minimumMessageSequence !== undefined) {
      this.toMessageSequence(
        channelMember.minimumMessageSequence,
        'Minimum message sequence'
      );
    }
  }

  validateChannelTypingUser(channelTypingUser: ChannelTypingUser): void {
    toUUIDv4(channelTypingUser.channelID);
    toUUID(channelTypingUser.userID);
    if (typeof channelTypingUser.sourceID !== 'string' || !channelTypingUser.sourceID.trim()) {
      throw new Error('Typing source ID must be a non-empty string.');
    }
    if (!Number.isSafeInteger(channelTypingUser.revision) || channelTypingUser.revision < 0) {
      throw new Error('Typing revision must be a non-negative safe integer.');
    }
    toEpochSecond(channelTypingUser.lastTypingTimestamp);
  }

  toChannelName(value: string): ChannelName {
    const trimmedValue = value.trim();

    if (!trimmedValue) {
      throw new Error('Channel name cannot be empty.');
    }

    if (trimmedValue.length > CHANNEL_NAME_MAX_LENGTH) {
      throw new Error(
        `Channel name cannot be longer than ${CHANNEL_NAME_MAX_LENGTH} characters.`
      );
    }

    return trimmedValue as ChannelName;
  }

  toChannelGroupName(value: string): ChannelGroupName {
    return this.toChannelName(value) as unknown as ChannelGroupName;
  }

  channelCreationTimestampToDateTime(
    timestamp: EpochSecond,
    zone = DEFAULT_CHANNEL_TIMESTAMP_ZONE
  ): DateTime {
    return epochSecondToDateTime(timestamp, zone);
  }

  channelCreationTimestampToISO(timestamp: EpochSecond): string {
    return epochSecondToISO(timestamp);
  }

  private subscribeToRealtimeEvents(realtimeService?: RealtimeService): void {
    if (!realtimeService) {
      return;
    }
    this.realtimeEventSubscription.add(realtimeService.onEvent('direct.channel.changed').subscribe(() => {
      void this.refreshDirectChannels().catch((caughtError) => {reportError(caughtError,'channel.service.ts:2026');return undefined;});
    }));
    this.realtimeEventSubscription.add(realtimeService.onEvent('direct.inbox.changed').subscribe(event => {
      this.upsertRealtimeChannelAndMember(event);
    }));

    this.realtimeEventSubscription.add(
      realtimeService.onEvent('channel.created').subscribe(event => {
        this.upsertRealtimeChannelAndMember(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('channel.updated').subscribe(event => {
        this.upsertRealtimeChannelAndMember(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('channel.deleted').subscribe(event => {
        this.removeRealtimeChannel(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('channel.member.added').subscribe(event => {
        this.upsertRealtimeChannelAndMember(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('channel.member.ignored').subscribe(event => {
        this.upsertRealtimeChannelAndMember(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('channel.member.removed').subscribe(event => {
        this.removeRealtimeChannelMember(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('channel.access.revoked').subscribe(event => {
        this.removeRealtimeChannel(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('message.created').subscribe(event => {
        this.updateRealtimeChannelMessageSequence(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('channel.read').subscribe(event => {
        this.upsertRealtimeChannelReadState(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('channel-group.created').subscribe(event => {
        this.upsertRealtimeChannelGroup(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('channel-group.updated').subscribe(event => {
        this.upsertRealtimeChannelGroup(event);
      })
    );
    this.realtimeEventSubscription.add(
      realtimeService.onEvent('channel-group.deleted').subscribe(event => {
        this.removeRealtimeChannelGroup(event);
      })
    );
  }

  private upsertRealtimeChannel(event: RealtimeEvent): void {
    const payload = this.toRealtimePayloadObject(event.payload);

    if (!payload || !Object.hasOwn(payload, 'channel')) {
      return;
    }

    const channel = this.toChannelFromApi(payload['channel']);
    this.channelEventRevisions.set(channel.channelID, ++this.channelEventRevision);
    this.upsertChannel(channel);
  }

  private upsertRealtimeChannelAndMember(event: RealtimeEvent): void {
    const payload = this.toRealtimePayloadObject(event.payload);

    if (!payload || !Object.hasOwn(payload, 'channel')) {
      return;
    }

    const member = Object.hasOwn(payload, 'member')
      ? this.toChannelMemberFromApi(payload['member'])
      : undefined;
    const apiChannel = this.toChannelFromApi(payload['channel']);
    const channel = event.type === 'channel.member.ignored'
      && member?.ignoredAtMessageSequence !== undefined
      ? {
        ...apiChannel,
        currentUserAccepted: member.accepted,
        currentUserIgnoredAtMessageSequence: member.ignoredAtMessageSequence
      }
      : apiChannel.kind === 'dm'
        && apiChannel.currentUserAccepted === undefined
        && this.getChannelByID(apiChannel.channelID) === undefined
        && member?.accepted !== undefined
        ? { ...apiChannel, currentUserAccepted: member.accepted }
        : apiChannel;

    this.channelEventRevisions.set(channel.channelID, ++this.channelEventRevision);
    this.upsertChannel(channel);
    if (event.type === 'channel.updated' && payload['permissionsChanged'] === true) {
      this.channelDetailLoadedAt.delete(channel.channelID);
      void this.loadChannelByID(channel.channelID, { force: true }).catch((caughtError) => {reportError(caughtError,'channel.service.ts:2135');return undefined;});
    }
    if (member) {
      this.upsertChannelMember(member);
    }
  }

  private removeRealtimeChannel(event: RealtimeEvent): void {
    const payload = this.toRealtimePayloadObject(event.payload);
    const channelID = payload?.['channelID'] ?? event.channelID;

    if (typeof channelID !== 'string') {
      return;
    }

    this.removeChannel(toUUIDv4(channelID));
  }

  private upsertRealtimeChannelGroup(event: RealtimeEvent): void {
    const payload = this.toRealtimePayloadObject(event.payload);
    if (!payload || !Object.hasOwn(payload, 'channelGroup')) {
      return;
    }
    this.upsertChannelGroup(this.toChannelGroupFromApi(payload['channelGroup']));
  }

  private removeRealtimeChannelGroup(event: RealtimeEvent): void {
    const payload = this.toRealtimePayloadObject(event.payload);
    const channelGroupID = payload?.['channelGroupID'];
    if (typeof channelGroupID !== 'string') {
      return;
    }
    const normalizedGroupID = toUUIDv4(channelGroupID);
    this.channelGroupsSignal.update(groups =>
      groups.filter(group => group.channelGroupID !== normalizedGroupID)
    );
  }

  private upsertChannelGroup(channelGroup: ChannelGroup): void {
    this.validateChannelGroup(channelGroup);
    this.channelGroupsSignal.update(groups => this.sortChannelGroups([
      ...groups.filter(group => group.channelGroupID !== channelGroup.channelGroupID),
      channelGroup
    ]));
  }

  private removeRealtimeChannelMember(event: RealtimeEvent): void {
    const payload = this.toRealtimePayloadObject(event.payload);

    if (
      !payload
      || !Object.hasOwn(payload, 'channel')
      || !Object.hasOwn(payload, 'member')
    ) {
      return;
    }

    const member = this.toChannelMemberFromApi(payload['member']);

    this.removeChannelMember(member.channelMemberID);
  }

  private updateRealtimeChannelMessageSequence(event: RealtimeEvent): void {
    const payload = this.toRealtimePayloadObject(event.payload);
    const message = payload?.['message'];
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return;
    }

    const value = message as Record<string, unknown>;
    if (typeof value['channelID'] !== 'string' || typeof value['messageSequence'] !== 'number') {
      return;
    }

    const channelID = toUUIDv4(value['channelID']);
    const messageSequence = this.toMessageSequence(
      value['messageSequence'],
      'Message sequence'
    );
    this.advanceChannelLatestMessageSequence(channelID, messageSequence);
    if (payload?.['mentioned'] === true) {
      this.realtimeMentionSequencesSignal.update(mentionSequences => {
        const nextMentionSequences = new Map(mentionSequences);
        nextMentionSequences.set(
          channelID,
          Math.max(nextMentionSequences.get(channelID) ?? 0, messageSequence)
        );
        return nextMentionSequences;
      });
    }
  }

  private upsertRealtimeChannelReadState(event: RealtimeEvent): void {
    const payload = this.toRealtimePayloadObject(event.payload);
    if (!payload || !Object.hasOwn(payload, 'readState')) {
      return;
    }

    this.upsertChannelReadState(this.toChannelReadStateFromApi(payload['readState']));
  }

  private upsertChannelReadState(readState: ChannelReadState): void {
    this.channelReadStatesSignal.update(readStates => {
      const existingState = readStates.find(
        candidate => candidate.channelID === readState.channelID
      );
      // A background list can finish after a newer read acknowledgement.
      if (existingState?.localThrough !== undefined && readState.localThrough !== undefined
        && (readState.lastReadSequence < existingState.lastReadSequence
          || readState.localThrough < existingState.localThrough)) return readStates;
      if (
        existingState
        && existingState.lastReadSequence >= readState.lastReadSequence
        && existingState.latestMentionSequence >= readState.latestMentionSequence
        && existingState.unreadCount === readState.unreadCount
        && existingState.localThrough === readState.localThrough
      ) {
        return readStates;
      }

      return [
        ...readStates.filter(candidate => candidate.channelID !== readState.channelID),
        existingState
          ? {
            ...readState,
            lastReadSequence: Math.max(
              existingState.lastReadSequence,
              readState.lastReadSequence
            ),
            latestMentionSequence: Math.max(
              existingState.latestMentionSequence,
              readState.latestMentionSequence
            ),
            ...(existingState.latestMentionSequence >= readState.latestMentionSequence
              && existingState.latestMentionMessageID !== undefined
              ? { latestMentionMessageID: existingState.latestMentionMessageID }
              : {})
          }
          : readState
      ];
    });
  }

  private toRealtimePayloadObject(
    payload: unknown
  ): Record<string, unknown> | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return undefined;
    }

    return payload as Record<string, unknown>;
  }

  private cloneChannel(channel: Channel): Channel {
    return { ...channel };
  }

  private cloneChannelGroup(channelGroup: ChannelGroup): ChannelGroup {
    return { ...channelGroup };
  }

  private cloneChannelMember(channelMember: ChannelMember): ChannelMember {
    return { ...channelMember };
  }

  private toPaginationQuery(
    request:
      | ListChannelsRequest
      | ListChannelMembersRequest
      | ListChannelAudienceRequest
      | ListChannelGroupsRequest
  ): Record<string, string | number | undefined> {
    return {
      limit: request.limit,
      cursor: request.cursor,
      ...('kind' in request && request.kind !== undefined
        ? { kind: request.kind }
        : {}),
      ...('profileUserID' in request && request.profileUserID !== undefined
        ? { profileUserID: toUUID(request.profileUserID) }
        : {})
    };
  }

  private toCreateChannelPayload(request: CreateChannelRequest): CreateChannelRequest {
    return {
      ...(request.channelID !== undefined
        ? { channelID: toUUIDv4(request.channelID) }
        : {}),
      ...(request.kind !== undefined ? { kind: request.kind } : {}),
      ...(request.dmType !== undefined ? { dmType: request.dmType } : {}),
      ...(request.profileUserID !== undefined
        ? { profileUserID: toUUID(request.profileUserID) }
        : {}),
      ...(request.channelGroupID !== undefined
        ? { channelGroupID: toUUIDv4(request.channelGroupID) }
        : {}),
      name: this.toChannelName(request.name),
      ...(request.description !== undefined
        ? { description: this.toOptionalChannelDescription(request.description) ?? '' }
        : {}),
      ...(request.mediaID !== undefined
        ? { mediaID: toUUIDv4(request.mediaID) }
        : {}),
      ...(request.kind !== 'board' && request.restricted !== undefined
        ? { restricted: this.toBoolean(request.restricted, 'Channel restricted flag') }
        : {}),
      ...(request.callingEnabled !== undefined
        ? {
          callingEnabled: this.toBoolean(
            request.callingEnabled,
            'Channel calling enabled flag'
          )
        }
        : {}),
      ...(request.anonymousMode !== undefined
        ? {
          anonymousMode: this.toBoolean(
            request.anonymousMode,
            'Channel anonymous mode flag'
          )
        }
        : {}),
      ...(request.nsfw !== undefined
        ? { nsfw: this.toBoolean(request.nsfw, 'Channel NSFW flag') }
        : {}),
      ...(request.position !== undefined
        ? { position: this.toChannelPosition(request.position) }
        : {})
    };
  }

  private toCreateChannelGroupPayload(
    request: CreateChannelGroupRequest
  ): CreateChannelGroupRequest {
    return {
      ...(request.channelGroupID !== undefined
        ? { channelGroupID: toUUIDv4(request.channelGroupID) }
        : {}),
      name: this.toChannelGroupName(request.name),
      ...(request.description !== undefined
        ? { description: this.toOptionalChannelDescription(request.description) ?? '' }
        : {}),
      ...(request.position !== undefined
        ? { position: this.toChannelPosition(request.position) }
        : {})
    };
  }

  private toUpdateChannelGroupPayload(
    request: UpdateChannelGroupRequest
  ): UpdateChannelGroupRequest {
    return {
      ...(request.name !== undefined
        ? { name: this.toChannelGroupName(request.name) }
        : {}),
      ...(request.description !== undefined
        ? {
          description: request.description === null
            ? null
            : this.toOptionalChannelDescription(request.description)
        }
        : {}),
      ...(request.position !== undefined
        ? { position: this.toChannelPosition(request.position) }
        : {})
    };
  }

  private toUpdateChannelPayload(request: UpdateChannelRequest): UpdateChannelRequest {
    return {
      ...(request.name !== undefined ? { name: this.toChannelName(request.name) } : {}),
      ...(request.description !== undefined
        ? {
          description: request.description === null
            ? null
            : this.toOptionalChannelDescription(request.description)
        }
        : {}),
      ...(request.mediaID !== undefined
        ? {
          mediaID: request.mediaID === null
            ? null
            : toUUIDv4(request.mediaID)
        }
        : {}),
      ...(request.callingEnabled !== undefined
        ? {
          callingEnabled: this.toBoolean(
            request.callingEnabled,
            'Channel calling enabled flag'
          )
        }
        : {}),
      ...(request.anonymousMode !== undefined
        ? {
          anonymousMode: this.toBoolean(
            request.anonymousMode,
            'Channel anonymous mode flag'
          )
        }
        : {}),
      ...(request.nsfw !== undefined
        ? { nsfw: this.toBoolean(request.nsfw, 'Channel NSFW flag') }
        : {}),
      ...(request.position !== undefined
        ? { position: this.toChannelPosition(request.position) }
        : {}),
      ...(request.channelGroupID !== undefined
        ? {
          channelGroupID: request.channelGroupID === null
            ? null
            : toUUIDv4(request.channelGroupID)
        }
        : {})
    };
  }

  private toAddChannelMemberPayload(
    request: AddChannelMemberRequest
  ): AddChannelMemberRequest {
    return {
      userID: toUUID(request.userID),
      ...(request.batchId ? {batchId:request.batchId} : {}),
      ...(request.channelMemberID !== undefined
        ? { channelMemberID: toUUIDv4(request.channelMemberID) }
        : {}),
      ...(request.historyAccess !== undefined
        ? { historyAccess: this.toChannelHistoryAccessRequest(request.historyAccess) }
        : {})
    };
  }

  private toChannelHistoryAccessRequest(
    value: ChannelHistoryAccessRequest
  ): ChannelHistoryAccessRequest {
    if (value.mode === 'all' || value.mode === 'from_now') {
      return { mode: value.mode };
    }
    if (
      value.mode !== 'days'
      || !Number.isSafeInteger(value.days)
      || value.days < 1
      || value.days > 3650
    ) {
      throw new Error('Channel history lookback days must be between 1 and 3650.');
    }
    return { mode: 'days', days: value.days };
  }

  private toChannelFromApi(value: unknown): Channel {
    if (!value || typeof value !== 'object') {
      throw new Error('Channel API returned an invalid channel.');
    }

    const channel = value as Partial<Channel>;

    return this.createChannel({
      channelID: channel.channelID as string,
      kind: channel.kind ?? 'board',
      ...(channel.dmType !== undefined ? { dmType: channel.dmType } : {}),
      ...(channel.directPeerUserID !== undefined ? {directPeerUserID: channel.directPeerUserID} : {}),
      ...(channel.archivedDirect ? {archivedDirect:true} : {}),
      ...(channel.awaitingDirectPeer ? {awaitingDirectPeer:true} : {}),
      ...(channel.groupPictureUserIDs ? {groupPictureUserIDs: channel.groupPictureUserIDs} : {}),
      ...(channel.profileUserID !== undefined
        ? { profileUserID: channel.profileUserID as string }
        : {}),
      ...(channel.channelGroupID !== undefined
        ? { channelGroupID: channel.channelGroupID as string }
        : {}),
      name: channel.name as string,
      creationTimestamp: channel.creationTimestamp,
      ...(channel.position !== undefined
        ? { position: channel.position as number }
        : {}),
      restricted: channel.restricted,
      callingEnabled: channel.callingEnabled,
      anonymousMode: channel.anonymousMode,
      nsfw: channel.nsfw,
      ...(channel.description !== undefined
        ? { description: channel.description as string }
        : {}),
      ...(channel.mediaID !== undefined
        ? { mediaID: channel.mediaID as string }
        : {}),
      ...(channel.createdByUserID !== undefined
        ? { createdByUserID: channel.createdByUserID as string }
        : {}),
      ...(channel.ownerUserID !== undefined
        ? { ownerUserID: channel.ownerUserID as string }
        : {}),
      ...(channel.latestMessageSequence !== undefined
        ? { latestMessageSequence: channel.latestMessageSequence as number }
        : {}),
      ...(channel.currentUserAccepted !== undefined
        ? { currentUserAccepted: channel.currentUserAccepted }
        : {}),
      ...(channel.currentUserIgnoredAtMessageSequence !== undefined
        ? {
          currentUserIgnoredAtMessageSequence:
            channel.currentUserIgnoredAtMessageSequence
        }
        : {}),
      ...(channel.currentUserPermissions !== undefined
        ? { currentUserPermissions: channel.currentUserPermissions }
        : {})
    });
  }

  private toChannelGroupFromApi(value: unknown): ChannelGroup {
    if (!value || typeof value !== 'object') {
      throw new Error('Channel API returned an invalid channel group.');
    }
    const group = value as Partial<ChannelGroup>;
    const channelGroup: ChannelGroup = {
      channelGroupID: toUUIDv4(group.channelGroupID as string),
      name: this.toChannelGroupName(group.name as string),
      position: this.toChannelPosition(group.position as number),
      ownerType: group.ownerType as ChannelGroupOwnerType,
      creationTimestamp: toEpochSecond(group.creationTimestamp as number) as EpochSecond,
      ...(group.description !== undefined
        ? { description: this.toOptionalChannelDescription(group.description) }
        : {}),
      ...(group.ownerUserID !== undefined
        ? { ownerUserID: toUUID(group.ownerUserID) }
        : {})
    };
    this.validateChannelGroup(channelGroup);
    return channelGroup;
  }

  private toChannelReadStateFromApi(value: unknown): ChannelReadState {
    if (!value || typeof value !== 'object') {
      throw new Error('Channel read-state API returned an invalid value.');
    }

    const readState = value as Partial<ChannelReadState>;
    return {
      userID: toUUID(readState.userID as string),
      channelID: toUUIDv4(readState.channelID as string),
      lastReadSequence: this.toMessageSequence(
        readState.lastReadSequence as number,
        'Last read sequence'
      ),
      latestMentionSequence: this.toMessageSequence(
        readState.latestMentionSequence ?? 0,
        'Latest mention sequence'
      ),
      ...(readState.latestMentionMessageID !== undefined
        ? { latestMentionMessageID: toUUIDv7(readState.latestMentionMessageID) }
        : {}),
      updatedAt: readState.updatedAt===null?null:toEpochSecond(readState.updatedAt as number) as EpochSecond,
      ...(readState.unreadCount!==undefined?{unreadCount:readState.unreadCount===null?null:this.toMessageSequence(readState.unreadCount,'Unread message count')}:{}),
      ...(readState.localThrough!==undefined?{localThrough:this.toMessageSequence(readState.localThrough,'Local read coverage')}:{}),
    };
  }

  private toChannelMemberFromApi(value: unknown): ChannelMember {
    if (!value || typeof value !== 'object') {
      throw new Error('Channel API returned an invalid channel member.');
    }

    const channelMember = value as Partial<ChannelMember>;

    return this.createChannelMember({
      channelMemberID: channelMember.channelMemberID as string,
      channelID: channelMember.channelID as string,
      userID: channelMember.userID as string,
      creationTimestamp: channelMember.creationTimestamp as number,
      ...(channelMember.accepted !== undefined
        ? { accepted: channelMember.accepted }
        : {}),
      ...(channelMember.acceptedAt !== undefined
        ? { acceptedAt: channelMember.acceptedAt as number }
        : {}),
      ...(channelMember.ignoredAtMessageSequence !== undefined
        ? { ignoredAtMessageSequence: channelMember.ignoredAtMessageSequence }
        : {}),
      ...(channelMember.historyAccessMode !== undefined
        ? { historyAccessMode: channelMember.historyAccessMode }
        : {}),
      ...(channelMember.historyVisibleFrom !== undefined
        ? { historyVisibleFrom: channelMember.historyVisibleFrom as number }
        : {}),
      ...(channelMember.historyLookbackDays !== undefined
        ? { historyLookbackDays: channelMember.historyLookbackDays as number }
        : {}),
      ...(channelMember.minimumMessageSequence !== undefined
        ? { minimumMessageSequence: channelMember.minimumMessageSequence }
        : {})
    });
  }

  private toChannelAudienceUserIDFromApi(value: unknown): UserID {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Channel audience API returned an invalid value.');
    }
    return toUUID((value as { userID?: unknown }).userID as string);
  }

  private toChannelPermissionOverwriteFromApi(
    value: unknown
  ): ChannelPermissionOverwrite {
    if (!value || typeof value !== 'object') {
      throw new Error('Channel permission API returned an invalid overwrite.');
    }
    const overwrite = value as Partial<ChannelPermissionOverwrite>;
    if (overwrite.subjectType !== 'role' && overwrite.subjectType !== 'user') {
      throw new Error('Channel permission overwrite subject type is invalid.');
    }
    return {
      channelID: toUUIDv4(overwrite.channelID as string),
      subjectType: overwrite.subjectType,
      subjectID: this.normalizeChannelPermissionSubjectID(
        overwrite.subjectType,
        overwrite.subjectID as string
      ),
      allow: this.toStringArray(overwrite.allow, 'Allowed channel permissions'),
      deny: this.toStringArray(overwrite.deny, 'Denied channel permissions'),
      updatedBy: toUUID(overwrite.updatedBy as string),
      updatedAt: toEpochSecond(overwrite.updatedAt as number) as EpochSecond
    };
  }

  private toBoolean(value: boolean, label: string): boolean {
    if (typeof value !== 'boolean') {
      throw new Error(`${label} must be a boolean.`);
    }

    return value;
  }

  private toStringArray(value: unknown, label: string): string[] {
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
      throw new Error(`${label} must be a string array.`);
    }
    return [...new Set(value.map(item => item.trim()).filter(Boolean))].sort();
  }

  private normalizeChannelPermissionSubjectID(
    subjectType: ChannelPermissionSubjectType,
    subjectID: string
  ): string {
    if (subjectType === 'user') {
      return toUUID(subjectID);
    }
    const normalized = subjectID?.trim().toLowerCase();
    if (!normalized || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(normalized)) {
      throw new Error('Channel permission role ID is invalid.');
    }
    return normalized;
  }

  private toChannelPosition(value: number): number {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error('Channel position must be a non-negative safe integer.');
    }

    return value;
  }

  private toMessageSequence(value: number, label: string): number {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`${label} must be a non-negative safe integer.`);
    }

    return value;
  }

  private sortChannels(channels: Channel[]): Channel[] {
    return [...channels].sort((left, right) =>
      left.position - right.position
      || (left.creationTimestamp??0) - (right.creationTimestamp??0)
      || left.channelID.localeCompare(right.channelID)
    );
  }

  private sortChannelGroups(channelGroups: ChannelGroup[]): ChannelGroup[] {
    return [...channelGroups].sort((left, right) =>
      left.position - right.position
      || left.creationTimestamp - right.creationTimestamp
      || left.channelGroupID.localeCompare(right.channelGroupID)
    );
  }

  private validateChannelKindFields(channel: Channel): void {
    const kind = channel.kind ?? 'board';
    if (!['board', 'dm', 'profile_chat'].includes(kind)) {
      throw new Error('Channel kind is invalid.');
    }
    if (kind === 'board') {
      if (channel.dmType !== undefined || channel.profileUserID !== undefined) {
        throw new Error('Board channels cannot have DM or profile-chat fields.');
      }
      if (channel.channelGroupID !== undefined) {
        toUUIDv4(channel.channelGroupID);
      }
      return;
    }
    if (channel.channelGroupID !== undefined) {
      throw new Error('Only board channels can belong to channel groups.');
    }
    if (kind === 'dm') {
      if (!channel.restricted || !['direct', 'group'].includes(channel.dmType ?? '')) {
        throw new Error('DM channels must be restricted and have a valid DM type.');
      }
      if (channel.profileUserID !== undefined) {
        throw new Error('DM channels cannot have a profile user ID.');
      }
      return;
    }
    if (channel.profileUserID === undefined || channel.dmType !== undefined) {
      throw new Error('Profile chat channels require a profile user ID.');
    }
  }

  private toOptionalChannelDescription(value: string): string | undefined {
    if (typeof value !== 'string') {
      throw new Error('Channel description must be a string.');
    }

    const trimmedValue = value.trim();

    if (!trimmedValue) {
      return undefined;
    }

    if (trimmedValue.length > CHANNEL_DESCRIPTION_MAX_LENGTH) {
      throw new Error(
        `Channel description cannot be longer than ${CHANNEL_DESCRIPTION_MAX_LENGTH} characters.`
      );
    }

    return trimmedValue;
  }
}
