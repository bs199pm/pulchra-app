import {reportError} from '@core/services/report-error';
import {readSharedPostMessage} from '@core/services/shared-profile-post';
import {
  afterRenderEffect,
  Component,
  computed,
  effect,
  ElementRef,
  EventEmitter,
  inject,
  input,
  Output,
  signal,
  untracked
} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight, lucidePencil, lucidePlus, lucideUsersRound } from '@ng-icons/lucide';
import { ChannelService } from '@core/services/channel.service';
import {directThreads} from '@core/services/direct-threads';
import {ApiService} from '@core/services/api.service';
import {RealtimeService} from '@core/services/realtime.service';
import type {
  Channel,
  ChannelGroup,
  ChannelKind
} from '@core/services/channel.service';
import {
  UserService,
  type UserID
} from '@core/services/user.service';
import {MessageService, type Message} from '@core/services/message.service';
import {centralHost} from '@core/runtime/central-host.mjs';
import {toUUID,toUUIDv4} from '@core/utils/uuid.utils';
import { RoleCatalogService } from '@core/services/role-catalog.service';
import type { UUIDv4 } from '@core/types/id.types';
import { markdownToPlainText } from '@core/utils/markdown.utils';
import { ChannelNameComponent } from '../channel-name/channel-name';
import { GroupDMIconComponent } from '../group-dm-icon/group-dm-icon';
import { UserDisplayComponent } from '../user-display/user-display';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCollapsibleImports } from '@spartan-ng/helm/collapsible';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import {
  HlmSidebarImports,
  HlmSidebarService
} from '@spartan-ng/helm/sidebar';

type ChannelSectionKey =
  | ChannelGroup['channelGroupID']
  | 'uncategorized'
  | 'pending'
  | 'messages';

interface ChannelSection {
  key: ChannelSectionKey;
  label: string;
  group?: ChannelGroup;
  channels: Channel[];
  unreadChannelCount?: number;
}

type MessagePreview = Omit<Message,'timestamp'> & {timestamp:number|null};

