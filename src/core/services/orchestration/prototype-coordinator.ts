import {AccountPresenceService} from '../account-presence.service';
import {CentralHostError} from '@pulchra/standard-library/browser';
import {accountTransition} from '@core/services/standard-library-bridge';
import {CommunityBranding} from './community-branding';
import {CommunityDiscovery} from './community-discovery';
import {CommunityInvitations} from './community-invitations';
import {PrototypeConnection} from './prototype-connection';
import {PrototypeWorkflow} from './prototype-workflow';
export type {CommunityImageProgress} from './community-branding';
import {reportError} from '@core/services/report-error';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  AutomaticSetupState,
  CommunityJoinRequest,
  PendingCommunitySummary,
  CommunityImagePickResult,
  CommunityInviteApprovalMode,
  CommunityRealtimeProfile,
  CommunitySummary,
  CommunityBrandingUpdate,
  CreateLocalCommunityInput,
  PROTOTYPE_CLIENT,
  PrototypeProfileState,
} from '@core/interfaces/prototype-api';
import {NativeDialogTracker} from '@core/services/native-dialog-tracker';
import {isAutomaticSetupState} from '@core/services/sdk-prototype-client';
import {UiCoordinator} from './ui-coordinator';
import {LOCAL_DELETION_CHANGES, MESSAGE_BOARD_NATIVE_CHANGES, NATIVE_PRESENCE_CHANGES, NATIVE_CATALOG_CHANGES} from '../message-board-native-changes';

@Injectable({ providedIn: 'root' })
export class PrototypeCoordinator {
  private readonly client = inject(PROTOTYPE_CLIENT);
  private readonly deletionChanges = inject(LOCAL_DELETION_CHANGES);
  private readonly nativeDialogs = inject(NativeDialogTracker);
  private readonly ui = inject(UiCoordinator);
  private readonly nativeChanges = inject(MESSAGE_BOARD_NATIVE_CHANGES);
  private readonly catalogChanges = inject(NATIVE_CATALOG_CHANGES);
  private readonly presenceChanges = inject(NATIVE_PRESENCE_CHANGES);
  private readonly openingBoard = signal(false);
  readonly boardOpening = this.openingBoard.asReadonly();
  finishLogin(): void {
    if (!this.openingBoard()) return;
    this.openingBoard.set(false);
    void this.pollAutomaticSetup(true);
  }

  private readonly presenceRefresh = effect((onCleanup) => {
    const profile = this.profileState();
    this.ui.unlockReceipt();
    if (this.openingBoard() || !this.ui.unlocked() || profile?.state !== 'ready' || !profile.network_id) return;
    let stopped = false, running = false, pending = false;
    const refresh = async () => {
      pending = true;
      if (running) return;
      running = true;
      try {
        while (pending && !stopped && this.ui.unlocked()) {
          pending = false;
          await this.refreshCommunityRealtime();
        }
      } finally { running = false; }
    };
    const subscription = this.presenceChanges.subscribe(() => void refresh());
    const membershipSubscription = this.catalogChanges.subscribe(scopes => {
      if (scopes === null || scopes.includes(profile.network_id!)) void refresh();
    });
    onCleanup(() => { stopped = true;subscription.unsubscribe();membershipSubscription.unsubscribe(); });
    // Reload after status/focus refreshes even without a peer notification.
    // The previous snapshot remains visible only within the same unlocked scope.
    untracked(() => void refresh());
  });
  // Branding can change while any community view is open, including the hub.
  // Keep this account-scoped instead of depending on the community sheet.
  private readonly hasCommunityCatalog = computed(() => this.communitiesState().length > 0);
  private readonly brandingRefresh = effect((onCleanup) => {
    // The authenticated hub can have a community catalog without an unlocked
    // community Core. Lock/logout clears that catalog in clearProtectedState.
    const hasCatalog = this.hasCommunityCatalog();
    if (this.openingBoard() || (!this.ui.unlocked() && !hasCatalog)) return;
    const subscription=this.nativeChanges.subscribe(()=>void this.refreshCommunityUnreadCounts());
    const catalogSubscription = hasCatalog ? this.catalogChanges.subscribe(scopes => {
      if (scopes === null || this.communitiesState().some(row => scopes.includes(row.community_id))) {
        void this.refreshCommunityUnreadCounts();
      }
    }) : undefined;
    onCleanup(()=>{subscription.unsubscribe();catalogSubscription?.unsubscribe();});
  });
  private unreadRefreshInFlight = false;
  private unreadRefreshPending = false;
  private readonly resumeCatalogRefresh = effect(() => {
    if (!this.openingBoard() && !this.busyState()) untracked(() => {
      if (this.unreadRefreshPending) void this.refreshCommunityUnreadCounts();
    });
  });
  private readonly profileState = signal<PrototypeProfileState | null>(null);
  private readonly communitiesState = signal<readonly CommunitySummary[]>([]);
  private readonly transitions = new PrototypeWorkflow();
  readonly branding = new CommunityBranding(this.profileState, this.communitiesState);
  readonly discovery = new CommunityDiscovery();
  readonly invitations = new CommunityInvitations();
  readonly connection = new PrototypeConnection(this.profileState, this.communitiesState);
  private readonly communityRealtimeState = signal<{
    profile: PrototypeProfileState;
    session: ReturnType<UiCoordinator['unlockReceipt']>;
    rows: readonly CommunityRealtimeProfile[];
  } | null>(null);
  private realtimeRequest = 0;
  private readonly joinRequestSubmissionState = signal<
    'idle' | 'sending' | 'sent' | 'failed'
  >('idle');
  private readonly nodeState = this.connection.nodeState;
  private readonly busyState = this.transitions.busy;
  private readonly messageState = this.transitions.message;
  private readonly errorState = this.transitions.error;
  private readonly syncEvidenceState = this.connection.syncEvidenceState;
  private readonly automaticState = signal<AutomaticSetupState | null>(null);
  private readonly automaticConnectionState = this.connection.automaticConnectionState;

