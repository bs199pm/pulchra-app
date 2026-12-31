import {SendMessageComponent} from '@shared/components/send-message/send-message';
import {ChannelMessageSubmissionService} from '@shared/components/channel-display/channel-message-submission.service';
import {MessageDraftsService, type ConversationMessageDraft} from '@core/services/message-drafts.service';
import {NgTemplateOutlet} from '@angular/common';
import {Skeleton} from '@shared/components/skeleton/skeleton';
import {reportError} from '@core/services/report-error';
import {CentralHostError} from '@pulchra/standard-library/browser';
import {
  afterNextRender,
  ChangeDetectorRef,
  Component,
  ChangeDetectionStrategy,
  computed,
  effect,
  inject,
  OnDestroy,
  signal,
  TemplateRef,
  untracked,
  viewChild
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCheckCheck,
  lucideMessageCirclePlus,
  lucideUsersRound,
  lucideX
} from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSidebarImports, HlmSidebarService } from '@spartan-ng/helm/sidebar';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';

import { CHANNEL_NAME_MAX_LENGTH } from '@core/constants/channel.constants';
import { AppTitleStrategy } from '@core/services/app-title.strategy';
import { ChannelService } from '@core/services/channel.service';
import {directThreads} from '@core/services/direct-threads';
import { ApiService } from '@core/services/api.service';
import { LoginService } from '@core/services/login.service';
import type { Channel } from '@core/services/channel.service';
import {
  UserService,
  type PublicUserProfile,
  type UserID
} from '@core/services/user.service';
import type { UUIDv4, UUIDv7 } from '@core/types/id.types';
import { toUUID, toUUIDv4, toUUIDv7 } from '@core/utils/uuid.utils';
import {
  ChannelDisplayComponent,
  isChannelPage
} from '@shared/components/channel-display/channel-display';
import type { ChannelPage } from '@shared/components/channel-display/channel-display';
import { ChannelListComponent } from '@shared/components/channel-list/channel-list';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { BrnTabsContent } from '@spartan-ng/brain/tabs';
import { ChannelHeader } from '@shared/components/channel-header/channel-header.component';
import { CHANNEL_PAGES } from '@shared/components/channel-header/channel-pages';
import { MentionUserSearchComponent } from '@shared/components/mention-user-search/mention-user-search';
import { UserDisplayComponent } from '@shared/components/user-display/user-display';
import { SidebarSwipe } from '@core/directives/sidebar-swipe';
import { DiscoverySearch } from '@shared/components/discovery-search/discovery-search';
import { HeaderContent } from '@shared/layout/header/header-content.service';

const SELECTED_CHANNEL_ID_QUERY_PARAM = 'selectedChannelID';
const CHANNEL_TAB_QUERY_PARAM = 'channelTab';
const SELECTED_MESSAGE_ID_QUERY_PARAM = 'selectedMessageID';

