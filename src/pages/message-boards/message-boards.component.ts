import {ChannelCapture} from '@core/directives/channel-capture.directive';
import {imageInputType} from '@core/utils/image-input';
import {DatePipe} from '@angular/common';
import {CommunityListPresence} from '@core/services/community-list-presence.service';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {NotificationCountService} from '@core/services/notification-count.service';
import {firstPendingJoinExpiry, JOIN_REVIEW_HOST} from '@core/services/community-join-requests-client';
import {communityCatalogChanges} from '@core/services/message-board-native-changes';
import {RealtimeService} from '@core/services/realtime.service';
import {merge} from 'rxjs';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {CommunityStandingComponent} from './community-standing.component';
import {HlmCollapsibleImports} from '@spartan-ng/helm/collapsible';
import {UserService} from '@core/services/user.service';
import type {BoardUser} from '@core/interfaces/message-board';
import {PinnedChannelsService} from '@core/services/pinned-channels.service';
import {reportError} from '@core/services/report-error';
import {canOpenManagementSection, MANAGEMENT_SECTIONS} from '@core/services/community-management-access';
import {CommunityRulesService} from '@core/services/community-rules.service';
import {CommunityRulesGateComponent} from '@shared/components/community-rules-gate.component';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, Injector, linkedSignal, OnDestroy, resource, signal, untracked, viewChild} from '@angular/core';
import {ChannelNotificationPreferencesService, NOTIFICATION_MUTE_DURATIONS} from '@core/services/channel-notification-preferences.service';
import {CdkDrag, CdkDragDrop, CdkDropList, moveItemInArray} from '@angular/cdk/drag-drop';
import {CdkScrollable} from '@angular/cdk/scrolling';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {ActivatedRoute, Router, RouterLink} from '@angular/router';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideArrowLeft, lucideBellOff, lucideBookOpen, lucideChevronRight, lucideGripVertical, lucideHash, lucideLogOut, lucideMenu, lucidePencil, lucidePlus, lucideSettings, lucideShare2, lucideShieldAlert, lucideTrash2, lucideTriangleAlert} from '@ng-icons/lucide';
import type {BrnDialogState} from '@spartan-ng/brain/dialog';
import {AppNotificationService} from '@core/services/app-notification.service';
import {HlmAlertDialogImports} from '@spartan-ng/helm/alert-dialog';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmDropdownMenuImports} from '@spartan-ng/helm/dropdown-menu';
import {HlmEmptyImports} from '@spartan-ng/helm/empty';
import {HlmFieldImports} from '@spartan-ng/helm/field';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmSidebarImports, HlmSidebarService} from '@spartan-ng/helm/sidebar';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {HlmSwitchImports} from '@spartan-ng/helm/switch';
import {HlmTextareaImports} from '@spartan-ng/helm/textarea';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import type {BoardChannel, BoardChannelGroup} from '@core/interfaces/message-board';
import {CallRuntimeService} from '@core/services/call-runtime.service';
import {MessageBoardService, type ChannelCreationOptions, type ChannelCreationProgress} from '@core/services/message-board.service';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from '@core/services/file-access/opaque-handle-picker';
import {SidebarSwipe} from '@core/directives/sidebar-swipe.directive';
import {
  ChannelDisplay,
  type ChannelPage,
  isChannelPage,
} from '@shared/components/channel-display/channel-display.component';
import {ChannelList} from '@shared/components/channel-list/channel-list.component';
import {ChannelName} from '@shared/components/channel-name/channel-name.component';
import {CommunityCard} from '@shared/components/community-card/community-card.component';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {CommunityActionDialogs} from '@shared/components/community-action-dialogs/community-action-dialogs.component';

const SELECTED_CHANNEL_ID_QUERY_PARAM = 'selectedChannelID';
const CHANNEL_TAB_QUERY_PARAM = 'tab';
const SELECTED_MESSAGE_ID_QUERY_PARAM = 'selectedMessageID';
const VIEW_QUERY_PARAM = 'view';