  private initialLoad: Promise<void> | null = null;
  private readonly lifetime = inject(DestroyRef);
  private recoveryGeneration = 0;
  private accountStateLoad: Promise<void> | null = null;
  private automaticSetupPollInFlight = false;
  private automaticSetupRefreshRequested = false;
  private automaticSetupRevision = 0;
  private readonly incomingSetup = signal<AutomaticSetupState|null>(null);
  private readonly applyIncomingSetup = effect(() => {
    const state=this.incomingSetup();
    if (!state || this.busyState()) return;
    untracked(()=>{this.incomingSetup.set(null);void this.applyAutomaticSetupState(state).catch((caughtError)=>{reportError(caughtError,'prototype-coordinator.ts:134');return undefined;});});
  });

  receiveAutomaticSetup(value:unknown):void {
    if(isAutomaticSetupState(value)){this.automaticSetupRevision++;this.incomingSetup.set(value);}
  }


  private readonly joinRequestsState = signal<readonly CommunityJoinRequest[]>([]);
  private joinRequestsRevision = 0;
  readonly pendingCommunities = computed<readonly PendingCommunitySummary[]>(() => this.joinRequestsState().map(row => ({
    request_id: row.request_id, unavailable: row.state === null,
    ...(row.state?.preview ?? {community_name: 'Pending community', description: 'Request details are temporarily unavailable.',
      community_id: '', approval_required: true, created_at_unix_ms: null, approximate_member_count: null,
      avatar_data_url: null, banner_data_url: null}),
  })));

  async refreshPendingRequests(refreshCommunities = false): Promise<void> {
    const revision = ++this.joinRequestsRevision;
    try {
      // A request can disappear when this catalog confirms admission. Publish
      // that same catalog alongside the remaining requests, including on login.
      let catalog: Promise<readonly CommunitySummary[]> | undefined;
      const loadCatalog = () => catalog ??= this.client.listCommunities();
      const rows = await this.client.listJoinRequests(loadCatalog);
      if (revision !== this.joinRequestsRevision) return;
      const communities = catalog || refreshCommunities
        ? await this.branding.loadCommunityImages(await loadCatalog()) : null;
      if (revision !== this.joinRequestsRevision) return;
      const previous = new Map(this.joinRequestsState().map(row => [row.request_id, row]));
      if (communities) this.communitiesState.set(communities);
      this.joinRequestsState.set(rows.map(row => row.state === null ? previous.get(row.request_id) ?? row : row));
    } catch (error) { reportError(error, 'pending-community-requests'); }
  }

  async cancelJoinRequest(requestId: string): Promise<void> {
    this.automaticSetupRevision++;
    await this.run(async () => {
      await this.client.cancelJoinRequest(requestId);
      await this.refreshPendingRequests(true);
      if (!this.joinRequestsState().length) this.automaticState.set(null);
    });
  }

