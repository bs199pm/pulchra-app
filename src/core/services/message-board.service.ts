import {yieldBulkRead} from '@core/runtime/client.mjs';
import {ChannelIconCache, channelIconsLoading, readChannelIcon} from './channel-icon-queue';
import {timedMessages} from '@core/utils/timed-messages';
import {decodePiece, draftVideoPoster, needsVideoConversion, videoUrl} from '@core/services/video-url';
import {imageInputType, needsImagePreparation, prepareImageInput} from '@core/utils/image-input';
import {defaultAvatarColor} from '../utils/profile-color';
import {communityChannelSections} from '../utils/community-channel-sections';
import {watchCentralSignals} from './watch-central-signals';
import {readSharedPostMessage,sharedProfilePostWarning} from './shared-profile-post';
import {fileBase64} from './browser-files';
import {CentralHostError, newRequestId} from '@pulchra/standard-library/browser';
import {centralHost} from '@core/runtime/central-host.mjs';
import {messageProgress} from './message-progress';
import type {Message as CentralMessage, PinHistoryEntry} from '@pulchra/standard-library/central';
import type {MessageReadingPosition} from '@shared/components/channel-display/message-viewport';
import {readLinkPreview, type LinkPreview} from '@core/utils/link-preview';
import {CommunityPermissionSnapshot} from './community-permission-snapshot.service';
import {reportError} from '@core/services/report-error';
import {accountTransition, standardLibraryRequest} from './standard-library-bridge';
import type {AttachmentId, PostId} from '@core/interfaces/app-api-0.5';
import {BotCommandsService} from './bot-commands.service';
import {CommunityAccessEvents} from './community-access-events';
import {NsfwWarningPreferencesService} from './nsfw-warning-preferences.service';
import {CommunitySoundbiteService} from './community-soundbite.service';
import {CommunityEmojiService} from './community-emoji.service';
import {communityMentionIDs} from '../../shared/utils/message-mentions';
import {silentMentionWarning} from './silent-mentions';
import {CommunityPresenceService} from './community-presence.service';
import {computed, effect, untracked, inject, Injectable, Injector, resource, signal, DestroyRef} from '@angular/core';
import {CommunityAdminClient} from './community-admin-client';
import {LOCAL_DELETION_CHANGES, MESSAGE_BOARD_NATIVE_CHANGES, MESSAGE_BOARD_READINESS_CHANGES, NATIVE_CATALOG_CHANGES} from './message-board-native-changes';
import {attachmentSpoilerWarning, spoilerAttachmentIDs} from './attachment-spoilers';

import type {
  AttachmentId as AttachmentIdV05,
  ChannelGroupId as ChannelGroupIdV05,
  ChannelGroupRow as ChannelGroupRowV05,
  ChannelId as ChannelIdV05,
  ChannelMemberRow as ChannelMemberRowV05,
  ChannelRow as ChannelRowV05,
  DecimalU64 as DecimalU64V05,
  MediaSourceHandle,
  MediaPresentation,
  OperationId as OperationIdV05,
  PinRow as PinRowV05,
  PostId as PostIdV05,
  PostRow as PostRowV05,
  ProfileId as ProfileIdV05,
  ReactionRow as ReactionRowV05,
} from '@core/interfaces/app-api-0.5';
import type {BoardChannel, BoardChannelGroup, BoardMessage, BoardUser} from '@core/interfaces/message-board';
import type {ChannelSettings} from '@core/interfaces/channel-settings';
import type {CommunityPresence} from '@core/interfaces/prototype-api';
import type {AttachmentPickResult} from './file-access/opaque-handle-picker';
import {AnonymousBoardService} from './anonymous-board.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';

export type MessageBoardLoadState = 'loading' | 'ready' | 'unavailable';
type LoadedMedia = {readonly presentation: Pick<MediaPresentation, 'display_name' | 'media_type' | 'byte_length'> & Partial<MediaPresentation>; readonly bytes: Uint8Array; readonly thumbnailUrl?: string | null; readonly openVideo?: () => Promise<string>};
// On-demand renderer memory, never persisted. This is an accounting budget,
// not a hard JavaScript heap limit; engine object overhead varies.
const COMMUNITY_CACHE_BYTES = 500 * 1024 * 1024;
function retainedBytes(value: unknown, seen = new Set<object>()): number {
  if (typeof value === 'string') return 24 + value.length * 2;
  if (typeof value === 'number' || typeof value === 'bigint') return 16;
  if (typeof value === 'boolean') return 4;
  if (value === null || typeof value !== 'object' || seen.has(value)) return 0;
  seen.add(value);
  if (ArrayBuffer.isView(value)) return 64 + value.byteLength;
  if (value instanceof ArrayBuffer) return 32 + value.byteLength;
  if (value instanceof Map) {
    let bytes = 64;
    for (const [key, item] of value) bytes += 32 + retainedBytes(key, seen) + retainedBytes(item, seen);
    return bytes;
  }
  if (Array.isArray(value)) return 32 + value.reduce((bytes, item) => bytes + 8 + retainedBytes(item, seen), 0);
  return 64 + Object.entries(value).reduce((bytes, [key, item]) => bytes + 16 + key.length * 2 + retainedBytes(item, seen), 0);
}
interface CachedMessagePage {
  pinEvents: readonly PinHistoryEntry[];
  session: string;
  messages: readonly BoardMessage[];
  anonymous: readonly CentralMessage[];
  through: string;
  before: string | null;
  bytes: number;
  posts: readonly PostRowV05[];
  members: readonly ChannelMemberRowV05[];
  pins: readonly PinRowV05[];
  reactions: readonly ReactionRowV05[];
  attributions: ReadonlyMap<string, NonNullable<BoardMessage['commandInvocation']>>;
  embeds: ReadonlyMap<string, NonNullable<BoardMessage['embed']>>;
  hasOlder: boolean;
  dirty: boolean;
  metadataReady: boolean;
  pageCount: number;
}

interface CachedCommunityView {
  bytes: number;
  scope: string;
  community: string;
  catalogDirty: boolean;
  centralChannels: readonly BoardChannel[];
  channels: readonly ChannelRowV05[];
  groups: readonly ChannelGroupRowV05[];
  settings: ReadonlyMap<string, ChannelSettings>;
  icons: ReadonlyMap<string, MediaPresentation>;
  capabilities: readonly string[];
  profileID: string | null;
  creationAccess: {scope: string; permissions: bigint} | null;
  communityAccess: {scope: string; permissions: bigint} | null;
  unread: ReadonlyMap<string, number>;
  channelID: string;
  page: CachedMessagePage;
  pages: ReadonlyMap<string, CachedMessagePage>;
}

export interface ChannelCreationOptions {
  nsfw: boolean;
  callingEnabled: boolean;
  anonymous: boolean;
  icon: Extract<AttachmentPickResult, {kind: 'selected'}> | null;
}
/** Reused on retry so a failed settings write cannot create a second board. */
export interface ChannelCreationProgress {
  centralRequestId?: string;
  centralParentRevision?: number;
  centralPlacement?: {groupId:string|null;position:number};
  centralIconRevision?: string;
  iconRequests?: {image?:string;still?:string};
  channelID?: ChannelIdV05;
  operationID?: OperationIdV05;
  created?: boolean;
  anonymousEnabled?: boolean;
  iconID?: string;
  iconOperationID?: OperationIdV05;
  iconStillID?: string;
  settingsOperationID?: OperationIdV05;
  settingsSaved?: boolean;
  networkID?: string | null;
}

export class AttachmentImportError extends Error {
  constructor(category: unknown) {
    const reasons: Record<string, string> = {
      invalid_input: 'the selected file or its metadata was rejected',
      target_unavailable: 'the selected file or channel is no longer available',
      unauthorized: 'you do not have permission to add files to this channel',
      locked: 'your account is locked',
      storage_unavailable: 'local storage is unavailable',
      unavailable: 'the attachment service is unavailable',
      internal: 'the native attachment service could not complete the request',
      conflict: 'the channel changed during import',
      idempotency_conflict: 'the import request conflicted with an earlier request',
      commit_ambiguous: 'storage could not confirm whether the import completed',
    };
    const reason = typeof category === 'string' && Object.hasOwn(reasons, category) ? reasons[category] : null;
    super(reason ? `Pulchra could not import that file: ${reason}.` : 'Pulchra could not import that file.');
  }
}

export function channelPreferenceKey(prototype: PrototypeCoordinator): string | null {
  const profile = prototype.profile();
  const community = prototype.activeCommunity()?.community_id;
  return profile?.identity_id && profile.network_id && community
    ? `pulchra:last-channel:${JSON.stringify([profile.network_id, profile.identity_id, community])}` : null;
}

@Injectable({providedIn: 'root'})
export class MessageBoardService {
  readonly lastWriteError = signal<string | null>(null);
  private readonly permissionSnapshot = inject(CommunityPermissionSnapshot);
  private readonly creationAccess = signal<{scope: string; permissions: bigint} | null>(null);
  private readonly communityAccess = signal<{scope: string; permissions: bigint} | null>(null);
  private readonly botCommands = inject(BotCommandsService);
  private readonly commandAttributions = signal<ReadonlyMap<string, NonNullable<BoardMessage['commandInvocation']>>>(new Map());
  private pendingMessagePresentation: (() => Promise<void>) | null = null;
  private messagePresentationRunning = false;
  readonly warningPreferences = inject(NsfwWarningPreferencesService);
  private readonly accessEvents = inject(CommunityAccessEvents);
  private readonly presence = inject(CommunityPresenceService);
  private readonly communitySoundbites = inject(CommunitySoundbiteService);
  private readonly communityEmojis = inject(CommunityEmojiService);
  readonly accountUsername = signal<string | null>(null);
  readonly ui = inject(UiCoordinator);
  readonly prototype = inject(PrototypeCoordinator);

  private readonly anonymous = inject(AnonymousBoardService);

  private readonly selectedChannelID = signal<string | null>(null);
  private previousCommunityChannel: {id: string; session: string} | null = null;
  private readonly nsfwAdmission = signal<{id: string; scope: string} | null>(null);
  private readonly pendingNsfwID = signal<string | null>(null);
  private readonly dismissedNsfwID = signal<string | null>(null);
  private readonly deletionGeneration = signal(0);
  readonly communityMemberCount = computed(() => {
    const community=this.prototype.activeCommunity(),profile=this.prototype.profile();
    return this.ui.unlocked()&&community?.community_id===profile?.network_id?community?.member_count??null:null;
  });
  private readonly channelScope = computed(() => {
    const profile = this.prototype.profile();
    return `${this.deletionGeneration()}:${profile?.identity_id ?? ''}:${profile?.device_id ?? ''}:${profile?.network_id ?? ''}`;
  });
  private readonly candidateChannel = computed(() => {
    const channels = this.boardChannels().filter(channel => this.canOpenChannel(channel));
    return channels.find(channel => channel.channelID === this.selectedChannelID()) ?? this.firstOpenCommunityChannel();
  });
  readonly nsfwWarningChannel = computed(() => {
    const pending = this.boardChannels().find(channel => channel.channelID === this.pendingNsfwID());
    if (pending?.nsfw) return pending;
    const candidate = this.candidateChannel();
    return candidate?.nsfw && !this.nsfwAdmitted(candidate) && this.dismissedNsfwID() !== candidate.channelID ? candidate : null;
  });

  private nsfwAdmitted(channel: BoardChannel): boolean {
    if (this.warningPreferences.skipsWarning(channel.channelID)) return true;
    const admission = this.nsfwAdmission();
    return admission?.id === channel.channelID && admission.scope === this.channelScope();
  }

  canRestoreNsfwWarning(channel: BoardChannel): boolean {
    const {disableAll, channelIDs} = this.warningPreferences.preferences();
    return !!channel.nsfw && !disableAll && channelIDs.includes(channel.channelID);
  }

  async restoreNsfwWarning(channel: BoardChannel): Promise<boolean> {
    if (!this.canRestoreNsfwWarning(channel)) return false;
    // Keep the current visit open when the saved exception disappears.
    if (this.selectedChannel()?.channelID === channel.channelID) {
      this.nsfwAdmission.set({id: channel.channelID, scope: this.channelScope()});
    }
    return this.warningPreferences.update({channelID: channel.channelID, disableChannel: false});
  }

  async confirmNsfwChannel(preferences?: {disableAll: boolean; disableChannel: boolean}): Promise<BoardChannel | null> {
    const channel = this.nsfwWarningChannel();
    if (!channel) return null;
    const scope = this.channelScope();
    const pending = this.pendingNsfwID();
    if (preferences && (preferences.disableAll || preferences.disableChannel)) {
      if (!await this.warningPreferences.update({...preferences, channelID: channel.channelID})) return null;
      if (scope !== this.channelScope() || pending !== this.pendingNsfwID()) return null;
    }
    this.nsfwAdmission.set({id: channel.channelID, scope: this.channelScope()});
    this.pendingNsfwID.set(null);
    this.dismissedNsfwID.set(null);
    this.selectChannel(channel);
    return channel;
  }

  cancelNsfwChannel(): void {
    this.dismissedNsfwID.set(this.nsfwWarningChannel()?.channelID ?? null);
    this.pendingNsfwID.set(null);
  }

  private readonly actorIdentity = computed(() => this.prototype.node?.()?.server?.identity_id??this.prototype.profile()?.identity_id??null);
  private readonly centralChannels = signal<readonly BoardChannel[]>([]);
  private readonly conversationView = signal<{scope:string;channel:BoardChannel}|null>(null);
  private readonly conversationChannel = computed(() => {
    const view=this.conversationView();
    return this.ui.unlocked()&&view?.scope===this.channelScope()?view.channel:null;
  });
  async openConversation(channel:BoardChannel):Promise<void>{
    this.conversationView.set({scope:this.channelScope(),channel:{...channel,internal:true,anonymousEnabled:false,settingsAvailable:false}});
    if(this.selectChannel(channel))await this.refreshMessages();
  }
  closeConversation(channelID:string):void{
    if(this.conversationView()?.channel.channelID!==channelID)return;
    this.conversationView.set(null);this.messageRefreshGeneration++;this.stopCentralMessages();this.centralMessages.set([]);this.centralPinEvents.set([]);
  }

  private pendingChannelOrder: {session:string;fingerprint:string;requests:Parameters<ReturnType<typeof centralHost>['channel']['setPlacement']>[0][]}|null=null;
  private readonly pendingGroupChanges = new Map<string,{session:string;fingerprint:string;input:Parameters<ReturnType<typeof centralHost>['groups']['change']>[0]}>();
  private groupCatalogRevision: {scope:string;revision:number}|null = null;
  private pendingGroupCreation: {session:string;fingerprint:string;input:Parameters<ReturnType<typeof centralHost>['groups']['change']>[0]}|null = null;
  private readonly pendingChannelDeletes = new Map<string,{session:string;input:Parameters<ReturnType<typeof centralHost>['channel']['delete']>[0]}>();
  private readonly pendingChannelEdits = new Map<string,{session:string;fingerprint:string;input:Parameters<ReturnType<typeof centralHost>['channel']['setMetadata']>[0]}>();
  private readonly pendingMessagePins = new Map<string,{session:string;input:Parameters<ReturnType<typeof centralHost>['message']['pin']>[0]}>();
  private readonly pendingMessageDeletes = new Map<string,{session:string;input:Parameters<ReturnType<typeof centralHost>['message']['remove']>[0]}>();
  private readonly pendingMessageEdits = new Map<string,{session:string;input:Parameters<ReturnType<typeof centralHost>['message']['edit']>[0]}>();
  private readonly centralPinEvents = signal<readonly PinHistoryEntry[]>([]);
  readonly pinEvents = computed(() => this.ui.unlocked() && this.selectedChannel() ? this.centralPinEvents() : []);
  private readonly centralMessages = timedMessages<readonly BoardMessage[]>();
  private centralHistory: {scope:string;session:number;before:string|null}|null = null;
  private centralRead: AbortController | null = null;
  private openingMessages?: {session:string;channel:string|undefined;generation:number;done:Promise<void>};
  private centralWatch: AbortController | null = null;
  private centralWatchScope: string | null = null;
  private readonly v05ChannelRows = signal<readonly ChannelRowV05[]>([]);
  private readonly channelCatalogScope = signal<string | null>(null);
  private pendingChannelScopes = new Set<string>();
  private readonly channelSettings = signal<ReadonlyMap<string, ChannelSettings>>(new Map());
  private readonly initialIconPresentations = new Map<string, MediaPresentation>();
  private readonly v05ChannelGroupRows = signal<readonly ChannelGroupRowV05[]>([]);
  private readonly v05PostRows = signal<readonly PostRowV05[]>([]);
  private readonly verifiedPosts = signal<readonly {session: string; post: PostRowV05}[]>([]);
  private readonly retryableSends = new Map<string, {session: string; input: Parameters<ReturnType<typeof centralHost>['message']['send']>[0]; sequence?: string}>();
  private readonly localSends = signal<readonly {session: string; message: BoardMessage}[]>([]);
  private readonly botEmbeds = signal<ReadonlyMap<string, NonNullable<BoardMessage['embed']>>>(new Map());
  private readonly v05MemberRows = signal<readonly ChannelMemberRowV05[]>([]);
  private readonly v05PinRows = signal<readonly PinRowV05[]>([]);
  private readonly v05ReactionRows = signal<readonly ReactionRowV05[]>([]);
  private readonly centralReactionRows = signal<readonly Pick<ReactionRowV05,'post_id'|'profile_id'|'emoji'>[]>([]);
  private readonly displayedReactions = computed(() => this.ui.unlocked()?this.centralReactionRows():[]);
  private reactionReads:Promise<void> = Promise.resolve();
  private readonly reactionReadsActive = new Set<AbortController>();
  private readonly pendingReactionWrites = new Map<string,{session:string;input:Parameters<ReturnType<typeof centralHost>['message']['react']>[0]}>();
  private readonly reactionWritesActive = new Set<string>();
  private clearCentralReactions():void {
    for(const controller of this.reactionReadsActive)controller.abort();
    this.reactionReadsActive.clear();this.centralReactionRows.set([]);this.pendingReactionWrites.clear();this.reactionWritesActive.clear();
  }
  loadMessageReactions(channelID:string,postID:string,signal?:AbortSignal):Promise<void> {
    const session=this.boardSession(),controller=new AbortController();
    const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
    this.reactionReadsActive.add(controller);
    const current=()=>!controller.signal.aborted&&session===this.boardSession()&&this.ui.unlocked()&&channelID===this.selectedChannel()?.channelID;
    const task=this.reactionReads.then(async()=>{
      if(!current())return;
      const rows:Pick<ReactionRowV05,'post_id'|'profile_id'|'emoji'>[]=[];let after='';const cursors=new Set<string>();
      // The server bounds named reactions at16384 rows; four verified rows per page.
      for(let pageNumber=0;pageNumber<=4096;pageNumber++){
        const page=await centralHost().message.reactions({scopeId:channelID,operationId:postID,after},{signal:controller.signal});
        if(!current())return;
        if('anonymous' in page)throw Error('Named reaction view received anonymous aggregates');
        for(const item of page.items)rows.push({post_id:postID as PostIdV05,profile_id:item.actor as ProfileIdV05,emoji:item.reaction});
        if(!page.next){this.centralReactionRows.update(old=>[...old.filter(row=>row.post_id!==postID),...rows]);return;}
        if(cursors.has(page.next)||pageNumber===4096)throw Error('Invalid reaction continuation');
        cursors.add(page.next);after=page.next;
      }
    }).catch(error=>{if(current())reportError(error,'message-board.central-reactions');}).finally(()=>{
      this.reactionReadsActive.delete(controller);signal?.removeEventListener('abort',abort);
    });
    this.reactionReads=task;return task;
  }
  private readonly v05Enabled = signal(false);
  private readonly v05Capabilities = signal<readonly string[]>(Object.freeze([]));
  private readonly assetCatalogChanges = inject(NATIVE_CATALOG_CHANGES);
  private readonly emojiScopeEffect = effect(onCleanup => {
    const profile = this.prototype.profile();
    // A fresh asset scope reads the current catalog, including changes that
    // arrived while the opening board was loading its rows and icons.
    const scope = this.v05Enabled() && profile && !this.prototype.boardOpening?.() && this.ui.view.lock().phase === 'unlocked' ? this.channelScope() : null;
    const community = scope ? this.prototype.activeCommunity()?.community_id ?? null : null;
    untracked(() => {this.communityEmojis.setScope(community, scope); this.communitySoundbites.setScope(community, scope);});
    if (!community) return;
    let stopped = false, running = false, pending = false;
    const refresh = async () => {
      pending = true;
      if (running) return;
      running = true;
      try {
        while (pending && !stopped) {
          pending = false;
          const results = await Promise.allSettled([
            this.communityEmojis.refreshAfterChange(), this.communitySoundbites.refreshAfterChange(),
          ]);
          for (const result of results) if (result.status === 'rejected' && !stopped) reportError(result.reason, 'community-assets.refresh');
        }
      } finally {running = false;}
    };
    const subscription = this.assetCatalogChanges.subscribe(scopes => {
      if (scopes === null || scopes.includes(community)) void refresh();
    });
    onCleanup(() => {stopped = true;subscription.unsubscribe();});
  });
  private readonly unreadCounts = signal<ReadonlyMap<string, number>>(new Map());
  private readonly unreadScope = signal<string | null>(null);
  private unreadRefreshGeneration = 0;
  private readonly unreadRequests = new Map<string, symbol>();
  private readonly selectedProfileID = signal<string | null>(null);