@Component({
  selector: 'app-messages',
  templateUrl: './messages.html',
  styleUrl: './messages.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DiscoverySearch,
    Skeleton,
    ChannelDisplayComponent,
    ChannelHeader,
    NgTemplateOutlet,
    HlmTabsImports,
    BrnTabsContent,
    SendMessageComponent,
    ChannelListComponent,
    MentionUserSearchComponent,
    UserDisplayComponent,
    NgIcon,
    HlmAlertImports,
    HlmButtonImports,
    HlmEmptyImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSidebarImports,
    HlmSpinnerImports,
    HlmTooltipImports,
    SidebarSwipe
  ],
  providers: [ChannelMessageSubmissionService, provideIcons({
    lucideCheckCheck,
    lucideMessageCirclePlus,
    lucideUsersRound,
    lucideX
  })]
})
export class MessagesComponent implements OnDestroy {
  private readonly headerContent = inject(HeaderContent);
  private readonly searchTemplate = viewChild.required<TemplateRef<unknown>>('messageHeaderSearch');
  protected openPublicSearch(query: string): void {
    void this.router.navigate(['/community-hub'], {queryParams: {q: query}});
  }
  private readonly submission = inject(ChannelMessageSubmissionService);
  private readonly drafts = inject(MessageDraftsService);
  private readonly recipientComposer = viewChild<SendMessageComponent>('recipientComposer');
  private readonly api = inject(ApiService);
  private readonly login = inject(LoginService);
  private disposed = false;
  private readonly detached = signal(false);
  readonly inboxLoading = signal(false);
  readonly inboxError = signal<string | null>(null);
  readonly channelService = inject(ChannelService);
  private readonly userService = inject(UserService);
  private readonly appTitle = inject(AppTitleStrategy);
  readonly channelTab = signal<ChannelPage>('messages');
  readonly selectedMessageID = signal<UUIDv7 | undefined>(undefined);
  readonly directMessageStarterOpen = signal(false);
  readonly userSearchQuery = signal('');
  readonly selectedUsers = signal<readonly Partial<PublicUserProfile>[]>([]);
  readonly directMessagePending = signal(false);
  readonly directMessageError = signal<string | undefined>(undefined);
  readonly markAllDirectMessagesReadPending = signal(false);
  readonly hasUnreadDirectMessages = computed(() =>
    this.channelService.hasUnreadChannels('dm')
  );
  readonly selectedUserIDs = computed(() =>
    this.selectedUsers()
      .map(user => user.userID)
      .filter((userID): userID is UserID => userID !== undefined)
  );
  readonly excludedUserIDs = computed(() => [
    ...new Set([
      ...(this.userService.myUser()?.userID
        ? [this.userService.myUser()!.userID]
        : []),
      ...this.selectedUserIDs()
    ])
  ]);
  readonly canStartDirectMessage = computed(() =>
    this.selectedUserIDs().length > 0 && !this.directMessagePending()
  );
  readonly selectedDMChannel = computed(() => {
    if (this.detached()) return undefined;
    const channel = this.channelService.selectedChannel();
    return channel?.kind === 'dm' ? channel : undefined;
  });
  private readonly updateDocumentTitle = effect(() => {
    if (this.detached()) return;
    this.appTitle.setPageTitle(this.selectedDMChannel()?.name || 'Messages');
  });
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly sidebarService = inject(HlmSidebarService);
  protected readonly requestedRecipient = signal<UserID | undefined>(undefined);
  protected readonly draftPages = CHANNEL_PAGES.filter(page => page.id !== 'vc')
    .map(page => ({...page, disabled: page.id !== 'messages' && page.id !== 'users'}));
  protected readonly draftTab = signal<ChannelPage>('messages');
  protected readonly draftGroupName = computed(() => this.selectedUsers().length > 1
    ? this.directMessageName(this.selectedUsers()) : undefined);
  protected readonly draftViewer = this.userService.myUser;
  protected readonly draftRecipient = computed(() =>
    this.directMessageStarterOpen()
      ? this.requestedRecipient() : undefined
  );
  private readonly selectedChannelIDQueryParam = signal<UUIDv4 | undefined>(undefined);