  readonly profile = this.profileState.asReadonly();
  readonly communities = this.communitiesState.asReadonly();
  readonly communityInvites = this.invitations.rows.asReadonly();
  readonly communityActionError = this.invitations.error.asReadonly();
  readonly communityRealtimeReady = computed(() => {
    const snapshot = this.communityRealtimeState();
    const profile = this.profileState();
    return snapshot !== null && this.ui.unlocked() && profile?.state === 'ready' &&
      snapshot.profile.network_id === profile.network_id &&
      snapshot.profile.identity_id === profile.identity_id &&
      snapshot.profile.device_id === profile.device_id &&
      snapshot.session === this.ui.unlockReceipt();
  });
  private readonly accountPresence=inject(AccountPresenceService);
  constructor() {
    effect(onCleanup => {
      if (!this.ui.unlocked()) return;
      const recovery = this.catalogChanges.subscribe(() => {
        if (!this.profileState() && !this.initialLoad) void this.initialize();
      });
      onCleanup(() => recovery.unsubscribe());
    });
    // The selected community's presence summary displays these accounts even
    // when individual member rows are not mounted.
    const readers = new Map<string, () => void>();
    effect(() => {
      const identities = new Set(this.communityRealtimeReady()
        ? this.communityRealtimeState()!.rows.filter(row => !row.departed).map(row => row.identity_id) : []);
      untracked(() => {
        for (const [identity, release] of readers) {
          if (!identities.has(identity)) {release();readers.delete(identity);}
        }
        for (const identity of identities) {
          if (!readers.has(identity)) readers.set(identity, this.accountPresence.retain(identity));
        }
      });
    });
    inject(DestroyRef).onDestroy(() => {for (const release of readers.values()) release();readers.clear();});
  }
  readonly communityRealtime = computed<readonly CommunityRealtimeProfile[]>(()=>{
    if(!this.communityRealtimeReady())return [];
    return this.communityRealtimeState()!.rows.map(row=>({...row,presence:this.accountPresence.status(row.identity_id)}));
  });
  readonly inviteCreationPending = this.invitations.creating.asReadonly();
  readonly joinRequestSubmission = this.joinRequestSubmissionState.asReadonly();
  readonly activeCommunity = computed(
    () => this.communitiesState().find((community) => community.active) ?? null,
  );
  readonly node = this.nodeState.asReadonly();
  /** Account/setup transitions only; independent workflows expose their own busy state. */
  readonly busy = this.busyState.asReadonly();
  readonly setupMessage = this.messageState.asReadonly();
  readonly message = computed(() => this.connection.message() ?? this.messageState());
  readonly error = computed(() => this.errorState() ?? this.branding.errorState() ?? this.connection.error());
  readonly syncEvidence = this.syncEvidenceState.asReadonly();
  readonly automatic = this.automaticState.asReadonly();
  readonly automaticConnection = this.automaticConnectionState.asReadonly();
  readonly communityImageProgress = this.branding.communityImageProgress;
  readonly connectionExplanation = this.connection.connectionExplanation;
  readonly canStartConnection = this.connection.canStartConnection;
  readonly isAuthenticated = this.connection.isAuthenticated;
  readonly bootstrap = this.connection.bootstrap;
  readonly restartRequired = this.connection.restartRequired;
  readonly bootstrapComplete = this.connection.bootstrapComplete;
  readonly canCreateOffer = this.connection.canCreateOffer;
  readonly nextActionCopy = this.connection.nextActionCopy;
  readonly setupModel = signal({displayName: '', description: '', visibility: 'private' as 'private' | 'public'});
  readonly publicListings = this.discovery.listings;
  readonly publicSearchBusy = this.discovery.busy;
  readonly publicSearchError = this.discovery.error;
  readonly communityAvatar = this.branding.communityAvatar;
  readonly communityBanner = this.branding.communityBanner;