  private readonly channelLoadStateValue = signal<MessageBoardLoadState>('loading');
  private readonly messageLoadStateValue = signal<MessageBoardLoadState>('loading');
  private loadedMessagesChannelID: string | null = null;
  private loadedMessagesSession: string | null = null;
  private messagesNeedRefresh = true;
  private messageMetadataReady = false;
  // Retain up to twenty inactive channels within a 32 MiB serialized-text budget.
  private readonly messagePages = new Map<string, CachedMessagePage>();
  private readonly readHost = centralHost;
  private centralThrough = '0';
  private centralAnonymous: readonly CentralMessage[] = [];
  private readonly channelVisits = new Map<string, number>();
  private preloadTimer?: ReturnType<typeof setTimeout>;
  private preloadRead?: AbortController;
  // Four inactive views plus the current community. Image bytes share the
  // existing global 32 MB/128-entry limit instead of multiplying it per view.
  private readonly communityViews = new Map<string, CachedCommunityView>();
  private activeBoardSession: string | null = null;
  private boardRefreshGeneration = 0;
  private cacheAccount = accountTransition;
  private readonly attachmentMediaTypes = signal<ReadonlyMap<string, string>>(new Map());
  private readonly readingPositions = new Map<string, {session: string; position: MessageReadingPosition}>();

  rememberReadingPosition(channelID: string, position: MessageReadingPosition): void {
    if (this.ui.view.lock().phase !== 'unlocked') return;
    const key = `${this.boardSession()}:${channelID}`;
    this.readingPositions.delete(key);
    this.readingPositions.set(key, {session: this.boardSession(), position});
    while (this.readingPositions.size > 50) this.readingPositions.delete(this.readingPositions.keys().next().value!);
  }

  readingPosition(channelID: string): MessageReadingPosition | null {
    const saved = this.readingPositions.get(`${this.boardSession()}:${channelID}`);
    return this.ui.view.lock().phase === 'unlocked' && saved?.session === this.boardSession() ? saved.position : null;
  }

  private readonly messageCacheLifetime = effect(() => {
    this.boardSession(); // Account transitions also update the profile/scope.
    const navigating = this.ui.changingCommunity?.() === true;
    // Opening a cold community can briefly report that Core as locked while
    // the account remains signed in. Preserve sibling views during navigation.
    if (this.cacheAccount !== accountTransition || !navigating &&
      (!this.ui.unlocked() || this.ui.view.lock().phase !== 'unlocked')) this.clearCommunityCaches();
  });
  private messageRefreshGeneration = 0;
  private messagePageCount = 1;
  readonly hasOlderMessages = signal(false);
  readonly olderMessagesLoading = signal(false);
  readonly olderMessagesError = signal<string | null>(null);
  private channelRefreshGeneration = 0;
  private openingCatalogGeneration?: number;

  loginWorkPending(): boolean {
    // The first page can be interactive while a continuation is still
    // bringing in channels. Keep automatic refreshes behind that work.
    return this.openingCatalogGeneration === this.channelRefreshGeneration
      || this.channelLoadState() === 'loading'
      || (!!this.selectedChannel() && (this.messageLoadState() === 'loading'
        || this.messages().some(message => message.isOwnMessage && message.state === 'pending')));
  }
  private sequence = 0;
  private v05EventsRunning = false;
  private v05EventsRequested = false;
  private v05SubscriptionScope: string | null = null;
  private boardProjectionObserved = false;
  private managementWatchers = 0;
  private managementGeneration = 0;
  private managementStart: {scope: string; promise: Promise<void>} | null = null;
  private v05Startup: {scope: string; wanted: () => boolean; promise: Promise<boolean> | null; wake: boolean} | null = null;
  private destroyed = false;
  private readonly pendingReadMarkers = new Map<string, string>();
  private readonly pendingReadWrites = new Map<string, Parameters<ReturnType<typeof centralHost>['readState']['set']>[0]>();
  private readonly readWritesActive = new Set<string>();