  constructor() {
    const changes = inject(ChangeDetectorRef);
    this.router.events.pipe(takeUntilDestroyed()).subscribe(event => {
      if (!(event instanceof NavigationEnd)) return;
      const away = this.router.routerState.root.firstChild !== this.route;
      if (away === this.detached()) return;
      this.detached.set(away);
      if (away) {
        // Keep the sidebar, but tear down the conversation so it cannot mark
        // messages read, play media or keep a composer active off screen.
        if (this.headerContent.search() === this.searchTemplate()) this.headerContent.search.set(null);
        if (this.channelService.selectedChannel()?.kind === 'dm') this.channelService.clearSelectedChannel();
        if (this.sidebarService.isMobile()) this.sidebarService.setOpenMobile(false);
        this.directMessageStarterOpen.set(false);
        this.selectedUsers.set([]);
        this.requestedRecipient.set(undefined);
        changes.detectChanges();
      } else {
        this.headerContent.search.set(this.searchTemplate());
        this.openMobileSidebarOnEntry();
      }
    });
    effect(onCleanup => {
      const template = this.searchTemplate();
      this.headerContent.search.set(template);
      onCleanup(() => {
        if (this.headerContent.search() === template) this.headerContent.search.set(null);
      });
    });
    effect(() => {
      const session = this.api.sessionToken();
      if (this.login.authenticated()) untracked(() => { void this.loadInbox(session); });
    });
    afterNextRender(() => this.openMobileSidebarOnEntry());

    this.route.queryParamMap
      .pipe(takeUntilDestroyed())
      .subscribe(queryParams => {
        const recipient = queryParams.get('recipient');
        this.requestedRecipient.set(undefined);
        if (recipient && /^pid_[a-z2-7]{51}[aq]$/.test(recipient) && recipient !== this.userService.myUser()?.userID) {
          const userID = toUUID(recipient);
          this.draftTab.set('messages');
          this.requestedRecipient.set(userID);
          const cached = this.userService.getUserByID(userID);
          this.selectedUsers.set([cached ?? {userID}]);
          if (!cached) {
            void this.userService.getUserProfile(userID).then(profile => {
              if (!this.disposed) this.selectedUsers.update(users => users.map(user =>
                user.userID === userID ? {...profile, userID} : user));
            }).catch(error => reportError(error, 'messages.recipient'));
          }
          this.userSearchQuery.set('');
          this.directMessageError.set(undefined);
          this.directMessageStarterOpen.set(true);
          if (this.sidebarService.isMobile()) this.sidebarService.setOpenMobile(false);
        }
        this.selectedChannelIDQueryParam.set(
          this.toSelectedChannelID(queryParams.get(SELECTED_CHANNEL_ID_QUERY_PARAM))
        );
        const selectedMessageID = this.toSelectedMessageID(
          queryParams.get(SELECTED_MESSAGE_ID_QUERY_PARAM)
        );
        this.selectedMessageID.set(selectedMessageID);
        this.channelTab.set(selectedMessageID
          ? 'messages'
          : this.toChannelTab(queryParams.get(CHANNEL_TAB_QUERY_PARAM))
        );
      });

    effect(() => {
      if (this.detached()) return;
      if (this.directMessageStarterOpen()) {
        const recipient = this.requestedRecipient();
        const selected = this.selectedUserIDs();
        if (!this.directMessagePending() && recipient && selected.length === 1 && selected[0] === recipient) {
          const existing = this.findDirectPeerChannel(this.channelService.dmChannels(), recipient);
          if (existing) {
            untracked(() => {
              // The recipient can start typing before the catalog identifies an existing DM.
              const composer = this.recipientComposer();
              if (composer?.draftRecipient() === recipient && (composer.messageText() || composer.attachments().length)) {
                const saved = this.drafts.conversationSnapshot(existing.channelID);
                this.drafts.updateConversation({
                  ...saved, channelID: existing.channelID,
                  messageText: [saved?.messageText, composer.messageText()].filter(Boolean).join('\n'),
                  attachments: [...(saved?.attachments ?? []), ...composer.attachments()],
                  silentMentions: composer.silentMentions() || saved?.silentMentions,
                });
              }
              this.selectedUsers.set([]);
              this.handleChannelSelect(existing);
            });
            return;
          }
        }
        this.channelService.clearSelectedChannel();
        return;
      }
      const selectedChannelID = this.selectedChannelIDQueryParam();
      const channels = this.channelService.dmChannels();
      if (!selectedChannelID) {
        this.channelService.clearSelectedChannel();
        return;
      }

      const group = directThreads(channels).find(rows => rows.some(row => row.channelID === selectedChannelID));
      // Preserve the explicit accept/ignore choice on a crossed request.
      const channel = group?.find(row => row.currentUserAccepted === false) ?? group?.[0];
      if (!channel) {
        this.channelService.clearSelectedChannel();
        return;
      }
      this.channelService.setSelectedChannel(channel);
    });
  }