  saveCommunityBranding(update: CommunityBrandingUpdate): Promise<boolean> { return this.branding.saveCommunityBranding(update); }
  loadCommunityInvites(id: string): Promise<void> { return this.invitations.load(id); }
  createCommunityInvite(id: string, limit: number | null, expiry: number | null,
    mode: CommunityInviteApprovalMode = 'approval_required',slug?:string): Promise<void> {
    const profile = this.profileState();
    return this.invitations.create(id, limit, expiry, mode, async (current) => {
      const state = await this.client.pollAutomaticSetup();
      if (current() && profile === this.profileState()) this.automaticState.set(state);
    },slug);
  }
  revokeCommunityInvite(id: string, inviteId: string): Promise<void> { return this.invitations.revoke(id, inviteId); }
  searchPublicCommunities(query: string): Promise<void> { return this.discovery.search(query); }
  clearCommunityImage(kind: 'avatar' | 'banner'): void { this.branding.clearCommunityImage(kind); }
  reportCommunityImagePreviewFailure(kind: 'avatar' | 'banner'): void { this.branding.reportCommunityImagePreviewFailure(kind); }
  pickCommunityImage(kind: 'avatar' | 'banner'): Promise<CommunityImagePickResult> { return this.branding.pickCommunityImage(kind); }
  connect(): Promise<void> { return this.connection.connect(); }
  connectSimply(): Promise<void> { return this.connection.connectSimply(); }
  requestSync(): Promise<void> { return this.connection.requestSync(); }
  startAutomaticConnection(): void { this.connection.startAutomaticConnection(); }
  stopAutomaticConnection(): void { this.connection.stopAutomaticConnection(); }
  retryAutomaticConnection(): void { this.connection.retryAutomaticConnection(); }

  initialize(): Promise<void> {
    this.initialLoad ??= this.refresh();
    return this.initialLoad;
  }

  initializeAccountState(): Promise<void> {
    this.accountStateLoad ??= this.refreshAccountState();
    return this.accountStateLoad;
  }

  private async readWithRecovery<T>(read: () => Promise<T>): Promise<T> {
    const account = accountTransition, generation = this.recoveryGeneration;
    for (let attempt = 0; ; attempt++) {
      if (this.lifetime.destroyed || account !== accountTransition || generation !== this.recoveryGeneration) {
        throw new Error('Account loading was cancelled');
      }
      try {
        const result = await read();
        if (account !== accountTransition || generation !== this.recoveryGeneration) throw new Error('Account changed');
        return result;
      } catch (error) {
        const transient = error instanceof CentralHostError &&
          (['unavailable', 'transport', 'catalog_changed'].includes(error.code) || error.status === 429 || (error.status ?? 0) >= 500);
        if (!transient || attempt >= 3) throw error;
        await new Promise<void>(resolve => setTimeout(resolve, 500 * 2 ** attempt));
      }
    }
  }

  refresh(forLogin = false, initialBoard?: string, onSelection?: (scope:string)=>void): Promise<void> {
    const account = accountTransition, generation = this.recoveryGeneration;
    const current = () => !this.lifetime.destroyed && account === accountTransition && generation === this.recoveryGeneration;
    // Metadata reads share the action queue without disabling the current view.
    const refresh = this.transitions.run(async () => {
      const catalog = this.readWithRecovery(() => {
        if (!forLogin) return this.client.listCommunities();
        if (initialBoard && /^scope_[a-z2-7]{51}[aq]$/.test(initialBoard) && this.client.restoreBoard) {
          return this.client.restoreBoard(initialBoard);
        }
        return this.client.listCommunities(undefined, true, onSelection);
      });
      const connection = this.readWithRecovery(() => this.client.nodeStatus());
      const [profile, node, communities, automatic] = await Promise.allSettled([
        forLogin ? catalog.catch(() => []).then(async rows => {
          const selected = rows.find(row => row.active && row.admission_state === 'active');
          // This login already checked the local session and obtained the
          // authenticated identity. Never reuse a previous login's node state.
          const status = selected ? await connection.catch(() => null) : null;
          if (selected && current() && status?.phase === 'authenticated'
            && status.server?.identity_id && status.server.device_id) {
            return {state:'ready' as const, disposable:false, network_id:selected.community_id,
              community_name:selected.community_name, default_channel_id:null,
              identity_id:status.server.identity_id, device_id:status.server.device_id};
          }
          return this.readWithRecovery(() => this.client.profileState(selected?.community_id, selected));
        }) : this.readWithRecovery(() => this.client.profileState()),
        connection,
        catalog,
        forLogin ? catalog.then(rows => rows.some(row => row.active) ? null
          : this.readWithRecovery(() => this.client.pollAutomaticSetup()))
          : this.readWithRecovery(() => this.client.pollAutomaticSetup()),
      ]);
      if (!current()) return;
      if (profile.status === 'fulfilled') this.profileState.set(profile.value);
      if (node.status === 'fulfilled') this.nodeState.set(node.value);
      if (communities.status === 'fulfilled') {
        const openingBoard = forLogin && communities.value.some(row => row.active);
        if (openingBoard) this.openingBoard.set(true);
        const rows = openingBoard ? communities.value : await this.branding.loadCommunityImages(communities.value);
        if (!current()) return;
        this.communitiesState.set(rows);
        // The selected membership can open before its appearance sync finishes.
        if (openingBoard) {
          const artwork = rows.length === 1 && this.client.loginBranding?.(rows[0]);
          const images = artwork ? artwork.then(card => [card]) : this.branding.loadCommunityImages(rows);
          void images.then(hydrated => {
            if (current() && this.communitiesState() === rows) this.communitiesState.set(hydrated);
          }).catch(error => reportError(error, 'login.community-images'));
        }
      }
      if (automatic.status === 'fulfilled' && automatic.value) {
        this.automaticState.set(
          automatic.value.phase === 'unavailable' ? null : automatic.value,
        );
      }
      if (profile.status === 'rejected') {
        throw profile.reason;
      }
      if (!forLogin) await this.refreshPendingRequests();
      this.messageState.set('Status refreshed.');
    }, undefined, current, false);
    // Login already refreshes this scope before opening the boards route.
    // Initialization must reuse that work instead of queuing the same reads again.
    this.initialLoad = refresh;
    void refresh.then(() => {
      if (!this.profileState() && this.initialLoad === refresh) this.initialLoad = null;
    });
    return refresh;
  }