  constructor() {
    this.watchChannelViewers();
    effect(()=>{if(!this.ui.unlocked()||this.ui.changingCommunity?.()){this.cancelPreload();this.stopCentralMessages();this.anonymous.select('');}});
    const catalogSessionOpen = computed(() => this.ui.unlocked() || this.ui.changingCommunity?.() === true);
    effect(onCleanup => {
      if (!catalogSessionOpen()) return;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      void this.watchChannelCatalog(controller.signal);
    });
    const deletions = inject(LOCAL_DELETION_CHANGES).subscribe(() => {
      this.clearCommunityCaches();
      this.deletionGeneration.update(value => value + 1);
      this.stopV05Events();
      this.clearV05ProjectionForResync();
      this.clearImageCache();
      this.readingPositions.clear();
      this.pendingMedia.clear();
      this.attachmentMediaTypes.set(new Map());
      this.channelCatalogLoad = null;
    });
    const changes = inject(MESSAGE_BOARD_NATIVE_CHANGES).subscribe(() => {
      this.v05EventsRequested = true;
      this.scheduleV05Events(0);
    });
    const readiness = inject(MESSAGE_BOARD_READINESS_CHANGES).subscribe(() => {
      if (this.v05Startup) {
        this.v05Startup.wake = true;
        void this.recoverV05Startup();
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.clearCommunityCaches();
      this.v05Startup = null;
      deletions.unsubscribe();
      changes.unsubscribe();
      readiness.unsubscribe();
      this.stopV05Events();
    });
  }

  readonly channelLoadState = computed(() => this.conversationChannel()?'ready':this.channelLoadStateValue());
  readonly channelRecoveryAttempts = signal(0);
  readonly messageLoadState = this.messageLoadStateValue.asReadonly();
  readonly supportsRichMessages = computed(() => !!this.conversationChannel()||this.v05Enabled());
  // Handshake capabilities describe supported operations, not this member's grants.
  hasCommunityPermission(bit: number): boolean {
    const access = this.communityAccess();
    return this.v05Enabled() && this.ui.unlocked() && !this.ui.changingCommunity?.()
      && access?.scope === this.channelScope() && (access.permissions & (1n << BigInt(bit))) !== 0n;
  }

  hasChannelPermission(channelID: string | null | undefined, bits: number): boolean {
    if (!this.ui.unlocked() || this.channelLoadState() !== 'ready') return false;
    const channel = this.boardChannels().find(row => row.channelID === channelID);
    const required = bits | 1; // Native mutations also require Read.
    return channel !== undefined && ((channel.permissions ?? 0) & required) === required;
  }

  readonly canCreateChannels = computed(() => {
    const access = this.creationAccess();
    // The role catalog exposes the native pre-prerequisite mask used by scope creation.
    // Management capabilities omit channel bits and cannot answer this question.
    return this.v05Enabled() && this.ui.unlocked() && this.channelLoadStateValue() === 'ready'
      && this.v05Capabilities().includes('manage_channel') && access?.scope === this.channelScope()
      && (access.permissions & 17n) === 17n;
  });
  readonly canManageChannels = this.canCreateChannels;
  readonly canManageChannelGroups = this.canCreateChannels;
  canManageChannel(channelID: string): boolean {
    return this.v05Capabilities().includes('manage_channel') && this.hasChannelPermission(channelID, 16);
  }
  readonly canManageMembers = computed(() => this.v05Capabilities().includes('manage_channel_members')
    && this.hasChannelPermission(this.selectedChannel()?.channelID, 32));
  canPinMessage(message: BoardMessage): boolean {
    return message.state === 'ready' && message.pinState !== undefined
      && this.hasChannelPermission(message.channelID, 8);
  }
  readonly canManagePins = computed(() => this.hasChannelPermission(this.selectedChannel()?.channelID, 8));
  canReactToMessage(message: BoardMessage): boolean {
    return message.state === 'ready'
      && this.hasChannelPermission(message.channelID, 4);
  }
  canReplyToMessage(message: BoardMessage): boolean {
    return message.state === 'ready' && this.v05Capabilities().includes('create_post')
      && this.hasChannelPermission(message.channelID, 2);
  }
  canEditMessage(message: BoardMessage): boolean {
    return message.state === 'ready' && !message.isForwarded && !message.forwardSource && message.isOwnMessage === true
      && this.hasChannelPermission(message.channelID, 2);
  }
  canDeleteMessage(message: BoardMessage): boolean {
    return message.state === 'ready' && !message.ephemeral && !message.localCommandState
      && this.hasChannelPermission(message.channelID, message.isOwnMessage === true ? 1 : 256);
  }
  canRenderLinks(channelID: string): boolean {
    return this.hasChannelPermission(channelID, 512);
  }
  canShareMedia(channelID: string): boolean {
    return this.hasChannelPermission(channelID, 128);
  }
  private readonly centralPins = timedMessages<readonly BoardMessage[]>();
  readonly pinnedMessages = this.centralPins.asReadonly();
  readonly pinsLoading = signal(false);
  readonly pinsError = signal(false);
  readonly pinsPendingHistory = signal(false);
  private pinsContext: {scope:string;session:string;after:string;more:boolean;controller:AbortController}|null = null;
  openPins(scope:string):()=>void {
    this.closePins();
    const context={scope,session:this.boardSession(),after:'',more:true,controller:new AbortController()};
    this.pinsContext=context;void this.loadMorePins();
    return ()=>{if(this.pinsContext===context)this.closePins();};
  }
  private closePins():void {
    this.pinsContext?.controller.abort();this.pinsContext=null;this.centralPins.set([]);
    this.pinsLoading.set(false);this.pinsError.set(false);this.pinsPendingHistory.set(false);
  }
  async loadMorePins():Promise<void> {
    const context=this.pinsContext;
    if(!context||!context.more||this.pinsLoading())return;
    const current=()=>context===this.pinsContext&&!context.controller.signal.aborted
      &&context.session===this.boardSession()&&this.ui.unlocked();
    this.pinsLoading.set(true);this.pinsError.set(false);
    try {
      const page=await centralHost().message.pins({scopeId:context.scope,after:context.after},{signal:context.controller.signal});
      if(!current())return;
      if(page.next&&page.next===context.after)throw Error('Pin continuation did not advance');
      const rows=await this.channelMessages(context.scope,page.items.flatMap(item=>item.message?[item.message]:[]),context.controller.signal);
      if(!current())return;
      this.centralPins.update(previous=>[...previous.filter(row=>!rows.some(next=>next.messageID===row.messageID)),...rows]);
      if(page.items.some(item=>item.historyPending))this.pinsPendingHistory.set(true);
      context.after=page.next??'';context.more=page.next!=null;
    }catch(error){if(current()){this.pinsError.set(true);reportError(error,'message-board.central-pins');}}
    finally{if(current())this.pinsLoading.set(false);}
  }
  readonly channelMembers = this.v05MemberRows.asReadonly();

  private readonly localProfileID = computed(() => {
    const selected = this.selectedProfileID();
    if (selected !== null) return selected;
    const identity = this.prototype.profile()?.identity_id;
    return v05ProfileIDFromIdentity(identity) ?? identity ?? null;
  });

  private readonly localRealtimeProfile = computed(() => {
    const identity = this.localProfileID()?.replace(/^profile05_/u, '');
    return this.prototype.communityRealtime().find((profile) => profile.identity_id === identity);
  });

  private readonly localPresence = computed(() => this.ui.view.lock().phase !== 'unlocked'
    ? 'offline' : this.presence.localStatus() ?? this.localRealtimeProfile()?.presence ?? 'online');

  readonly communityPresenceCounts = computed(() => {
    const profiles = this.prototype.communityRealtime();
    const localIdentity = this.localProfileID()?.replace(/^profile05_/u, '');
    const counts: Record<CommunityPresence, number> = {online: 0, away: 0, busy: 0, offline: 0};
    for (const profile of profiles) {
      if (profile.departed) continue;
      const status = profile.identity_id === localIdentity ? this.localPresence() : profile.presence;
      if(status!=='unknown')counts[status] += 1;
    }
    if (localIdentity && !profiles.some(profile => profile.identity_id === localIdentity)) {
      const status=this.localPresence();if(status!=='unknown')counts[status] += 1;
    }
    return (['online', 'away', 'busy', 'offline'] as const)
      .map(status => ({status, count: counts[status]}))
      .filter(summary => summary.count > 0);
  });

  private readonly injector = inject(Injector);
  private readonly unnamedMembers = computed(() => {
    if (!this.hasCommunityPermission(16) && !this.hasCommunityPermission(17)) return undefined;
    const scope = this.prototype.activeCommunity()?.community_id;
    const ids = this.prototype.communityRealtime()
      .filter(row => !row.departed && !row.display_name && (!row.username || row.username === row.identity_id))
      .map(row => row.identity_id).sort();
    return scope && ids.length ? {scope, ids} : undefined;
  }, {equal: (a, b) => a === b || (!!a && !!b && a.scope === b.scope &&
    a.ids.length === b.ids.length && a.ids.every((id, index) => id === b.ids[index]))});
  private readonly approvedNames = resource({
    params: this.unnamedMembers,
    loader: ({params, abortSignal}) => this.injector.get(CommunityAdminClient)
      .approvedUsernames(params.scope, new Set(params.ids), () => !abortSignal.aborted),
  });

  readonly communityUsers = computed<readonly BoardUser[]>(() => {
    const names = this.approvedNames.hasValue() ? this.approvedNames.value() : undefined;
    const users: BoardUser[] = this.prototype.communityRealtime()
      .filter(profile => !profile.departed)
      .map(profile => {
        const username = profile.username && profile.username !== profile.identity_id
          ? profile.username : names?.get(profile.identity_id) ?? '';
        return {userID: profile.identity_id, username, displayName: profile.display_name || username, status: profile.presence};
      });
    const local = this.currentUser();
    if (local && !users.some(user => user.userID === local.userID)) users.push(local);
    const order = {online: 0, away: 1, busy: 2, offline: 3, unknown:4};
    return [...withLocalPresence(users, this.localProfileID(), this.localPresence())]
      .sort((a, b) => order[a.status] - order[b.status] || a.displayName.localeCompare(b.displayName));
  });

  readonly users = computed<readonly BoardUser[]>(() => {
    let users = this.v05Enabled() ? v05Users(this.v05MemberRows(), this.v05PostRows()) : [];
    const realtime = new Map<string, ReturnType<typeof this.prototype.communityRealtime>[number]>(
      this.prototype.communityRealtime().map((profile) => [
        profile.identity_id,
        profile,
      ] as const),
    );
    users = users.filter((user) => !realtime.get(String(user.userID))?.departed).map((user) => {
      const profile = realtime.get(String(user.userID));
      return profile === undefined ? user : {
        ...user,
        username: profile.username,
        displayName: profile.username,
        status: profile.presence,
      };
    });
    return withLocalPresence(users, this.localProfileID(), this.localPresence());
  });

  readonly channelViewers = signal<ReadonlyMap<string, readonly string[]>>(new Map());

  private watchChannelViewers(): void {
    const subscriptions=new Map<string,AbortController>();
    const clear=()=>{
      for(const controller of subscriptions.values())controller.abort();
      subscriptions.clear();
      this.channelViewers.set(new Map());
    };
    inject(DestroyRef).onDestroy(clear);
    let previousSession='';
    effect(()=>{
      const session=this.channelScope();
      const own=this.prototype.profile()?.identity_id;
      const channels=new Set(this.communityChannels().filter(row=>row.anonymousEnabled===false && this.canOpenChannel(row)).map(row=>row.channelID));
      if(previousSession!==session){clear();previousSession=session;}
      for(const [id,controller] of subscriptions){
        if(channels.has(id))continue;
        controller.abort();
        subscriptions.delete(id);
        this.channelViewers.update(rows=>{const next=new Map(rows);next.delete(id);return next;});
      }
      for(const id of channels){
        if(subscriptions.has(id))continue;
        const controller=new AbortController();
        subscriptions.set(id,controller);
        void watchCentralSignals(id,'viewing',controller.signal,users=>{
          if(controller.signal.aborted)return;
          const viewers=[...users.keys()].filter(identity=>identity!==own).sort();
          this.channelViewers.update(rows=>{
            if(!viewers.length&&!rows.has(id))return rows;
            const next=new Map(rows);
            if(viewers.length)next.set(id,viewers);else next.delete(id);
            return next;
          });
        },this.readHost().signals).catch(error=>{if(!controller.signal.aborted)reportError(error,'message-board.channel-viewers');});
      }
    });
  }

  private readonly centralTyping=signal<ReadonlySet<string>>(new Set());
  readonly typingUsers = computed(() => {
    const selected = this.selectedChannelID()?.replace(/^channel05_/u, '') ?? null;
    const local = this.localProfileID()?.replace(/^profile05_/u, '') ?? null;
    if (selected === null) return Object.freeze([]);
    return Object.freeze(this.prototype.communityRealtime()
      .filter((profile) => !profile.departed && profile.identity_id !== local && this.centralTyping().has(profile.identity_id)));
  });

  readonly currentUser = computed<BoardUser | null>(() => {
    const profileID = this.localProfileID();
    if (profileID === null) return null;
    const user = this.users().find((user) => user.userID === profileID) ??
      fallbackBoardUser(profileID, this.localPresence());
    const realtime = this.localRealtimeProfile();
    const username = realtime?.profile_revision ? realtime.username : this.accountUsername();
    return username === null ? user : {
      ...user, username, displayName: username,
    };
  });

  readonly boardChannels = computed<readonly BoardChannel[]>(() => {
    if(!this.ui.unlocked())return [];
    const conversation=this.conversationChannel();
    return [...(this.channelCatalogScope()===this.channelScope()?this.centralChannels():[]),...(conversation?[conversation]:[])];
  });

  readonly communityChannels = computed(() => this.boardChannels().filter(channel => !channel.internal));

  private readonly firstOpenCommunityChannel = computed(() => {
    for (const section of communityChannelSections(this.communityChannels(), this.channelGroups())) {
      const first = section.channels.find(channel => this.canOpenChannel(channel));
      if (first) return first;
    }
    return null;
  });

  readonly channelGroups = computed<readonly BoardChannelGroup[]>(() =>
    (this.channelCatalogScope() === this.channelScope() ? this.v05ChannelGroupRows() : [])
      .map((row) => ({
        channelGroupID: row.channel_group_id,
        name: row.name,
        description: row.description || null,
        position: Number(row.position),
        revision: row.revision,
      }))
      .sort((left, right) => left.position - right.position),
  );

  readonly selectedChannel = computed<BoardChannel | null>(() => {
    const channel = this.candidateChannel();
    return channel?.nsfw && !this.nsfwAdmitted(channel) ? null : channel;
  });

  readonly messages = computed<readonly BoardMessage[]>(() => {
    const channel = this.selectedChannel();
    if (!channel || !this.ui.unlocked()) return [];
    const committed = this.centralMessages().filter(row => row.channelID === channel.channelID);
    const ids = new Set(committed.map(row => row.messageID));
    return [...committed, ...this.localSends().filter(row => row.session === this.boardSession()
      && row.message.channelID === channel.channelID && !ids.has(row.message.messageID)).map(row => row.message)];
  });

  readonly connected = this.prototype.isAuthenticated;
  readonly busy = this.ui.busy;
  readonly canSendMessages = computed(() => {
    const channel=this.selectedChannel();
    return this.ui.unlocked()&&this.channelLoadState()==='ready'&&channel!==null&&((channel.permissions??0)&3)===3;
  });

  canOpenChannel(channel: BoardChannel): boolean {
    return ((channel.permissions ?? 0) & 1) === 1;
  }

  selectChannel(channel: BoardChannel): boolean {
    channel = this.boardChannels().find(row => row.channelID === channel.channelID) ?? channel;
    if (!this.canOpenChannel(channel)) return false;
    this.dismissedNsfwID.set(null);
    if (channel.nsfw && !this.nsfwAdmitted(channel)) {
      this.pendingNsfwID.set(channel.channelID);
      return false;
    }
    this.pendingNsfwID.set(null);
    if (this.nsfwAdmission()?.id !== channel.channelID || !channel.nsfw) this.nsfwAdmission.set(null);
    if (this.selectedChannelID() === channel.channelID) return true;
    this.cancelPreload();
    const visits=this.channelVisits.get(channel.channelID)??0;
    this.channelVisits.delete(channel.channelID);this.channelVisits.set(channel.channelID,visits+1);
    while(this.channelVisits.size>100)this.channelVisits.delete(this.channelVisits.keys().next().value!);
    const previous = this.selectedChannel();
    const cached = this.messagePages.get(channel.channelID);
    this.messagePages.delete(channel.channelID);
    this.retainMessagePage();
    if (channel.internal && previous && !previous.internal) {
      this.previousCommunityChannel = {id: previous.channelID, session: this.boardSession()};
    }
    this.messageRefreshGeneration++;
    this.loadedMessagesChannelID = null;
    this.messagePageCount = 1;
    this.hasOlderMessages.set(false);
    this.olderMessagesLoading.set(false);
    this.olderMessagesError.set(null);
    this.stopCentralMessages();this.centralMessages.set([]);this.centralPinEvents.set([]);this.centralAnonymous=[];this.centralThrough='0';
    this.messageLoadStateValue.set('loading');
    this.selectedChannelID.set(channel.channelID);
    this.messagesNeedRefresh = true;
    const warm = this.ui.view.lock().phase === 'unlocked' && cached?.session === this.boardSession() ? cached : null;
    this.v05PostRows.set(warm?.posts ?? []);
    this.v05MemberRows.set(warm?.members ?? []);
    this.v05PinRows.set(warm?.pins ?? []);
    this.v05ReactionRows.set(warm?.reactions ?? []);
    this.commandAttributions.set(warm?.attributions ?? new Map());
    this.botEmbeds.set(warm?.embeds ?? new Map());
    this.messageMetadataReady = warm?.metadataReady ?? false;
    if (warm) {
      this.centralMessages.set(warm.messages);this.centralPinEvents.set(warm.pinEvents);
      this.centralAnonymous=warm.anonymous;this.centralThrough=warm.through;
      this.centralHistory={scope:channel.channelID,session:accountTransition,before:warm.before};
      this.anonymous.select(channel.channelID);
      this.anonymous.acceptMessages(channel.channelID,warm.anonymous);
      this.loadedMessagesChannelID = channel.channelID;
      this.loadedMessagesSession = warm.session;
      this.messagePageCount = warm.pageCount;
      this.hasOlderMessages.set(warm.hasOlder);
      this.messagesNeedRefresh = warm.dirty;
      this.messageLoadStateValue.set('ready');
    }
    return true;
  }

  private retainMessagePage(): void {
    const channel = this.selectedChannel();
    if (!channel || channel.internal || this.ui.view.lock().phase !== 'unlocked'
      || this.loadedMessagesSession !== this.boardSession() || this.loadedMessagesChannelID !== channel.channelID
      || this.messageLoadStateValue() !== 'ready') return;
    this.messagePages.delete(channel.channelID);
    this.messagePages.set(channel.channelID, this.captureMessagePage(this.loadedMessagesSession));
    this.trimMessagePages();
  }

  private trimMessagePages(): void {
    const retained = () => new Set([...this.messagePages.values(),
      ...[...this.communityViews.values()].flatMap(view => [view.page, ...view.pages.values()])]);
    const bytes = () => [...retained()].reduce((total, page) => total + page.bytes, 0)
      + [...this.communityViews.values()].reduce((total, view) => total + view.bytes, 0);
    while (bytes() > COMMUNITY_CACHE_BYTES) {
      // Inactive communities own page references too. Drop the oldest snapshot
      // first, then the current community's least recently visited channels.
      if (this.communityViews.size) this.communityViews.delete(this.communityViews.keys().next().value!);
      else if (this.messagePages.size) this.messagePages.delete(this.messagePages.keys().next().value!);
      else break;
    }
  }

  private cancelPreload(): void {
    clearTimeout(this.preloadTimer);this.preloadTimer=undefined;
    this.preloadRead?.abort();this.preloadRead=undefined;
  }

  private schedulePreload(): void {
    this.cancelPreload();
    const session=this.boardSession(),account=accountTransition;
    // Personal navigation is available without querying privileged analytics.
    // Only warm one page of two frequently revisited, currently visible channels.
    const candidates=this.boardChannels().filter(row=>!row.internal&&!row.nsfw&&this.canOpenChannel(row)
      &&row.channelID!==this.selectedChannel()?.channelID&&!this.messagePages.has(row.channelID)
      &&(this.channelVisits.get(row.channelID)??0)>=2)
      .sort((a,b)=>(this.channelVisits.get(b.channelID)??0)-(this.channelVisits.get(a.channelID)??0)).slice(0,2);
    if(!candidates.length)return;
    this.preloadTimer=setTimeout(()=>{
      const read=new AbortController();this.preloadRead=read;
      const current=()=>!read.signal.aborted&&account===accountTransition&&session===this.boardSession()
        &&this.ui.unlocked()&&!this.ui.changingCommunity?.()&&this.ui.view.lock().phase==='unlocked';
      void (async()=>{
        for(const channel of candidates){
          if(!current())return;
          try{
            const client=this.readHost();
            await client.message.sync(channel.channelID,{signal:read.signal,catchUp:true});
            if(!current())return;
            const page=await client.message.history({scopeId:channel.channelID,before:null},{signal:read.signal});
            if(!current())return;
            const messages=await this.channelMessages(channel.channelID,page.messages,read.signal);
            if(!current()||!this.boardChannels().some(row=>row.channelID===channel.channelID&&this.canOpenChannel(row)))continue;
            const anonymous=page.messages.filter(row=>row.anonymous);
            if (!messages.some(row=>row.expiresAtMs)) this.messagePages.set(channel.channelID,{session,messages,anonymous,pinEvents:page.pinEvents??[],through:page.localThrough,before:page.nextBefore??null,
              bytes:retainedBytes([messages,anonymous,page.pinEvents])+512,posts:[],members:[],pins:[],reactions:[],attributions:new Map(),embeds:new Map(),
              hasOlder:page.nextBefore!=null,dirty:false,metadataReady:false,pageCount:1});
            this.trimMessagePages();
          }catch{if(!current())return;/* Optional warming must not disrupt navigation. */}
        }
      })().finally(()=>{if(this.preloadRead===read)this.preloadRead=undefined;});
    },750);
  }

  private captureMessagePage(session: string): CachedMessagePage {
    const posts = this.v05PostRows();
    const ids = new Set(posts.map(post => post.post_id));
    const page: CachedMessagePage = {
      messages:this.centralMessages().filter(row=>!row.expiresAtMs),pinEvents:this.centralPinEvents(),anonymous:this.centralAnonymous,through:this.centralThrough,before:this.centralHistory?.before??null,
      bytes:0,
      session, posts, members: this.v05MemberRows(),
      pins: this.v05PinRows().filter(row => ids.has(row.post_id)),
      reactions: this.v05ReactionRows().filter(row => ids.has(row.post_id)),
      attributions: new Map([...this.commandAttributions()].filter(([id]) => ids.has(id as PostIdV05))),
      embeds: new Map([...this.botEmbeds()].filter(([id]) => ids.has(id as PostIdV05))),
      hasOlder: this.hasOlderMessages() || this.v05PostRows().length > posts.length,
      dirty: this.messagesNeedRefresh || this.centralMessages().some(row=>!!row.expiresAtMs), metadataReady: this.messageMetadataReady, pageCount: this.messagePageCount,
    };
    page.bytes = retainedBytes(page);
    return page;
  }

  /** Navigation can use the live session's retained page; explicit refreshes still read. */
  async ensureMessages(refresh=false): Promise<void> {
    const session=this.boardSession(),channel=this.selectedChannel()?.channelID,pending=this.openingMessages;
    if(pending && pending.session===session && pending.channel===channel
        && pending.generation===this.messageRefreshGeneration && this.centralRead && !this.centralRead.signal.aborted)return pending.done;
    const reusePage = !this.messagesNeedRefresh && this.loadedMessagesSession === this.boardSession()
      && this.loadedMessagesChannelID === this.selectedChannel()?.channelID
      && this.messageLoadStateValue() === 'ready' && this.ui.view.lock().phase === 'unlocked';
    if (!refresh && reusePage && this.centralWatchScope===JSON.stringify([accountTransition,session,channel])) return;
    if (!refresh && reusePage && channel) {
      this.watchCentralMessages(channel,this.centralThrough);
      this.schedulePreload();
      return;
    }
    // Navigation renders authorized host-local history immediately. The live
    // iterator resumes at its cursor and performs remote catch-up itself.
    // An explicit refresh still waits for the requested server synchronization.
    const done=refresh ? this.refreshMessages(false, false, true, reusePage) : this.loadChannelHistory(false);
    const opening={session,channel,generation:this.messageRefreshGeneration,done};
    this.openingMessages=opening;
    try{await done;}finally{if(this.openingMessages===opening)this.openingMessages=undefined;}
  }

  userByID(userID: string): BoardUser | null {
    // Calls carry unversioned identity IDs; board presentation uses v0.5 IDs.
    const profileID = /^profile_[0-9a-f]{64}$/u.test(userID)
      ? `profile05_${userID.slice(8)}`
      : userID;
    if (profileID === this.localProfileID()) return this.currentUser();
    // A post/member ID alone is not a resolved profile. Do not expose the
    // synthetic ID label or an invented offline status while metadata loads.
    const identity = profileID.replace(/^profile05_/u, '');
    if (identity.startsWith('pid_')) return this.communityUsers().find(user => user.userID === identity) ?? null;
    if (!this.prototype.communityRealtime().some(profile => profile.identity_id === identity && !profile.departed)) return null;
    return this.users().find((user) => user.userID === profileID) ?? null;
  }

  unreadCountForChannel(channelID: string): number {
    return this.unreadScope() === this.channelScope() ? this.unreadCounts().get(channelID) ?? 0 : 0;
  }

  isChannelRead(channelID: string): boolean {
    // An unavailable count is not evidence that the channel has been read.
    return this.unreadScope() === this.channelScope() && this.unreadCounts().get(channelID) === 0;
  }

  private async refreshUnreadCounts(channelIDs: readonly string[]): Promise<void> {
    const scope=this.channelScope(),session=this.boardSession(),generation=this.unreadRefreshGeneration;
    const current=()=>generation===this.unreadRefreshGeneration&&scope===this.channelScope()&&session===this.boardSession()&&this.ui.unlocked();
    const markers=new Map(this.pendingReadMarkers),request=Symbol();
    for(const id of channelIDs)this.unreadRequests.set(id,request);
    for(const id of channelIDs){
      if(channelIDs.length>1)await yieldBulkRead();
      if(!current())return;
      try {
        const host=this.readHost();
        const active=()=>current() && this.unreadRequests.get(id)===request && markers.get(id)===this.pendingReadMarkers.get(id);
        if(!active())continue;
        let state=await host.readState.get({scopeId:id});
        if(state.unreadState==='pending' && active()){
          // The host can count visible messages only after its local index reaches the channel head.
          let cursor=state.localThrough;
          try {
            while(active()){
              const page=await host.message.sync(id,{catchUp:true});
              if(!('hasMore' in page) || !page.hasMore)break;
              if(page.cursor===cursor)throw Error('Channel unread sync did not advance.');
              cursor=page.cursor;
            }
          } catch(error) {
            if(!(error instanceof CentralHostError) || (error.status!==403 && error.code!=='history_unavailable'))throw error;
            await this.receiveChannelHistory(id,undefined,active);
          }
          if(!active())continue;
          state=await host.readState.get({scopeId:id});
        }
        if(!current())return;
        if(this.unreadRequests.get(id)!==request||markers.get(id)!==this.pendingReadMarkers.get(id))continue;
        this.unreadScope.set(scope);
        this.unreadCounts.update(counts=>{
          const next=new Map(counts);
          if(state.unreadState==='available'&&state.unreadCount!=null)next.set(id,state.unreadCount);else next.delete(id);
          return next;
        });
      }catch(error){
        if(!current())return;
        if(this.unreadRequests.get(id)===request)this.unreadCounts.update(counts=>{const next=new Map(counts);next.delete(id);return next;});
        reportError(error,'message-board.central-unread');
      }
    }
  }

  private channelCatalogLoad: Promise<void> | null = null;
  private initializedBoardSession: string | null = null;

  // Refreshing counts and artwork replaces the card without changing the
  // session. Keep mounted icon reads alive when only that metadata changes.
  private readonly boardCommunityID = computed(() => this.prototype.activeCommunity()?.community_id ?? '');
  private boardSession(): string {
    return `${accountTransition}:${this.channelScope()}:${this.boardCommunityID()}`;
  }

  private clearCommunityCaches(): void {
    this.loginIcons.clear();
    this.cancelPreload();this.channelVisits.clear();this.centralAnonymous=[];this.centralThrough='0';
    this.conversationView.set(null);
    this.clearCentralReactions();
    this.closePins();
    this.pendingMessageEdits.clear();this.pendingMessageDeletes.clear();this.pendingMessagePins.clear();
    this.pendingChannelOrder=null;this.pendingGroupChanges.clear();this.pendingGroupCreation=null;this.groupCatalogRevision=null;this.v05ChannelGroupRows.set([]);
    this.stopCentralMessages();this.centralChannels.set([]);this.centralMessages.set([]);this.centralPinEvents.set([]);
    this.boardRefreshGeneration++;
    this.communityViews.clear();
    this.channelIconCache.clear();
    this.messagePages.clear();
    this.readingPositions.clear();
    this.clearImageCache();
    this.attachmentMediaTypes.set(new Map());
    this.loadedMessagesSession = null;
    this.activeBoardSession = null;
    this.initializedBoardSession = null;
    this.cacheAccount = accountTransition;
  }

  private retainCommunityView(): void {
    const session = this.activeBoardSession;
    const channelID = this.loadedMessagesChannelID;
    const scope = this.channelCatalogScope();
    if (!session || !scope || !channelID || this.cacheAccount !== accountTransition || !this.ui.unlocked()
      || this.loadedMessagesSession !== session || this.channelLoadStateValue() !== 'ready'
      || this.messageLoadStateValue() !== 'ready' || this.v05ChannelRows().find(row => row.channel_id === channelID)?.internal) return;
    this.communityViews.delete(session);
    const view: CachedCommunityView = {
      bytes: 0,
      community: this.cachedCatalogCommunity,
      catalogDirty: this.catalogDirty, centralChannels: this.centralChannels(),
      scope, channels: this.v05ChannelRows(), groups: this.v05ChannelGroupRows(), settings: this.channelSettings(),
      icons: new Map(this.initialIconPresentations), capabilities: this.v05Capabilities(), profileID: this.selectedProfileID(),
      creationAccess: this.creationAccess(), communityAccess: this.communityAccess(), unread: this.unreadCounts(),
      channelID, page: this.captureMessagePage(session), pages: new Map(this.messagePages),
    };
    // Pages have their own accounting and can be shared by several snapshots.
    const {page, pages, ...metadata} = view;
    view.bytes = retainedBytes(metadata) + 64 + pages.size * 96;
    this.communityViews.set(session, view);
    this.trimMessagePages();
  }

  private restoreCommunityView(session: string): boolean {
    const cached = this.communityViews.get(session);
    this.communityViews.delete(session);
    if (!cached || !this.ui.unlocked() || this.cacheAccount !== accountTransition) return false;
    this.centralChannels.set(cached.centralChannels);
    this.cachedCatalogCommunity = cached.community;
    this.catalogDirty = cached.catalogDirty;
    this.v05ChannelRows.set(cached.channels);
    this.v05ChannelGroupRows.set(cached.groups);
    this.channelSettings.set(cached.settings);
    this.initialIconPresentations.clear();
    for (const [id, presentation] of cached.icons) this.initialIconPresentations.set(id, presentation);
    this.channelCatalogScope.set(cached.scope);
    this.v05Capabilities.set(cached.capabilities);
    this.selectedProfileID.set(cached.profileID);
    this.creationAccess.set(cached.creationAccess);
    this.communityAccess.set(cached.communityAccess);
    this.unreadCounts.set(cached.unread);
    this.unreadScope.set(cached.scope);
    this.v05Enabled.set(true);
    this.selectedChannelID.set(cached.channelID);
    this.centralMessages.set(cached.page.messages);this.centralPinEvents.set(cached.page.pinEvents);
    this.centralAnonymous = cached.page.anonymous;
    this.centralThrough = cached.page.through;
    this.centralHistory = {scope: cached.channelID, session: accountTransition, before: cached.page.before};
    this.anonymous.select(cached.channelID);
    this.anonymous.acceptMessages(cached.channelID, cached.page.anonymous);
    this.v05PostRows.set(cached.page.posts);
    this.v05MemberRows.set(cached.page.members);
    this.v05PinRows.set(cached.page.pins);
    this.v05ReactionRows.set(cached.page.reactions);
    this.commandAttributions.set(cached.page.attributions);
    this.botEmbeds.set(cached.page.embeds);
    this.loadedMessagesChannelID = cached.channelID;
    this.loadedMessagesSession = session;
    this.messagePageCount = cached.page.pageCount;
    this.hasOlderMessages.set(cached.page.hasOlder);
    this.messagesNeedRefresh = cached.page.dirty;
    this.messageMetadataReady = cached.page.metadataReady;
    this.messagePages.clear();
    for (const [id, page] of cached.pages) this.messagePages.set(id, page);
    this.channelLoadStateValue.set('ready');
    this.messageLoadStateValue.set('ready');
    return true;
  }

  /** Resolve forwarded sources from a DM without opening or marking a board read. */
  async ensureChannelCatalog(): Promise<void> {
    this.boardProjectionObserved = true;
    if (this.channelLoadStateValue() === 'ready') return;
    if (this.channelCatalogLoad) return this.channelCatalogLoad;
    this.channelCatalogLoad = (async () => {
      await Promise.all([this.ui.initialize(), this.prototype.initialize()]);
      if (this.v05Enabled() || await this.initializeBoardSession()) {
        await this.refreshChannels();
      }
    })();
    try { await this.channelCatalogLoad; }
    finally { this.channelCatalogLoad = null; }
  }

  releaseMessageView(): void {
    this.boardProjectionObserved=false;
    this.boardRefreshGeneration++;
    this.channelRefreshGeneration++;
    this.messageRefreshGeneration++;
    this.stopCentralMessages();
  }

  // A renderer reload mounts the board directly, without the login component.
  // Use the same first-page and unread snapshot path on that first mount.
  async initialize(forLogin = this.activeBoardSession === null, routeReady?: Promise<void>): Promise<void> {
    this.boardProjectionObserved = true;
    // Clear an internal discussion synchronously, before startup hydration can
    // suspend this method and allow the ordinary boards route to render it.
    if (this.selectedChannel()?.internal) {
      const channels = this.communityChannels().filter(channel => this.canOpenChannel(channel));
      const previous = this.previousCommunityChannel;
      const channel = (previous?.session === this.boardSession() ? channels.find(channel => channel.channelID === previous.id) : null) ?? this.firstOpenCommunityChannel();
      ++this.messageRefreshGeneration;
      this.loadedMessagesChannelID = null;
      this.messagePageCount = 1;
      this.hasOlderMessages.set(false);
      this.olderMessagesLoading.set(false);
      this.olderMessagesError.set(null);
      this.messageLoadStateValue.set('loading');
      this.v05PostRows.set(Object.freeze([]));
      this.selectedChannelID.set(channel?.channelID ?? null);
      this.previousCommunityChannel = null;
    }
    // On a renderer reload the routed page can mount before the account's
    // community catalog arrives. Capture its cache key only after hydration.
    if (this.activeBoardSession === null || this.cacheAccount !== accountTransition) {
      // resumeSession already applied the verified account session on reload.
      await Promise.all([this.ui.unlocked() ? undefined : this.ui.initialize(), this.prototype.initialize()]);
    }
    const session = this.boardSession();
    if (this.cacheAccount !== accountTransition || !this.ui.unlocked() || this.ui.view.lock().phase !== 'unlocked') this.clearCommunityCaches();
    if (this.activeBoardSession !== session) {
      this.retainCommunityView();
      this.activeBoardSession = session;
      if (this.v05SubscriptionScope !== this.channelScope()) this.stopV05Events();
      this.channelRefreshGeneration++;
      this.messageRefreshGeneration++;
      this.unreadRefreshGeneration++;
      this.unreadRequests.clear();
      this.pendingReadMarkers.clear();this.pendingReadWrites.clear();this.readWritesActive.clear();
      this.nsfwAdmission.set(null);
      this.pendingNsfwID.set(null);
      this.dismissedNsfwID.set(null);
      const warm = this.restoreCommunityView(session);
      if (warm) {
        void this.refreshBoardSession(session).catch(error => reportError(error, 'community-cache:refresh'));
        return;
      }
      // Pending sends already carry their account/community session. Keep them
      // when replacing only the visible community projection.
      const sends = this.localSends();
      const retries = new Map(this.retryableSends);
      this.clearV05ProjectionForResync();
      this.localSends.set(sends);
      for (const [id, retry] of retries) this.retryableSends.set(id, retry);
    }
    // Route destruction does not stop the shared live subscription. Reuse its
    // authorized projection when returning from management in the same session.
    if (this.initializedBoardSession === session && this.ui.view.lock().phase === 'unlocked'
      && this.v05Enabled() && this.centralWatchScope !== null && this.v05SubscriptionScope === this.channelScope()
      && this.channelLoadStateValue() === 'ready' && this.messageLoadStateValue() === 'ready'
      && this.loadedMessagesChannelID === this.selectedChannel()?.channelID && !this.selectedChannel()?.internal) {
      return;
    }
    this.nsfwAdmission.set(null);
    this.pendingNsfwID.set(null);
    this.dismissedNsfwID.set(null);
    if (this.openingCatalogGeneration !== this.channelRefreshGeneration) this.channelRefreshGeneration++;
    await this.refreshBoardSession(session, forLogin, routeReady);
  }

  private async refreshBoardSession(session: string, forLogin = false, routeReady?: Promise<void>): Promise<void> {
    const generation = ++this.boardRefreshGeneration;
    const current = () => generation === this.boardRefreshGeneration && session === this.boardSession()
      && this.activeBoardSession === session && this.ui.unlocked() && this.ui.view.lock().phase === 'unlocked';
    if (!current()) return;
    this.unreadRefreshGeneration++;
    this.unreadRequests.clear();
    if (this.unreadScope() !== this.channelScope()) this.unreadCounts.set(new Map());
    this.unreadScope.set(this.channelScope());
    this.pendingReadMarkers.clear();this.pendingReadWrites.clear();this.readWritesActive.clear();
    const key = forLogin ? channelPreferenceKey(this.prototype) : null;
    const preferred = key ? window.pulchraDesktop?.channelSelection?.read(key) : null;
    const loadChannels = () => {
      if (this.openingCatalogGeneration === this.channelRefreshGeneration && this.channelCatalogScope() === this.channelScope()) return;
      if (!forLogin) return this.refreshChannels();
      // Start history as soon as the preferred channel is authorized, or
      // use the normal default once the catalog rules out a saved channel.
      let ready!: () => void;
      const firstPage = new Promise<void>(resolve => { ready = resolve; });
      return Promise.race([this.refreshChannels(false, ready, preferred, routeReady), firstPage]);
    };
    // The community coordinator owns the live member and presence projection.
    const [, enabled] = await Promise.all([
      this.warningPreferences.load(),
      this.initializeBoardSession(),
      this.catalogDirty || this.channelCatalogScope() !== this.channelScope() || this.channelLoadStateValue() !== 'ready'
        ? loadChannels() : Promise.resolve(),
    ]);
    if (!current()) return;
    const remembered = preferred && this.communityChannels().find(row => row.channelID === preferred);
    if (remembered) this.selectChannel(remembered);
    // A missing login count means the local index may trail the channel.
    // Catch up in batches before reading history instead of replaying the
    // backlog through the live iterator two messages at a time.
    const selected = this.selectedChannel();
    // The message tab needs the verified posting mode before mounting the
    // editor. Start that check with history, before the tab is constructed.
    if (routeReady && selected?.kind === 'board') this.anonymous.select(selected.channelID);
    if (routeReady && selected && !this.unreadCounts().has(selected.channelID)) {
      // Routed consumers join openingMessages while the sidebar renders.
      void this.ensureMessages(true).catch(error => reportError(error, 'message-board.login-history'));
    } else await this.ensureMessages();
    if (enabled && session === this.boardSession()) this.initializedBoardSession = session;
  }

  // The host authorizes the saved selection before returning it. Start the
  // directory alongside the membership details, but only publish it through
  // refreshChannels after unlock and the normal account and scope checks.
  private loginCatalog?: ReturnType<MessageBoardService['startLoginCatalog']>;

  private startLoginCatalog(community: string) {
    const client = this.readHost();
    const account = accountTransition;
    const channels = client.channel.list({parentScopeId:community, after:0, unread:true});
    // Follow just one verified continuation while the community opens. Never
    // guess a cursor or scan the rest of a large directory speculatively.
    const continuation = channels.then(first => {
      if (!first.hasMore || first.next <= 0 || account !== accountTransition) return null;
      return client.channel.list({parentScopeId:community, after:first.next, unread:true});
    });
    return {
      community, account, channels, continuation,
      groups: this.readChannelGroups(community),
      access: client.channel.capabilities(community),
    };
  }

  prepareLoginCatalog(community: string, ready: Promise<void>): void {
    const catalog = this.loginCatalog = this.startLoginCatalog(community);
    // An interrupted login may never consume these promises.
    void Promise.allSettled([catalog.continuation, catalog.groups, catalog.access]);
    void ready.then(() => { if (this.loginCatalog === catalog) this.loginCatalog = undefined; });
  }

  private async readChannelGroups(community: string, signal?: AbortSignal) {
    const groups: ChannelGroupRowV05[] = [];
    let after = '', revision = '';
    const prior: {after:string;next:string;items:string;revision:string}[] = [];
    const contents = (items: {id:string;name:string;description:string;position:number}[]) =>
      JSON.stringify(items.map(({id,name,description,position})=>[id,name,description,position]));
    for (let page = 0; page < 8; page++) {
      const result = await centralHost().groups.read(community, after, {signal});
      revision = result.communityRevision;
      for (const group of result.items) groups.push({
        channel_group_id: group.id as ChannelGroupIdV05, community_id: community as ChannelGroupRowV05['community_id'],
        name: group.name, description: group.description, position: String(group.position) as DecimalU64V05,
        revision: revision as DecimalU64V05,
      });
      if (result.next == null) {
        // Check only earlier pages that could have changed during the scan.
        for (const saved of prior) {
          if (saved.revision === revision) continue;
          const current = await centralHost().groups.read(community, saved.after, {signal});
          if (current.next !== saved.next || contents(current.items) !== saved.items) throw new CentralHostError('catalog_changed');
        }
        return {groups, revision: Number(revision)};
      }
      if (result.next <= after) break;
      prior.push({after,next:result.next,items:contents(result.items),revision});
      after = result.next;
    }
    throw new Error('Channel group catalog exceeded its bounded continuation.');
  }

  private applyChannelGroups(scope: string, page: {groups: ChannelGroupRowV05[]; revision: number}) {
    if (this.groupCatalogRevision?.scope === scope && this.groupCatalogRevision.revision > page.revision) return;
    this.v05ChannelGroupRows.set(page.groups);
    this.groupCatalogRevision = {scope, revision: page.revision};
  }

  private cachedCatalogCommunity = '';
  private catalogDirty = true;

  private async watchChannelCatalog(signal: AbortSignal) {
    let initial = true;
    try {
      for await (const scopes of this.readHost().notification.scopeChanges({signal})) {
        if (signal.aborted) return;
        // The first snapshot hint is already covered by an in-flight board load.
        // A second request would invalidate the result we need for sign-in.
        const starting = initial && scopes === null && this.channelLoadStateValue() === 'loading';
        initial = false;
        for (const cached of this.communityViews.values()) {
          if (scopes === null || scopes.includes(cached.community) || cached.centralChannels.some(channel => scopes.includes(channel.channelID))) cached.catalogDirty = true;
        }
        const community = this.prototype.activeCommunity()?.community_id;
        if (!community || starting) continue;
        if (scopes !== null && !scopes.includes(community) && !scopes.some(id => this.pendingChannelScopes.has(id))) {
          const scope = this.channelScope(), session = accountTransition;
          const current = () => !signal.aborted && this.ui.unlocked() && !this.ui.changingCommunity?.()
            && session === accountTransition && this.channelScope() === scope && this.channelCatalogScope() === scope;
          if (current()) {
            const changed = this.centralChannels().filter(row => scopes.includes(row.channelID));
            const unopened = changed.filter(row => row.channelID !== this.selectedChannel()?.channelID && this.canOpenChannel(row));
            if (unopened.length) void this.refreshUnreadCounts(unopened.map(row => row.channelID));
            await this.refreshChannelPostingBadges(changed.filter(row => row.anonymousEnabled !== true), current);
          }
          continue;
        }
        this.catalogDirty = true;
        if (this.ui.changingCommunity?.() || !this.ui.unlocked() ||
            (!this.boardProjectionObserved && this.channelCatalogScope() !== this.channelScope())) continue;
        await this.refreshChannels(true);
      }
    } catch (error) {
      if (!signal.aborted) reportError(error, 'message-board.channel-catalog-watch');
    }
  }

  async refreshChannels(background = false, firstPageReady?: () => void, preferred?: string | null, routeReady?: Promise<void>): Promise<void> {
    const generation = ++this.channelRefreshGeneration;
    const scope = this.channelScope(), session = accountTransition;
    const community = this.prototype.activeCommunity()?.community_id;
    const current = () => generation === this.channelRefreshGeneration && scope === this.channelScope()
      && community === this.prototype.activeCommunity()?.community_id && session === accountTransition && this.ui.unlocked() && !this.ui.changingCommunity?.();
    const hasCatalog = () => this.channelCatalogScope() === scope && this.channelLoadStateValue() === 'ready';
    if (!background && !hasCatalog()) {
      if (!this.channelRecoveryAttempts()) this.channelLoadStateValue.set('loading');
      this.communityAccess.set(null);
    }
    if (!community) {this.v05ChannelGroupRows.set([]);this.groupCatalogRevision=null;this.centralChannels.set([]);this.channelLoadStateValue.set('unavailable');return;}
    try {
      const client = this.readHost();
      let retryMetadata = false, retryGroups = false;
      const loginCounts = new Set<string>();
      const initialRequests = firstPageReady ? new Map(this.unreadRequests) : null;
      const opening = routeReady && this.loginCatalog?.account === session && this.loginCatalog.community === community
        ? this.loginCatalog : undefined;
      if (opening) this.loginCatalog = undefined;
      const readChannelPage = async (after: number, second = false) => {
        const query = {parentScopeId: community, after, ...(firstPageReady ? {unread: true} : {})};
        const prepared = opening && (after === 0 ? opening.channels : second ? opening.continuation : null);
        // Start the visible channel list before the other scope listeners
        // occupy the browser's connections to the host.
        let page = (prepared ? await prepared : null) ?? await client.channel.list(query);
        // Let the existing metadata recovery pass catch up behind the usable
        // login catalog. Never project a pending channel as available.
        if (firstPageReady && (page.hasMore || page.channels.some(row => row.keyStatus === 'available'))) return page;
        // A settings change can put the verified name several pages ahead.
        // Catch up in bounded batches before publishing a partial catalog.
        let pending = page.channels.filter(row => row.keyStatus === 'metadata_pending_sync');
        for (let batch = 0; pending.length && batch < 4; batch++) {
          const more = new Set<string>();
          for (let index = 0; index < pending.length; index += 4) {
            if (!current()) return page;
            await Promise.all(pending.slice(index,index+4).map(async row => {
              try {
                const sync = await client.message.sync(row.scopeId,{catchUp:true});
                if (sync.received > 0 && 'hasMore' in sync && sync.hasMore) more.add(row.scopeId);
              } catch (error) {
                reportError(error,'message-board.channel-metadata-sync');
              }
            }));
          }
          if (!current()) return page;
          page = await client.channel.list(query);
          pending = page.channels.filter(row => row.keyStatus === 'metadata_pending_sync' && more.has(row.scopeId));
        }
        return page;
      };
      const [firstChannels,access,groupPage]=await Promise.all([
        readChannelPage(0),
        (opening?.access ?? client.channel.capabilities(community)).then(access => {
          if (current()) this.communityAccess.set({scope, permissions: BigInt(access.permissions)});
          return access;
        }),
        // Category metadata can lag a role/category commit. It must not erase
        // channels whose independent access and catalog reads still succeed.
        (opening?.groups ?? this.readChannelGroups(community)).then(page => {
          if (background && page && current() && hasCatalog()) this.applyChannelGroups(scope, page);
          return page;
        }).catch(error => {
          if (current()) reportError(error, 'message-board.channel-groups');
          retryGroups = error instanceof CentralHostError &&
            (['unavailable','transport','catalog_changed'].includes(error.code) || error.status === 429 || (error.status ?? 0) >= 500);
          return null;
        }),
      ]);
      if (!current()) return;
      const channels: BoardChannel[] = [];
      const pendingChannels = new Set<string>();
      let after = 0;
      for (let page = 0; page < 2501 && current(); page++) {
        const result = page===0?firstChannels:await readChannelPage(after, page===1);
        if (!current()) return;
        const pageStart = channels.length;
        const counts = initialRequests ? new Map(this.unreadCounts()) : null;
        for (const row of result.channels) {
          if (row.keyStatus !== 'available' || !('name' in row)) {
            pendingChannels.add(row.scopeId);
            if (row.keyStatus === 'metadata_pending_sync') retryMetadata = true;
            continue;
          }
          // The authorized catalog carries the effective permissions for this channel.
          if (counts && row.unreadCount != null && (row.permissions & 1) === 1 &&
              !this.pendingReadMarkers.has(row.scopeId) && initialRequests?.get(row.scopeId) === this.unreadRequests.get(row.scopeId)) {
            counts.set(row.scopeId, row.unreadCount);
            loginCounts.add(row.scopeId);
          }
          channels.push({channelID:row.scopeId,channelGroupID:row.groupId,position:row.position,kind:'board',name:row.name,description:row.description,nsfw:row.nsfw,captureProtection:row.captureProtection,nsfwMessage:row.nsfwMessage,mentionColor:row.mentionColor,slowmodeSeconds:row.slowmodeSeconds,historyDays:row.historyDays,callingEnabled:row.callingEnabled,revision:row.revision,
            permissions:row.permissions,settingsAvailable:true,mediaID:row.iconFileId as AttachmentId ?? undefined,stillMediaID:row.iconStillFileId as AttachmentId ?? undefined});
        }
        if (routeReady) this.prepareLoginIcons(channels.slice(pageStart), current, routeReady);
        // Publish verified counts with their page.
        if (counts && this.unreadScope() === scope) this.unreadCounts.set(counts);
        if (!result.hasMore) break;
        if (result.next <= after || page === 2500) throw new Error('Channel catalog exceeded its bounded continuation.');
        // Publish subsequent pages too so a remembered channel opens as soon
        // as it is authorized, even if more pages are still outstanding.
        if (this.openingCatalogGeneration === generation) {
          this.centralChannels.set([...channels]);
        } else if (firstPageReady && !hasCatalog() && this.selectedChannelID() === null
          && channels.some(row => (!preferred || row.channelID === preferred) && this.canOpenChannel(row))) {
          if (groupPage) this.applyChannelGroups(scope, groupPage);
          this.openingCatalogGeneration = generation;
          this.cachedCatalogCommunity = community;
          this.centralChannels.set([...channels]);
          this.channelCatalogScope.set(scope);
          this.retainValidSelection();
          this.channelLoadStateValue.set('ready');
          firstPageReady();
        }
        after = result.next;
      }
      if (!current()) return;
      this.creationAccess.set({scope,permissions:BigInt(access.permissions)});
      if (groupPage) this.applyChannelGroups(scope, groupPage);
      const previousChannels = new Map(this.centralChannels().map(row => [row.channelID, row]));
      for (const channel of channels) {
        const previous = previousChannels.get(channel.channelID);
        if (previous?.anonymousEnabled || previous?.revision === channel.revision) channel.anonymousEnabled = previous?.anonymousEnabled;
      }
      this.centralChannels.set(channels);
      this.cachedCatalogCommunity = community;
      this.catalogDirty = false;
      const visible=new Set(channels.filter(row=>this.canOpenChannel(row)).map(row=>row.channelID));
      for(const [id,page] of this.messagePages)if(page.session===this.boardSession()&&!visible.has(id))this.messagePages.delete(id);
      this.channelCatalogScope.set(scope);
      this.retainValidSelection();
      this.pendingChannelScopes = pendingChannels;
      const waitingForChannels = pendingChannels.size > 0 && channels.length === 0;
      this.channelLoadStateValue.set(waitingForChannels ? 'unavailable' : 'ready');
      this.channelRecoveryAttempts.update(attempts => {
        if (waitingForChannels || retryGroups || (retryMetadata && pendingChannels.size > 0)) return attempts + 1;
        // A partially usable catalog may precede the remaining key grants.
        // Give it a short recovery window, then rely on scope change notifications.
        return pendingChannels.size > 0 && attempts < 4 ? attempts + 1 : 0;
      });
      // Newly discovered channels need a read state even when the catalog was
      // refreshed in the background (for example, a bot creating channels).
      // Preserve known counts on unrelated category/role changes.
      const unreadChannels = [...visible].filter(id=>!loginCounts.has(id) && (!background || this.unreadScope() !== scope || !this.unreadCounts().has(id)));
      // Counts missing from the signed snapshot still need history sync.
      // Give those reads priority over posting badges and viewer subscriptions.
      const loadBadges = () => {
        if (!current()) return;
        const ids = routeReady ? unreadChannels.filter(id => id !== this.loadedMessagesChannelID) : unreadChannels;
        if (ids.length) void this.refreshUnreadCounts(ids);
        void this.refreshChannelPostingBadges(channels.filter(channel => channel.anonymousEnabled === undefined), current);
      };
      if (firstPageReady) {
        // Let the initial rows enqueue their icons before the per-channel
        // posting-mode reads fan out into viewer subscriptions.
        const painted = routeReady ?? new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        void painted.then(() => channelIconsLoading()).then(loadBadges);
      } else loadBadges();
    } catch(error) {
      if (!current()) return;
      const transient = error instanceof CentralHostError &&
        (['unavailable','transport','catalog_changed'].includes(error.code) || error.status === 429 || (error.status ?? 0) >= 500);
      if (!transient || !hasCatalog()) {
        this.communityAccess.set(null);
        this.v05ChannelGroupRows.set([]);this.groupCatalogRevision=null;this.centralChannels.set([]);this.channelLoadStateValue.set('unavailable');
      }
      this.channelRecoveryAttempts.update(n => transient ? n + 1 : 0);
      reportError(error,'message-board.central-channels');
    } finally {
      if (this.openingCatalogGeneration === generation) this.openingCatalogGeneration = undefined;
    }
  }

  async refreshMessages(_announce = true, _requireAuthorizedRefresh = false, _refreshMetadata = true, _reusePage = false): Promise<void> {
    return this.loadChannelHistory(true);
  }

  private async refreshChannelPostingBadges(pending: readonly BoardChannel[], current: () => boolean): Promise<void> {
    // Posting mode is separate from the channel catalog. Bound these reads and
    // retain known flags across unchanged catalogs instead of polling every row.
    for (let index = 0; index < pending.length && current(); index += 4) {
      await Promise.all(pending.slice(index, index + 4).map(async channel => {
        try {
          const mode = await this.readHost().channel.postingMode(channel.channelID);
          if (!current()) return;
          // Anonymous-only mode is permanent. A verified enable remains valid across catalog revisions.
          if (mode.scopeId !== channel.channelID || (!mode.anonymousOnly && mode.scopeRevision !== String(channel.revision))) return;
          this.centralChannels.update(rows => rows.map(row => row.channelID === channel.channelID && row.anonymousEnabled !== true
            && (mode.anonymousOnly || row.revision === channel.revision)
            ? {...row, anonymousEnabled: mode.anonymousOnly} : row));
        } catch (error) {
          if (current()) reportError(error, 'message-board.channel-posting-badge');
        }
      }));
    }
  }

  private async loadChannelHistory(syncFirst: boolean): Promise<void> {
    const channel = this.selectedChannel();
    const scope = this.channelScope(), session = accountTransition, generation = ++this.messageRefreshGeneration;
    this.centralRead?.abort();const read=new AbortController();this.centralRead=read;
    const current = () => !read.signal.aborted && generation === this.messageRefreshGeneration && scope === this.channelScope()
      && session === accountTransition && this.ui.unlocked() && channel?.channelID === this.selectedChannel()?.channelID;
    if (!channel) {this.anonymous.select('');this.stopCentralMessages();this.centralMessages.set([]);this.centralPinEvents.set([]);this.messageLoadStateValue.set('ready');return;}
    if (this.loadedMessagesChannelID !== channel.channelID) {this.clearCentralReactions();this.messageLoadStateValue.set('loading');}
    let recoveryDelay=500;
    while(current()) {
      let operation='message-board.history-sync';
      try {
        const client = this.readHost();
        if (syncFirst) {
          const options={signal:read.signal,catchUp:true};
          const cold=this.loadedMessagesChannelID!==channel.channelID || this.loadedMessagesSession!==this.boardSession();
          try {
            const first=await client.message.sync(channel.channelID,options);
            if (!current()) return;
            if (cold && 'hasMore' in first && first.hasMore) await client.message.sync(channel.channelID,options);
          } catch(error) {
            if(!current() || !(error instanceof CentralHostError) || error.status!==403) throw error;
            operation='message-board.history-recovery';
            await this.receiveChannelHistory(channel.channelID,read.signal);
          }
          syncFirst=false;
        }
        operation='message-board.history-read';
        let before:string|null=null;
        let through='0';const messages:CentralMessage[]=[];const pins:PinHistoryEntry[]=[];
        for(let i=0;i<this.messagePageCount;i++){
          const page=await client.message.history({scopeId:channel.channelID,before},{signal:read.signal});
          if(!current())return;
          pins.unshift(...page.pinEvents??[]);messages.unshift(...page.messages);through=page.localThrough;before=page.nextBefore??null;
          if(before===null)break;
        }
        if (!current()) return;
        this.centralHistory={scope:channel.channelID,session,before};this.hasOlderMessages.set(before!==null);
        this.centralThrough=through;this.centralAnonymous=messages.filter(row=>row.anonymous);
        this.anonymous.select(this.conversationChannel()?.channelID===channel.channelID?'':channel.channelID);this.anonymous.acceptMessages(channel.channelID,messages);
        operation='message-board.history-display';
        // Only an opening page has a completion promise for concurrent older-page requests.
        const showPending = this.openingMessages?.generation === generation && this.messageLoadStateValue() === 'loading';
        const projected=await this.channelMessages(channel.channelID,messages,read.signal,showPending ? pending=>{
          if(!current())return;
          this.centralPinEvents.set(pins);
          this.centralMessages.set(pending);
          this.messageLoadStateValue.set('ready');
        } : undefined);
        if(!current())return;
        this.centralPinEvents.set(pins);this.centralMessages.set(projected);this.reconcileSentMessages(projected);
        this.loadedMessagesChannelID=channel.channelID;this.loadedMessagesSession=this.boardSession();
        this.messagesNeedRefresh=false;this.messageLoadStateValue.set('ready');
        void this.refreshUnreadCounts([channel.channelID]);
        this.centralRead=null;
        this.watchCentralMessages(channel.channelID,through);
        this.schedulePreload();
        return;
      } catch(error) {
        if (!current()) return;
        if(error instanceof CentralHostError && (['transport','unavailable'].includes(error.code)
          || [429,502,503,504].includes(error.status ?? 0))) {
          // Keep authorized local history available during a slow reconnect.
          // The live iterator will resume catch-up from its verified cursor.
          if (operation === 'message-board.history-sync' && this.prototype.boardOpening?.()) {
            syncFirst = false;
            continue;
          }
          this.messageLoadStateValue.set('unavailable');
          reportError(error,operation);
          // Only an unfinished history load retries. Navigation/locking cancels
          // its wait; a completed load returns to the live event subscription.
          await new Promise<void>(resolve=>{
            const done=()=>{clearTimeout(timer);read.signal.removeEventListener('abort',done);resolve();};
            const timer=setTimeout(done,recoveryDelay);
            read.signal.addEventListener('abort',done,{once:true});
            if(read.signal.aborted)done();
          });
          recoveryDelay=Math.min(recoveryDelay*2,30000);
          continue;
        }
        this.anonymous.invalidateMessages(channel.channelID);this.stopCentralMessages();this.centralMessages.set([]);this.centralPinEvents.set([]);this.messageLoadStateValue.set('unavailable');
        reportError(error,operation);
        return;
      }
    }
  }

  private async channelMessages(scope:string,rows:readonly CentralMessage[],signal:AbortSignal,onPending?:(rows:BoardMessage[])=>void):Promise<BoardMessage[]>{
    const messages:BoardMessage[]=[];
    const cards:{row:CentralMessage; index:number}[]=[];
    for(const row of rows){
      if(row.anonymous)continue;
      const index=messages.push(this.centralMessage(scope,row))-1;
      if(!row.forwardReference && row.text.startsWith('{"format":"pulchra.bot-form.v1",')) cards.push({row,index});
    }
    if(cards.length){
      const visible=new Map(this.centralMessages().filter(row=>row.botReplyScope===scope && row.embed)
        .map(row=>[row.messageID,row.embed] as const));
      // Workers pop from the end. Start updated cards before unchanged siblings,
      // retaining newest-first order within each group.
      const changed=(row:CentralMessage)=>visible.get(row.operationId)?.revision!==row.objectRevision;
      if(visible.size)cards.sort((a,b)=>Number(changed(a.row))-Number(changed(b.row)));
      const preview=onPending ? messages.slice() : null;
      if(preview && onPending){
        for(const {index} of cards) preview[index]={...messages[index],message:'',pendingBotCard:true};
        onPending(preview.slice());
      }
      let frame:number|undefined;
      const readCard=this.botCommands.publicCardReader(scope,signal);
      // History is oldest first, but an opening channel shows the newest rows.
      // Keep four reads in flight without making fast cards wait for a slow sibling.
      const readNext=async()=>{
        for(let card=cards.pop();card;card=cards.pop()){
          signal.throwIfAborted();
          const {row,index}=card, message=messages[index];
          try{
            const embed=await readCard(row,visible.get(row.operationId));
            if(embed)messages[index]={...message,embed,message:'',botReplyScope:scope};
          }catch(error){signal.throwIfAborted();reportError(error,'message-board.bot-card');}
          if(preview && onPending && !signal.aborted){
            preview[index]=messages[index];
            if(frame===undefined)frame=requestAnimationFrame(()=>{
              frame=undefined;
              if(!signal.aborted)onPending(preview.slice());
            });
          }
        }
      };
      try{
        await Promise.all(Array.from({length:Math.min(cards.length,4)},readNext));
      }finally{
        if(frame!==undefined)cancelAnimationFrame(frame);
      }
    }
    return messages;
  }

  private reconcileSentMessages(rows: readonly BoardMessage[]): void {
    for (const [request, pending] of this.retryableSends) {
      if (!pending.sequence || pending.session !== this.boardSession()) continue;
      if (rows.some(row => row.channelID === pending.input.scopeId && row.sequence === pending.sequence)) {
        this.retryableSends.delete(request);
        this.localSends.update(local => local.filter(row => row.message.messageID !== request));
      }
    }
  }

  private centralMessage(channelID:string,row:CentralMessage):BoardMessage {
    // Verified publication transfers ownership from the draft to message references.
    for(const file of row.attachments)this.stagedAttachments.delete(file);
    const shared=readSharedPostMessage(row.text);
    return {...(shared?{contentWarning:sharedProfilePostWarning(shared.ownerID,shared.postID)}:{}),messageID:row.operationId,sequence:row.sequence,lastReactionSequence:row.lastReactionSequence??undefined,channelID,userID:row.authorIdentity,message:shared?.text??row.text,state:'ready',
      validationState:'verified',isForwarded:row.forwardReference!=null,forwardReference:row.forwardReference??undefined,revision:String(row.objectRevision),isOwnMessage:row.authorIdentity===this.actorIdentity(),
      createdAtMs:row.acceptedAtMs??undefined,pinState:row.pinState??undefined,isEdited:row.editedSequence!=null,...(row.expiresAtMs ? {expiresAtMs:row.expiresAtMs} : {}),...(row.viewOnce ? {galleryIDs:row.attachments} : {attachmentIDs:[...row.attachments]}),renderLinks:this.canRenderLinks(channelID),linkPreview:readLinkPreview(row.linkPreview,row.text,row.attachments),
      ...(row.replyTo ? {parentMessageID:row.replyTo} : {})};
  }
  private stopCentralMessages():void {this.centralRead?.abort();this.centralRead=null;this.centralWatch?.abort();this.centralWatch=null;this.centralWatchScope=null;this.centralTyping.set(new Set());}
  private async receiveChannelHistory(scopeId:string,signal?:AbortSignal,current=()=>true):Promise<void> {
    const client=this.readHost();
    let cursor: string|undefined;
    let scan: bigint|undefined;
    while(!signal?.aborted && current()){
      const page=await client.history.refresh({scopeId,produce:false},{signal});
      if(!('hasMore' in page)){
        // A grant can be several pages ahead of the last readable message.
        // The host resets its scan to the message cursor at the end of history.
        if('grantScan' in page && page.grantScan && BigInt(page.grantScan)>BigInt(page.cursor)
          && (scan===undefined || BigInt(page.grantScan)>scan)){
          scan=BigInt(page.grantScan);
          continue;
        }
        throw new Error('Channel history is awaiting a key grant.');
      }
      scan=undefined;
      if(!page.hasMore) return;
      if(page.cursor===cursor) throw new Error('Channel history cursor did not advance.');
      cursor=page.cursor;
    }
    signal?.throwIfAborted();
  }

  private watchCentralMessages(channelID:string,after:string,recheckAccess=true):void {
    const scope=JSON.stringify([accountTransition,this.boardSession(),channelID]);
    if(this.centralWatchScope===scope)return;
    this.stopCentralMessages();const controller=new AbortController();this.centralWatch=controller;this.centralWatchScope=scope;
    const current=()=>!controller.signal.aborted&&this.ui.unlocked()&&this.selectedChannel()?.channelID===channelID
      &&scope===JSON.stringify([accountTransition,this.boardSession(),channelID]);
    let updatingUnread=false,unreadDirty=false;
    const updateUnread=async()=>{
      unreadDirty=true;
      if(updatingUnread)return;
      updatingUnread=true;
      try{
        while(unreadDirty&&current()){unreadDirty=false;await this.refreshUnreadCounts([channelID]);}
      }finally{updatingUnread=false;}
    };
    void watchCentralSignals(channelID,'typing',controller.signal,signals=>{if(current())this.centralTyping.set(new Set(signals.keys()));})
      .catch(error=>{if(current())reportError(error,'message-board.typing');});
    void (async()=>{
      try {
        const progress=messageProgress(after);
        for await(const event of centralHost().message.events(channelID,{after,signal:controller.signal})) {
          if(!current())break;
          if(event.type==='message'&&!event.message.anonymous){
            const projected=await this.channelMessages(channelID,[event.message],controller.signal);
            if(!current())break;
            this.centralMessages.update(rows=>[...rows.filter(row=>row.messageID!==event.message.operationId),...projected]);
            this.reconcileSentMessages(projected);
            progress.appended(event.message.sequence);
            void updateUnread();
          }else if(event.type==='scope_changed'&&!progress.needsHistory(event.through)&&!this.centralRead){
            this.centralThrough=event.through;
          }else await this.loadChannelHistory(false);
        }
      }catch(error){if(current()){
        if(error instanceof CentralHostError&&error.code==='scope_deleted'){
          // An authenticated scope tombstone is a lifecycle transition, not an unknown transport failure.
          this.stopCentralMessages();this.centralMessages.set([]);this.centralPinEvents.set([]);
          this.messagePages.delete(channelID);this.anonymous.invalidateMessages(channelID);
          this.centralChannels.update(rows=>rows.filter(row=>row.channelID!==channelID));
          this.messageLoadStateValue.set('unavailable');
        }else if(error instanceof CentralHostError&&error.status===403){
          // A denied history read does not establish that the channel was deleted.
          await this.refreshChannels(true);
          if(current() && this.channelLoadStateValue()==='ready' && this.centralChannels().some(row=>row.channelID===channelID && this.canOpenChannel(row))){
            try {
              await this.receiveChannelHistory(channelID,controller.signal);
              if(!current())return;
              await this.loadChannelHistory(false);
            } catch(recoveryError) {
              if(current())reportError(recoveryError,'message-board.history-recovery');
            }
            if(!current() || !recheckAccess)return;
            this.stopCentralMessages();
            this.watchCentralMessages(channelID,this.centralThrough,false);
          }
        }else reportError(error,'message-board.central-watch');
      }}
      finally{if(this.centralWatch===controller)this.stopCentralMessages();}
    })();
  }

  private queueMessagePresentation(read: () => Promise<void>): void {
    // At most one active read and the latest requested window. Bot presentation
    // must not hold the event cursor or the send button while text is ready.
    this.pendingMessagePresentation = read;
    if (this.messagePresentationRunning) return;
    this.messagePresentationRunning = true;
    void (async () => {
      try {
        while (this.pendingMessagePresentation) {
          const next = this.pendingMessagePresentation;
          this.pendingMessagePresentation = null;
          try { await next(); }
          catch (error) { reportError(error, 'message-board.presentation'); }
        }
      } finally { this.messagePresentationRunning = false; }
    })();
  }

  async loadOlderMessages(): Promise<void> {
    const opening=this.openingMessages;
    if(opening && this.centralMessages().some(row=>row.pendingBotCard)){
      await opening.done;
      if(opening.channel!==this.selectedChannel()?.channelID || opening.generation!==this.messageRefreshGeneration)return;
    }
    if (this.olderMessagesLoading() || !this.hasOlderMessages()) return;
    const history=this.centralHistory,channel=this.selectedChannel(),scope=this.channelScope();
    if(!history?.before||!channel||history.scope!==channel.channelID||history.session!==accountTransition)return;
    const generation=this.messageRefreshGeneration;
    this.centralRead?.abort();const read=new AbortController();this.centralRead=read;
    const current=()=>!read.signal.aborted&&history===this.centralHistory&&generation===this.messageRefreshGeneration&&scope===this.channelScope()
      &&history.session===accountTransition&&this.ui.unlocked()&&channel.channelID===this.selectedChannel()?.channelID;
    this.olderMessagesLoading.set(true);this.olderMessagesError.set(null);
    try {
      const page=await centralHost().message.history({scopeId:channel.channelID,before:history.before},{signal:read.signal});
      if(!current())return;
      this.anonymous.acceptMessages(channel.channelID,page.messages,true);
      const older=await this.channelMessages(channel.channelID,page.messages,read.signal);
      if(!current())return;
      this.centralPinEvents.update(events=>[...page.pinEvents??[],...events]);
      const ids=new Set(older.map(row=>row.messageID));
      this.centralMessages.update(rows=>[...older,...rows.filter(row=>!ids.has(row.messageID))]);
      this.reconcileSentMessages(older);
      this.centralHistory={...history,before:page.nextBefore??null};this.hasOlderMessages.set(page.nextBefore!=null);this.messagePageCount++;
      this.centralAnonymous=[...page.messages.filter(row=>row.anonymous),...this.centralAnonymous];
    } catch(error) {
      if(current())this.olderMessagesError.set('Older messages could not be loaded. Try again.');
    } finally {
      if(generation===this.messageRefreshGeneration&&channel.channelID===this.selectedChannel()?.channelID)this.olderMessagesLoading.set(false);
    }
  }

  async createChannel(name:string,description:string,channelGroupID:string|null=null,options?:ChannelCreationOptions,progress:ChannelCreationProgress={}):Promise<boolean> {
    const community=this.prototype.activeCommunity()?.community_id;
    if(!community||!this.canCreateChannels()||!name.trim())return false;
    if(channelGroupID&&!this.channelGroups().some(group=>group.channelGroupID===channelGroupID))return false;
    const session=this.boardSession();
    if(progress.networkID&&progress.networkID!==community)return false;
    progress.networkID=community;
    try {
      const client=centralHost();
      progress.centralPlacement??={groupId:channelGroupID,position:this.boardChannels().filter(channel=>(channel.channelGroupID??null)===channelGroupID).reduce((next,channel)=>Math.max(next,(channel.position??0)+1),0)};
      if(progress.centralPlacement.groupId!==channelGroupID||progress.centralPlacement.position>10000)return false;
      progress.centralRequestId??=newRequestId();
      progress.centralParentRevision??=Number((await client.channel.capabilities(community)).communityRevision);
      const created=progress.channelID?{scopeId:progress.channelID}:await client.channel.create({requestId:progress.centralRequestId,parentScopeId:community,
        parentRevision:progress.centralParentRevision,name:name.trim(),description:description.trim(),nsfw:options?.nsfw??false,anonymous:options?.anonymous??false,callingEnabled:options?.callingEnabled??true,private:false,groupId:progress.centralPlacement.groupId,position:progress.centralPlacement.position});
      progress.channelID=created.scopeId as ChannelIdV05;progress.created=true;
      if(session!==this.boardSession()||!this.ui.unlocked())return false;
      await this.refreshChannels();
      if(session!==this.boardSession())return false;
      if(options?.icon && !progress.settingsSaved) {
        if(!progress.iconID) {
          progress.iconRequests??={};
          const uploaded=await this.uploadChannelIcon(options.icon,created.scopeId,progress.iconRequests);
          if(session!==this.boardSession()||!this.ui.unlocked())return false;
          progress.iconID=uploaded.icon;progress.iconStillID=uploaded.still??undefined;
        }
        const channel=this.centralChannels().find(row=>row.channelID===created.scopeId);
        if(!channel?.revision)return false;
        progress.centralIconRevision??=channel.revision;
        const saved=await this.updateChannel(created.scopeId,name,description,options.nsfw,{icon:progress.iconID,
          iconStill:progress.iconStillID??null,callingEnabled:options.callingEnabled??true,expectedRevision:progress.centralIconRevision});
        if(!saved||session!==this.boardSession()||!this.ui.unlocked())return false;
        progress.settingsSaved=true;
      }
      this.selectedChannelID.set(created.scopeId);await this.refreshMessages(false);
      return this.channelLoadStateValue()==='ready'&&this.messageLoadStateValue()==='ready';
    }catch(error){if(session===this.boardSession())reportError(error,'message-board.central-create');return false;}
  }

  async createChannelGroup(name: string, description = ''): Promise<boolean> {
    const community=this.prototype.activeCommunity()?.community_id,scope=this.channelScope();
    if(!community||!this.canManageChannelGroups()||!name.trim()||this.groupCatalogRevision?.scope!==scope)return false;
    const session=`${accountTransition}:${this.boardSession()}`,fingerprint=JSON.stringify({community,name:name.trim(),description:description.trim()});
    let pending=this.pendingGroupCreation;
    if(!pending||pending.session!==session||pending.fingerprint!==fingerprint){
      const position=this.channelGroups().reduce((next,group)=>Math.max(next,group.position+1),0);if(position>10000)return false;
      pending={session,fingerprint,input:{requestId:newRequestId(),scopeId:community,revision:this.groupCatalogRevision.revision,change:{kind:'put',group:{id:'cg_'+newRequestId(),name:name.trim(),description:description.trim(),position}}}};
      this.pendingGroupCreation=pending;
    }
    const current=()=>session===`${accountTransition}:${this.boardSession()}`&&this.ui.unlocked()&&!this.ui.changingCommunity?.();
    try{
      await centralHost().groups.change(pending.input);if(!current())return false;
      await this.refreshChannels();if(!current()||this.channelLoadStateValue()!=='ready')return false;
      if(this.pendingGroupCreation===pending)this.pendingGroupCreation=null;return true;
    }catch(error){if(current())reportError(error,'message-board.central-group-create');return false;}
  }

  private async changeGroup(key:string,revision:number,change:Parameters<ReturnType<typeof centralHost>['groups']['change']>[0]['change']):Promise<boolean>{
    const community=this.prototype.activeCommunity()?.community_id;
    if(!community||!this.canManageChannelGroups()||!Number.isSafeInteger(revision)||revision<1)return false;
    const session=`${accountTransition}:${this.boardSession()}`,fingerprint=JSON.stringify({community,revision,change});
    for(const [id,value] of this.pendingGroupChanges)if(value.session!==session)this.pendingGroupChanges.delete(id);
    let pending=this.pendingGroupChanges.get(key);
    if(!pending||pending.fingerprint!==fingerprint){
      if(this.pendingGroupChanges.size>=100&&!pending)return false;
      pending={session,fingerprint,input:{requestId:newRequestId(),scopeId:community,revision,change}};this.pendingGroupChanges.set(key,pending);
    }
    const current=()=>session===`${accountTransition}:${this.boardSession()}`&&this.ui.unlocked()&&!this.ui.changingCommunity?.();
    try{
      await centralHost().groups.change(pending.input);if(!current())return false;
      await this.refreshChannels();if(!current()||this.channelLoadStateValue()!=='ready')return false;
      if(this.pendingGroupChanges.get(key)===pending)this.pendingGroupChanges.delete(key);return true;
    }catch(error){if(current())reportError(error,'message-board.central-group-change');return false;}
  }

  async updateChannelGroup(channelGroupID:string,name:string,description='',expectedRevision?:string):Promise<boolean>{
    const row=this.channelGroups().find(group=>group.channelGroupID===channelGroupID);
    if(!row||!name.trim())return false;
    return this.changeGroup(channelGroupID,Number(expectedRevision??row.revision),{kind:'put',group:{id:channelGroupID,name:name.trim(),description:description.trim(),position:row.position}});
  }

  async deleteChannelGroup(channelGroupID:string,deleteChildChannels=false,expectedRevision?:string):Promise<boolean>{
    const row=this.channelGroups().find(group=>group.channelGroupID===channelGroupID);
    if(!row)return false;
    return this.changeGroup(channelGroupID,Number(expectedRevision??row.revision),{kind:'remove',groupId:channelGroupID,deleteChildren:deleteChildChannels});
  }

  async reorderChannelGroups(orderedGroupIDs:readonly string[],expectedRevision?:string):Promise<boolean>{
    const current=this.channelGroups();
    if(orderedGroupIDs.length!==current.length||new Set(orderedGroupIDs).size!==current.length||current.some(group=>!orderedGroupIDs.includes(group.channelGroupID))||this.groupCatalogRevision?.scope!==this.channelScope())return false;
    return this.changeGroup('@order',Number(expectedRevision??this.groupCatalogRevision.revision),{kind:'order',groupIds:[...orderedGroupIDs]});
  }

  async reorderChannels(channelGroupID:string|null,orderedChannelIDs:readonly string[],expectedChannels?:readonly BoardChannel[]):Promise<boolean>{
    if(!this.canManageChannelGroups()||orderedChannelIDs.length>10000||new Set(orderedChannelIDs).size!==orderedChannelIDs.length)return false;
    const visible=this.boardChannels().filter(channel=>(channel.channelGroupID??null)===channelGroupID);
    if(visible.length!==orderedChannelIDs.length||visible.some(channel=>!orderedChannelIDs.includes(channel.channelID)||!this.canManageChannel(channel.channelID)))return false;
    const rows=new Map((expectedChannels??visible).map(channel=>[channel.channelID,channel]));
    if(orderedChannelIDs.some(id=>!rows.has(id)))return false;
    const session=`${accountTransition}:${this.boardSession()}`;
    const fingerprint=JSON.stringify({channelGroupID,channels:orderedChannelIDs.map(id=>({id,revision:rows.get(id)!.revision,position:rows.get(id)!.position}))});
    let pending=this.pendingChannelOrder;
    if(!pending||pending.session!==session||pending.fingerprint!==fingerprint){
      const requests:Parameters<ReturnType<typeof centralHost>['channel']['setPlacement']>[0][]=[];
      for(const [position,id] of orderedChannelIDs.entries()){
        const row=rows.get(id)!;if((row.channelGroupID??null)!==channelGroupID)return false;
        if((row.position??0)===position)continue;
        const revision=Number(row.revision);if(!Number.isSafeInteger(revision)||revision<1)return false;
        requests.push({requestId:newRequestId(),scopeId:id,revision,groupId:channelGroupID,position});
      }
      pending={session,fingerprint,requests};this.pendingChannelOrder=pending;
    }
    const current=()=>session===`${accountTransition}:${this.boardSession()}`&&this.ui.unlocked()&&!this.ui.changingCommunity?.();
    if(!current())return false;if(!pending.requests.length)return true;
    try{
      for(const input of pending.requests){if(!current())return false;await centralHost().channel.setPlacement(input);}
      if(!current())return false;await this.refreshChannels();return current()&&this.channelLoadStateValue()==='ready';
    }catch(error){if(current())reportError(error,'message-board.central-channel-order');return false;}
  }

  async sendMessage(body:string,parentMessageID:PostId|null=null,attachments:readonly AttachmentId[]=[],spoilerIDs:readonly string[]=[],silentMentions=false,linkPreview?:LinkPreview,previewImage?:File,viewOnce?:number[],expiresInSeconds?:number):Promise<boolean> {
    const channel=this.selectedChannel(),text=body.trim();
    if(!channel||(!text&&!attachments.length)||!this.canSendMessages())return false;
    if(spoilerIDs.length||silentMentions||viewOnce && (!viewOnce.length||viewOnce.length!==attachments.length||linkPreview))return false;
    const requestId=newRequestId(),session=this.boardSession();
    let preview=this.canRenderLinks(channel.channelID)?readLinkPreview(linkPreview,text,attachments):undefined;
    const files=[...attachments];
    if(preview&&previewImage&&files.length<20){
      const thumbnail=await this.importAttachment(previewImage,String(previewImage.size),previewImage.name,previewImage.type,channel.channelID).catch(error=>{reportError(error,'message-board.preview-thumbnail');return null;});
      if(session!==this.boardSession()){
        if(thumbnail)await this.discardStagedAttachment(thumbnail.id,channel.channelID);
        return false;
      }
      if(thumbnail){preview={...preview,image_attachment_index:files.length};files.push(thumbnail.id);}
    }
    const input={requestId,scopeId:channel.channelID,text,attachments:files,...(expiresInSeconds?{expiresInSeconds}:{}),...(viewOnce?{viewOnce}:{}),...(preview?{linkPreview:preview}:{}),...(parentMessageID?{replyTo:parentMessageID}:{})};
    this.retryableSends.set(requestId,{session,input});
    this.localSends.update(rows=>[...rows,{session,message:{messageID:requestId,channelID:channel.channelID,
      userID:this.actorIdentity()??'',message:text,createdAtMs:Date.now(),state:'pending',validationState:null,isOwnMessage:true,
      ...(parentMessageID?{parentMessageID}:{}),attachmentIDs:viewOnce?[]:files,renderLinks:this.canRenderLinks(channel.channelID),linkPreview:preview}}]);
    return this.deliverLocalMessage(requestId);
  }

  private async deliverLocalMessage(requestId:string):Promise<boolean> {
    const pending=this.retryableSends.get(requestId);
    if(!pending||pending.session!==this.boardSession())return false;
    this.localSends.update(rows=>rows.map(row=>row.message.messageID===requestId?{...row,message:{...row.message,state:'pending',sendError:undefined}}:row));
    try {
      // Same immutable request identity on retry; the protected host outbox owns durability.
      const receipt=await centralHost().message.send(pending.input);
      const sequence = receipt.sequence;
      if(receipt.status!=='accepted'||!sequence)return false;
      pending.sequence=sequence;
      this.localSends.update(rows => rows.map(row => row.session === pending.session && row.message.messageID === requestId
        ? {...row, message: {...row.message, state: 'ready', sequence}} : row));
      if (pending.session === this.boardSession()) {
        this.reconcileSentMessages(this.centralMessages());
        if (this.boardProjectionObserved && !this.centralWatch && this.selectedChannel()?.channelID === pending.input.scopeId) {
          await this.refreshMessages(false);
        }
      }
      return true;
    }catch(error){
      if(pending.session===this.boardSession()){
        this.localSends.update(rows=>rows.map(row=>row.message.messageID===requestId?{...row,message:{...row.message,state:'failed',sendError:error instanceof CentralHostError&&error.status===429?'Slowmode is on in this channel. Wait before sending another message.':'Could not send message.'}}:row));
        reportError(error,'message-board.central-send');
      }
      return false;
    }
  }

  async retryMessage(message: BoardMessage): Promise<void> {
    const row = this.localSends().find(row => row.session === this.boardSession()
      && row.message.messageID === message.messageID && row.message.state === 'failed');
    if (!row || !this.canSendMessages() || this.selectedChannel()?.channelID !== message.channelID) return;
    await this.deliverLocalMessage(String(message.messageID));
  }

  readonly forwardChannels = computed(() => this.ui.unlocked()
    ? this.boardChannels().filter(channel => !channel.internal && ((channel.permissions ?? 0) & 3) === 3) : []);

  async uploadChannelIcon(picked: Extract<AttachmentPickResult, {kind: 'selected'}>, channelID: string, requests: {image?:string;still?:string} = {}): Promise<{icon: string; still: string | null}> {
    const file = picked.sourceFile;
    if (!file || file.size < 1 || file.size > 2 * 1024 * 1024 || !this.canManageChannel(channelID) || !this.canShareMedia(channelID)) throw new Error('The channel image could not be uploaded.');
    const transition = accountTransition, session = this.boardSession();
    const current = () => {if (transition !== accountTransition || session !== this.boardSession() || !this.ui.unlocked()) throw new Error('The account or community changed. Choose the image again.');};
    const bytes = new Uint8Array(await file.arrayBuffer()); current();
    const contentBase64 = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')); bytes.fill(0);
    const host = centralHost();
    const create = async (stillFrame: boolean) => {
      const requestId=stillFrame?(requests.still??=newRequestId()):(requests.image??=newRequestId());
      const asset = await host.asset.create({requestId,scopeId:channelID,kind:'channel-icon',contentBase64,crop:picked.crop,stillFrame}); current();
      for (let step=0;step<35;step++) {
        const uploaded = await host.file.upload(asset.fileId); current();
        if (uploaded.availableRemotely) return asset;
      }
      throw new Error('The channel image could not be uploaded.');
    };
    const image = await create(false);
    const still = image.frames > 1 ? await create(true) : null;
    if (!this.stagedIcons.has(channelID) && this.stagedIcons.size >= 100) this.stagedIcons.delete(this.stagedIcons.keys().next().value!);
    this.stagedIcons.set(channelID,{session,transition,ids:[image.fileId,...(still?[still.fileId]:[])]});
    return {icon:image.fileId,still:still?.fileId ?? null};
  }

  async importAttachment(file:string|File,declaredSize:string,displayName='attachment',mediaType='application/octet-stream',targetChannelID?:string,signal?:AbortSignal,waitForOriginalDraft?:()=>Promise<void>,onProgress?:(percent:number,status?:string)=>void,gallery=false):Promise<{id:AttachmentId;displayName:string;mediaType:string;poster?:Promise<string|undefined>}|null> {
    const channelID=targetChannelID??this.selectedChannel()?.channelID;
    if(typeof file==='string'||!channelID||!this.canShareMedia(channelID))return null;
    let session=this.boardSession();
    const current=()=>{signal?.throwIfAborted();if(session!==this.boardSession()||!this.ui.unlocked())throw Error('Attachment session changed');};
    const cleanupReady=async()=>{
      if(session!==this.boardSession()||!this.ui.unlocked()){
        if(!waitForOriginalDraft)return false;
        await waitForOriginalDraft();
        session=this.boardSession();
      }
      return this.ui.unlocked();
    };
    current();
    if(String(file.size)!==declaredSize)throw Error('Attachment size changed');
    if(this.stagedAttachments.size>=100)throw Error('Too many staged attachments');
    if(file.size<1||file.size>100*1024*1024)throw Error('File exceeds the permitted size.');
    onProgress?.(0,'Preparing\u2026');
    const host=centralHost();
    // Finish the bounded local creation so cancellation always has an exact file
    // identity to clean; public transfer requests remain abortable.
    if (needsImagePreparation(file)) {
      file = await prepareImageInput(file, 2560);
      current();
      displayName = file.name;
      mediaType = file.type;
    }
    const image=mediaType.startsWith('image/') || !!imageInputType(displayName, mediaType);
    const convertVideo=needsVideoConversion(mediaType);
    const asset=await (async()=>{
      if(file.size>4*1024*1024||convertVideo){
        const requestId=newRequestId();
        try{
          await host.file.stage({requestId,scopeId:channelID,filename:displayName,mimeType:mediaType,plaintextBytes:file.size});current();
          for(let index=0;index<Math.ceil(file.size/(1024*1024));index++){
            const contentBase64=await fileBase64(file.slice(index*1024*1024,(index+1)*1024*1024),1024*1024);current();
            await host.file.stagePiece(requestId,{index,contentBase64},{signal});current();
            onProgress?.(0,`${Math.floor(100*Math.min((index+1)*1024*1024,file.size)/file.size)}% prepared`);
          }
          onProgress?.(0,'Processing\u2026');
          // Acquire the final identity even if the picker is cancelled during sealing.
          const value=await host.file.finishStage(requestId).catch(error=>{
            // Resolve an uncertain accepted finish with its original identity.
            // Cancellation still needs that identity for authorized file cleanup.
            if(!(error instanceof CentralHostError)||!error.uncertain||session!==this.boardSession()||!this.ui.unlocked())throw error;
            return host.file.finishStage(requestId);
          });
          const normalized=(image||convertVideo)?await host.file.description(value.fileId):null;
          return {fileId:value.fileId,ciphertextBytes:value.ciphertextBytes,displayName:normalized?.filename??displayName,mediaType:normalized?.mimeType??mediaType};
        }catch(error){
          if(await cleanupReady())await host.file.cancelStage(requestId).catch(cleanup=>reportError(cleanup,'message-board.source-cleanup'));
          throw error;
        }
      }
      const contentBase64=await fileBase64(file,4*1024*1024);current();
      onProgress?.(0,'Processing\u2026');
      if(image){
        const value=await host.asset.create({requestId:newRequestId(),scopeId:channelID,kind:'attachment-image',filename:displayName,contentBase64});
        return {fileId:value.fileId,ciphertextBytes:value.ciphertextBytes,displayName:value.filename??displayName,mediaType:value.mediaType};
      }
      const value=await host.file.create({requestId:newRequestId(),scopeId:channelID,filename:displayName,mimeType:mediaType,contentBase64});
      return {fileId:value.fileId,ciphertextBytes:value.ciphertextBytes,displayName,mediaType};
    })();
    const presentation={displayName:asset.displayName,mediaType:asset.mediaType};
    this.stagedAttachments.set(asset.fileId,{session,channelID});
    try{
      current();
      onProgress?.(0);
      const poster = asset.mediaType.startsWith('video/') ? draftVideoPoster(host,asset.fileId,signal) : undefined;
      // The qualified host transfers ciphertext in 64 KiB transport chunks.
      const totalChunks=Math.ceil(asset.ciphertextBytes/65536);
      for(let step=0;step<420;step++){
        const status=await (gallery?host.file.galleryUpload:host.file.upload)(asset.fileId,{signal});current();
        if(status.availableRemotely){onProgress?.(100);return {id:asset.fileId as AttachmentId,...presentation,poster};}
        onProgress?.(Math.min(99,Math.floor(100*status.uploadedChunks/totalChunks)));
      }
      throw Error('Attachment upload remains incomplete');
    }catch(error){
      if(await cleanupReady()){
        this.stagedAttachments.set(asset.fileId,{session,channelID});
        await this.discardStagedAttachment(asset.fileId,channelID);
      }
      throw error;
    }
  }

  async discardStagedAttachment(fileId:string,channelID:string):Promise<boolean>{
    const staged=this.stagedAttachments.get(fileId),session=this.boardSession();
    if(!staged||staged.session!==session||staged.channelID!==channelID||!this.ui.unlocked())return false;
    const current=()=>this.boardSession()===session&&this.ui.unlocked()&&this.stagedAttachments.get(fileId)===staged;
    try{
      const host=centralHost();
      if(!staged.cleanup){
        const local=await host.file.status(fileId);if(!current())return false;
        if(local.status==='prepared'){
          await host.file.evict(fileId);if(!current())return false;
          this.stagedAttachments.delete(fileId);return true;
        }
        const remote=await host.file.remote(fileId);if(!current())return false;
        if(remote.state==='uploading')staged.cleanup={requestId:newRequestId(),action:'abandon'};
        else{
          const sequence=Number(remote.sourceSequence);
          if(remote.state!=='committed'||!Number.isSafeInteger(sequence)||sequence<1||String(sequence)!==remote.sourceSequence)return false;
          staged.cleanup={requestId:newRequestId(),action:'release',sequence};
        }
      }
      const receipt=await host.file.references(fileId,staged.cleanup);if(!current())return false;
      // Replay the authorized release before purging tombstoned local ciphertext.
      for(let page=0;page<64;page++){
        const synced=await host.message.sync(channelID);if(!current())return false;
        if(BigInt(synced.cursor)>=BigInt(receipt.sequence))break;
        if(!('hasMore' in synced)||!synced.hasMore||page===63)throw Error('Attachment cleanup synchronization remains pending');
      }
      await host.file.clean();if(!current())return false;
      this.stagedAttachments.delete(fileId);return true;
    }catch(error){if(current())reportError(error,'message-board.attachment-cleanup');return false;}
  }

  async editMessage(postID: PostId, body: string): Promise<boolean> {
    const text = body.trim();
    const target = this.messages().find(row => row.messageID === postID) ?? this.centralPins().find(row => row.messageID === postID);
    if (!text || !target || !this.canEditMessage(target)) return false;
    const objectRevision = Number(target.revision);
    if (!Number.isSafeInteger(objectRevision) || objectRevision < 1) return false;
    const session = `${accountTransition}:${this.boardSession()}`;
    for (const [key, pending] of this.pendingMessageEdits) {
      if (pending.session !== session) this.pendingMessageEdits.delete(key);
    }
    const key = `${target.channelID}:${postID}`;
    let pending = this.pendingMessageEdits.get(key);
    // An uncertain request must be resolved with its original identity and body.
    if (pending && pending.input.text !== text) return false;
    if (!pending) {
      if (this.pendingMessageEdits.size >= 100) return false;
      pending = {session, input:{requestId:newRequestId(),scopeId:target.channelID,
        operationId:postID,objectRevision,text}};
      this.pendingMessageEdits.set(key,pending);
    }
    const current = () => session === `${accountTransition}:${this.boardSession()}`
      && this.ui.unlocked() && target.channelID === this.selectedChannel()?.channelID;
    try {
      await centralHost().message.edit(pending.input);
      if (this.pendingMessageEdits.get(key) === pending) this.pendingMessageEdits.delete(key);
      if (!current()) return false;
      await this.refreshMessages(false);
      return current();
    } catch (error) {
      if (error instanceof CentralHostError && error.code === 'rejected' && !error.uncertain
        && this.pendingMessageEdits.get(key) === pending) this.pendingMessageEdits.delete(key);
      if (current()) reportError(error,'message-board.central-edit');
      return false;
    }
  }

  async deleteMessage(postID: PostId): Promise<boolean> {
    const target = this.messages().find(row => row.messageID === postID) ?? this.centralPins().find(row => row.messageID === postID);
    if (!target || !this.canDeleteMessage(target)) return false;
    const objectRevision = Number(target.revision);
    if (!Number.isSafeInteger(objectRevision) || objectRevision < 1) return false;
    const session = `${accountTransition}:${this.boardSession()}`;
    for (const [key, pending] of this.pendingMessageDeletes) {
      if (pending.session !== session) this.pendingMessageDeletes.delete(key);
    }
    const key = `${target.channelID}:${postID}`;
    let pending = this.pendingMessageDeletes.get(key);
    if (!pending) {
      if (this.pendingMessageDeletes.size >= 100) return false;
      pending = {session,input:{requestId:newRequestId(),scopeId:target.channelID,
        operationId:postID,objectRevision}};
      this.pendingMessageDeletes.set(key,pending);
    }
    const current = () => session === `${accountTransition}:${this.boardSession()}`
      && this.ui.unlocked() && target.channelID === this.selectedChannel()?.channelID;
    try {
      await centralHost().message.remove(pending.input);
      if(current())this.centralPins.update(rows=>rows.filter(row=>row.messageID!==postID));
      if (this.pendingMessageDeletes.get(key) === pending) this.pendingMessageDeletes.delete(key);
      if (!current()) return false;
      await this.refreshMessages(false);
      return current();
    } catch (error) {
      if (error instanceof CentralHostError && error.code === 'rejected' && !error.uncertain
        && this.pendingMessageDeletes.get(key) === pending) this.pendingMessageDeletes.delete(key);
      if (current()) reportError(error,'message-board.central-delete');
      return false;
    }
  }

  async updateChannel(channelID: string, name: string, description: string, nsfw: boolean,
    settings?: {icon: string | null; iconStill?: string | null; callingEnabled: boolean; slowmodeSeconds?: number; historyDays?: number | null; expectedRevision: string; nsfwMessage?: string; captureProtection?: boolean; mentionColor?: string | null}, expectedRevision?: string): Promise<boolean> {
    const row=this.centralChannels().find(candidate=>candidate.channelID===channelID);
    if(!row||!this.canManageChannel(channelID)||!name.trim())return false;
    const revision=Number(settings?.expectedRevision??expectedRevision??row.revision);
    if(!Number.isSafeInteger(revision)||revision<1)return false;
    const session=`${accountTransition}:${this.boardSession()}`,details={name:name.trim(),description:description.trim(),nsfw,...(row.captureProtection !== undefined ? {captureProtection:settings?.captureProtection ?? row.captureProtection} : {}),nsfwMessage:settings?.nsfwMessage??row.nsfwMessage??'',mentionColor:settings?.mentionColor===undefined?row.mentionColor??null:settings.mentionColor,iconFileId:settings?settings.icon:row.mediaID??null,iconStillFileId:settings?(settings.icon?settings.iconStill??null:null):row.stillMediaID??null,slowmodeSeconds:settings?.slowmodeSeconds??row.slowmodeSeconds??0,...(row.historyDays===undefined?{}:{historyDays:settings?.historyDays===undefined?row.historyDays:settings.historyDays}),callingEnabled:settings?.callingEnabled??row.callingEnabled??true};
    const fingerprint=JSON.stringify({revision,details});
    for(const [key,pending] of this.pendingChannelEdits)if(pending.session!==session)this.pendingChannelEdits.delete(key);
    let pending=this.pendingChannelEdits.get(channelID);
    if(!pending||pending.fingerprint!==fingerprint){
      if(this.pendingChannelEdits.size>=100&&!pending)return false;
      pending={session,fingerprint,input:{requestId:newRequestId(),scopeId:channelID,revision,details}};
      this.pendingChannelEdits.set(channelID,pending);
    }
    const current=()=>session===`${accountTransition}:${this.boardSession()}`&&this.ui.unlocked()&&!this.ui.changingCommunity?.();
    try{
      const host=centralHost();await host.channel.setMetadata(pending.input);
      if(!current())return false;
      for(let i=0;i<64;i++){const page=await host.message.sync(channelID);if(!current())return false;if('hasMore' in page&&page.hasMore===false)break;if(i===63)throw Error('Channel metadata synchronization remains pending');}
      await this.refreshChannels();if(!current())return false;
      if(this.pendingChannelEdits.get(channelID)===pending)this.pendingChannelEdits.delete(channelID);return true;
    }catch(error){if(current())reportError(error,'message-board.central-channel-edit');return false;}
  }

  async deleteChannel(channelID: string): Promise<boolean> {
    const row=this.centralChannels().find(candidate=>candidate.channelID===channelID);
    if(!row||!this.canManageChannel(channelID))return false;
    const revision=Number(row.revision);if(!Number.isSafeInteger(revision)||revision<1)return false;
    const session=`${accountTransition}:${this.boardSession()}`;
    for(const [key,pending] of this.pendingChannelDeletes)if(pending.session!==session)this.pendingChannelDeletes.delete(key);
    let pending=this.pendingChannelDeletes.get(channelID);
    if(!pending){
      if(this.pendingChannelDeletes.size>=100)return false;
      pending={session,input:{requestId:newRequestId(),scopeId:channelID,revision}};
      this.pendingChannelDeletes.set(channelID,pending);
    }
    const current=()=>session===`${accountTransition}:${this.boardSession()}`&&this.ui.unlocked()&&!this.ui.changingCommunity?.();
    try{
      await centralHost().channel.delete(pending.input);if(!current())return false;
      await this.refreshChannels();if(!current())return false;
      await this.refreshMessages(false);if(!current())return false;
      if(this.pendingChannelDeletes.get(channelID)===pending)this.pendingChannelDeletes.delete(channelID);
      return true;
    }catch(error){
      if(current()){
        reportError(error,'message-board.central-channel-delete');
        if(error instanceof CentralHostError&&error.code==='rejected'&&error.status===403&&!error.uncertain){
          if(this.pendingChannelDeletes.get(channelID)===pending)this.pendingChannelDeletes.delete(channelID);
          await this.refreshChannels();
        }
      }
      return false;
    }
  }

  async setPinned(postID: string, pinned: boolean): Promise<boolean> {
    const message = this.messages().find(row => row.messageID === postID) ?? this.centralPins().find(row => row.messageID === postID);
    if (!message || !this.canPinMessage(message)) return false;
    const raw = message.pinState?.revision;
    const revision = Number(raw);
    if (!raw || !Number.isSafeInteger(revision) || revision < 0 || String(revision) !== raw) return false;
    const session = `${accountTransition}:${this.boardSession()}`;
    const key = `${message.channelID}:${postID}`;
    for (const [id, pending] of this.pendingMessagePins) {
      if (pending.session !== session) this.pendingMessagePins.delete(id);
    }
    let pending = this.pendingMessagePins.get(key);
    if (pending && pending.input.active !== pinned) return false;
    if (!pending) {
      if (this.pendingMessagePins.size >= 100) return false;
      pending = {session,input:{requestId:newRequestId(),scopeId:message.channelID,operationId:postID,revision,active:pinned}};
      this.pendingMessagePins.set(key,pending);
    }
    const current = () => session === `${accountTransition}:${this.boardSession()}` && this.ui.unlocked()
      && message.channelID === this.selectedChannel()?.channelID;
    try {
      const receipt=await centralHost().message.pin(pending.input);
      if(current())this.centralPins.update(rows=>pinned?rows.map(row=>row.messageID===postID?{...row,pinState:{revision:receipt.revision,active:true}}:row):rows.filter(row=>row.messageID!==postID));
      if (this.pendingMessagePins.get(key) === pending) this.pendingMessagePins.delete(key);
      if (!current()) return false;
      await this.refreshMessages(false);return current();
    } catch(error) {
      if (error instanceof CentralHostError && error.code === 'rejected' && !error.uncertain
        && this.pendingMessagePins.get(key) === pending) this.pendingMessagePins.delete(key);
      if(current())reportError(error,'message-board.central-pin');return false;
    }
  }

  async setReaction(postID: string, emoji: string, present: boolean): Promise<boolean> {
    const message=this.messages().find(row=>row.messageID===postID)??this.centralPins().find(row=>row.messageID===postID);
    if(!message||!this.canReactToMessage(message))return false;
    const session=this.boardSession(),key=JSON.stringify([message.channelID,postID,emoji]);
    if(this.reactionWritesActive.has(key))return false;
    for(const [id,pending] of this.pendingReactionWrites)if(pending.session!==session)this.pendingReactionWrites.delete(id);
    let pending=this.pendingReactionWrites.get(key);
    const current=()=>session===this.boardSession()&&this.ui.unlocked()&&message.channelID===this.selectedChannel()?.channelID;
    this.reactionWritesActive.add(key);
    try {
      const host=centralHost();
      if(pending&&pending.input.active!==present){
        // Resolve the original uncertain operation before applying a new intent.
        await host.message.react(pending.input);
        if(this.pendingReactionWrites.get(key)===pending)this.pendingReactionWrites.delete(key);
        pending=undefined;if(!current())return false;
      }
      if(!pending){
        if(this.pendingReactionWrites.size>=100)return false;
        for(let page=0;page<64;page++){
          const synced=await host.message.sync(message.channelID);if(!current())return false;
          if('hasMore' in synced&&synced.hasMore===false)break;if(!('hasMore' in synced)||page===63)throw Error('Reaction history synchronization remains pending');
        }
        const state=await host.message.reactions({scopeId:message.channelID,operationId:postID,reaction:emoji});
        if(!current())return false;
        if('anonymous' in state||!state.ownReaction||state.ownReaction.reaction!==emoji)throw Error('Reaction revision unavailable');
        const raw=state.ownReaction.revision,revision=Number(raw);
        if(!Number.isSafeInteger(revision)||revision<0||String(revision)!==raw)throw Error('Invalid reaction revision');
        pending={session,input:{requestId:newRequestId(),scopeId:message.channelID,operationId:postID,reaction:emoji,revision,active:present}};
        this.pendingReactionWrites.set(key,pending);
      }
      await host.message.react(pending.input);
      if(this.pendingReactionWrites.get(key)===pending)this.pendingReactionWrites.delete(key);
      if(!current())return false;
      await this.loadMessageReactions(message.channelID,postID);return current();
    }catch(error){
      if(error instanceof CentralHostError&&error.code==='rejected'&&!error.uncertain&&this.pendingReactionWrites.get(key)===pending)this.pendingReactionWrites.delete(key);
      if(current())reportError(error,'message-board.central-react');return false;
    }finally{this.reactionWritesActive.delete(key);}
  }

  reactionCount(postID: string, emoji: string): number {
    return this.displayedReactions().filter((row) => row.post_id === postID && row.emoji === emoji).length;
  }

  reactionSummaries(postID: string): readonly {emoji: string; count: number; own: boolean}[] {
    const profileID = this.selectedProfileID();
    const summaries = new Map<string, {count: number; own: boolean}>();
    for (const row of this.displayedReactions()) {
      if (row.post_id !== postID) continue;
      const current = summaries.get(row.emoji) ?? {count: 0, own: false};
      summaries.set(row.emoji, {
        count: current.count + 1,
        own: current.own || (profileID !== null && row.profile_id === profileID),
      });
    }
    return [...summaries.entries()].map(([emoji, summary]) => ({emoji, ...summary}));
  }

  hasOwnReaction(postID: string, emoji: string): boolean {
    const profileID = this.selectedProfileID();
    return profileID !== null && this.displayedReactions().some(
      (row) => row.post_id === postID && row.emoji === emoji && row.profile_id === profileID,
    );
  }

  reactionUsers(postID: string, emoji: string): readonly {userID: string; own: boolean}[] {
    const ownProfileID = this.selectedProfileID();
    // These identities come from the authorized named-message projection.
    // Anonymous reactions use their separate aggregate-only renderer.
    return [...new Set(this.displayedReactions().filter(row => row.post_id === postID && row.emoji === emoji)
      .map(row => row.profile_id))]
      .map(userID => ({userID, own: userID === ownProfileID}))
      .sort((a, b) => Number(b.own) - Number(a.own));
  }

  isPinned(postID: string): boolean {
    return [...this.messages(),...this.centralPins()].some(row => row.messageID === postID && row.pinState?.active);
  }

  /** Explicit read-all uses the existing authorized synchronization and history. */
  async markAllChannelMessagesRead(channelID: string): Promise<boolean> {
    const session=this.boardSession();
    try {
      const host=centralHost();
      for(let page=0;page<64;page++){
        const result=await host.message.sync(channelID);
        if(session!==this.boardSession()||!this.ui.unlocked())return false;
        if('hasMore' in result&&!result.hasMore)break;
        if(!('hasMore' in result)||page===63)throw Error('Read-all history remains pending');
      }
      const history=await host.message.history({scopeId:channelID,before:null});
      if(session!==this.boardSession()||!this.ui.unlocked())return false;
      return await this.advanceReadPosition(channelID,history.localThrough);
    }catch(error){reportError(error,'message-board.readAll');return false;}
  }

  async markChannelRead(channelID: string, lastReadPostID: string, _explicit = false): Promise<boolean> {
    const row=this.messages().find(message=>message.channelID===channelID&&message.messageID===lastReadPostID&&message.state==='ready');
    const sequence = row?.sequence ?? (channelID === this.selectedChannel()?.channelID
      ? this.centralAnonymous.find(post => post.operationId === lastReadPostID)?.sequence : undefined);
    return sequence ? this.advanceReadPosition(channelID,sequence) : false;
  }

  private async advanceReadPosition(channelID:string,sequence:string):Promise<boolean> {
    const counter=(raw:string)=>{const value=Number(raw);if(!Number.isSafeInteger(value)||value<0||String(value)!==raw)throw Error('Invalid read counter');return value;};
    const session=this.boardSession(),key=JSON.stringify([session,channelID]);
    if(!this.ui.unlocked()||this.readWritesActive.has(key))return false;
    if(this.pendingReadMarkers.get(channelID)===sequence)return true;
    const current=()=>session===this.boardSession()&&this.ui.unlocked();
    this.readWritesActive.add(key);
    try {
      const target=counter(sequence),host=centralHost();
      let pending=this.pendingReadWrites.get(key);
      // An uncertain accepted write must retain its original request and counters.
      if(pending){await host.readState.set(pending);this.pendingReadWrites.delete(key);if(!current())return false;}
      const state=await host.readState.get({scopeId:channelID});if(!current())return false;
      if(counter(state.read)<target){
        if(this.pendingReadWrites.size>=100)return false;
        pending={requestId:newRequestId(),scopeId:channelID,revision:counter(state.revision),delivered:Math.max(counter(state.delivered),target),read:target};
        this.pendingReadWrites.set(key,pending);
        await host.readState.set(pending);this.pendingReadWrites.delete(key);if(!current())return false;
      }
      this.pendingReadMarkers.set(channelID,sequence);
      this.unreadRequests.delete(channelID);
      this.unreadScope.set(this.channelScope());
      await this.refreshUnreadCounts([channelID]);
      return current();
    }catch(error){
      if(error instanceof CentralHostError&&error.code==='rejected'&&!error.uncertain)this.pendingReadWrites.delete(key);
      if(current())reportError(error,'message-board.central-read');return false;
    }finally{this.readWritesActive.delete(key);}
  }

  async canReadEmbedImage(channelID: string, attachmentID: string): Promise<boolean> {
    // Bot-supplied image IDs require a host-verified embed binding.
    // Ordinary attachment access alone cannot authorize a bot embed.
    return false;
  }

  private readonly stagedAttachments = new Map<string,{session:string;channelID:string;cleanup?:Parameters<ReturnType<typeof centralHost>['file']['references']>[1]}>();
  private readonly stagedIcons = new Map<string, {session:string; transition:number; ids:string[]}>();
  private readonly imageCache = new Map<string, LoadedMedia>();
  private imageCacheBytes = 0;
  // Start bounded first-piece reads from the authorized catalog while the
  // router and message history are still opening. The renderer consumes each
  // once, through the same validation and decoding path as an ordinary read.
  private readonly loginIcons = new Map<string, ReturnType<ReturnType<typeof centralHost>['file']['contentPiece']>>();

  private prepareLoginIcons(channels: readonly BoardChannel[], current: () => boolean, ready: Promise<void>): void {
    const session = this.boardSession();
    if (this.loginIcons.size >= 20 || !channels.some(row => row.stillMediaID || row.mediaID)) return;
    // Submit one bounded batch before the shell mounts. Waiting for JS to
    // refill individual slots leaves the host idle during the first render.
    // Downloads and subsequent pieces still use the normal renderer queue.
    void readChannelIcon(async () => {
      if (!current()) return;
      const reads = [];
      for (const channel of channels) {
        if (this.loginIcons.size >= 20) break;
        const file = channel.stillMediaID ?? channel.mediaID;
        if (!file || !this.canOpenChannel(channel)) continue;
        const key = JSON.stringify([session, channel.channelID, file]);
        if (this.loginIcons.has(key)) continue;
        const task = this.readHost().file.contentPiece(file, 0);
        this.loginIcons.set(key, task);
        const discard = () => { if (this.loginIcons.get(key) === task) this.loginIcons.delete(key); };
        reads.push(task.catch(discard));
        void ready.then(discard);
      }
      await Promise.all(reads);
    }).catch(error => reportError(error, 'message-board.login-icons'));
  }

  readonly channelIconCache = new ChannelIconCache((channelID, mediaID) => {
    if (this.destroyed || !this.ui.unlocked() || this.ui.view.lock().phase !== 'unlocked') return null;
    const channel = untracked(() => this.boardChannels().find(row => row.channelID === channelID));
    return channel && (channel.mediaID === mediaID || channel.stillMediaID === mediaID) ? this.boardSession() : null;
  });

  private clearImageCache(): void {
    for (const media of this.imageCache.values()) media.bytes.fill(0);
    this.imageCache.clear();
    this.stagedIcons.clear();this.stagedAttachments.clear();
    this.imageCacheBytes = 0;
  }

  private readonly pendingMedia = new Map<string, {task: Promise<LoadedMedia | null>;
    ratio?: number; listeners: Set<(ratio: number) => void>;
    mediaType?: string; typeListeners: Set<(mediaType: string) => void>}>();

  loadMedia(channelID: string, attachmentID: string, embedImage = false, onAspectRatio?: (ratio: number) => void, preview = false, onMediaType?: (mediaType: string) => void, forwardReference?:NonNullable<CentralMessage['forwardReference']>): Promise<LoadedMedia | null> {
    if (preview && !embedImage && untracked(() => this.isChannelIcon(channelID, attachmentID))) preview = false;
    const session = accountTransition;
    const scope = this.channelScope();
    const key = JSON.stringify([session, scope, channelID, attachmentID, embedImage, preview, forwardReference]);
    const pending = this.pendingMedia.get(key);
    const current = () => session === accountTransition && scope === this.channelScope() && this.ui.view.lock().phase === 'unlocked';
    if (pending) {
      if (onMediaType) {
        pending.typeListeners.add(onMediaType);
        if (current() && pending.mediaType !== undefined) onMediaType(pending.mediaType);
      }
      if (onAspectRatio) {
        pending.listeners.add(onAspectRatio);
        if (current() && pending.ratio !== undefined) onAspectRatio(pending.ratio);
      }
      return pending.task;
    }
    // Later visits still obtain fresh authorization, but can reuse image bytes.
    const task = Promise.resolve().then(() => this.readAuthorizedMedia(channelID, attachmentID, embedImage, ratio => {
      const entry = this.pendingMedia.get(key);
      if (!current() || !entry) return;
      entry.ratio = ratio;
      for (const listener of entry.listeners) listener(ratio);
    }, preview, mediaType => {
      const entry = this.pendingMedia.get(key);
      if (!current() || !entry) return;
      entry.mediaType = mediaType;
      for (const listener of entry.typeListeners) listener(mediaType);
    }, forwardReference)).then(value => {
      if (current()) return value;
      value?.bytes.fill(0);
      return null;
    })
      .finally(() => { if (this.pendingMedia.get(key)?.task === task) this.pendingMedia.delete(key); });
    this.pendingMedia.set(key, {task, listeners: new Set(onAspectRatio ? [onAspectRatio] : []), typeListeners: new Set(onMediaType ? [onMediaType] : [])});
    return task;
  }

  private isChannelIcon(channelID:string, attachmentID:string):boolean {
    if (this.centralChannels().some(row => row.channelID===channelID && (row.mediaID===attachmentID || row.stillMediaID===attachmentID))) return true;
    const staged=this.stagedIcons.get(channelID);
    return staged?.session===this.boardSession() && staged.transition===accountTransition && staged.ids.includes(attachmentID);
  }

  private async readAuthorizedMedia(channelID: string, attachmentID: string, embedImage: boolean, onAspectRatio: (ratio: number) => void, preview: boolean, onMediaType: (mediaType: string) => void, forwardReference?:NonNullable<CentralMessage['forwardReference']>): Promise<LoadedMedia | null> {
    const session=this.boardSession(),transition=accountTransition;
    const isIcon=()=>!!this.isChannelIcon(channelID,attachmentID);
    const known=()=>forwardReference!==undefined||isIcon()||this.stagedAttachments.get(attachmentID)?.session===session&&this.stagedAttachments.get(attachmentID)?.channelID===channelID
      ||[...this.messages(),...this.centralPins()].some(row=>row.channelID===channelID&&row.state==='ready'&&row.attachmentIDs?.includes(attachmentID));
    const current=()=>session===this.boardSession()&&transition===accountTransition&&this.ui.unlocked()&&known();
    if(embedImage||!current())return null;
    try{
      const host=this.readHost();
      if(forwardReference){
        const resolved=await host.forward.resolve(forwardReference);
        if(!current()||resolved.historyPending||!resolved.message?.attachments.includes(attachmentID))return null;
      }
      const key=JSON.stringify([session,channelID,attachmentID]);
      const opening=isIcon()?this.loginIcons.get(key):undefined;
      if(opening)this.loginIcons.delete(key);
      const content=await (opening??host.file.contentPiece(attachmentID,0)).catch(async error=>{
        if(!(error instanceof CentralHostError)||error.code!=='rejected'||error.status!==403||!current())throw error;
        const download=await host.file.download(attachmentID);
        if(!current()||!download.availableLocally||download.fileId!==attachmentID)throw error;
        return host.file.contentPiece(attachmentID,0);
      });
      if(!current())return null;
      const size=content.plaintextBytes,count=content.totalPieces;
      if(content.fileId!==attachmentID||!Number.isSafeInteger(size)||size<1||size>100*1024*1024||count!==Math.ceil(size/(1024*1024)))throw Error('Invalid attachment size');
      if(isIcon()&&!['image/webp','image/apng','image/png'].includes(content.mimeType))throw Error('Invalid channel icon content');
      if (preview && ['video/mp4','video/webm','video/ogg'].includes(content.mimeType)) {
        onMediaType(content.mimeType);
        return {
          presentation: {display_name: content.filename, media_type: content.mimeType, byte_length: String(size) as DecimalU64V05},
          bytes: new Uint8Array(), thumbnailUrl: null,
          openVideo: () => videoUrl(content, (index, signal) => host.file.contentPiece(attachmentID,index,{signal}), current),
        };
      }
      const cacheKey=JSON.stringify([transition,session,channelID,attachmentID]);
      const cached=this.imageCache.get(cacheKey);
      // The authorized first piece above revalidates access; retain decoded image
      // bytes instead of reading and decoding every remaining piece on each visit.
      if(cached && cached.bytes.length===size && cached.presentation.media_type===content.mimeType
          && cached.presentation.display_name===content.filename){
        this.imageCache.delete(cacheKey);this.imageCache.set(cacheKey,cached);
        onMediaType(content.mimeType);if(isIcon())onAspectRatio(1);
        return {...cached,bytes:cached.bytes.slice()};
      }
      const bytes=new Uint8Array(size);
      for(let index=0;index<count;index++){
        const piece=index===0?content:await host.file.contentPiece(attachmentID,index);
        if(!current()){bytes.fill(0);return null;}
        const decoded=decodePiece(piece,content,index);
        bytes.set(decoded,index*1024*1024);decoded.fill(0);
      }
      onMediaType(content.mimeType);if(isIcon())onAspectRatio(1);
      const result={bytes,presentation:{display_name:content.filename,media_type:content.mimeType,byte_length:String(bytes.length) as DecimalU64V05}};
      const temporary = [...this.messages(), ...this.centralPins()].some(row => row.expiresAtMs && row.attachmentIDs?.includes(attachmentID));
      if(!temporary&&!forwardReference&&content.mimeType.startsWith('image/')&&size<=8*1024*1024){
        const previous=this.imageCache.get(cacheKey);if(previous){this.imageCacheBytes-=previous.bytes.length;previous.bytes.fill(0);this.imageCache.delete(cacheKey);}
        this.imageCache.set(cacheKey,{...result,bytes:bytes.slice()});this.imageCacheBytes+=size;
        while(this.imageCache.size>128||this.imageCacheBytes>32*1024*1024){
          const key=this.imageCache.keys().next().value!,entry=this.imageCache.get(key)!;
          this.imageCache.delete(key);this.imageCacheBytes-=entry.bytes.length;entry.bytes.fill(0);
        }
      }
      return result;
    }catch(error){if(current())reportError(error,'message-board.central-attachment');return null;}
  }

  /** Share the existing subscription without opening or marking a channel read. */
  watchManagementAccess(): () => void {
    ++this.managementWatchers;
    const scope = this.channelScope();
    if (this.ui.view.lock().phase === 'unlocked' &&
        (!this.v05Enabled() || this.v05SubscriptionScope !== scope) && this.managementStart?.scope !== scope) {
      const generation = ++this.managementGeneration;
      const wanted = () => this.managementWatchers > 0 && generation === this.managementGeneration;
      const promise = this.initializeBoardSession(wanted).then(() => {
        if (generation === this.managementGeneration) this.managementStart = null;
      });
      this.managementStart = {scope, promise};
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.managementWatchers === 0) {
        ++this.managementGeneration;
        this.managementStart = null;
        if (!this.boardProjectionObserved) this.stopV05Events();
      }
    };
  }