  ngOnDestroy(): void {
    this.disposed = true;
    if (!this.detached() && this.channelService.selectedChannel()?.kind === 'dm') {
      this.channelService.clearSelectedChannel();
    }
  }

  async loadInbox(session = this.api.sessionToken()): Promise<void> {
    this.inboxLoading.set(true);
    this.inboxError.set(null);
    try {
      await Promise.all([this.userService.loadMyUser(), this.channelService.refreshDirectChannels({backgroundReadStates: true})]);
    } catch (caughtError) {reportError(caughtError,'messages.ts:190');
      if (!this.disposed && session === this.api.sessionToken()) {
        const detail = caughtError instanceof CentralHostError && caughtError.diagnosticCode
          ? ' ' + caughtError.diagnosticCode + (caughtError.correlation_id ? ' (reference ' + caughtError.correlation_id + ')' : '')
          : '';
        this.inboxError.set('Conversations could not be loaded.' + detail);
      }
    } finally {
      if (!this.disposed && session === this.api.sessionToken()) this.inboxLoading.set(false);
    }
  }

  async markAllDirectMessagesRead(): Promise<void> {
    if (
      this.markAllDirectMessagesReadPending()
      || !this.hasUnreadDirectMessages()
    ) {
      return;
    }

    this.markAllDirectMessagesReadPending.set(true);
    try {
      await this.channelService.markAllChannelsReadInApi('dm');
    } finally {
      this.markAllDirectMessagesReadPending.set(false);
    }
  }

  private openMobileSidebarOnEntry(): void {
    if (this.sidebarService.isMobile() && !this.directMessageStarterOpen() && !this.selectedChannelIDQueryParam()) {
      this.sidebarService.setOpenMobile(true);
    }
  }

  handleChannelSelect(channel: Channel): void {
    const hadSelectedMessage = this.selectedMessageID() !== undefined;
    this.directMessageStarterOpen.set(false);
    this.selectedChannelIDQueryParam.set(channel.channelID);
    this.channelTab.set('messages');
    this.selectedMessageID.set(undefined);
    void this.updateQueryParams({
      [SELECTED_CHANNEL_ID_QUERY_PARAM]: channel.channelID,
      [CHANNEL_TAB_QUERY_PARAM]: 'messages',
      ...(hadSelectedMessage ? { [SELECTED_MESSAGE_ID_QUERY_PARAM]: null } : {})
    });
  }

  openDirectMessageStarter(): void {
    if (this.requestedRecipient()) {
      this.requestedRecipient.set(undefined);
      this.selectedUsers.set([]);
      this.directMessageError.set(undefined);
    }
    const hadSelectedMessage = this.selectedMessageID() !== undefined;
    this.directMessageStarterOpen.set(true);
    this.selectedChannelIDQueryParam.set(undefined);
    this.channelTab.set('messages');
    this.selectedMessageID.set(undefined);
    this.channelService.clearSelectedChannel();
    if (this.sidebarService.isMobile()) {
      this.sidebarService.setOpenMobile(false);
    }
    void this.updateQueryParams({
      [SELECTED_CHANNEL_ID_QUERY_PARAM]: null,
      [CHANNEL_TAB_QUERY_PARAM]: 'messages',
      ...(hadSelectedMessage ? { [SELECTED_MESSAGE_ID_QUERY_PARAM]: null } : {})
    });
  }

  handleChannelTabChange(channelTab: ChannelPage): void {
    this.channelTab.set(channelTab);
    if (channelTab !== 'messages') {
      this.selectedMessageID.set(undefined);
    }
    void this.updateQueryParams({
      [CHANNEL_TAB_QUERY_PARAM]: channelTab,
      ...(channelTab !== 'messages'
        ? { [SELECTED_MESSAGE_ID_QUERY_PARAM]: null }
        : {})
    });
  }

