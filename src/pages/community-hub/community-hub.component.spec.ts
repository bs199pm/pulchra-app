import {CommunityInvitePolicyClient} from '@core/services/community-invite-policy-client';
import {CentralHostError} from '@pulchra/standard-library/browser';
import {CommunityDownloads} from '@core/services/community-downloads';
import {UserService} from '@core/services/user.service';
import {MediaService} from '@core/services/media.service';
import {PresenceService} from '@core/services/presence.service';
import {AccountPresenceService} from '@core/services/account-presence.service';
import {BlockService} from '@core/services/block.service';
import {provideFixtureAuthenticationClient} from '@core/services/authentication-client';
import { TestBed } from '@angular/core/testing';
import {RouterTestingHarness} from '@angular/router/testing';
import {Component, inject, signal} from '@angular/core';
import {NgTemplateOutlet} from '@angular/common';
import {HeaderContent} from '@shared/layout/header/header-content.service';
import { Router, provideRouter } from '@angular/router';
import axe from 'axe-core';
import { PULCHRA_APP_CLIENT } from '@core/services/client-port';
import { FixturePresentationClient } from '@core/services/fixture-client';
import { PrototypeCoordinator } from '@core/services/orchestration/prototype-coordinator';
import {
  AutomaticSetupState,
  CommunityJoinPreview,
  CommunityImagePickResult,
  CommunityInviteSummary,
  CommunitySummary,
  CreateLocalCommunityInput,
  DirectConnectionDiagnostics,
  InvitationTransferResult,
  PROTOTYPE_CLIENT,
  PrototypeClient,
  PublicCommunityListing,
  PublicCommunitySearch,
  PrototypeNodeStatus,
  PrototypeProfileState,
  PrototypeSyncEvidence,
  RelayTransferResult,
} from '@core/interfaces/prototype-api';
import { CommunityHub } from './community-hub.component';
import {CreateCommunity} from '@pages/create-community/create-community.component';
import {CommunityInvitePreview} from '@pages/community-invite-preview/community-invite-preview.component';

const DEFAULT_CHANNEL_ID = `resource_${'a'.repeat(64)}`;

class FakePrototypeClient implements PrototypeClient {
  automatic: AutomaticSetupState = {
    phase: 'unavailable',
    invite_uri: null,
    expires_at_unix_ms: null,
    preview: null,
    pending_request: null,
  };
  profile: PrototypeProfileState = {
    state: 'missing',
    disposable: true,
    community_name: null,
    network_id: null,
    identity_id: null,
    device_id: null,
    default_channel_id: null,
    relay_configured: false,
    relay_setup: 'not_configured',
  };
  relayImports = 0;
  relayExports = 0;
  relayPreparations = 0;
  connectAttempts = 0;
  connectFailuresRemaining = 0;
  connectionFailureStage: DirectConnectionDiagnostics['stage'] = 'other_computer_not_found';
  publicSearchResults: PublicCommunityListing[] = [];
  publicQueries: string[] = [];
  async searchPublicCommunities(query: string): Promise<PublicCommunitySearch> {
    this.publicQueries.push(query);
    return {listings: this.publicSearchResults};
  }
  async joinPublicCommunity(_listingId: string): Promise<AutomaticSetupState> {
    return this.joinAutomaticInvite('https://pulchra.mors/join/public-test');
  }
  automaticStarts = 0;
  automaticJoins = 0;
  automaticConfirmFails = false;
  automaticConfirmationPromise: Promise<AutomaticSetupState> | null = null;
  automaticPolls = 0;
  invitationImports = 0;
  selectedCommunityIds: string[] = [];
  communities: CommunitySummary[] = [];
  communityImages = new Map<string, string>();
  communityImageCalls: string[] = [];
  invites: CommunityInviteSummary[] = [];
  imageSelection: CommunityImagePickResult = {kind: 'unavailable'};
  imageSelectionPromise: Promise<CommunityImagePickResult> | null = null;
  diagnostics: DirectConnectionDiagnostics = {
    stage: 'idle',
    listener_ready: false,
    other_computer_found: false,
    worker_running: false,
    attempt_count: 0,
    last_attempt_started_unix_ms: null,
    last_attempt_finished_unix_ms: null,
    last_failure: null,
  };
  node: PrototypeNodeStatus = {
    phase: 'locked',
    transport: null,
    last_error: null,
    local_peer_id: '',
    listen_endpoint: null,
    peer_configured: false,
    relay: { phase: 'not_configured', expires_at_unix_ms: null },
    bootstrap: {
      phase: 'not_started',
      next_action: 'choose_create_or_import_offer',
      disposable: true,
    },
  };

  async profileState(): Promise<PrototypeProfileState> {
    return this.profile;
  }
  async listCommunities() {
    if (this.communities.length > 0) return this.communities;
    return this.profile.community_name === null
      ? []
      : [{community_id: 'community_legacy', community_name: this.profile.community_name, description: '', created_at_unix_ms: Date.UTC(2026, 8, 1), has_avatar: false, has_banner: false, active: true, member_count: 1, admission_state: 'active' as const, unread_count: 0}];
  }