  /** The initial event page establishes the cursor before permission snapshots are read. */
  async ensureManagementAccess(): Promise<boolean> {
    return await this.initializeBoardSession(
      () => this.managementWatchers > 0 || this.boardProjectionObserved);
  }

  private stopV05Events(): void {
    this.stopCentralMessages();
    this.v05SubscriptionScope=null;
    this.v05EventsRequested=false;
  }

  private async initializeBoardSession(wanted: () => boolean = () => true): Promise<boolean> {
    const scope = this.channelScope();
    const pending = this.v05Startup;
    if (pending?.scope === scope && pending.promise) {
      // Rules and the boards can request the same session concurrently. Keep
      // it alive while either caller needs it, without replacing its handshake.
      const previousWanted = pending.wanted;
      pending.wanted = () => previousWanted() || wanted();
      return pending.promise;
    }
    // Management and boards share this owner. Keep its live cursor when the
    // boards open; the catalog/history reads below still authorize current data.
    if (!this.destroyed && wanted() && this.ui.view.lock().phase === 'unlocked'
      && this.v05Enabled() && this.v05SubscriptionScope === scope) {
      return true;
    }
    const startup = {scope, wanted, promise: null as Promise<boolean> | null, wake: false};
    this.v05Startup = startup;
    const current = () => !this.destroyed && this.v05Startup === startup && scope === this.channelScope()
      && this.ui.view.lock().phase === 'unlocked' && !this.ui.changingCommunity?.() && startup.wanted();
    startup.promise = this.startBoardSession(scope, current).then(success => {
      if (success && current()) {this.v05Startup = null;}
      return success;
    }).finally(() => {
      startup.promise = null;
      // A readiness notification can arrive while the failed request is returning.
      // Retain that wake, but never retry merely because time has passed.
      if (current() && startup.wake) void this.recoverV05Startup();
    });
    return startup.promise;
  }