  handleSelectedMessageIDChange(messageID: UUIDv7 | undefined): void {
    this.selectedMessageID.set(messageID);
    void this.updateQueryParams({
      [SELECTED_MESSAGE_ID_QUERY_PARAM]: messageID ?? null
    });
  }

  handleDirectMessageIgnored(channelID: UUIDv4): void {
    if (this.selectedChannelIDQueryParam() !== channelID) {
      return;
    }

    const hadSelectedMessage = this.selectedMessageID() !== undefined;
    this.selectedChannelIDQueryParam.set(undefined);
    this.selectedMessageID.set(undefined);
    this.channelService.clearSelectedChannel();
    void this.updateQueryParams({
      [SELECTED_CHANNEL_ID_QUERY_PARAM]: null,
      ...(hadSelectedMessage ? { [SELECTED_MESSAGE_ID_QUERY_PARAM]: null } : {})
    });
  }

  setUserSearchQuery(value: string): void {
    if (this.directMessagePending()) {
      return;
    }
    this.userSearchQuery.set(value);
    this.directMessageError.set(undefined);
  }

  selectUser(user: Partial<PublicUserProfile>): void {
    const userID = user.userID;
    if (
      this.directMessagePending()
      || !userID
      || userID === this.userService.myUser()?.userID
      || this.selectedUserIDs().includes(userID)
    ) {
      return;
    }

    this.selectedUsers.update(users => [...users, user]);
    this.userSearchQuery.set('');
    this.directMessageError.set(undefined);
  }

  removeSelectedUser(userID: UserID): void {
    if (this.directMessagePending()) {
      return;
    }

    this.selectedUsers.update(users =>
      users.filter(user => user.userID !== userID)
    );
    this.directMessageError.set(undefined);
  }

  async startDirectMessage(firstMessage?: Omit<ConversationMessageDraft, 'channelID'>): Promise<void> {
    if (firstMessage && (this.inboxLoading() || this.inboxError())) return;
    const session = this.api.sessionToken();
    const assertSession = () => {
      if (session !== this.api.sessionToken()) throw new Error('The account session changed.');
    };
    const selectedUsers = this.selectedUsers().filter(
      (user): user is Partial<PublicUserProfile> & { userID: UserID } =>
        user.userID !== undefined
    );
    if (selectedUsers.length === 0 || this.directMessagePending()) {
      return;
    }

    if (!firstMessage && selectedUsers.length > 1) {
      this.directMessageStarterOpen.set(true);
      this.userSearchQuery.set('');
      this.draftTab.set('messages');
      this.requestedRecipient.set(selectedUsers[0].userID);
      return;
    }

    const open = (channel: Channel) => {
      if (firstMessage) {
        void this.submission.submit({...firstMessage, channelID: channel.channelID}, () => {});
        if (this.draftRecipient() !== selectedUsers[0].userID) return;
      }
      if (this.disposed || this.detached()) return;
      this.selectedUsers.set([]);
      this.userSearchQuery.set('');
      this.channelService.setSelectedChannel(channel);
      this.handleChannelSelect(channel);
    };
    this.directMessagePending.set(true);
    this.directMessageError.set(undefined);
    let createdChannel: Channel | undefined;

    try {
      if (selectedUsers.length === 1) {
        const existingChannel = await this.existingDirectMessageWithUser(
          selectedUsers[0].userID
        );
        assertSession();
        if (existingChannel) {
          if (
            existingChannel.currentUserAccepted === false
            || existingChannel.currentUserIgnoredAtMessageSequence !== undefined
          ) {
            await this.channelService.acceptChannelMembershipInApi(
              existingChannel.channelID
            );
            assertSession();
          }

          open(existingChannel);
          return;
        }
      }

      createdChannel = await this.channelService.createChannelInApi({
        kind: 'dm',
        dmType: selectedUsers.length === 1 ? 'direct' : 'group',
        name: this.directMessageName(selectedUsers),
        restricted: true
      });
      assertSession();
      await Promise.all(
        selectedUsers.map(user =>
          this.channelService.addChannelMemberInApi(createdChannel!.channelID, {
            userID: user.userID,
            historyAccess: { mode: 'all' }
          })
        )
      );
      assertSession();

      open(createdChannel);
    } catch (error) {reportError(error,'messages.ts:381');
      if (session !== this.api.sessionToken()) return;
      if (createdChannel) {
        try {
          await this.channelService.deleteChannelFromApi(createdChannel.channelID);
        } catch (caughtError) {reportError(caughtError,'messages.ts:386');
          // Preserve the original creation error for the user.
        }
      }
      this.directMessageError.set(
        this.toErrorMessage(error, 'Failed to start the direct message.')
      );
    } finally {
      this.directMessagePending.set(false);
    }
  }