  async communityImage(communityId: string, kind: 'avatar' | 'banner') {
    this.communityImageCalls.push(`${communityId}:${kind}`);
    const dataUrl = this.communityImages.get(`${communityId}:${kind}`);
    return dataUrl === undefined
      ? {kind: 'unavailable'} as const
      : {kind: 'available', data_url: dataUrl} as const;
  }
  async selectCommunity(communityId: string) {
    this.selectedCommunityIds.push(communityId);
    const selected = this.communities.find((community) => community.community_id === communityId) ?? {
      community_id: communityId,
      community_name: this.profile.community_name ?? 'Community',
      description: '',
      created_at_unix_ms: Date.UTC(2026, 8, 1),
      has_avatar: false,
      has_banner: false,
      active: true,
      member_count: 1, admission_state: 'active' as const, unread_count: 0,
    };
    this.communities = this.communities.map((community) => ({
      ...community,
      active: community.community_id === communityId,
    }));
    this.profile = {
      ...this.profile,
      state: 'ready',
      community_name: selected.community_name,
      network_id: `network_${communityId}`,
      identity_id: `identity_${communityId}`,
      device_id: `device_${communityId}`,
      default_channel_id: DEFAULT_CHANNEL_ID,
    };
    this.node = {
      ...this.node,
      phase: 'offline',
      bootstrap: {phase: 'complete', next_action: 'complete', disposable: true},
    };
    return {...selected, active: true};
  }
  async listCommunityInvites() {
    return this.invites;
  }
  async createCommunityInvite(
    _communityId: string,
    useLimit: number | null,
    expiresAtUnixMs: number | null,
    approvalMode: 'approval_required' | 'automatic' = 'approval_required',
  ) {
    this.invites = [{
      invite_id: 'a'.repeat(64),
      invite_uri: `https://pulchra.mors/join/${'b'.repeat(256)}`,
      policy: 'registration_limit', approval_mode: approvalMode,
      issued_at_unix_ms: Date.now(),
      expires_at_unix_ms: expiresAtUnixMs,
      use_count: 0,
      use_limit: useLimit,
      revoked: false,
      route_scope: 'local_network',
    }];
    return this.invites;
  }
  async revokeCommunityInvite(_communityId: string, inviteId: string) {
    this.invites = this.invites.map((invite) =>
      invite.invite_id === inviteId ? {...invite, revoked: true} : invite,
    );
    return this.invites;
  }
  async removeCommunityInvite(_communityId: string, inviteId: string) {
    this.invites = this.invites.filter(invite => invite.invite_id !== inviteId || !invite.revoked);
    return this.invites;
  }
  deleteCommunity = vi.fn<PrototypeClient['deleteCommunity']>();
  async leaveCommunity(communityId: string) {
    this.communities = this.communities.filter((community) => community.community_id !== communityId);
    return this.communities;
  }
  async communityRealtimeSnapshot() {
    return [];
  }
  async updateCommunityTyping(_channelId: string, _active: boolean): Promise<void> {}
  async updateCommunityPresence(_presence: 'online' | 'away' | 'busy' | 'offline'): Promise<void> {}
  async beginAddCommunity(): Promise<PrototypeProfileState> {
    this.node={...this.node,phase:'authenticated'};
    this.profile={...this.profile,state:'ready',community_name:null};
    return this.profile;
  }
  beginAddAccount(): Promise<PrototypeProfileState> {
    return this.beginAddCommunity();
  }
  async createDisposableProfile(_displayName: string): Promise<PrototypeProfileState> {
    this.profile = {
      state: 'missing',
      disposable: true,
      community_name: _displayName,
      network_id: 'network_public-test',
      identity_id: 'identity_public-test',
      device_id: 'device_public-test',
      default_channel_id: null,
      relay_configured: this.profile.relay_configured,
      relay_setup: this.profile.relay_configured ? 'registration_verified' : 'not_configured',
    };
    this.node = {
      ...this.node,
      phase: 'offline',
      local_peer_id: 'peer_public-test',
      bootstrap: { phase: 'offer_ready', next_action: 'export_offer', disposable: true },
    };
    return this.profile;
  }
  async createLocalCommunity(input: CreateLocalCommunityInput): Promise<PrototypeProfileState> {
    this.profile = {
      state: 'ready',
      disposable: true,
      community_name: input.display_name,
      network_id: 'network_public-test',
      identity_id: 'identity_public-test',
      device_id: 'device_public-test',
      default_channel_id: DEFAULT_CHANNEL_ID,
      relay_configured: false,
      relay_setup: 'not_configured',
    };
    this.communities = [{
      community_id: 'community_friends',
      community_name: input.display_name,
      description: input.description,
      created_at_unix_ms: Date.UTC(2026, 8, 1),
      has_avatar: input.avatar !== null,
      has_banner: input.banner !== null,
      active: true,
      member_count: 1, admission_state: 'active' as const, unread_count: 0,
    }];
    this.node = {
      ...this.node,
      phase: 'offline',
      bootstrap: {phase: 'complete', next_action: 'complete', disposable: true},
    };
    return this.profile;
  }
  onImagePreparing?: () => void;
  async pickCommunityImage(_kind: 'avatar' | 'banner', onPreparing?: () => void) {
    this.onImagePreparing = onPreparing;
    return this.imageSelectionPromise ?? this.imageSelection;
  }
  async cancelSetup(): Promise<PrototypeProfileState> {
    this.automatic = { phase: 'unavailable', invite_uri: null, expires_at_unix_ms: null, preview: null, pending_request: null };
    this.profile = {
      state: 'missing',
      disposable: true,
      community_name: null,
      network_id: null,
      identity_id: null,
      device_id: null,
      default_channel_id: null,
      relay_configured: false,
      relay_setup: 'not_configured',
    };
    this.node = {
      ...this.node,
      bootstrap: {
        phase: 'not_started',
        next_action: 'choose_create_or_import_offer',
        disposable: true,
      },
    };
    return this.profile;
  }
  async startAutomaticInvite(): Promise<AutomaticSetupState> {
    this.automaticStarts += 1;
    this.automatic = {
      phase: 'invite_ready',
      invite_uri: `https://pulchra.mors/join/${'a'.repeat(128)}`,
      expires_at_unix_ms: 9_999_999_999,
      preview: null,
      pending_request: null,
    };
    return this.automatic;
  }
  previewCommunityInvite(): Promise<CommunityJoinPreview> { return Promise.reject(new Error('Unavailable')); }