  /** Removes protected metadata from the webview while retaining only account existence. */
  clearProtectedState(): void {
    this.unreadRefreshPending = false;
    this.openingBoard.set(false);
    this.recoveryGeneration++;
    this.joinRequestsRevision++;
    this.joinRequestsState.set([]);
    this.realtimeRequest += 1;
    this.communityRealtimeState.set(null);
    this.discovery.clear();
    this.invitations.clear();
    this.branding.clearImages();
    this.branding.errorState.set(null);
    this.connection.clear();
    this.communitiesState.set([]);
    this.automaticState.set(null);
    const profile = this.profileState();
    if (profile !== null && profile.state !== 'missing') {
      this.profileState.set({
        state: profile.state,
        disposable: profile.disposable,
        community_name: null,
        network_id: null,
        identity_id: null,
        device_id: null,
        default_channel_id: null,
        relay_configured: false,
        relay_setup: 'not_configured',
      });
    }
  }

  async refreshAccountState(): Promise<void> {
    await this.run(async () => {
      const profile = await this.client.profileState();
      this.profileState.set(profile);
      if (profile.state !== 'missing') {
        this.clearProtectedState();
        return;
      }
      const node = await this.client.nodeStatus();
      this.nodeState.set(node);
    });
  }

  /** Refresh counts and branding, downloading images only when changed or missing. */
  async refreshCommunityUnreadCounts(): Promise<void> {
    if (this.openingBoard() || this.busyState() || this.unreadRefreshInFlight) {
      this.unreadRefreshPending = true;
      return;
    }
    this.unreadRefreshPending = false;
    const previous = this.communitiesState();
    if (previous.length === 0) return;
    this.unreadRefreshInFlight = true;
    try {
      const summaries = await this.client.listCommunities();
      const refreshed = await this.branding.loadCommunityImages(summaries);
      // A switch, logout, or newer refresh supersedes this request.
      if (this.communitiesState() !== previous) return;
      this.communitiesState.set(refreshed.map(row => ({...row, active: previous.find(old => old.community_id === row.community_id)?.active ?? row.active})));
    } catch (caughtError) {reportError(caughtError,'prototype-coordinator.ts:331');
      // Preserve the last complete counts when a background read fails.
    } finally {
      this.unreadRefreshInFlight = false;
      if (this.unreadRefreshPending && !this.busyState()) void this.refreshCommunityUnreadCounts();
    }
  }