@Component({
  selector: 'channel-list',
  templateUrl: './channel-list.html',
  styleUrl: './channel-list.css',
  imports: [
    NgIcon,
    HlmButtonImports,
    HlmCollapsibleImports,
    HlmEmptyImports,
    HlmSidebarImports,
    ChannelNameComponent,
    GroupDMIconComponent,
    UserDisplayComponent
  ],
  providers: [provideIcons({ lucideChevronRight, lucidePencil, lucidePlus, lucideUsersRound })],
})
export class ChannelListComponent {
  private readonly api = inject(ApiService);
  private readonly realtime = inject(RealtimeService);
  private previewGeneration = 0;
  private readonly previewRevisions = new Map<string, number>();
  readonly channelService = inject(ChannelService);
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly sidebarService = inject(HlmSidebarService);
  private readonly userService = inject(UserService);
  private readonly roleCatalog = inject(RoleCatalogService);
  private readonly requestedDMPreviewKeys = new Set<string>();
  private readonly loadedDMPreviews =
    signal<ReadonlyMap<string, MessagePreview>>(new Map());
  private readonly failedDMPreviews = signal<ReadonlySet<Channel['channelID']>>(new Set());
  readonly kind = input<Extract<ChannelKind, 'board' | 'dm'>>('board');
  readonly draftGroupName = input<string>();
  readonly draftRecipient = input<UserID>();
  readonly canCreateBoardChannels = input(false);
  readonly canManageChannelGroups = input(false);
  readonly canReorderUncategorizedChannels = input(false);
  readonly centerSelectedChannelOnSidebarOpen = input(false);
  // Register the first sidebar of contacts together. Each new presence set
  // reconnects the shared event stream and refreshes all its subscribers.
  readonly deferDirectPresence = input(false);
  readonly collapsedChannelSectionKeys =
    signal<ReadonlySet<ChannelSectionKey>>(new Set(['pending']));
  private readonly threads = computed(() => new Map(
    directThreads(this.channelService.dmChannels()).map(group => [group[0].channelID, group] as const)
  ));
  readonly sections = computed<ChannelSection[]>(() => {
    const channelKind = this.kind();
    const channels = channelKind === 'dm'
      ? this.sortDMChannels([...this.threads().values()].map(group => group[0]))
      : this.channelService.boardChannels();
    if (channelKind === 'dm') {
      const pendingChannels = channels.filter(
        channel => channel.currentUserAccepted === false
      );
      const messageChannels = channels.filter(
        channel => channel.currentUserAccepted !== false
      );
      return [
        ...(pendingChannels.length > 0
          ? [{
              key: 'pending' as const,
              label: 'Pending',
              channels: pendingChannels,
              unreadChannelCount: this.countChannelsWithUnreadMessages(
                pendingChannels
              )
            }]
          : []),
        {
          key: 'messages',
          label: 'Messages',
          channels: messageChannels,
          unreadChannelCount: this.countChannelsWithUnreadMessages(
            messageChannels
          )
        }
      ];
    }
    const groups = this.channelService.channelGroups();
    const groupedSections = groups
      .map(group => ({
        key: group.channelGroupID,
        label: group.name,
        group,
        channels: channels.filter(channel => channel.channelGroupID === group.channelGroupID)
      }));
    const knownGroupIDs = new Set(groups.map(group => group.channelGroupID));
    const ungroupedChannels = channels.filter(channel =>
      channel.channelGroupID === undefined
      || !knownGroupIDs.has(channel.channelGroupID)
    );

    return [
      {
        key: 'uncategorized',
        label: 'Uncategorized',
        group: undefined as ChannelGroup | undefined,
        channels: ungroupedChannels
      },
      ...groupedSections
    ];
  });
  private readonly loadDMPreviews = effect(() => {
    if (this.kind() !== 'dm') {
      return;
    }

    this.channelService.dmChannels()
      .forEach(channel => {
        const latestSequence = channel.latestMessageSequence;
        const cachedMessage = this.loadedDMPreviews().get(channel.channelID);

        if (
          latestSequence === 0
          || (cachedMessage && (latestSequence === undefined
            || (cachedMessage.messageSequence ?? 0) >= latestSequence))
        ) {
          return;
        }

        const requestKey = `${channel.channelID}:${latestSequence ?? 'unknown'}`;
        if (this.requestedDMPreviewKeys.has(requestKey)) {
          return;
        }

        this.requestedDMPreviewKeys.add(requestKey);
        const session = this.api.sessionToken();
        const generation = this.previewGeneration;
        const revision = this.previewRevisions.get(channel.channelID) ?? 0;
        void centralHost().conversation.messages(channel.channelID)
          .then(response => {
            if (session !== this.api.sessionToken() || generation !== this.previewGeneration
              || revision !== (this.previewRevisions.get(channel.channelID) ?? 0)) return;
            this.failedDMPreviews.update(failed => {
              if (!failed.has(channel.channelID)) return failed;
              const next = new Set(failed);
              next.delete(channel.channelID);
              return next;
            });
            const latestMessage = this.latestMessageForChannel(
              response.messages.map(row=>({channelID:channel.channelID,userID:row.anonymous?undefined:toUUID(row.authorIdentity),
                message:row.text,messageSequence:Number(row.sequence),acceptedAtMs:row.acceptedAtMs ?? undefined,
                timestamp:row.acceptedAtMs==null?null:Math.floor(row.acceptedAtMs/1000),
                isAnonymous:row.anonymous,isOwnMessage:row.anonymous?row.anonymousOwned:row.authorIdentity===this.userService.myUser()?.userID,
                isEdited:row.editedSequence!=null,attachmentIDs:row.attachments.map(toUUIDv4),deliveryStatus:'delivered' as const})),
              channel.channelID
            );
            if (!latestMessage) {
              return;
            }

            this.loadedDMPreviews.update(previews => {
              const nextPreviews = new Map(previews);
              nextPreviews.set(channel.channelID, latestMessage);
              return nextPreviews;
            });
          })
          .catch((caughtError) => {reportError(caughtError,'channel-list.ts:189');
            if (session !== this.api.sessionToken() || generation !== this.previewGeneration
              || revision !== (this.previewRevisions.get(channel.channelID) ?? 0)) return;
            this.requestedDMPreviewKeys.delete(requestKey);
            this.failedDMPreviews.update(failed => failed.has(channel.channelID)
              ? failed : new Set([...failed, channel.channelID]));
          });
      });
  });
  private readonly loadDMParticipantSummaries = effect(() => {
    if (this.kind() !== 'dm') return;
    this.api.sessionToken();
    const channels = this.channelService.dmChannels().filter(channel => !channel.archivedDirect);
    const channelIDs = new Set(channels.map(channel => channel.channelID));
    const users = new Set<string>();
    for (const channel of channels) {
      const peer = this.directMessageUserID(channel);
      if (peer) users.add(peer);
      for (const id of channel.groupPictureUserIDs ?? []) users.add(id);
    }
    for (const message of this.loadedDMPreviews().values()) {
      if (channelIDs.has(message.channelID) && message.userID && !message.isAnonymous) users.add(message.userID);
    }
    // The shared service batches missing people and coalesces concurrent loads.
    // Member lists and unopened message histories need no extra fetch here.
    untracked(() => { void this.userService.loadUserSummaries([...users]).catch((caughtError) => {reportError(caughtError,'channel-list.ts:239');return undefined;}); });
  });