  private async recoverV05Startup(): Promise<void> {
    const startup = this.v05Startup;
    if (!startup || startup.promise) return;
    const current = () => !this.destroyed && startup.scope === this.channelScope()
      && this.ui.view.lock().phase === 'unlocked' && startup.wanted();
    if (!current()) { this.v05Startup = null; return; }
    if (await this.initializeBoardSession(startup.wanted) && current() && this.boardProjectionObserved) {
      await this.refreshChannels();
      if (current()) await this.refreshMessages(false);
    }
  }

  private async startBoardSession(_scope: string, current: () => boolean): Promise<boolean> {
    try {
      const session=await centralHost().account.session();
      if(!current()||session.phase!=='authenticated')return false;
      this.stopV05Events();this.v05SubscriptionScope=_scope;
      this.selectedProfileID.set(this.prototype.profile()?.identity_id as ProfileIdV05 ?? null);
      // Local SDK method support is independent from current server permission grants.
      this.v05Capabilities.set(['create_post','manage_channel']);
      this.v05Enabled.set(true);
      return true;
    }catch(error){
      if(current()){this.v05Enabled.set(false);reportError(error,'message-board.central-startup');}
      return false;
    }
  }

  private scheduleV05Events(_delay=0):void {
    if(!this.v05Enabled()||!this.ui.unlocked()||this.ui.changingCommunity?.())return;
    if(this.v05EventsRunning){this.v05EventsRequested=true;return;}
    this.v05EventsRunning=true;
    void (async()=>{
      do {this.v05EventsRequested=false;await this.refreshChannels();await this.refreshMessages(false);}
      while(this.v05EventsRequested&&this.ui.unlocked());
    })().finally(()=>{this.v05EventsRunning=false;});
  }