  async selectCommunity(communityId: string): Promise<boolean> {
    let selected = false;
    await this.run(async () => {
      if (
        this.communitiesState().some(community => community.community_id === communityId && community.admission_state !== 'active') ||
        (this.ui.unlocked() && this.profileState()?.state === 'ready' &&
          this.activeCommunity()?.community_id === communityId)
      ) {
        return;
      }
      this.realtimeRequest += 1;
      this.communityRealtimeState.set(null);
      this.connection.stopConnectionObservation();
      this.invitations.clear();
      const card=this.communitiesState().find(row=>row.community_id===communityId && row.admission_state==='active');
      const accountProfile = this.ui.unlocked() ? this.profileState() : null;
      const account = accountTransition;
      await this.ui.changeCommunity(async () => {
        return card ? this.client.selectCommunity(communityId,card) : this.client.selectCommunity(communityId);
      }, async () => {
        // Native selection grants account presence; a previously locked Core still needs unlocking.
        if (!this.ui.unlocked() && !(await this.ui.unlock())) {
          this.clearProtectedState();
          throw new Error('Selected community could not be unlocked');
        }
        const currentNode=this.nodeState();
        const [profile, node] = await Promise.all([
          // The selection receipt authorizes the destination, not a new identity.
          // Retain the authenticated account instead of rereading status/session/server.
          card && account === accountTransition && accountProfile?.state === 'ready'
            && accountProfile.identity_id && accountProfile.device_id
            ? {...accountProfile, network_id: communityId, community_name: card.community_name, default_channel_id: null}
            : this.client.profileState(communityId, card && this.communitiesState().includes(card) ? card : undefined),
          currentNode?.phase==='authenticated' ? currentNode : this.client.nodeStatus(),
        ]);
        // Selecting a card changes one preference. Its authorized receipt already
        // identifies the destination, and the hub has loaded the catalog images.
        const existing=this.communitiesState();
        const hydrated=card && existing.includes(card)
          ? existing.map(row=>({...row,active:row.community_id===communityId}))
          : await this.branding.loadCommunityImages(await this.client.listCommunities(communityId));
        // Publish the destination scope together so a retained boards view
        // never renders a new profile against the previous community catalog.
        this.profileState.set(profile);
        this.nodeState.set(node);
        this.communitiesState.set(hydrated);
        this.syncEvidenceState.set(null);
        if (this.automaticState()?.phase !== 'waiting_for_approval') this.automaticState.set(null);
        this.automaticConnectionState.set('idle');
        this.messageState.set(`Opened ${profile.community_name ?? 'the selected community'}.`);
      });
      selected = true;
    }, 'Pulchra could not finish opening that community. Try again or refresh.');
    return selected;
  }

  deleteCommunity(communityId: string): Promise<boolean> {
    if(this.activeCommunity()?.community_id!==communityId)return Promise.resolve(false);
    return this.removeCommunity(communityId,'delete');
  }

  leaveCommunity(communityId: string): Promise<boolean> {
    return this.removeCommunity(communityId,'leave');
  }

  private async removeCommunity(communityId: string, action: 'leave' | 'delete'): Promise<boolean> {
    let left = false;
    await this.transitions.run(async () => {
      // Keep the selected community visible until the server confirms deletion.
      const remaining = action === 'delete' ? await this.client.deleteCommunity(communityId) : null;
      const previous = this.communitiesState();
      this.communitiesState.set(previous.filter(community => community.community_id !== communityId));
      this.deletionChanges.next();
      this.branding.clearImages();
      this.invitations.clear();
      this.realtimeRequest += 1;
      this.communityRealtimeState.set(null);
      try {
        this.connection.stopConnectionObservation();
        await this.ui.changeCommunity(async () => {
          try {
            const communities = action==='delete'
              ? remaining!
              : await this.client.leaveCommunity(communityId);
            this.deletionChanges.next();
            this.communitiesState.set(await this.branding.loadCommunityImages(communities));
          } finally {
            // Leave can switch to the account hub before filesystem cleanup
            // fails. Reconcile that selection while the view is still shielded:
            // the old community's Core no longer describes the account session.
            this.profileState.set(await this.client.profileState());
          }
        });
        left = true;
      } catch (error) {
        // The native deletion may already be committed and pending cleanup.
        // Do not restore cached images/content from before the attempt.
        this.communitiesState.set(await this.client.listCommunities().catch(() => []));
        throw error;
      } finally {
        this.deletionChanges.next();
      }
    }, action==='delete' ? error => {
      const message = 'Could not confirm community deletion. Check My Communities before trying again.';
      if (!(error instanceof CentralHostError) || !error.diagnosticCode) return message;
      return message + ' ' + error.diagnosticCode + (error.correlation_id ? ' (reference ' + error.correlation_id + ')' : '');
    } : 'That community action could not be completed. Please try again.');
    return left;
  }

  async refreshCommunityRealtime(): Promise<void> {
    const request = ++this.realtimeRequest;
    const profile = this.profileState();
    const session = this.ui.unlockReceipt();
    if (!this.ui.unlocked() || profile?.state !== 'ready' || !profile.network_id) {
      this.communityRealtimeState.set(null);
      return;
    }
    const snapshot = await this.client.communityRealtimeSnapshot(profile.network_id).catch((caughtError) => {reportError(caughtError,'prototype-coordinator.ts:439');return null;});
    if (request !== this.realtimeRequest || !this.ui.unlocked() ||
      profile !== this.profileState() || session !== this.ui.unlockReceipt()) return;
    this.communityRealtimeState.set(snapshot === null ? null : {profile, session, rows: Object.freeze([...snapshot])});
  }