  private findDirectPeerChannel(channels: readonly Channel[], recipient: UserID): Channel | undefined {
    const viewer = this.userService.myUser()?.userID;
    return directThreads(channels).find(([channel]) =>
      this.channelService.directMessagePictureUserID(channel, viewer) === recipient)?.[0];
  }

  private async existingDirectMessageWithUser(
    userID: UserID
  ): Promise<Channel | undefined> {
    const currentUserID = this.userService.myUser()?.userID;
    if (!currentUserID) {
      return undefined;
    }

    const directMessages = this.channelService.channels()
      .filter(channel => channel.kind === 'dm' && channel.dmType === 'direct');
    const known = this.findDirectPeerChannel(directMessages, userID);
    if (known) return known;
    await Promise.all(
      directMessages.map(channel =>
        this.channelService.loadChannelMembersFromApi(channel.channelID)
      )
    );

    return directMessages.find(channel => {
      const participantUserIDs = new Set(
        this.channelService.channelMembers()
          .filter(member => member.channelID === channel.channelID)
          .map(member => member.userID)
      );
      return participantUserIDs.size === 2
        && participantUserIDs.has(currentUserID)
        && participantUserIDs.has(userID);
    });
  }

  private updateQueryParams(
    queryParams: Partial<Record<
      | typeof SELECTED_CHANNEL_ID_QUERY_PARAM
      | typeof CHANNEL_TAB_QUERY_PARAM
      | typeof SELECTED_MESSAGE_ID_QUERY_PARAM,
      string | null
    >>
  ): Promise<boolean> {
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams: this.route.snapshot.queryParamMap.has('recipient') ? {...queryParams, recipient: null} : queryParams,
      replaceUrl: this.route.snapshot.queryParamMap.has('recipient'),
      queryParamsHandling: 'merge'
    });
  }

  private toSelectedChannelID(value: string | null): UUIDv4 | undefined {
    if (!value) {
      return undefined;
    }
    try {
      return toUUIDv4(value);
    } catch (caughtError) {reportError(caughtError,'messages.ts:447');
      return undefined;
    }
  }

  private toSelectedMessageID(value: string | null): UUIDv7 | undefined {
    if (!value) {
      return undefined;
    }
    try {
      return toUUIDv7(value);
    } catch (caughtError) {reportError(caughtError,'messages.ts:458');
      return undefined;
    }
  }

  private toChannelTab(value: string | null): ChannelPage {
    return isChannelPage(value) ? value : 'messages';
  }

  private directMessageName(
    users: readonly Partial<PublicUserProfile>[]
  ): string {
    const fallback = users.length === 1 ? 'Direct message' : 'Group direct message';
    const names = users
      .map(user => user.displayName || user.username)
      .filter((name): name is NonNullable<typeof name> => Boolean(name));
    const name = names.length === users.length ? names.join(', ') : fallback;
    return name.slice(0, CHANNEL_NAME_MAX_LENGTH).trim() || fallback;
  }

  private toErrorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
  }
}