  private clearV05ProjectionForResync(keepVisibleProjection = false): void {
    this.cancelPreload();
    this.communityViews.delete(this.boardSession());
    this.messagePages.clear();
    this.messagesNeedRefresh = true;
    ++this.channelRefreshGeneration;
    ++this.messageRefreshGeneration;
    ++this.unreadRefreshGeneration;
    this.unreadRequests.clear();
    // A resync invalidates the cursor, not necessarily the displayed content.
    // Preserve message keys, embeds and loaded history until authorized reads
    // replace them. A failed resync read clears the content in refreshMessages.
    if (keepVisibleProjection) return;
    this.channelRecoveryAttempts.set(0);
    this.pendingChannelScopes.clear();
    this.pendingGroupChanges.clear();this.pendingGroupCreation=null;this.groupCatalogRevision=null;this.v05ChannelGroupRows.set([]);
    this.stopCentralMessages();this.centralChannels.set([]);this.centralMessages.set([]);this.centralPinEvents.set([]);
    this.verifiedPosts.set([]);
    this.localSends.set([]);
    this.clearCentralReactions();
    this.retryableSends.clear();
    this.pendingMessageEdits.clear();this.pendingMessageDeletes.clear();this.pendingMessagePins.clear();
    this.channelLoadStateValue.set('loading');
    this.commandAttributions.set(new Map());
    this.botEmbeds.set(new Map());
    this.v05ChannelRows.set(Object.freeze([]));
    this.v05ChannelGroupRows.set(Object.freeze([]));
    this.channelSettings.set(new Map());
    this.initialIconPresentations.clear();
    this.channelCatalogScope.set(null);
    this.nsfwAdmission.set(null);
    this.v05PostRows.set(Object.freeze([]));
    this.v05MemberRows.set(Object.freeze([]));
    this.v05PinRows.set(Object.freeze([]));
    this.v05ReactionRows.set(Object.freeze([]));
    this.unreadCounts.set(new Map());
    this.pendingReadMarkers.clear();this.pendingReadWrites.clear();this.readWritesActive.clear();
    this.loadedMessagesChannelID = null;
    this.messagePageCount = 1;
    this.hasOlderMessages.set(false);
    this.olderMessagesLoading.set(false);
    this.olderMessagesError.set(null);
    this.messageLoadStateValue.set('loading');
  }