@Component({
  selector: 'app-message-boards',
  imports: [ChannelCapture, DatePipe, SkeletonLayout, CommunityStandingComponent, CommunityRulesGateComponent,
    ReactiveFormsModule,
    RouterLink,
    CdkDrag,
    CdkDropList,
    CdkScrollable,
    NgIcon,
    HlmAlertDialogImports,
    HlmButtonImports,
    HlmDialogImports,
    HlmDropdownMenuImports,
    HlmEmptyImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSidebarImports,
    HlmSpinnerImports,
    HlmSwitchImports,
    HlmTextareaImports,
    HlmTooltipImports,
    SidebarSwipe,
    ChannelDisplay,
    ChannelList,
    ChannelName,
    CommunityCard,
    UserDisplay,
    HlmCollapsibleImports,
    CommunityActionDialogs,
  ],
  providers: [provideIcons({lucideArrowLeft, lucideBellOff, lucideBookOpen, lucideChevronRight, lucideGripVertical, lucideHash, lucideLogOut, lucideMenu, lucidePencil, lucidePlus, lucideSettings, lucideShare2, lucideShieldAlert, lucideTrash2, lucideTriangleAlert})],
  templateUrl: './message-boards.component.html',
  styleUrl: './message-boards.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageBoards implements OnDestroy {
  protected readonly reportNotifications = inject(NotificationCountService);
  private readonly appNotifications = inject(AppNotificationService);
  readonly rulesContentVisible = linkedSignal<{community: string | undefined; blocked: boolean}, boolean>({
    source: () => ({community: this.boards.prototype.activeCommunity()?.community_id, blocked: this.rulesGate.blocked()}),
    computation: (current, previous) => !current.blocked || (!!current.community && current.community === previous?.source.community && previous.value),
  });
  readonly rulesGate = inject(CommunityRulesService);
  readonly boards = inject(MessageBoardService);
  protected readonly accountUser = inject(UserService).myUser;
  private readonly injector = inject(Injector);
  private readonly reviewScope = computed(() => this.boards.hasCommunityPermission(16) || this.boards.hasCommunityPermission(17)
    ? this.boards.prototype.activeCommunity()?.community_id : undefined);
  private readonly reviewRevision = signal(0);
  private readonly pendingJoinExpiry = resource({
    params: () => {
      const scope = this.reviewScope();
      return scope ? {scope, revision:this.reviewRevision()} : undefined;
    },
    loader: ({params,abortSignal}) => firstPendingJoinExpiry(this.injector.get(JOIN_REVIEW_HOST),params.scope,abortSignal),
  });
  protected readonly managementAttention = computed(() => this.pendingJoinExpiry.hasValue() && this.pendingJoinExpiry.value()>Date.now());
  readonly communityPresence = inject(CommunityListPresence);
  readonly supportVisible = signal(false);
  readonly membersVisible = signal(false);
  private readonly memberRoles = inject(CommunityRoleIconsService);
  readonly memberGroups = computed(() => {
    const groups = new Map<string, {id: string; name: string; position: number; iconUrl: string | null; users: BoardUser[]}>();
    for (const user of this.boards.communityUsers()) {
      const role = this.memberRoles.groupForMember(String(user.userID).replace(/^profile05_/u, '')) ?? this.memberRoles.everyoneGroup();
      const key = role?.id ?? 'everyone';
      let group = groups.get(key);
      if (!group) {
        group = {id: key, name: role?.name ?? 'everyone', position: role?.position ?? -1, iconUrl: role?.iconUrl ?? null, users: []};
        groups.set(key, group);
      }
      group.users.push(user);
    }
    return [...groups.values()].sort((a, b) => b.position - a.position);
  });
  readonly pins = inject(PinnedChannelsService);
  readonly editingPinnedChannels = signal(false);

  openPinnedChannelsDialog(): void {
    if (!this.pins.ready() || this.pins.saving()) return;
    this.editingPinnedChannels.set(true);
    this.selectedEditChannelGroup.set(null);
    this.editChannelGroupForm.reset({name: 'Pinned channels', description: ''});
    const channels = new Map(this.boards.communityChannels().map(channel => [channel.channelID, channel]));
    this.orderedGroupChannels.set(this.pins.preferences().channelIDs.flatMap(id => channels.get(id) ?? []));
    this.editChannelGroupDialogState.set('open');
  }

  readonly canOpenManagement = computed(() => MANAGEMENT_SECTIONS.some(section =>
    canOpenManagementSection(section, bit => this.boards.hasCommunityPermission(bit))));
  readonly availableRules = computed(() => {
    const rules = this.rulesGate.rules();
    return !this.rulesGate.blocked() && rules?.revision && rules.markdown.trim() ? rules : null;
  });
  readonly rulesDialogState = linkedSignal<string | null, BrnDialogState>({
    source: () => this.availableRules() ? this.boards.prototype.activeCommunity()?.community_id ?? null : null,
    computation: (scope, previous) => scope && scope === previous?.source ? previous.value : 'closed',
  });
  readonly warningChoices = linkedSignal({
    source: () => this.boards.nsfwWarningChannel()?.channelID,
    computation: () => ({disableAll: false, disableChannel: false}),
  });

  changeWarningChoices(change: Partial<{disableAll: boolean; disableChannel: boolean}>): void {
    this.warningChoices.update(value => ({...value, ...change}));
  }
  readonly calls = inject(CallRuntimeService);
  readonly notifications = inject(ChannelNotificationPreferencesService);
  readonly muteOptions = NOTIFICATION_MUTE_DURATIONS;
  readonly communityMutedUntil = computed(() => this.notifications.mutedUntil(this.boards.prototype.activeCommunity()?.community_id ?? ''));

  async loadNotificationPreferences(): Promise<void> {
    if (!await this.notifications.load()) this.appNotifications.sendAppNotification({level: 'error', message: this.notifications.error()});
  }

  async setCommunityMute(duration: number | null): Promise<void> {
    const communityID = this.boards.prototype.activeCommunity()?.community_id;
    if (!communityID) return;
    if (await this.notifications.setCommunityMute(communityID, duration)) {
      this.appNotifications.sendAppNotification({level: 'success', message: duration === null ? 'Community mute removed.' : 'Community notifications muted.'});
    } else {
      this.appNotifications.sendAppNotification({level: 'error', message: this.notifications.error() || 'Could not save notification settings. Please try again.'});
    }
  }
  private readonly communityActions = viewChild(CommunityActionDialogs);

  openCommunityAction(action: 'share' | 'leave'): void {
    const community = this.boards.prototype.activeCommunity();
    if (!community || this.boards.prototype.busy()) return;
    if (action === 'share') this.communityActions()?.requestShare(community);
    else this.communityActions()?.requestLeave(community);
  }

  async leaveCommunity(communityId: string): Promise<void> {
    if (await this.boards.prototype.leaveCommunity(communityId)) {
      await this.router.navigate(['/community-hub']);
    } else {
      this.appNotifications.sendAppNotification({level: 'error', message: this.boards.prototype.error() ?? 'Could not leave the community. Please try again.'});
    }
  }
  protected readonly sidebar = inject(HlmSidebarService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly requestedChannelID = signal<string | null>(null);
  readonly channelTab = signal<ChannelPage>('messages');
  readonly selectedMessageID = signal<string | null>(null);
  private pendingChannelTab: ChannelPage | null = null;
  readonly createChannelDialogState = signal<BrnDialogState>('closed');
  readonly createChannelPending = signal(false);
  readonly pickingChannelIcon = signal(false);
  readonly createChannelOptions = signal<ChannelCreationOptions>({nsfw: false, callingEnabled: true, anonymous: false, icon: null});
  readonly createChannelError = signal('');
  creationProgress: ChannelCreationProgress = {};
  private readonly iconPicker = inject(TRUSTED_OPAQUE_HANDLE_PICKER);
  private readonly destroyRef = inject(DestroyRef);
  private creationGeneration = 0;
  readonly createChannelGroupDialogState = signal<BrnDialogState>('closed');
  readonly createChannelGroupPending = signal(false);
  readonly editChannelGroupsDialogState = signal<BrnDialogState>('closed');
  readonly editChannelGroupsPending = signal(false);
  readonly editChannelGroupDialogState = signal<BrnDialogState>('closed');
  readonly editChannelGroupPending = signal(false);
  readonly deleteChannelGroupDialogState = signal<BrnDialogState>('closed');
  readonly deleteChannelGroupPending = signal(false);
  readonly selectedCreateChannelGroup = signal<BoardChannelGroup | null>(null);
  readonly selectedEditChannelGroup = signal<BoardChannelGroup | null>(null);
  readonly orderedChannelGroups = signal<readonly BoardChannelGroup[]>([]);
  readonly orderedGroupChannels = signal<readonly BoardChannel[]>([]);
  readonly channelNameMaxLength = 80;
  readonly channelDescriptionMaxLength = 512;
  readonly createChannelForm = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(this.channelNameMaxLength)],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(this.channelDescriptionMaxLength)],
    }),
  });
  readonly createChannelGroupForm = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(this.channelNameMaxLength)],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(this.channelDescriptionMaxLength)],
    }),
  });
  readonly editChannelGroupForm = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(this.channelNameMaxLength)],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(this.channelDescriptionMaxLength)],
    }),
  });

  constructor() {
    const refreshAttention = () => this.reviewRevision.update(n => n+1);
    const reviewChanges = merge(communityCatalogChanges(this.reviewScope), inject(RealtimeService).onEvent('profile.notifications.changed'));
    effect(onCleanup => {
      if (!this.reviewScope()) return;
      const subscription = reviewChanges.subscribe(refreshAttention);
      onCleanup(() => subscription.unsubscribe());
    });
    effect(onCleanup => {
      const expires = this.pendingJoinExpiry.hasValue() ? this.pendingJoinExpiry.value() : 0;
      if (expires && Number.isFinite(expires)) {
        const timer=setTimeout(refreshAttention,Math.min(2147483647,Math.max(0,expires-Date.now())));
        onCleanup(()=>clearTimeout(timer));
      }
    });
    const communityScope = computed(() => {
      const profile = this.boards.prototype.profile();
      return JSON.stringify([this.boards.ui.authenticatedTransition(), profile?.identity_id, profile?.device_id, profile?.network_id,
        this.boards.prototype.activeCommunity()?.community_id]);
    });
    let previousScope: string | null = null;
    let resumePending = false;
    effect(() => {
      const scope = communityScope();
      if (!this.boards.ui.unlocked() || this.boards.ui.changingCommunity()) {resumePending = true; return;}
      if (scope === previousScope && !resumePending) return;
      resumePending = false;
      previousScope = scope;
      // One owner initializes both startup and retained community navigation,
      // after creation/selection settles and the destination metadata agrees.
      untracked(() => void this.initializePage());
    });
    effect(onCleanup => {
      const scope = communityScope();
      const attempts = this.boards.channelRecoveryAttempts();
      const current = () => !this.destroyRef.destroyed && scope === communityScope() &&
        this.boards.ui.unlocked() && !this.boards.ui.changingCommunity() && !!this.boards.prototype.activeCommunity();
      if (!attempts || !current()) return;
      const timer = setTimeout(() => {
        if (current() && attempts === this.boards.channelRecoveryAttempts()) void this.boards.refreshChannels(true);
      }, Math.min(1000 * 2 ** Math.min(attempts - 1, 5), 30000));
      onCleanup(() => clearTimeout(timer));
    });
    // A remembered desktop channel can arrive after the first login page.
    // Recheck the preference before selecting so a manual choice wins.
    effect(() => {
      const pending = this.pendingChannelRestore();
      if (!pending || !this.boards.communityChannels().some(row => row.channelID === pending)) return;
      untracked(() => {
        this.pendingChannelRestore.set(null);
        if (!this.requestedChannelID() && pending === this.rememberedChannel()) this.applyRequestedChannel();
      });
    });
    let recoveringCatalog = false;
    effect(() => {
      if (this.boards.channelLoadState() !== 'ready') {recoveringCatalog = true;return;}
      if (!recoveringCatalog) return;
      recoveringCatalog = false;
      untracked(() => {this.applyRequestedChannel();void this.boards.ensureMessages();});
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((queryParams) => {
      this.supportVisible.set(queryParams.get(VIEW_QUERY_PARAM) === 'community-standing');
      this.requestedChannelID.set(queryParams.get(SELECTED_CHANNEL_ID_QUERY_PARAM));
      const selectedMessageID = queryParams.get(SELECTED_MESSAGE_ID_QUERY_PARAM);
      this.selectedMessageID.set(selectedMessageID);
      this.channelTab.set(
        selectedMessageID === null
          ? this.toChannelPage(queryParams.get(CHANNEL_TAB_QUERY_PARAM))
          : 'messages',
      );
      this.applyRequestedChannel();
    });
  }

  toggleCommunityStanding(): void {
    void this.updateQueryParams({[VIEW_QUERY_PARAM]: this.supportVisible() ? null : 'community-standing'});
  }

  ngOnDestroy(): void {
    this.boards.releaseMessageView();
    this.boards.cancelNsfwChannel();
  }

  selectChannel(channel: BoardChannel, tab: ChannelPage = 'messages'): void {
    if (!this.boards.selectChannel(channel)) {
      this.pendingChannelTab = tab;
      return;
    }
    this.pendingChannelTab = null;
    this.rememberChannel(channel);
    this.channelTab.set(tab);
    this.selectedMessageID.set(null);
    this.sidebar.setOpenMobile(false);
    void this.boards.ensureMessages();
    void this.updateQueryParams({
      [SELECTED_CHANNEL_ID_QUERY_PARAM]: channel.channelID,
      [CHANNEL_TAB_QUERY_PARAM]: tab,
      [SELECTED_MESSAGE_ID_QUERY_PARAM]: null,
    });
  }

  async enterNsfwChannel(): Promise<void> {
    const channel = await this.boards.confirmNsfwChannel(this.warningChoices());
    if (!channel || this.destroyRef.destroyed) return;
    this.rememberChannel(channel);
    if (this.pendingChannelTab) {
      this.channelTab.set(this.pendingChannelTab);
      this.selectedMessageID.set(null);
    }
    this.pendingChannelTab = null;
    this.sidebar.setOpenMobile(false);
    void this.boards.ensureMessages();
    void this.updateQueryParams({
      [SELECTED_CHANNEL_ID_QUERY_PARAM]: channel.channelID,
      [CHANNEL_TAB_QUERY_PARAM]: this.channelTab(),
      [SELECTED_MESSAGE_ID_QUERY_PARAM]: this.selectedMessageID(),
    });
  }

  cancelNsfwChannel(): void {
    this.boards.cancelNsfwChannel();
    this.pendingChannelTab = null;
    void this.updateQueryParams({
      [SELECTED_CHANNEL_ID_QUERY_PARAM]: this.boards.selectedChannel()?.channelID ?? null,
      [SELECTED_MESSAGE_ID_QUERY_PARAM]: null,
    });
  }

  onNsfwWarningStateChanged(state: BrnDialogState): void {
    if (state === 'closed' && this.boards.nsfwWarningChannel()) this.cancelNsfwChannel();
  }

  handleChannelTabChange(channelTab: ChannelPage): void {
    this.channelTab.set(channelTab);
    if (channelTab !== 'messages') {
      this.selectedMessageID.set(null);
    }
    void this.updateQueryParams({
      [CHANNEL_TAB_QUERY_PARAM]: channelTab,
      ...(channelTab === 'messages' ? {} : {[SELECTED_MESSAGE_ID_QUERY_PARAM]: null}),
    });
  }

  handleMessageSelection(messageID: string | null): void {
    this.channelTab.set('messages');
    this.selectedMessageID.set(messageID);
    void this.updateQueryParams({
      [CHANNEL_TAB_QUERY_PARAM]: 'messages',
      [SELECTED_MESSAGE_ID_QUERY_PARAM]: messageID,
    });
  }

  openCreateChannelDialog(group: BoardChannelGroup | null = null): void {
    if (!this.boards.canCreateChannels() || this.createChannelPending()) return;
    this.selectedCreateChannelGroup.set(group);
    this.resetChannelCreation();
    this.createChannelForm.reset({name: '', description: ''});
    this.createChannelDialogState.set('open');
  }

  onCreateChannelDialogStateChanged(state: BrnDialogState): void {
    if (this.createChannelPending() || this.pickingChannelIcon()) return;
    this.createChannelDialogState.set(state);
    if (state === 'closed' && !this.createChannelPending()) {
      this.resetChannelCreation();
      this.createChannelForm.reset({name: '', description: ''});
    }
  }

  private resetChannelCreation(): void {
    this.creationGeneration++;
    this.creationProgress = {};
    this.createChannelOptions.set({nsfw: false, callingEnabled: true, anonymous: false, icon: null});
    this.createChannelError.set('');
    this.createChannelForm.enable({emitEvent: false});
  }

  changeChannelOptions(value: Partial<ChannelCreationOptions>): void {
    if (this.createChannelPending() || this.creationProgress.channelID) return;
    this.createChannelOptions.update(options => ({...options, ...value}));
  }

  async pickChannelIcon(): Promise<void> {
    if (this.createChannelPending() || this.pickingChannelIcon() || this.creationProgress.channelID) return;
    const generation = this.creationGeneration;
    this.pickingChannelIcon.set(true);
    this.createChannelError.set('');
    try {
      const picked = await this.iconPicker.pickAttachment(undefined, 'channel-icon');
      if (this.destroyRef.destroyed || generation !== this.creationGeneration || picked.kind === 'cancelled') return;
      if (picked.kind !== 'selected') throw new Error('The image picker is unavailable.');
      if (!imageInputType(picked.displayName ?? '', picked.mediaType ?? '')
        || BigInt(picked.declaredSize) < 1n || BigInt(picked.declaredSize) > 2n * 1024n * 1024n) {
        throw new Error('Choose a supported image no larger than 2 MB.');
      }
      this.createChannelOptions.update(options => ({...options, icon: picked}));
    } catch (error) {reportError(error,'message-boards.component.ts:354');
      if (!this.destroyRef.destroyed && generation === this.creationGeneration) {
        this.createChannelError.set(error instanceof Error ? error.message : 'The image could not be selected.');
      }
    } finally { this.pickingChannelIcon.set(false); }
  }

  async createChannel(): Promise<void> {
    this.createChannelForm.markAllAsTouched();
    if (this.createChannelForm.invalid || this.createChannelPending() || this.pickingChannelIcon()) return;
    const {name, description} = this.createChannelForm.getRawValue();
    const generation = this.creationGeneration;
    this.createChannelPending.set(true);
    this.createChannelError.set('');
    this.createChannelForm.disable({emitEvent: false});
    try {
      const created = await this.boards.createChannel(
        name,
        description,
        this.selectedCreateChannelGroup()?.channelGroupID ?? null,
        this.boards.canManageChannels() ? this.createChannelOptions() : undefined,
        this.creationProgress,
      );
      if (this.destroyRef.destroyed || generation !== this.creationGeneration) return;
      if (!created) {
        this.reportChannelCreationFailure();
        return;
      }
      const channelID = this.creationProgress.channelID;
      this.createChannelDialogState.set('closed');
      this.resetChannelCreation();
      this.createChannelForm.reset({name: '', description: ''});
      this.channelTab.set('messages');
      if (channelID) {
        void this.updateQueryParams({
          [SELECTED_CHANNEL_ID_QUERY_PARAM]: channelID,
          [CHANNEL_TAB_QUERY_PARAM]: 'messages',
          [SELECTED_MESSAGE_ID_QUERY_PARAM]: null,
        });
      }
    } catch (caughtError) {reportError(caughtError,'message-boards.component.ts:394');
      if (!this.destroyRef.destroyed && generation === this.creationGeneration) this.reportChannelCreationFailure();
    } finally {
      if (!this.creationProgress.channelID) this.createChannelForm.enable({emitEvent: false});
      this.createChannelPending.set(false);
    }
  }

  private reportChannelCreationFailure(): void {
    const message = this.creationProgress.created
      ? 'The board was created, but its setup is incomplete. Retry to finish setting up the same board.'
      : 'The message board could not be created. Retry to check the same request.';
    this.createChannelError.set(message);
    this.appNotifications.sendAppNotification({level: 'error', message: message, important: true});
  }

  openCreateChannelGroupDialog(): void {
    if (!this.boards.canManageChannelGroups() || this.createChannelGroupPending()) return;
    this.createChannelGroupForm.reset({name: '', description: ''});
    this.createChannelGroupDialogState.set('open');
  }

  async createChannelGroup(): Promise<void> {
    this.createChannelGroupForm.markAllAsTouched();
    if (this.createChannelGroupForm.invalid || this.createChannelGroupPending()) return;
    this.createChannelGroupPending.set(true);
    this.createChannelGroupForm.disable({emitEvent: false});
    try {
      const {name, description} = this.createChannelGroupForm.getRawValue();
      if (!await this.boards.createChannelGroup(name, description)) {
        this.appNotifications.sendAppNotification({level: 'error', message: 'The channel group could not be created.', important: true});
        return;
      }
      this.createChannelGroupDialogState.set('closed');
    } finally {
      this.createChannelGroupForm.enable({emitEvent: false});
      this.createChannelGroupPending.set(false);
    }
  }

  openEditChannelGroupsDialog(): void {
    if (!this.boards.canManageChannelGroups()) return;
    this.orderedChannelGroups.set([...this.boards.channelGroups()]);
    this.editChannelGroupsDialogState.set('open');
  }

  reorderChannelGroups(event: CdkDragDrop<readonly BoardChannelGroup[]>): void {
    const groups = [...this.orderedChannelGroups()];
    moveItemInArray(groups, event.previousIndex, event.currentIndex);
    this.orderedChannelGroups.set(groups);
  }

  async saveChannelGroupOrder(): Promise<void> {
    if (this.editChannelGroupsPending()) return;
    this.editChannelGroupsPending.set(true);
    try {
      if (!await this.boards.reorderChannelGroups(
        this.orderedChannelGroups().map((group) => group.channelGroupID),
        this.orderedChannelGroups()[0]?.revision,
      )) {
        this.appNotifications.sendAppNotification({level: 'error', message: 'The channel group order could not be saved.', important: true});
        return;
      }
      this.editChannelGroupsDialogState.set('closed');
    } finally {
      this.editChannelGroupsPending.set(false);
    }
  }

  openEditChannelGroupDialog(group: BoardChannelGroup | null): void {
    if (!this.boards.canManageChannelGroups()) return;
    this.editingPinnedChannels.set(false);
    this.selectedEditChannelGroup.set(group);
    this.editChannelGroupForm.reset({
      name: group?.name ?? 'Uncategorized',
      description: group?.description ?? '',
    });
    this.orderedGroupChannels.set(
      [...this.boards.communityChannels()]
        .filter((channel) => (channel.channelGroupID ?? null) === (group?.channelGroupID ?? null))
        .sort((left, right) => (left.position ?? 0) - (right.position ?? 0)),
    );
    this.editChannelGroupDialogState.set('open');
  }

  reorderGroupChannels(event: CdkDragDrop<readonly BoardChannel[]>): void {
    const channels = [...this.orderedGroupChannels()];
    moveItemInArray(channels, event.previousIndex, event.currentIndex);
    this.orderedGroupChannels.set(channels);
  }

  async updateChannelGroup(): Promise<void> {
    this.editChannelGroupForm.markAllAsTouched();
    if (this.editChannelGroupForm.invalid || this.editChannelGroupPending()) return;
    const group = this.selectedEditChannelGroup();
    this.editChannelGroupPending.set(true);
    this.editChannelGroupForm.disable({emitEvent: false});
    try {
      if (this.editingPinnedChannels()) {
        if (await this.pins.reorder(this.orderedGroupChannels().map(channel => channel.channelID))) {
          this.editChannelGroupDialogState.set('closed');
        } else this.appNotifications.sendAppNotification({level: 'error', message: this.pins.error() || 'Pinned channels could not be saved.'});
        return;
      }
      const channelOrderSaved = await this.boards.reorderChannels(
        group?.channelGroupID ?? null,
        this.orderedGroupChannels().map((channel) => channel.channelID),
        this.orderedGroupChannels(),
      );
      if (!channelOrderSaved) {
        this.appNotifications.sendAppNotification({level: 'error', message: 'The channel group could not be saved.', important: true});
        return;
      }
      const {name, description} = this.editChannelGroupForm.getRawValue();
      const groupSaved = group === null || (name.trim() === group.name && description.trim() === group.description) || await this.boards.updateChannelGroup(
        group.channelGroupID,
        name,
        description,
        group.revision,
      );
      if (!groupSaved) {
        this.appNotifications.sendAppNotification({level: 'error', message: 'The channel group could not be saved.', important: true});
        return;
      }
      this.editChannelGroupDialogState.set('closed');
    } finally {
      this.editChannelGroupForm.enable({emitEvent: false});
      this.editChannelGroupPending.set(false);
    }
  }

  openDeleteChannelGroupDialog(): void {
    if (this.selectedEditChannelGroup() !== null) this.deleteChannelGroupDialogState.set('open');
  }

  async deleteChannelGroup(deleteChildChannels: boolean): Promise<void> {
    const group = this.selectedEditChannelGroup();
    if (group === null || this.deleteChannelGroupPending()) return;
    this.deleteChannelGroupPending.set(true);
    try {
      if (!await this.boards.deleteChannelGroup(group.channelGroupID, deleteChildChannels, group.revision)) {
        this.appNotifications.sendAppNotification({level: 'error', message: 'The channel group could not be deleted.', important: true});
        return;
      }
      this.deleteChannelGroupDialogState.set('closed');
      this.editChannelGroupDialogState.set('closed');
    } finally {
      this.deleteChannelGroupPending.set(false);
    }
  }

  private async initializePage(): Promise<void> {
    await this.boards.initialize();
    this.applyRequestedChannel();
  }

  private readonly pendingChannelRestore = signal<string | null>(null);

  private applyRequestedChannel(): void {
    const requestedChannelID = this.requestedChannelID() ?? this.rememberedChannel();
    if (requestedChannelID === null) return;
    const requestedChannel = this.boards
      .communityChannels()
      .find((channel) => channel.channelID === requestedChannelID);
    this.pendingChannelRestore.set(!requestedChannel && !this.requestedChannelID() ? requestedChannelID : null);
    if (requestedChannel === undefined) return;
    if (this.boards.selectedChannel()?.channelID === requestedChannel.channelID) {
      if (this.requestedChannelID()) this.rememberChannel(requestedChannel);
      return;
    }
    this.pendingChannelTab = null;
    if (!this.boards.selectChannel(requestedChannel)) return;
    this.rememberChannel(requestedChannel);
    void this.boards.ensureMessages();
  }

  private channelPreferenceKey(): string | null {
    const profile = this.boards.prototype.profile();
    const community = this.boards.prototype.activeCommunity()?.community_id;
    return profile?.identity_id && profile.network_id && community
      ? `pulchra:last-channel:${JSON.stringify([profile.network_id, profile.identity_id, community])}` : null;
  }

  private rememberedChannel(): string | null {
    const key = this.channelPreferenceKey();
    return key ? window.pulchraDesktop?.channelSelection?.read(key) ?? null : null;
  }

  private rememberChannel(channel: BoardChannel): void {
    if (channel.internal) return;
    const key = this.channelPreferenceKey();
    // A local presentation preference; access and content warnings still come
    // from the current catalog and the normal channel-selection path.
    if (key) window.pulchraDesktop?.channelSelection?.save(key, channel.channelID);
  }

  private updateQueryParams(
    queryParams: Partial<
      Record<
        | typeof SELECTED_CHANNEL_ID_QUERY_PARAM
        | typeof CHANNEL_TAB_QUERY_PARAM
        | typeof VIEW_QUERY_PARAM
        | typeof SELECTED_MESSAGE_ID_QUERY_PARAM,
        string | null
      >
    >,
  ): Promise<boolean> {
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
    });
  }

  private toChannelPage(value: string | null): ChannelPage {
    if (value === 'call') return 'vc';
    return isChannelPage(value) ? value : 'messages';
  }
}