  async joinAutomaticInvite(_inviteUri: string): Promise<AutomaticSetupState> {
    this.automaticJoins += 1;
    this.node = {
      ...this.node,
      bootstrap: {
        phase: 'awaiting_final_approval',
        next_action: 'import_final_approval',
        disposable: true,
      },
    };
    this.automatic = {
      phase: 'invite_preview',
      invite_uri: null,
      expires_at_unix_ms: 9_999_999_999,
      preview: {
        community_id: 'network_public-test',
        community_name: 'Invited community',
        description: 'A private community',
        created_at_unix_ms: Date.UTC(2026, 8, 1),
        approval_required: true,
        approximate_member_count: 1,
        avatar_data_url: null,
        banner_data_url: null,
      },
      pending_request: null,
    };
    return this.automatic;
  }
  async confirmAutomaticJoin(): Promise<AutomaticSetupState> {
    if (this.automaticConfirmFails) throw new Error('delivery failed');
    this.automatic = this.automaticConfirmationPromise === null
      ? {...this.automatic, phase: 'waiting_for_approval'}
      : await this.automaticConfirmationPromise;
    return this.automatic;
  }
  async listJoinRequests() {
    return this.automatic.phase === 'waiting_for_approval' ? [{request_id: 'community_' + 'a'.repeat(32), state: this.automatic}] : [];
  }
  async cancelJoinRequest(requestId: string) {
    await this.cancelAutomaticJoin();
    return {cancelled: requestId};
  }
  async cancelAutomaticJoin(): Promise<PrototypeProfileState> {
    this.automatic = {phase: 'unavailable', invite_uri: null, expires_at_unix_ms: null, preview: null, pending_request: null};
    return this.profile;
  }
  async pollAutomaticSetup(): Promise<AutomaticSetupState> {
    this.automaticPolls += 1;
    return this.automatic;
  }
  async approveAutomaticJoin(): Promise<AutomaticSetupState> {
    this.automatic = {
      phase: 'complete',
      invite_uri: null,
      expires_at_unix_ms: null,
      preview: null,
      pending_request: null,
    };
    return this.automatic;
  }
  async finishAutomaticApproval(): Promise<AutomaticSetupState> {
    return this.approveAutomaticJoin();
  }
  async importRelayRegistration(): Promise<RelayTransferResult> {
    this.relayImports += 1;
    this.profile = {
      ...this.profile,
      relay_configured: true,
      relay_setup: 'registration_verified',
    };
    return { outcome: 'completed' };
  }
  async exportRelayAuthorization(): Promise<RelayTransferResult> {
    this.relayExports += 1;
    this.profile = {
      ...this.profile,
      relay_configured: true,
      relay_setup: 'authorization_exported',
    };
    return { outcome: 'completed' };
  }
  async exportInvitation(): Promise<InvitationTransferResult> {
    return {
      outcome: 'completed',
      network_id: 'network_public-test',
      invited_identity_id: 'identity_public-b',
    };
  }
  async importInvitation(): Promise<string | null> {
    this.invitationImports += 1;
    return null;
  }
  async nodeStatus(): Promise<PrototypeNodeStatus> {
    return this.node;
  }
  async connect(): Promise<PrototypeNodeStatus> {
    this.connectAttempts += 1;
    if (this.connectFailuresRemaining > 0) {
      this.connectFailuresRemaining -= 1;
      this.node = {...this.node, phase:'failed',last_error:{code:'unavailable',retryable:true}};
    } else this.node = {...this.node,phase:'authenticated',last_error:null};
    return this.node;
  }
  async requestSync(): Promise<PrototypeSyncEvidence> {
    this.node = { ...this.node, phase: 'converged' };
    return {
      status: this.node,
      received_records: '1',
      retained_records: '2',
      converged_root: 'b'.repeat(64),
    };
  }
}