  updateTyping(channelID: string, active: boolean): void {
    void this.prototype.updateCommunityTyping(channelID, active);
  }

  updatePresence(presence: 'online' | 'away' | 'busy' | 'offline'): void {
    void this.prototype.updateCommunityPresence(presence);
  }

  private v05ID(prefix: string): string {
    const bytes = new Uint8Array(32);
    globalThis.crypto.getRandomValues(bytes);
    return prefix +
      [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  private retainValidSelection(): void {
    const selected = this.selectedChannelID();
    const channels = this.boardChannels();
    if (selected === null || !channels.some((channel) => channel.channelID === selected && this.canOpenChannel(channel))) {
      this.nsfwAdmission.set(null);
      this.selectedChannelID.set(this.firstOpenCommunityChannel()?.channelID ?? null);
    }
  }

}

function v05Users(
  members: readonly ChannelMemberRowV05[],
  posts: readonly PostRowV05[],
): readonly BoardUser[] {
  const ids = new Set<string>([
    ...members.map((row) => row.profile_id),
    ...posts.map((row) => row.author_profile_id),
  ]);
  return [...ids].map((id) => ({
    userID: id as ProfileIdV05,
    username: `${id.slice(10, 18)}ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¾ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¾ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¾ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¾ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦${id.slice(-6)}`,
    displayName: `${id.slice(10, 18)}ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¾ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¾ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¾ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¾ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦${id.slice(-6)}`,
    status: 'offline' as const,
    profilePicture: {backgroundColor: avatarColor(id)},
  }));
}

function withLocalPresence(
  users: readonly BoardUser[],
  localProfileID: string | null,
  presence: BoardUser['status'],
): readonly BoardUser[] {
  if (localProfileID === null) return users;
  return users.map((user) =>
    user.userID === localProfileID
      ? {...user, status: presence}
      : user,
  );
}

function fallbackBoardUser(profileID: string, presence: BoardUser['status']): BoardUser {
  const identity = shortAccountID(profileID);
  return {
    userID: profileID,
    username: identity,
    displayName: identity,
    status: presence,
    profilePicture: {backgroundColor: avatarColor(profileID)},
  };
}

function shortAccountID(profileID: string): string {
  const identity = profileID.startsWith('profile05_') ? profileID.slice(10) : profileID;
  return identity.length <= 24 ? identity : `${identity.slice(0, 8)}ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¾ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¾ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¾ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¾ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦${identity.slice(-6)}`;
}

function avatarColor(profileID: string): string {
  if (profileID.startsWith('pid_')) return defaultAvatarColor(profileID);
  let hash = 0;
  for (const character of profileID) hash = ((hash << 5) - hash + character.charCodeAt(0)) | 0;
  return `hsl(${Math.abs(hash) % 360} 45% 34%)`;
}

function v05ProfileIDFromIdentity(identityID: string | null | undefined): ProfileIdV05 | null {
  if (identityID === null || identityID === undefined) return null;
  if (/^profile05_[0-9a-f]{64}$/.test(identityID)) return identityID as ProfileIdV05;
  return /^[0-9a-f]{64}$/.test(identityID)
    ? `profile05_${identityID}` as ProfileIdV05
    : null;
}