  async updateCommunityTyping(channelId: string, active: boolean): Promise<void> {
    await this.client.updateCommunityTyping(channelId, active).catch((caughtError) => {reportError(caughtError,'prototype-coordinator.ts:446');return undefined;});
  }

  async updateCommunityPresence(presence: 'online' | 'away' | 'busy' | 'offline', channelID?: string | null): Promise<void> {
    await this.client.updateCommunityPresence(presence, channelID).catch((caughtError) => {reportError(caughtError,'prototype-coordinator.ts:450');return undefined;});
  }

  clearCommunityActionError(): void {
    this.invitations.error.set(null);
  }

  async beginAddCommunity(): Promise<boolean> {
    let started = false;
    await this.run(async () => { await this.prepareAddCommunity(); started = true; });
    return started;
  }

  private async prepareAddCommunity(): Promise<void> {
    this.connection.stopConnectionObservation();
    this.invitations.clear();
    this.profileState.set(await this.client.beginAddCommunity());
    this.nodeState.set(await this.client.nodeStatus());
    this.automaticState.set(null);
    this.syncEvidenceState.set(null);
    this.automaticConnectionState.set('idle');
    this.messageState.set(null);
  }

  resetCommunityCreationDraft(): void {
    this.setupModel.update((value) => ({
      ...value,
      displayName: '',
      description: '',
      visibility: 'private',
    }));
    this.branding.clearImages();
  }

  async createLocalCommunity(input: CreateLocalCommunityInput): Promise<boolean> {
    let created = false;
    await this.run(async () => {
      this.connection.stopConnectionObservation();
      const profile = await this.client.createLocalCommunity(input);
      this.profileState.set(profile);
      // Creation and branding are separate SDK mutations. Never create another
      // community if the image save fails after creation has committed.
      if (input.avatar || input.banner) {
        try {
          const active = (await this.client.listCommunities()).find(row => row.active);
          if (!active?.branding_revision || !this.client.updateCommunityBranding) throw new Error('Branding unavailable');
          await this.client.updateCommunityBranding({community_id:active.community_id,expected_revision:active.branding_revision,
            name:input.display_name,description:input.description,avatar:input.avatar,banner:input.banner,
            keep_avatar:!input.avatar,keep_banner:!input.banner});
        } catch (caughtError) {reportError(caughtError,'prototype-coordinator.ts:597');
          this.errorState.set('Community created, but its images could not be saved. Open Community settings to add them.');
        }
      }
      const [node, communities] = await Promise.allSettled([
        this.client.nodeStatus(),
        this.client.listCommunities(),
      ]);
      if (node.status === 'fulfilled') this.nodeState.set(node.value);
      if (communities.status === 'fulfilled') {
        this.communitiesState.set(await this.branding.loadCommunityImages(communities.value));
      }
      this.automaticState.set(null);
      this.syncEvidenceState.set(null);
      this.automaticConnectionState.set('idle');
      created = true;
    });
    return created;
  }

  async cancelSetup(): Promise<void> {
    await this.run(async () => {
      this.profileState.set(await this.client.cancelSetup());
      this.nodeState.set(await this.client.nodeStatus());
      this.automaticState.set(null);
      this.resetCommunityCreationDraft();
      this.messageState.set('The unfinished setup was cancelled. Nothing was saved.');
    });
  }

  async joinAutomaticInvite(inviteUri: string): Promise<void> {
    await this.run(async () => {
      const state = await this.client.joinAutomaticInvite(inviteUri.trim());
      this.automaticState.set(state);
      this.profileState.set(await this.client.profileState());
      this.nodeState.set(await this.client.nodeStatus());
    });
  }

  async previewPublicCommunity(listingId: string): Promise<void> {
    await this.run(async () => {
      this.joinRequestSubmissionState.set('idle');
      await this.prepareAddCommunity();
      if (!this.client.joinPublicCommunity) throw new Error('Unavailable');
      this.automaticState.set(await this.client.joinPublicCommunity(listingId));
      if (this.automaticState()?.phase === 'waiting_for_approval') {
        this.joinRequestSubmissionState.set('sent');
        await this.refreshPendingRequests();
      }
      this.profileState.set(await this.client.profileState());
      this.nodeState.set(await this.client.nodeStatus());
    });
  }