describe('CommunityHub', () => {
  let fake: FakePrototypeClient;

  beforeEach(() => {
    fake = new FakePrototypeClient();
    TestBed.configureTestingModule({
      providers: [
        ...provideFixtureAuthenticationClient(),
        {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
        {provide: AccountPresenceService, useValue: {retain: () => () => {}}},
        {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
        {provide: UserService, useValue: {searchUserProfiles: async () => ({items: [], cursor: null})}},
        {provide:CommunityInvitePolicyClient,useValue:{request:async()=>({kind:'invite_policy',value:{enabled:true,allow_approval_required:true,allow_automatic:false,maximum_duration_ms:null,maximum_uses:null,default_duration_ms:86400000,default_uses:1,allow_no_expiry:true,allow_unlimited_uses:true},policy_revision:'1',can_manage:true,public:false})}},
        provideRouter([
          {path: 'create-community', component: CreateCommunity},
          {path: 'community-hub', component: CommunityHub},
          {path: 'message-boards', component: CommunityHub},
          {path: 'a/c/:communityId', component: CommunityHub},
          {path: 'a/u/:username', children: []},
          {path: 'a/c/:communityId/community-management', component: CommunityHub},
          {path: 'a/c/:communityId/community-management/:section', component: CommunityHub},
          {path: 'community-invite', component: CommunityInvitePreview},
          {path: 'join/:code', component: CommunityInvitePreview},
        ]),
        { provide: PROTOTYPE_CLIENT, useValue: fake },
        { provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient },
      ],
    });
  });

  it('keeps background connection status and success banners out of community creation', async () => {
    const coordinator = TestBed.inject(PrototypeCoordinator);
    vi.spyOn(coordinator.connection, 'message').mockReturnValue('Looking for the other computer automatically. Keep Pulchra open there too.');
    const fixture = TestBed.createComponent(CreateCommunity);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Create a Community');
    expect(root.textContent).not.toContain('Looking for the other computer');
    expect(root.querySelector('.status-message')).toBeNull();
  });

  it('shows an open community discovery hub before setup', async () => {
    const fixture = createHubWithHeader();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.page-heading')).toBeNull();
    expect(root.textContent).toContain('Community discovery');
    expect(root.textContent).toContain('My Communities');
    expect(getComputedStyle(root.querySelector('.community-hub')!).width).toBe('100%');
    expect(root.textContent).toContain('Communities you join or create will appear here');
    expect(root.textContent).not.toContain('Coming soon');
    expect(root.textContent).toContain('Explore public communities.');
    expect(root.textContent).toContain('Public communities will appear here.');
    expect(root.textContent).not.toContain('Status refreshed.');
    expect(root.querySelector('.page-heading > .eyebrow')).toBeNull();
    expect(root.querySelector('.community-hub .eyebrow')).toBeNull();
    expect(findButton(root, 'Create community').disabled).toBe(false);
    expect(root.querySelector('form[role="search"]')).not.toBeNull();
    expect(root.querySelector('.test-site-header #community-discovery-query')).not.toBeNull();
    expect(root.querySelector('.community-hub #community-discovery-query')).toBeNull();
    const hubSections = Array.from(root.querySelectorAll<HTMLElement>('.community-hub > section'));
    expect(hubSections.map((section) => section.className)).toEqual([
      'my-communities',
      'discovery-section',
    ]);
    expect(root.querySelector('details.hub-secondary-details')).toBeNull();
    expect(root.querySelector('details.technical-details')).toBeNull();
    expect(root.querySelector('.onboarding-content')?.getAttribute('data-slot')).not.toBe('card');
    expect(root.querySelector('.hub-action[data-slot="card"]')).toBeNull();
    expect(getComputedStyle(root).overflow).toBe('hidden');
    expect(getComputedStyle(root.querySelector('.community-hub')!).overflowY).toBe('auto');
    expect(getComputedStyle(root.querySelector('.discovery-section')!).display).toBe('grid');
    expect(findOptionalButton(root, 'Connect to a private community')).toBeUndefined();
    expect(findOptionalButton(root, 'Start a community')).toBeUndefined();
    expect(findOptionalButton(root, 'Open setup file')).toBeUndefined();
    expect(findOptionalButton(root, 'Connect to other computer')).toBeUndefined();
    expect(findOptionalButton(root, 'Sync now')).toBeUndefined();
    expect(findOptionalButton(root, 'Post message')).toBeUndefined();
    expect(root.querySelector('input[type="file"]')).toBeNull();
  });

  it('suggests matching people, public communities, joined communities and pasted links while typing', async () => {
    const identity = 'pid_' + 'a'.repeat(52);
    const status = signal('online');
    const release = vi.fn();
    const retain = vi.fn(() => release);
    TestBed.overrideProvider(PresenceService, {useValue: {statusForUser: status}});
    TestBed.overrideProvider(AccountPresenceService, {useValue: {retain}});
    TestBed.overrideProvider(UserService, {useValue: {myUser: () => null, searchUserProfiles: async () => ({
      items: [{userID: identity, username: 'testuser', displayName: 'Test User',
        displayNameStyle: {effect: 'solid', colorStop1: '#123456', letterSpacing: 0},
        profilePicture: {imageMediaID: 'a12fff32-6335-4d41-9929-a27ac571e754'}}], cursor: null,
    })}});
    TestBed.overrideProvider(MediaService, {useValue: {
      getMediaAssetByID: () => ({mimeType: 'image/png', url: '/test-avatar.png'}),
    }});
    fake.communities = [{community_id: 'mine', community_name: 'Test private', description: '',
      created_at_unix_ms: 1, has_avatar: false, has_banner: false, active: true,
      member_count: 1, unread_count: 0, admission_state: 'active'}];
    fake.publicSearchResults = [{listing_id: 'public', community_name: 'Test public', description: '',
      member_count: 2, created_at_unix_ms: 1}];
    const fixture = createHubWithHeader();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    setValue(root, '#community-discovery-query', 'test');
    await vi.waitFor(() => {
      const menu = root.querySelector('.discovery-suggestions');
      expect(menu?.textContent).toContain('Test User');
      expect(menu?.querySelector('.person-suggestion .username')?.textContent?.trim()).toBe('testuser');
      expect(menu?.querySelector<HTMLElement>('.person-suggestion .display-name-fill')?.style.color).toBe('rgb(18, 52, 86)');
      expect(menu?.querySelector('.person-suggestion img')?.getAttribute('src')).toBe('/test-avatar.png');
      expect(menu?.textContent).toContain('Test public');
      expect(menu?.textContent).toContain('Test private');
    });
    expect(retain).toHaveBeenCalledWith(identity);
    expect(root.querySelector('.person-suggestion [aria-label="Presence: online"]')).toBeTruthy();
    status.set('away');
    await fixture.whenStable();
    expect(root.querySelector('.person-suggestion [aria-label="Presence: away"]')).toBeTruthy();
    const groups = Array.from(root.querySelectorAll<HTMLDetailsElement>('.discovery-suggestions details'));
    expect(groups.map(group => group.querySelector('summary')?.textContent)).toEqual(['People', 'Communities']);
    expect(groups.every(group => group.open)).toBe(true);
    expect(groups[0].querySelectorAll('button')).toHaveLength(1);
    expect(groups[1].querySelectorAll('button')).toHaveLength(2);
    groups[0].querySelector('summary')!.click();
    expect(groups[0].open).toBe(false);
    expect(groups[1].open).toBe(true);
    root.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true}));
    expect(document.activeElement).toBe(groups[1].querySelector('button'));
    setValue(root, '#community-discovery-query', 'https://pulchra.mors/join/test-invite');
    await fixture.whenStable();
    const invite = root.querySelector<HTMLButtonElement>('.discovery-suggestions button');
    expect(release).toHaveBeenCalledOnce();
    expect(invite?.textContent).toContain('Open community invite');
    invite!.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/join/test-invite');
  });

  it('opens a suggested profile with the keyboard and ignores late results from earlier input', async () => {
    let finishOld!: (value: {items: {username: string}[]}) => void;
    const old = new Promise<{items: {username: string}[]}>(resolve => { finishOld = resolve; });
    const search = vi.fn(async (query: string) => query === 'first' ? old : {items: [{username: 'testuser'}]});
    TestBed.overrideProvider(UserService, {useValue: {myUser: () => null, searchUserProfiles: search}});
    const fixture = createHubWithHeader();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const input = root.querySelector<HTMLInputElement>('#community-discovery-query')!;
    input.focus();
    setValue(root, '#community-discovery-query', 'first');
    await vi.waitFor(() => expect(search).toHaveBeenCalledWith('first', {limit: 2}));
    setValue(root, '#community-discovery-query', 'testuser');
    await vi.waitFor(() => expect(root.querySelector('.discovery-suggestions button')?.textContent).toContain('testuser'));
    finishOld({items: [{username: 'firstuser'}]});
    await fixture.whenStable();
    expect(root.querySelector('.discovery-suggestions')?.textContent).not.toContain('firstuser');
    input.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true}));
    const row = root.querySelector<HTMLButtonElement>('.discovery-suggestions button')!;
    expect(document.activeElement).toBe(row);
    row.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/a/u/testuser');
  });

  it('uses one discovery field for public searches and private invite links', async () => {
    const fixture = createHubWithHeader();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const search = root.querySelector<HTMLInputElement>('#community-discovery-query');
    const searchForm = root.querySelector<HTMLFormElement>('form[role="search"]');
    if (search === null || searchForm === null) throw new Error('Missing community discovery search');

    search.value = 'Gardeners';
    search.dispatchEvent(new Event('input'));
    searchForm.dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    expect(root.textContent).toContain('No matching communities found');
    expect(fake.publicQueries).toEqual(['Gardeners']);

    search.value = 'https://pulchra.mors/join/private-community';
    search.dispatchEvent(new Event('input'));
    searchForm.dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/join/private-community');
    expect(fake.automaticJoins).toBe(0);
    expect(root.textContent).not.toContain('Invited community');
    expect(root.querySelector('#prototype-invite-link')).toBeNull();
  });

  it('navigates to the invite URL before inspecting it in the routed page', async () => {
    const fixture = createHubWithHeader();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    submitCommunityDiscovery(root, 'https://pulchra.mors/join/private-community');
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/join/private-community');
    expect(fake.automaticJoins).toBe(0);
    expect(root.querySelector('.invite-loading')).toBeNull();
  });

  it('moves an excess admission into pending and restores its card after readmission', async () => {
    fake.communities = [{community_id: 'community_garden', community_name: 'Garden Club', description: '',
      created_at_unix_ms: 1, has_avatar: false, has_banner: false, active: true,
      member_count: 2, unread_count: 0, admission_state: 'pending'}];
    const fixture = TestBed.createComponent(CommunityHub);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[aria-label="Open Garden Club"]')).toBeNull();
    expect(root.textContent).toContain('Awaiting approval');
    expect(root.textContent).toContain('This invite was full.');
    expect(root.querySelector('[aria-label="Open Garden Club"]')).toBeNull();
    fake.communities = fake.communities.map(community => ({...community, admission_state: 'active'}));
    await TestBed.inject(PrototypeCoordinator).refreshCommunityUnreadCounts();
    await fixture.whenStable();
    expect(root.querySelector('[aria-label="Open Garden Club"]')).not.toBeNull();
  });

  it('keeps initial history sync visible without an entry action until the host releases it', async () => {
    fake.communities = [{community_id: 'community_garden', community_name: 'Garden Club', description: '',
      created_at_unix_ms: 1, has_avatar: false, has_banner: false, active: true,
      member_count: 2, unread_count: 0, admission_state: 'syncing'}];
    const fixture = TestBed.createComponent(CommunityHub);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.community-card-entry [role="progressbar"]')?.getAttribute('aria-label')).toBe('Syncing Garden Club');
    expect(root.textContent).not.toContain('Syncing community history');
    expect(root.textContent).not.toContain('You can enter when');
    const downloads = TestBed.inject(CommunityDownloads);
    downloads.unavailable.set(false);
    const progress = {community_id: 'community_garden', connected: true,
      records: {phase: 'downloading' as const, completed: 5, total: 20},
      media: {phase: 'idle' as const, completed: 0, total: null}};
    for (const completed of [5, 15]) {
      downloads.progress.set([progress, {...progress, community_id: 'community_other', records: {...progress.records, completed: 20}}]
        .map(row => row.community_id === 'community_garden' ? {...row, records: {...row.records, completed}} : row));
      await fixture.whenStable();
      expect(root.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe(String(completed * 5));
      expect(root.querySelector('.sync-progress')?.getAttribute('stroke-dasharray')).toBe(`${completed * 5} 100`);
    }
    downloads.progress.set([{...progress, records: {...progress.records, total: null}}]);
    await fixture.whenStable();
    expect(root.querySelector('[role="progressbar"]')?.hasAttribute('aria-valuenow')).toBe(false);
    expect(root.querySelector('.sync-progress')?.getAttribute('stroke-dasharray')).toBe('0 100');
    expect(root.querySelector('[aria-label="Open Garden Club"]')).toBeNull();
    expect(root.querySelector('[aria-label="Actions for Garden Club"]')).toBeNull();
    fake.communities = fake.communities.map(community => ({...community, admission_state: 'active'}));
    await TestBed.inject(PrototypeCoordinator).refreshCommunityUnreadCounts();
    await fixture.whenStable();
    expect(root.querySelector('.community-card-entry [role="progressbar"]')).toBeNull();
    expect(root.querySelector('[aria-label="Open Garden Club"]')).not.toBeNull();
  });

  it('lists joined communities and opens a selected community from the hub', async () => {
    fake.communities = [
      {community_id: 'community_friends', community_name: 'Friends', description: '', created_at_unix_ms: Date.UTC(2026, 8, 1), has_avatar: true, has_banner: true, active: true, member_count: 2, admission_state: 'active' as const, unread_count: 0},
      {community_id: 'community_garden', community_name: 'Garden Club', description: 'Plants and neighbors', created_at_unix_ms: Date.UTC(2025, 3, 1), has_avatar: false, has_banner: false, active: false, member_count: 7, admission_state: 'active' as const, unread_count: 0},
    ];
    fake.communityImages.set('community_friends:avatar', 'data:image/webp;base64,YXZhdGFy');
    fake.communityImages.set('community_friends:banner', 'data:image/webp;base64,YmFubmVy');
    const fixture = TestBed.createComponent(CommunityHub);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.textContent).toContain('2 communities');
    expect(root.textContent).toContain('Friends');
    expect(root.textContent).toContain('Garden Club');
    expect(root.textContent).toContain('2 members');
    expect(root.textContent).toContain('7 members');
    expect(root.textContent).toContain('Sep 2026');
    expect(root.textContent).toContain('Apr 2025');
    expect(root.textContent).not.toContain('Current');
    expect(root.querySelectorAll('community-card')).toHaveLength(2);
    expect(root.querySelector('[title="Private community"] ng-icon svg')).not.toBeNull();
    expect(root.querySelector('.community-overflow')).toBeNull();
    expect(root.querySelectorAll('img[src="data:image/webp;base64,YXZhdGFy"]')).toHaveLength(1);
    expect(root.querySelectorAll('img[src="data:image/webp;base64,YmFubmVy"]')).toHaveLength(1);
    expect(fake.communityImageCalls).toEqual([
      'community_friends:avatar',
      'community_friends:banner',
    ]);
    expect(getComputedStyle(root.querySelector('.community-grid')!).gridTemplateColumns).toContain('22rem');

    findButton(root, 'Open Garden Club').click();
    await fixture.whenStable();

    expect(fake.selectedCommunityIds).toEqual(['community_garden']);
    expect(TestBed.inject(Router).url).toBe('/a/c/community_garden');
  });

  it('automatically opens the empty hub after a transient profile read failure', async () => {
    fake.profile = {...fake.profile, state: 'ready', network_id: null};
    fake.communities = [];
    const read = vi.spyOn(fake, 'profileState').mockRejectedValueOnce(new CentralHostError('transport'));
    const fixture = TestBed.createComponent(CommunityHub);
    await fixture.whenStable();
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('.community-hub')).not.toBeNull();
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.textContent).not.toContain('Try again');
    expect(TestBed.inject(PrototypeCoordinator).error()).toBeNull();
  });

  it('opens the empty hub for a signed-in account with no communities', async () => {
    fake.profile = {...fake.profile, state: 'ready', network_id: null};
    fake.communities = [];
    const fixture = TestBed.createComponent(CommunityHub);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.community-hub')).not.toBeNull();
    expect(root.querySelector('.community-load-state')).toBeNull();
    expect(root.textContent).not.toContain('Checking this computer');
    expect(TestBed.inject(PrototypeCoordinator).error()).toBeNull();
  });

  it('returns from community creation without cancelling a remote setup or losing the selected community', async () => {
    fake.profile={...fake.profile,state:'ready',community_name:'Friends',network_id:'network_public-test'};
    fake.communities=[{community_id:'community_friends',community_name:'Friends',description:'',created_at_unix_ms:Date.UTC(2026,8,1),
      has_avatar:false,has_banner:false,active:true,member_count:1,admission_state:'active',unread_count:0}];
    vi.spyOn(fake,'beginAddCommunity').mockResolvedValue(fake.profile);
    const cancel=vi.spyOn(fake,'cancelSetup').mockRejectedValue({code:'integration_missing'});
    const create=vi.spyOn(fake,'createLocalCommunity');
    const harness=await RouterTestingHarness.create('/community-hub');
    await harness.fixture.whenStable();
    findButton(harness.routeNativeElement!, 'Create community').click();
    await harness.fixture.whenStable();
    const coordinator=TestBed.inject(PrototypeCoordinator);
    coordinator.setupModel.update(model=>({...model,displayName:'Unfinished',description:'Draft',visibility:'public'}));
    const back=harness.routeNativeElement!.querySelector<HTMLButtonElement>('[aria-label="Back to Community Hub"]')!;
    await vi.waitFor(()=>expect(back.disabled).toBe(false));
    back.click();
    await vi.waitFor(()=>expect(TestBed.inject(Router).url).toBe('/community-hub'));
    await harness.fixture.whenStable();
    expect(coordinator.error()).toBeNull();
    expect(cancel).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(coordinator.setupModel()).toMatchObject({displayName:'',description:'',visibility:'private'});
    expect(coordinator.activeCommunity()?.community_id).toBe('community_friends');
    expect(harness.routeNativeElement!.textContent).toContain('Friends');
  });

  it('opens community creation from the signed-in hub', async () => {
    fake.profile = {
      state: 'ready',
      disposable: true,
      community_name: 'Friends',
      network_id: 'network_public-test',
      identity_id: 'identity_public-test',
      device_id: 'device_public-test',
      default_channel_id: DEFAULT_CHANNEL_ID,
      relay_configured: true,
      relay_setup: 'provisioned',
    };
    fake.communities = [
      {community_id: 'community_friends', community_name: 'Friends', description: '', created_at_unix_ms: Date.UTC(2026, 8, 1), has_avatar: false, has_banner: false, active: true, member_count: 1, admission_state: 'active' as const, unread_count: 0},
    ];
    fake.node = {
      ...fake.node,
      phase: 'offline',
      bootstrap: {phase: 'complete', next_action: 'complete', disposable: true},
    };

    const fixture = TestBed.createComponent(CommunityHub);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('.page-heading')).toBeNull();
    expect(root.querySelector('.page-heading > .eyebrow')).toBeNull();
    expect(root.textContent).toContain('My Communities');
    expect(root.textContent).toContain('Friends');
    expect(root.querySelector('.panel.connection-card')).toBeNull();

    findButton(root, 'Create community').click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/create-community');
    expect(root.querySelector('#create-community-form')).toBeNull();
  });

  it('stays on the community hub when focus shielding temporarily clears setup state', async () => {
    const fixture = TestBed.createComponent(CommunityHub);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    TestBed.inject(PrototypeCoordinator).clearProtectedState();
    await fixture.whenStable();

    expect(root.textContent).toContain('Community discovery');
    expect(root.textContent).not.toContain('Setting up');
    expect(root.textContent).not.toContain('Continue setup');
    expect(root.textContent).not.toContain('New community');

    await TestBed.inject(PrototypeCoordinator).refreshAccountState();
    await fixture.whenStable();
    expect(root.textContent).toContain('Community discovery');
  });

  it('labels every operator control and passes automated accessibility checks', async () => {
    const fixture = TestBed.createComponent(CommunityHub);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(
      Array.from(
        root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'),
      ).every((field) => field.labels?.length === 1),
    ).toBe(true);
    const result = await axe.run(root);
    expect(result.violations).toEqual([]);
  });

  it('renders public results accessibly and opens the live approval preview', async () => {
    fake.publicSearchResults = [{listing_id: 'a'.repeat(64),
      community_name: 'Gardeners', description: 'Share gardening ideas', member_count: 3,
      created_at_unix_ms: Date.now()}];
    const fixture = createHubWithHeader();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    submitCommunityDiscovery(root, 'Garden');
    await fixture.whenStable();
    expect(root.textContent).toContain('Gardeners');
    expect(root.textContent).toContain('Approval required');
    expect((await axe.run(root)).violations).toEqual([]);
    const join = vi.spyOn(fake, 'joinPublicCommunity');
    findButton(root, 'View community').click();
    await fixture.whenStable();
    expect(join).toHaveBeenCalledWith('a'.repeat(64));
    expect(TestBed.inject(Router).url).toBe('/community-invite');
  });

  it('creates a private community locally without a relay or another computer', async () => {
    const fixture = TestBed.createComponent(CreateCommunity);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.textContent).toContain('Create a Community');
    const heading = root.querySelector('.page-title-with-back');
    const backButton = heading?.querySelector<HTMLButtonElement>('[aria-label="Back to Community Hub"]');
    expect(backButton).not.toBeNull();
    expect(backButton?.querySelector('google-icon')?.textContent).toContain('chevron_left');
    expect(root.querySelector('.onboarding-content > .back-button')).toBeNull();
    expect(findButton(root, 'Private').querySelector('google-icon')?.textContent).toContain('lock');
    expect(findButton(root, 'Public').querySelector('google-icon')?.textContent).toContain('public');
    expect(root.textContent).toContain('Visibility');
    expect(root.textContent).toContain('Private');
    expect(root.textContent).toContain('Public');
    expect(root.textContent).toContain('Joining requires approval');
    expect(root.querySelector('.public-disclosure')).toBeNull();
    expect(root.textContent).toContain('Community images');
    expect(root.textContent).not.toContain('Internet relay');
    expect(root.textContent).not.toContain('another computer');
    backButton?.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/community-hub');
    await TestBed.inject(PrototypeCoordinator).beginAddCommunity();

    setValue(root, '#prototype-display-name', 'Family');
    setValue(root, '#prototype-description', 'A private place for family updates');
    await fixture.whenStable();
    findButton(root, 'Create community').click();
    await fixture.whenStable();
    expect(fake.profile.state).toBe('ready');
    expect(fake.communities[0]?.description).toBe('A private place for family updates');
    expect(TestBed.inject(Router).url).toBe('/message-boards');
    const startListeners = vi.spyOn(fake, 'connect').mockResolvedValue({...fake.node,phase:'authenticated'});
    fake.automatic = {...fake.automatic, phase: 'complete'};
    await TestBed.inject(PrototypeCoordinator).pollAutomaticSetup(true);
    await TestBed.inject(PrototypeCoordinator).pollAutomaticSetup(true);
    expect(startListeners).not.toHaveBeenCalled();
    expect(TestBed.inject(PrototypeCoordinator).error()).toBeNull();
  });

  it('opens a durably created community when an optional status refresh is unavailable', async () => {
    const status=fake.nodeStatus.bind(fake);
    fake.nodeStatus=async()=>{if(fake.communities.length)throw Error('status unavailable');return status();};
    const fixture = TestBed.createComponent(CreateCommunity);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    setValue(root, '#prototype-display-name', 'Resilient community');
    await fixture.whenStable();
    findButton(root, 'Create community').click();
    await fixture.whenStable();

    expect(fake.profile.state).toBe('ready');
    expect(TestBed.inject(PrototypeCoordinator).profile()?.state).toBe('ready');
    expect(TestBed.inject(Router).url).toBe('/message-boards');
    expect(root.textContent).not.toContain('Nothing was changed');
  });

  it('does not replay community creation after an uncertain native response', async () => {
    const create = fake.createLocalCommunity.bind(fake);
    let attempts = 0;
    fake.createLocalCommunity = async (input) => {
      const profile = await create(input);
      attempts += 1;
      if (attempts === 1) throw new Error('activation response interrupted');
      return profile;
    };
    const fixture = TestBed.createComponent(CreateCommunity);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    setValue(root, '#prototype-display-name', 'Recovered community');
    await fixture.whenStable();
    findButton(root, 'Create community').click();
    await fixture.whenStable();

    expect(attempts).toBe(1);
    expect(TestBed.inject(PrototypeCoordinator).error()).toContain('could not confirm');
    expect(root.textContent).not.toContain('Nothing was changed');
  });

  it('preserves an unfinished community draft when the routed screen is recreated', async () => {
    const first = TestBed.createComponent(CreateCommunity);
    await first.whenStable();
    const firstRoot = first.nativeElement as HTMLElement;
    setValue(firstRoot, '#prototype-display-name', 'Neighborhood Garden');
    setValue(firstRoot, '#prototype-description', 'A place for local growers');
    await first.whenStable();
    first.destroy();

    const restored = TestBed.createComponent(CreateCommunity);
    await restored.whenStable();
    const restoredRoot = restored.nativeElement as HTMLElement;

    expect(restoredRoot.textContent).toContain('Create a Community');
    expect(restoredRoot.querySelector<HTMLInputElement>('#prototype-display-name')?.value)
      .toBe('Neighborhood Garden');
    expect(restoredRoot.querySelector<HTMLTextAreaElement>('#prototype-description')?.value)
      .toBe('A place for local growers');
  });

  it('shows selected image bytes in their controls and the Community Card preview', async () => {
    fake.imageSelection = {
      kind: 'selected',
      content_base64: 'YXZhdGFy',
      preview_data_url: 'data:image/webp;base64,YXZhdGFy',
    } as CommunityImagePickResult;
    const fixture = TestBed.createComponent(CreateCommunity);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    setValue(root, '#prototype-display-name', 'Friends');
    findButton(root, 'Choose').click();
    await fixture.whenStable();

    const preview = root.querySelector('community-card');
    expect(root.querySelector('#community-preview-title')?.textContent).toBe('Preview');
    expect(preview?.textContent).toContain('Friends');
    expect(root.textContent).toContain('Image selected. It will be optimized when saved.');
    expect(root.querySelector('.status-message')).toBeNull();
    expect(root.querySelectorAll('img[src="data:image/webp;base64,YXZhdGFy"]')).toHaveLength(2);
    const avatarViewport = root.querySelector<HTMLElement>('community-avatar.image-option__avatar');
    expect(getComputedStyle(avatarViewport!).borderRadius).toBe(getComputedStyle(preview!.querySelector('community-avatar')!).borderRadius);
    expect(getComputedStyle(avatarViewport!).overflow).toBe('hidden');
    const bannerViewport = root.querySelector<HTMLElement>('.image-placeholder--banner');
    expect(getComputedStyle(bannerViewport!).aspectRatio.replaceAll(' ', '')).toBe('3/1');
    expect(getComputedStyle(bannerViewport!).overflow).toBe('hidden');
    expect(getComputedStyle(avatarViewport!.querySelector('img')!).objectFit).toBe('cover');
    const removeButton = root.querySelector<HTMLButtonElement>('[aria-label="Remove profile picture"]');
    expect(removeButton?.classList).toContain('remove-image-button');
    expect(removeButton?.querySelector('google-icon')?.textContent).toContain('delete');
  });

  it('rejects a preview the webview cannot display instead of reporting it ready', async () => {
    fake.imageSelection = {
      kind: 'selected',
      content_base64: 'YXZhdGFy',
      preview_data_url: 'data:image/webp;base64,YXZhdGFy',
    } as CommunityImagePickResult;
    const fixture = TestBed.createComponent(CreateCommunity);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    findButton(root, 'Choose').click();
    await fixture.whenStable();

    root.querySelector<HTMLImageElement>('community-avatar.image-option__avatar img')
      ?.dispatchEvent(new Event('error'));
    await fixture.whenStable();

    expect(root.textContent).toContain('The prepared preview could not be displayed.');
    expect(root.textContent).not.toContain('Profile picture selected and optimized.');
    expect(root.querySelector('community-avatar.image-option__avatar img')).toBeNull();
  });

  it('shows image processing only after selection, with a clear failure result', async () => {
    let finishSelection: ((result: CommunityImagePickResult) => void) | undefined;
    fake.imageSelectionPromise = new Promise((resolve) => {
      finishSelection = resolve;
    });
    const fixture = TestBed.createComponent(CreateCommunity);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    findButton(root, 'Choose').click();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(root.textContent).not.toContain('Preparing image');
    expect(root.querySelector('.image-progress')).toBeNull();
    fake.onImagePreparing?.();
    await fixture.whenStable();
    expect(root.textContent).toContain('Preparing image… This can take a moment.');
    expect(root.querySelector('.image-progress')).not.toBeNull();
    expect(findButton(root, 'Preparing…').disabled).toBe(true);

    finishSelection?.({kind: 'unavailable'});
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    await fixture.whenStable();
    expect(root.textContent).toContain('Choose a supported image within the size limit');
    expect(root.querySelector('.image-status[data-state="failed"]')).not.toBeNull();
  });

  it('places the preview beside the form with its submit action in the header', async () => {
    const fixture = TestBed.createComponent(CreateCommunity);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    const mediaLayout = root.querySelector<HTMLElement>('.create-community-form');
    expect(mediaLayout).not.toBeNull();
    expect(mediaLayout?.children[0]?.classList).toContain('create-community-details');
    expect(mediaLayout?.children[1]?.classList).toContain('community-preview');
    expect(getComputedStyle(mediaLayout!).gridTemplateColumns).not.toBe('none');
    expect(root.querySelector<HTMLButtonElement>('.page-heading button[type="submit"]')?.form).toBe(mediaLayout);
  });

  it('renders fail closed when native bootstrap status is unavailable', async () => {
    fake.profileState = async () => Promise.reject(new Error('hostile native detail'));
    fake.nodeStatus = async () => Promise.reject(new Error('C:\\private\\profile'));
    const fixture = TestBed.createComponent(CommunityHub);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.status-message--error')).toBeNull();
    expect(root.textContent).not.toContain('Nothing was changed');
    expect(root.textContent).not.toContain('hostile native detail');
    expect(root.textContent).not.toContain('C:\\private');
    expect(root.textContent).not.toContain('Checking this computer');
    expect(root.querySelector('.loading-card')).toBeNull();
    expect(root.textContent).toContain('Communities are temporarily unavailable.');
    expect(findOptionalButton(root, 'Retry')).toBeUndefined();
    expect(findOptionalButton(root, 'Create community')).toBeUndefined();
    expect(findOptionalButton(root, 'Open invitation file')).toBeUndefined();
    expect(findOptionalButton(root, 'Connect to other computer')).toBeUndefined();
  });

  it('does not expose manual setup-file exchange from invite discovery', async () => {
    const fixture = createHubWithHeader();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    submitCommunityDiscovery(root, 'https://pulchra.mors/join/private-community');
    await fixture.whenStable();
    expect(findOptionalButton(root, 'Open setup file')).toBeUndefined();
    expect(TestBed.inject(Router).url).toBe('/join/private-community');
    expect(findOptionalButton(root, 'Connect to other computer')).toBeUndefined();
  });

  it('opens a pasted invite on the dedicated review route', async () => {
    const fixture = createHubWithHeader();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    submitCommunityDiscovery(root, `https://pulchra.mors/join/${'test-invite'}`);
    await fixture.whenStable();
    expect(fake.automaticJoins).toBe(0);
    expect(TestBed.inject(Router).url).toBe('/join/' + 'test-invite');
    expect(root.textContent).not.toContain('Request to join');
    expect(root.querySelector('input[type="file"]')).toBeNull();
  });

  it('shows a delivered request as an awaiting-approval community card on the hub', async () => {
    await fake.joinAutomaticInvite(`https://pulchra.mors/join/${'a'.repeat(128)}`);
    fake.automatic = {...fake.automatic, phase: 'waiting_for_approval'};
    const fixture = TestBed.createComponent(CommunityHub);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.textContent).not.toContain('Request delivered to the community invite service.');
    expect(root.textContent).not.toContain('Back or cancel setup');
    expect(root.textContent).toContain('Invited community');
    expect(root.textContent).toContain('Awaiting approval');
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Cancel request"]')).not.toBeNull();
    expect(root.textContent).not.toContain('Request delivered to the community invite service.');
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Back to My Communities"]')).toBeNull();
    expect(findOptionalButton(root, 'Pending requests (1)')).toBeUndefined();
  });

  it('polls automatic setup silently without creating header feedback', async () => {
    const coordinator = TestBed.inject(PrototypeCoordinator);
    await coordinator.joinAutomaticInvite(`https://pulchra.mors/join/${'a'.repeat(128)}`);

    await coordinator.pollAutomaticSetup(true);

    expect(fake.automaticPolls).toBe(1);
    expect(coordinator.message()).toBeNull();
    expect(coordinator.error()).toBeNull();
    expect(coordinator.busy()).toBe(false);
  });

  it('keeps pending joins quiet and accepts background recovery without a button', async () => {
    await fake.joinAutomaticInvite(`https://pulchra.mors/join/${'a'.repeat(128)}`);
    fake.automatic = {...fake.automatic, phase: 'waiting_for_approval'};
    const fixture = TestBed.createComponent(CommunityHub);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const coordinator = TestBed.inject(PrototypeCoordinator);
    expect(root.textContent).not.toContain('Join not confirmed');
    expect(root.textContent).not.toContain('Check join status');
    vi.spyOn(fake, 'pollAutomaticSetup').mockRejectedValueOnce(new Error('Unavailable'));
    await coordinator.pollAutomaticSetup(true);
    await fixture.whenStable();
    expect(root.textContent).not.toContain('Could not check your join request');
    expect(coordinator.automatic()?.phase).toBe('waiting_for_approval');
    fake.automatic = {...fake.automatic, phase: 'complete'};
    await coordinator.pollAutomaticSetup(true);
    await fixture.whenStable();
    expect(coordinator.automatic()?.phase).toBe('complete');
    expect(root.textContent).not.toContain('Check join status');
  });

  it('opts into public creation explicitly and retains optional images as bytes', async () => {
    const fixture = TestBed.createComponent(CreateCommunity);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const create = vi.spyOn(fake, 'createLocalCommunity');
    expect(TestBed.inject(PrototypeCoordinator).setupModel().visibility).toBe('private');
    findButton(root, 'Public').click();
    await fixture.whenStable();
    expect(findButton(root, 'Public').getAttribute('aria-pressed')).toBe('true');
    setValue(root, '#prototype-display-name', 'Public gardens');
    await fixture.whenStable();
    expect((await axe.run(root)).violations).toEqual([]);
    findButton(root, 'Create community').click();
    await fixture.whenStable();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({visibility: 'public'}));
    expect(root.querySelector('input[type="file"]')).toBeNull();
    expect(root.textContent).not.toContain('relay setup file');
  });

});