  constructor() {
    const clearPreviews = () => {
      this.previewGeneration += 1;
      this.previewRevisions.clear();
      this.requestedDMPreviewKeys.clear();
      this.loadedDMPreviews.set(new Map());
      this.failedDMPreviews.set(new Set());
    };
    this.api.sessionChanged.pipe(takeUntilDestroyed()).subscribe(clearPreviews);
    inject(MessageService).messageSent.pipe(takeUntilDestroyed()).subscribe(message => {
      const id = message.channelID;
      if (this.kind() !== 'dm' || !this.channelService.dmChannels().some(row => row.channelID === id)) return;
      const current = this.loadedDMPreviews().get(id);
      if (current && (current.messageSequence ?? 0) >= (message.messageSequence ?? 0)) return;
      // The host history read may still predate this receipt. Ignore its late result.
      this.previewRevisions.set(id, (this.previewRevisions.get(id) ?? 0) + 1);
      this.loadedDMPreviews.update(previews => new Map(previews).set(id, message));
    });
    this.realtime.onEvent('direct.channel.changed').pipe(takeUntilDestroyed()).subscribe(clearPreviews);
    this.realtime.onEvent('direct.inbox.changed').pipe(takeUntilDestroyed()).subscribe(event => {
      const channel = event.channelID;
      if (!channel) return;
      this.previewRevisions.set(channel, (this.previewRevisions.get(channel) ?? 0) + 1);
      for (const key of this.requestedDMPreviewKeys) if (key.startsWith(`${channel}:`)) this.requestedDMPreviewKeys.delete(key);
      this.loadedDMPreviews.update(previews => {
        const next = new Map(previews);
        for (const id of next.keys()) if (id === channel) next.delete(id);
        return next;
      });
    });
    let centeredChannelID: Channel['channelID'] | undefined;

    afterRenderEffect({
      mixedReadWrite: () => {
        if (!this.centerSelectedChannelOnSidebarOpen()) {
          return;
        }

        const sidebarOpen = this.sidebarService.isMobile()
          ? this.sidebarService.openMobile()
          : this.sidebarService.open();
        if (!sidebarOpen) {
          centeredChannelID = undefined;
          return;
        }

        const selectedChannelID = this.channelService.selectedChannel()?.channelID;
        if (!selectedChannelID || centeredChannelID === selectedChannelID) {
          return;
        }

        const selectedChannelButton = this.elementRef.nativeElement
          .querySelector<HTMLElement>(
            '[data-sidebar="menu-button"][data-active="true"]'
          );
        if (!selectedChannelButton) {
          return;
        }

        selectedChannelButton.scrollIntoView({
          behavior: 'auto',
          block: 'center',
          inline: 'nearest'
        });
        centeredChannelID = selectedChannelID;
      }
    });
  }

  @Output() readonly channelSelected = new EventEmitter<Channel>();
  @Output() readonly channelCreateRequested =
    new EventEmitter<ChannelGroup | undefined>();
  @Output() readonly channelGroupEditRequested =
    new EventEmitter<ChannelGroup | undefined>();

  isChannelSectionExpanded(sectionKey: ChannelSectionKey): boolean {
    return !this.collapsedChannelSectionKeys().has(sectionKey);
  }

  setChannelSectionExpanded(sectionKey: ChannelSectionKey, expanded: boolean): void {
    this.collapsedChannelSectionKeys.update(collapsedSectionKeys => {
      const nextCollapsedSectionKeys = new Set(collapsedSectionKeys);
      if (expanded) {
        nextCollapsedSectionKeys.delete(sectionKey);
      } else {
        nextCollapsedSectionKeys.add(sectionKey);
      }
      return nextCollapsedSectionKeys;
    });
  }

  directMessageUserID(channel: Channel): UserID | undefined {
    return this.channelService.directMessagePictureUserID(channel, this.userService.myUser()?.userID);
  }

  private countChannelsWithUnreadMessages(channels: readonly Channel[]): number {
    return channels.filter(
      channel => this.directUnread(channel) > 0
    ).length;
  }

  directMessagePreview(channel: Channel): string {
    const latestMessage = this.latestDMMessage(channel);
    if (!latestMessage) {
      return this.failedDMPreviews().has(channel.channelID) ? 'Messages unavailable' : 'No messages yet';
    }

    const currentUserID = this.userService.myUser()?.userID;
    const sentByCurrentUser =
      latestMessage.userID === currentUserID
      || latestMessage.isOwnMessage === true;
    const sender = sentByCurrentUser
      ? 'you'
      : this.messageSenderName(latestMessage, channel.archivedDirect);

    return `${sender}: ${this.messagePreviewText(latestMessage)}`;
  }