  async previewAutomaticInvite(inviteUri: string): Promise<void> {
    await this.run(async () => {
      this.joinRequestSubmissionState.set('idle');
      await this.prepareAddCommunity();
      this.automaticState.set(await this.client.joinAutomaticInvite(inviteUri.trim()));
      if (this.automaticState()?.phase === 'waiting_for_approval') {
        this.joinRequestSubmissionState.set('sent');
        await this.refreshPendingRequests();
      }
      this.profileState.set(await this.client.profileState());
      this.nodeState.set(await this.client.nodeStatus());
    });
  }

  async confirmAutomaticJoin(): Promise<void> {
    let delivered = false;
    this.joinRequestSubmissionState.set('sending');
    await this.run(async () => {
      const state = await this.client.confirmAutomaticJoin();
      if (state.phase !== 'waiting_for_approval') throw new Error('Join request not delivered');
      this.automaticState.set(state);
      delivered = true;
      await this.refreshPendingRequests();
      const [profile, node] = await Promise.allSettled([
        this.client.profileState(),
        this.client.nodeStatus(),
      ]);
      if (profile.status === 'fulfilled') this.profileState.set(profile.value);
      if (node.status === 'fulfilled') this.nodeState.set(node.value);
    });
    this.joinRequestSubmissionState.set(delivered ? 'sent' : 'failed');
    if (!delivered) this.errorState.set(null);
  }

  async cancelAutomaticJoin(): Promise<void> {
    this.automaticSetupRevision++;
    let cancelled = false;
    await this.run(async () => {
      await this.client.cancelAutomaticJoin();
      cancelled = true;
      this.automaticState.set(null);
      const [profile, node, communities] = await Promise.all([
        this.client.profileState(),
        this.client.nodeStatus(),
        this.client.listCommunities(),
      ]);
      this.profileState.set(profile);
      this.nodeState.set(node);
      this.communitiesState.set(await this.branding.loadCommunityImages(communities));
    });
    if (cancelled) {
      this.joinRequestSubmissionState.set('idle');
    }
  }

  async pollAutomaticSetup(silent = false): Promise<void> {
    if (silent) {
      if (this.busyState()) return;
      if (this.automaticSetupPollInFlight) {this.automaticSetupRefreshRequested=true;return;}
      this.automaticSetupPollInFlight = true;
      const revision=this.automaticSetupRevision;
      try {
        do {
          this.automaticSetupRefreshRequested=false;
          try {
            const state=await this.client.pollAutomaticSetup();
            if(revision!==this.automaticSetupRevision)break;
            await this.applyAutomaticSetupState(state);await this.refreshPendingRequests();
          } catch (caughtError) {reportError(caughtError,'prototype-coordinator:setup-refresh');}
        } while(this.automaticSetupRefreshRequested && revision===this.automaticSetupRevision && !this.busyState());
      } finally {
        this.automaticSetupPollInFlight = false;
      }
      return;
    }
    await this.run(async () => {
      const state = await this.client.pollAutomaticSetup();
      await this.applyAutomaticSetupState(state);
      await this.refreshPendingRequests();
    });
  }

  private async applyAutomaticSetupState(state: AutomaticSetupState): Promise<void> {
    if (state.phase === 'unavailable' && this.automaticState() === null) return;
    this.automaticState.set(state.phase === 'unavailable' ? null : state);
    if (state.phase === 'waiting_for_approval') this.joinRequestSubmissionState.set('sent');
    else if (state.phase === 'complete' || state.phase === 'unavailable') {
      this.joinRequestSubmissionState.set('idle');
    }
    const [profile, node] = await Promise.all([
      this.client.profileState(),
      this.client.nodeStatus(),
    ]);
    this.profileState.set(profile);
    this.nodeState.set(node);
    if (state.phase === 'complete') {
      this.communitiesState.set(
        await this.branding.loadCommunityImages(await this.client.listCommunities()),
      );
      this.startAutomaticConnection();
    }
  }

  async importInvitation(): Promise<string | null> {
    try {
      const uri=await this.nativeDialogs.run(() => this.client.importInvitation());
      return uri;
    } catch (caughtError) {reportError(caughtError,'prototype-coordinator.ts:829');this.errorState.set('The invitation file could not be opened. Choose a Pulchra invitation link file.');return null;}
  }

  private run(action: () => Promise<void>, failureMessage?: string): Promise<void> {
    return this.transitions.run(action, failureMessage);
  }
}