function setValue(root: HTMLElement, selector: string, value: string): void {
  const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (field === null) throw new Error(`Missing field: ${selector}`);
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

function findButton(root: HTMLElement, copy: string): HTMLButtonElement {
  const button = findOptionalButton(root, copy);
  if (button === undefined) throw new Error(`Missing button: ${copy}`);
  return button;
}

function submitCommunityDiscovery(root: HTMLElement, query: string): void {
  setValue(root, '#community-discovery-query', query);
  const form = root.querySelector<HTMLFormElement>('form[role="search"]');
  if (form === null) throw new Error('Missing community discovery form');
  form.dispatchEvent(new Event('submit'));
}

function findOptionalButton(root: HTMLElement, copy: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll('button')).find(
    (item) => item.textContent?.includes(copy) || item.getAttribute('aria-label') === copy,
  );
}

@Component({
  imports: [NgTemplateOutlet],
  template: '<div class="test-site-header"><ng-container [ngTemplateOutlet]="content.search()" /></div>',
})
class SearchHeaderHarness {
  readonly content = inject(HeaderContent);
}

function createHubWithHeader() {
  const header = TestBed.createComponent(SearchHeaderHarness);
  const fixture = TestBed.createComponent(CommunityHub);
  fixture.nativeElement.prepend(header.nativeElement);
  return fixture;
}