  directMessageDate(channel: Channel): string {
    const latestMessage = this.latestDMMessage(channel);
    if (!latestMessage || latestMessage.timestamp===null) {
      return '';
    }

    const messageDate = new Date(latestMessage.timestamp * 1000);
    const includeYear = messageDate.getFullYear() !== new Date().getFullYear();

    return [
      messageDate.getMonth() + 1,
      messageDate.getDate(),
      ...(includeYear ? [messageDate.getFullYear()] : [])
    ].join('/');
  }

  directMessageDateTime(channel: Channel): string | undefined {
    const latestMessage = this.latestDMMessage(channel);
    return latestMessage?.timestamp!=null
      ? new Date(latestMessage.timestamp * 1000).toISOString()
      : undefined;
  }

  selectChannel(channel: Channel): void {
    this.channelSelected.emit(channel);
  }

  private sortDMChannels(channels: readonly Channel[]): Channel[] {
    const latestTimestamps = new Map(
      channels.map(channel => [
        channel.channelID,
        this.latestDMMessage(channel)?.timestamp ?? channel.creationTimestamp
      ])
    );

    return [...channels].sort((leftChannel, rightChannel) => {
      const leftTimestamp = latestTimestamps.get(leftChannel.channelID)
        ?? leftChannel.creationTimestamp ?? 0;
      const rightTimestamp = latestTimestamps.get(rightChannel.channelID)
        ?? rightChannel.creationTimestamp ?? 0;

      return rightTimestamp - leftTimestamp
        || (rightChannel.creationTimestamp??0) - (leftChannel.creationTimestamp??0)
        || leftChannel.channelID.localeCompare(rightChannel.channelID);
    });
  }

  directUnread(channel: Channel): number {
    if (channel.kind !== 'dm') return this.channelService.unreadCountForChannel(channel.channelID);
    return (this.threads().get(channel.channelID) ?? [channel]).reduce(
      (sum,row) => sum + this.channelService.unreadCountForChannel(row.channelID), 0);
  }

  isSelected(channel: Channel): boolean {
    const selected = this.channelService.selectedChannel()?.channelID;
    return channel.channelID === selected || (channel.kind === 'dm'
      && !!this.threads().get(channel.channelID)?.some(row => row.channelID === selected));
  }

  private latestDMMessage(channel: Channel): MessagePreview | undefined {
    const previews = this.loadedDMPreviews();
    let latest: MessagePreview | undefined;
    for (const row of this.threads().get(channel.channelID) ?? [channel]) {
      const message = previews.get(row.channelID);
      if (message && (!latest || (message.acceptedAtMs ?? (message.timestamp ?? 0) * 1000)
        > (latest.acceptedAtMs ?? (latest.timestamp ?? 0) * 1000))) latest = message;
    }
    return latest;
  }

  private latestMessageForChannel(
    messages: readonly MessagePreview[],
    channelID: Channel['channelID']
  ): MessagePreview | undefined {
    return messages
      .filter(message => message.channelID === channelID)
      .reduce<MessagePreview | undefined>((latestMessage, message) => {
        if (!latestMessage) {
          return message;
        }

        return (message.messageSequence ?? 0)
          >= (latestMessage.messageSequence ?? 0)
          ? message
          : latestMessage;
      }, undefined);
  }

  private messageSenderName(message: MessagePreview, archivedDirect = false): string {
    if (message.isBlocked) {
      return 'Blocked user';
    }
    if (message.isAnonymous) {
      return 'Anonymous';
    }
    if (archivedDirect) return 'Deleted account';
    if (!message.userID) {
      return 'Unknown user';
    }

    return this.userService.getUserByID(message.userID)?.username
      ?? 'Unknown user';
  }

  private messagePreviewText(message: MessagePreview): string {
    const shared = readSharedPostMessage(message.message);
    const messageText = markdownToPlainText(
      shared?.text ?? message.message,
      userID => this.userService.getUserByID(userID as UserID)?.displayName,
      channelID => this.accessibleBoardChannelName(channelID),
      roleID => this.roleCatalog.getRole(roleID)?.displayName
    ).replace(/\s+/g, ' ').trim();
    if (messageText) {
      return messageText;
    }

    const attachmentCount =
      message.attachmentIDs?.length
      ?? message.localAttachmentPreviews?.length
      ?? 0;
    if (attachmentCount === 1) {
      return 'Sent an attachment';
    }
    if (attachmentCount > 1) {
      return `Sent ${attachmentCount} attachments`;
    }
    if (shared || message.sharedPostID) {
      return 'Shared a post';
    }
    if (message.forwardedMessage) {
      return 'Forwarded a message';
    }

    return 'Sent a message';
  }

  private accessibleBoardChannelName(channelID: string): string | undefined {
    try {
      const channel = this.channelService.getChannelByID(channelID as UUIDv4);
      return channel?.kind === 'board' ? channel.name : undefined;
    } catch (caughtError) {reportError(caughtError,'channel-list.ts:500');
      return undefined;
    }
  }
}
