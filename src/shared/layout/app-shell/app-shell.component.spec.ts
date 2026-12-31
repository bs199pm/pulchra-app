import {ADMIN_HOST} from '@core/services/community-admin-client';
import {SessionService} from '@core/services/session.service';
import {missingStandardLibraryIntegration, SDK_REQUEST} from '@core/services/standard-library-bridge';
import {PROFILE_EVENT_LISTEN} from '@core/services/realtime.service';
import {COMMUNITY_PRESENCE_LISTEN} from '@core/services/community-presence.service';
import {MESSAGE_BOARD_NATIVE_CHANGES, MESSAGE_BOARD_READINESS_CHANGES, NATIVE_CALL_CHANGES, NATIVE_CATALOG_CHANGES, NATIVE_PRESENCE_CHANGES} from '@core/services/message-board-native-changes';
import {EMPTY, Subject} from 'rxjs';
import {Component, signal} from '@angular/core';
import {OverlayContainer} from '@angular/cdk/overlay';
import {MessageNotificationService} from '@core/services/message-notification.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {DESKTOP_WINDOW, DesktopWindowService} from '@core/services/desktop-window.service';
import {TestBed} from '@angular/core/testing';
import {provideRouter as provideAngularRouter, Router, Routes} from '@angular/router';
import {Location} from '@angular/common';
import {PULCHRA_APP_VERSION_READER} from '@core/services/app-version';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {FixturePresentationClient} from '@core/services/fixture-client';
import {APP_API_MAJOR, APP_API_MINOR, APP_API_SCHEMA_SHA256, CommandOutcome, CommandRequest, LockStatus, OperationPhase, QueryRequest, QueryResult} from '@core/interfaces/app-api';
import {synthetic} from '@core/services/synthetic';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {NativeDialogTracker} from '@core/services/native-dialog-tracker';
import {SessionInvalidationInbox} from '@core/services/session-invalidation-inbox';
import {
  AutomaticSetupState,
  CommunityJoinPreview,
  CommunitySummary,
  CreateLocalCommunityInput,
  DirectConnectionDiagnostics,
  InvitationTransferResult,
  PROTOTYPE_CLIENT,
  PrototypeClient,
  PrototypeNodeStatus,
  PrototypeProfileState,
  PrototypeSyncEvidence,
  RelayTransferResult,
} from '@core/interfaces/prototype-api';
import {AppShell, WINDOW_FOCUS_SHIELD_ENABLED} from '@shared/layout/app-shell/app-shell.component';
import {AccountSecurityService} from '@core/services/account-security.service';
import {
  AuthenticationClient,
  AuthenticationAttempt,
  AuthenticationStatus,
  FocusUnlockAttempt,
  PULCHRA_AUTHENTICATION_CLIENT,
  provideFixtureAuthenticationClient,
} from '@core/services/authentication-client';


const provideRouter = (routes: Routes) => provideAngularRouter([
  {path: 'a/c/:communityId', component: TestCommunityHome},
  {path: 'login', title: 'Sign in - Pulchra', children: []}, ...routes,
  ...(routes.some(route => route.path === 'community-hub') ? [] : [{path: 'community-hub', component: TestCommunityHub}]),
  ...(routes.some(route => route.path === 'profile') ? [] : [{path: 'profile', component: TestOwnProfile}]),
]);

class CompletedLockedPrototypeClient implements PrototypeClient {
  connectAttempts = 0;
  disconnectAttempts = 0;
  listAttempts = 0;
  beginAddAttempts = 0;
  automaticPollAttempts = 0;
  automaticApprovalAttempts = 0;
  automaticState: AutomaticSetupState = {
    phase: 'unavailable',
    invite_uri: null,
    expires_at_unix_ms: null,
    preview: null,
    pending_request: null,
  };
  private activeId = 'community_legacy';
  private node: PrototypeNodeStatus = {
    phase: 'offline',
    transport: null,
    last_error: null,
    local_peer_id: 'peer_public-shell',
    listen_endpoint: null,
    peer_configured: false,
    relay: {phase: 'not_configured', expires_at_unix_ms: null},
    bootstrap: {phase: 'complete', next_action: 'complete', disposable: true},
  };

  async profileState(): Promise<PrototypeProfileState> {
    return {
      state: 'ready',
      disposable: true,
      community_name: this.activeId === 'community_legacy' ? 'Test community' : 'Second community',
      network_id: this.activeId,
      identity_id: 'identity_public-shell',
      device_id: 'device_public-shell',
      default_channel_id: `resource_${'a'.repeat(64)}`,
      relay_configured: false,
      relay_setup: 'not_configured',
    };
  }
  async listCommunities(): Promise<CommunitySummary[]> {
    this.listAttempts += 1;
    return [
      {community_id: 'community_legacy', community_name: 'Test community', description: '', created_at_unix_ms: Date.UTC(2026, 8, 1), has_avatar: false, has_banner: false, active: this.activeId === 'community_legacy', member_count: 1, admission_state: 'active' as const, unread_count: 0},
      {community_id: `community_${'b'.repeat(32)}`, community_name: 'Second community', description: '', created_at_unix_ms: Date.UTC(2026, 8, 1), has_avatar: false, has_banner: false, active: this.activeId !== 'community_legacy', member_count: 2, admission_state: 'active' as const, unread_count: 0},
    ];
  }

  async communityImage() {
    return {kind: 'unavailable'} as const;
  }
  async selectCommunity(communityId: string) {
    this.activeId = communityId;
    return {
      community_id: communityId,
      community_name: communityId === 'community_legacy' ? 'Test community' : 'Second community',
      description: '',
      created_at_unix_ms: Date.UTC(2026, 8, 1),
      has_avatar: false,
      has_banner: false,
      active: true,
      member_count: 1, admission_state: 'active' as const, unread_count: 0,
    };
  }
  async listCommunityInvites() { return []; }
  async createCommunityInvite() { return []; }
  async revokeCommunityInvite() { return []; }
  async removeCommunityInvite() { return []; }
  deleteCommunity = vi.fn<PrototypeClient['deleteCommunity']>();
  async leaveCommunity(communityId: string) {
    return (await this.listCommunities()).filter((community) => community.community_id !== communityId);
  }
  async communityRealtimeSnapshot() {
    return [];
  }
  async updateCommunityTyping(_channelId: string, _active: boolean): Promise<void> {}
  async updateCommunityPresence(_presence: 'online' | 'away' | 'busy' | 'offline'): Promise<void> {}
  beginAddCommunity(): Promise<PrototypeProfileState> {
    this.beginAddAttempts += 1;
    return Promise.resolve({
      state: 'missing',
      disposable: false,
      community_name: null,
      network_id: null,
      identity_id: null,
      device_id: null,
      default_channel_id: null,
      relay_configured: false,
      relay_setup: 'not_configured',
    });
  }
  beginAddAccount(): Promise<PrototypeProfileState> {
    return this.beginAddCommunity();
  }

  async nodeStatus(): Promise<PrototypeNodeStatus> {
    return this.node;
  }
  async connectionDiagnostics(): Promise<DirectConnectionDiagnostics> {
    return {
      stage: 'listening', listener_ready: true, other_computer_found: false,
      worker_running: true, attempt_count: 1, last_attempt_started_unix_ms: 1,
      last_attempt_finished_unix_ms: null, last_failure: null,
    };
  }
  async startAutomaticConnection(): Promise<DirectConnectionDiagnostics> {
    return this.connectionDiagnostics();
  }

  createDisposableProfile(): Promise<PrototypeProfileState> { return Promise.reject(); }
  createLocalCommunity(_input: CreateLocalCommunityInput): Promise<PrototypeProfileState> { return Promise.reject(); }
  async pickCommunityImage() { return {kind: 'unavailable'} as const; }
  cancelSetup(): Promise<PrototypeProfileState> { return Promise.reject(); }
  startAutomaticInvite(): Promise<AutomaticSetupState> { return Promise.reject(); }
  joinAutomaticInvite(): Promise<AutomaticSetupState> { return Promise.reject(); }
  previewCommunityInvite(): Promise<CommunityJoinPreview> { return Promise.reject(); }
  confirmAutomaticJoin(): Promise<AutomaticSetupState> { return Promise.reject(); }
  async listJoinRequests() {
    return this.automaticState.phase === 'waiting_for_approval' ? [{request_id: 'community_' + 'a'.repeat(32), state: this.automaticState}] : [];
  }
  async cancelJoinRequest(requestId: string) {
    await this.cancelAutomaticJoin();
    return {cancelled: requestId};
  }
  cancelAutomaticJoin(): Promise<PrototypeProfileState> { return Promise.reject(); }
  pollAutomaticSetup(): Promise<AutomaticSetupState> {
    this.automaticPollAttempts += 1;
    return Promise.resolve(this.automaticState);
  }
  approveAutomaticJoin(): Promise<AutomaticSetupState> {
    this.automaticApprovalAttempts += 1;
    this.automaticState = {
      phase: 'complete',
      invite_uri: null,
      expires_at_unix_ms: null,
      preview: null,
      pending_request: null,
    };
    return Promise.resolve(this.automaticState);
  }
  finishAutomaticApproval(): Promise<AutomaticSetupState> { return Promise.reject(); }
  importRelayRegistration(): Promise<RelayTransferResult> { return Promise.reject(); }
  exportRelayAuthorization(): Promise<RelayTransferResult> { return Promise.reject(); }
  exportInvitation(): Promise<InvitationTransferResult> { return Promise.reject(); }
  importInvitation(): Promise<string | null> { return Promise.reject(); }
  async configurePeer(): Promise<PrototypeNodeStatus> {
    this.node = {...this.node, peer_configured: true};
    return this.node;
  }
  prepareRelay(): Promise<PrototypeNodeStatus> { return Promise.reject(); }
  async connect(): Promise<PrototypeNodeStatus> {
    this.connectAttempts++;
    this.node = {...this.node, phase: 'authenticated', transport: 'quic_v1'};
    return this.node;
  }
  async disconnect(): Promise<PrototypeNodeStatus> {
    this.disconnectAttempts += 1;
    this.node = {...this.node, phase: 'offline', transport: null};
    return this.node;
  }
  async requestSync(): Promise<PrototypeSyncEvidence> {
    this.node = {...this.node, phase: 'converged'};
    return {
      status: this.node,
      received_records: '0',
      retained_records: '0',
      converged_root: 'a'.repeat(64),
    };
  }
}

class MissingProfilePrototypeClient extends CompletedLockedPrototypeClient {
  override async profileState(): Promise<PrototypeProfileState> {
    return {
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
  }

  override async listCommunities(): Promise<CommunitySummary[]> {
    this.listAttempts += 1;
    return [];
  }
}

class CommunityCreatedDuringHubSessionClient extends MissingProfilePrototypeClient {
  created = false;

  override async profileState(): Promise<PrototypeProfileState> {
    return this.created ? createdCommunityProfileState() : super.profileState();
  }

  override async listCommunities(): Promise<CommunitySummary[]> {
    if (!this.created) return super.listCommunities();
    this.listAttempts += 1;
    return [{
      community_id: 'community_recovered',
      community_name: 'Recovered community',
      description: '',
      created_at_unix_ms: Date.UTC(2026, 8, 1),
      has_avatar: false,
      has_banner: false,
      active: true,
      member_count: 1, admission_state: 'active' as const, unread_count: 0,
    }];
  }
}

class ConfirmationClient extends FixturePresentationClient {
  override async query(request: QueryRequest): Promise<QueryResult> {
    const result = await super.query(request);
    if (result.kind !== 'node_status') return result;
    return {kind: 'node_status', args: {value: {
      ...result.args.value,
      rows: result.args.value.rows.filter((row) => row.state !== 'governance_fork'),
    }}};
  }

  override async command(request: CommandRequest): Promise<CommandOutcome> {
    if (request.command.kind !== 'begin_confirmation') {
      return {kind: 'accepted', args: {receipt: {operation_id: synthetic('op_app-test'), phase: 'queued', accepted_revision: synthetic('1')}}};
    }
    return {kind: 'confirmation_required', args: {challenge: {
      confirmation_id: synthetic('confirmation_app-test'),
      action: request.command.args.action,
      bound_revision: synthetic('1'),
      expires_at_tick: synthetic('2'),
    }}};
  }
}

class LockedUnlockClient extends FixturePresentationClient {
  phase: OperationPhase = 'running';
  unlockChecks = 0;

  constructor() {
    super();
    this.info.lock_status = lockedStatus();
    this.info.platform_capabilities = [...this.info.platform_capabilities, 'unlock'];
  }

  override async command(_request: CommandRequest): Promise<CommandOutcome> {
    return {kind: 'accepted', args: {receipt: {
      operation_id: synthetic('op_unlock-shell'), phase: 'queued', accepted_revision: synthetic('1'),
    }}};
  }

  override async query(request: QueryRequest): Promise<QueryResult> {
    if (request.query.kind !== 'operation_status') return super.query(request);
    this.unlockChecks += 1;
    if (this.unlockChecks === 2 || this.phase === 'succeeded') {
      this.phase = 'succeeded';
      this.info.lock_status = unlockedStatus();
    }
    return {kind: 'operation_status', args: {value: {
      operation_id: request.query.args.operation_id,
      phase: this.phase,
      accepted_revision: synthetic('1'),
      completed_revision: this.phase === 'succeeded' ? synthetic('2') : null,
      terminal_message: null,
      result: this.phase === 'succeeded' ? {kind: 'unlocked', args: {status: unlockedStatus()}} : null,
    }}};
  }
}

class ExpiringFocusPresentationClient extends LockedUnlockClient {
  constructor() {
    super();
    this.info.lock_status = unlockedStatus();
  }

  expireSession(): void {
    this.info.lock_status = lockedStatus();
    this.phase = 'succeeded';
  }
}

class NoActiveCommunityPresentationClient extends FixturePresentationClient {
  override handshake(
    ..._arguments: Parameters<FixturePresentationClient['handshake']>
  ): Promise<never> {
    return Promise.reject(new Error('No active Community/Core exists'));
  }
}

class CommunityAppearingPresentationClient extends FixturePresentationClient {
  available = false;

  override handshake(
    ...args: Parameters<FixturePresentationClient['handshake']>
  ): ReturnType<FixturePresentationClient['handshake']> {
    if (!this.available) return Promise.reject(new Error('No active Community/Core exists'));
    return super.handshake(...args);
  }
}

class RequiredAuthenticationClient implements AuthenticationClient {
  keepSessionAlive = vi.fn(async () => {});
  prepareRendererSession() { return Promise.resolve({kind: 'locked'} as const); }
  attempts: Array<{username: string; passphrase: string; mfaCode: string | null}> = [];
  statusValue: AuthenticationStatus = {kind: 'ready'};
  lockCalls = 0;
  focusPolicy = {windows_hello: false, pin: false};
  focusPolicyCalls = 0;
  focusPolicyFailures = 0;
  focusAttempts: FocusUnlockAttempt[] = [];
  focusPins: Array<string | null> = [];

  status() {
    return Promise.resolve(this.statusValue);
  }

  beginEnrollment() {
    return Promise.resolve({kind: 'configured'} as const);
  }

  completeEnrollment() {
    return this.status();
  }

  authenticate(
    username: string,
    passphrase: string,
    mfaCode: string | null,
  ): Promise<AuthenticationAttempt> {
    this.attempts.push({username, passphrase, mfaCode});
    return username === 'alice' && passphrase === 'correct horse battery staple'
      ? Promise.resolve({kind: 'authenticated'})
      : Promise.reject(new Error('rejected'));
  }
  windowsHelloAvailability() {
    return Promise.resolve({kind: 'available'} as const);
  }
  focusUnlockPolicy() {
    this.focusPolicyCalls += 1;
    if (this.focusPolicyFailures > 0) {
      this.focusPolicyFailures -= 1;
      return Promise.reject(new Error('temporary policy failure'));
    }
    return Promise.resolve(this.focusPolicy);
  }
  verifyFocusUnlock(pin: string | null): Promise<FocusUnlockAttempt> {
    this.focusPins.push(pin);
    const attempt = this.focusAttempts.shift();
    return Promise.resolve(attempt ?? {kind: 'verified'});
  }
  lockAccount(): Promise<void> {
    this.lockCalls += 1;
    return Promise.resolve();
  }
}

class RequiredSessionInvalidationInbox {
  private receive: ((reason?: 'focus_required') => void) | null = null;

  initialize(receive: (reason?: 'focus_required') => void): Promise<void> {
    this.receive = receive;
    return Promise.resolve();
  }

  invalidate(reason?: 'focus_required'): void {
    this.receive?.(reason);
  }
}

class EnrollmentAuthenticationClient implements AuthenticationClient {
  keepSessionAlive = vi.fn(async () => {});
  prepareRendererSession() { return Promise.resolve({kind: 'locked'} as const); }
  enrollments: Array<{username: string; passphrase: string; enableMfa: boolean}> = [];

  status() {
    return Promise.resolve({kind: 'enrollment_required'} as const);
  }

  beginEnrollment(username: string, passphrase: string, enableMfa: boolean) {
    this.enrollments.push({username, passphrase, enableMfa});
    return Promise.resolve({kind: 'configured'} as const);
  }

  completeEnrollment() {
    return this.status();
  }

  authenticate(): Promise<AuthenticationAttempt> {
    return Promise.reject(new Error('not configured'));
  }
  windowsHelloAvailability() {
    return Promise.resolve({kind: 'available'} as const);
  }
  focusUnlockPolicy() {
    return Promise.resolve({windows_hello: false, pin: false});
  }
  verifyFocusUnlock() {
    return Promise.resolve({kind: 'verified'} as const);
  }
  lockAccount(): Promise<void> {
    return Promise.resolve();
  }
}

@Component({template: 'Community home'})
class TestCommunityHome {}

@Component({template: 'Community hub'})
class TestCommunityHub {}

@Component({template: 'Own profile'})
class TestOwnProfile {}

describe('App shell', () => {
  it('shows a private skeleton on profile reload and opens the route before community metadata arrives', async () => {
    TestBed.configureTestingModule({imports:[AppShell],providers:[
      {provide:PROFILE_EVENT_LISTEN,useValue:async()=>()=>{}},
      {provide:COMMUNITY_PRESENCE_LISTEN,useValue:async()=>()=>{}},
      ...[MESSAGE_BOARD_NATIVE_CHANGES,MESSAGE_BOARD_READINESS_CHANGES,NATIVE_CALL_CHANGES,NATIVE_CATALOG_CHANGES,NATIVE_PRESENCE_CHANGES].map(provide=>({provide,useValue:EMPTY})),
      {provide:ADMIN_HOST,useValue:()=>({})},
      provideRouter([{path:'a/u/:userID',component:TestOwnProfile}]),
      {provide:PULCHRA_APP_CLIENT,useClass:FixturePresentationClient},
      {provide:PROTOTYPE_CLIENT,useClass:MissingProfilePrototypeClient},
      {provide:PULCHRA_AUTHENTICATION_CLIENT,useClass:RequiredAuthenticationClient},
    ]});
    const router=TestBed.inject(Router);
    await router.navigateByUrl('/a/u/bob');
    expect(TestBed.inject(Location).path()).toBe('/a/u/bob');
    let authenticate!:()=>void, finish!:()=>void;
    const catalog=new Promise<void>(resolve=>{finish=resolve;});
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT),'prepareRendererSession')
      .mockImplementation(()=>new Promise(resolve=>{authenticate=()=>resolve({kind:'authenticated',username:'alice'});}));
    vi.spyOn(TestBed.inject(UiCoordinator),'resumeSession').mockResolvedValue({kind:'ready',api_info:null,node:null});
    const refresh=vi.spyOn(TestBed.inject(PrototypeCoordinator),'refresh').mockReturnValue(catalog);
    const fixture=TestBed.createComponent(AppShell);
    try {
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).not.toContain('Own profile');
      expect.soft(fixture.nativeElement.querySelector('[aria-label="Loading profile"]')).toBeTruthy();
      authenticate();
      await vi.waitFor(()=>expect(refresh).toHaveBeenCalled());
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('Own profile');
    } finally {finish(); await fixture.whenStable();fixture.destroy();}
  });
  it('refreshes pending invitations on events without idle polling',async()=>{
    const changes=new Subject<readonly string[]|null>();
    TestBed.configureTestingModule({imports:[AppShell],providers:[
      {provide:PROFILE_EVENT_LISTEN,useValue:async()=>()=>{}},
      {provide:COMMUNITY_PRESENCE_LISTEN,useValue:async()=>()=>{}},
      ...[MESSAGE_BOARD_NATIVE_CHANGES,MESSAGE_BOARD_READINESS_CHANGES,NATIVE_CALL_CHANGES,NATIVE_PRESENCE_CHANGES].map(provide=>({provide,useValue:EMPTY})),
      {provide:NATIVE_CATALOG_CHANGES,useValue:changes},{provide:ADMIN_HOST,useValue:()=>({})},provideRouter([]),
      {provide:PULCHRA_APP_CLIENT,useClass:FixturePresentationClient},
      {provide:PROTOTYPE_CLIENT,useClass:MissingProfilePrototypeClient},
      {provide:PULCHRA_AUTHENTICATION_CLIENT,useClass:RequiredAuthenticationClient},
    ]});
    const coordinator=TestBed.inject(PrototypeCoordinator);
    vi.spyOn(coordinator,'automatic').mockReturnValue({phase:'waiting_for_approval',invite_uri:null,expires_at_unix_ms:null,preview:null,pending_request:null});
    const refresh=vi.spyOn(coordinator,'pollAutomaticSetup').mockResolvedValue();
    const fixture=TestBed.createComponent(AppShell);await fixture.whenStable();
    TestBed.inject(MessageBoardService).accountUsername.set('alice');await fixture.whenStable();
    const count=refresh.mock.calls.length;expect(count).toBeGreaterThan(0);
    vi.useFakeTimers();
    try {
      await vi.advanceTimersByTimeAsync(300000);expect(refresh).toHaveBeenCalledTimes(count);
      changes.next(['unrelated']);expect(refresh).toHaveBeenCalledTimes(count);
      changes.next(null);expect(refresh).toHaveBeenCalledTimes(count+1);
      fixture.destroy();changes.next(null);expect(refresh).toHaveBeenCalledTimes(count+1);
    }finally{vi.useRealTimers();}
  });

  it('restores an authenticated renderer without showing a disabled focus shield', async () => {
    TestBed.configureTestingModule({imports:[AppShell],providers:[
      {provide:PROFILE_EVENT_LISTEN,useValue:async()=>()=>{}},
      {provide:COMMUNITY_PRESENCE_LISTEN,useValue:async()=>()=>{}},
      ...[MESSAGE_BOARD_NATIVE_CHANGES,MESSAGE_BOARD_READINESS_CHANGES,NATIVE_CALL_CHANGES,NATIVE_CATALOG_CHANGES,NATIVE_PRESENCE_CHANGES].map(provide=>({provide,useValue:EMPTY})),
      {provide:ADMIN_HOST,useValue:()=>({})},
      {provide:AccountSecurityService,useValue:{setAccount:vi.fn(),lockOnBlur:()=>false}},
      provideRouter([{path:'a/u/:username/settings',component:TestOwnProfile}]),{provide:PULCHRA_APP_CLIENT,useClass:FixturePresentationClient},
      {provide:PROTOTYPE_CLIENT,useClass:MissingProfilePrototypeClient},
      {provide:PULCHRA_AUTHENTICATION_CLIENT,useClass:RequiredAuthenticationClient},
    ]});
    const auth=TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT);
    vi.spyOn(auth,'prepareRendererSession').mockResolvedValue({kind:'authenticated',username:'alice'});
    const verify=vi.spyOn(auth,'verifyFocusUnlock');
    vi.spyOn(TestBed.inject(UiCoordinator),'resumeSession').mockResolvedValue({kind:'ready',api_info:null,node:null});
    const refresh=vi.spyOn(TestBed.inject(PrototypeCoordinator),'refresh').mockResolvedValue();
    vi.spyOn(TestBed.inject(PrototypeCoordinator),'profile').mockReturnValue({...await TestBed.inject(PROTOTYPE_CLIENT).profileState(), state:'ready', network_id:null});
    const fixture=TestBed.createComponent(AppShell);await fixture.whenStable();
    expect(TestBed.inject(MessageBoardService).accountUsername()).toBe('alice');
    expect(refresh).toHaveBeenCalledOnce();expect(verify).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('blur'));await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain('Pulchra is currently locked');
    const router=TestBed.inject(Router);
    expect(router.url).toBe('/profile');
    try {
      await expect(TestBed.inject(SDK_REQUEST)('social.request')).rejects.toMatchObject({code:'integration_missing'});
      await fixture.whenStable();
      const banner='This feature is unavailable in this version of Pulchra.';
      expect(fixture.nativeElement.textContent).toContain(banner);
      findButton(fixture.nativeElement, 'Dismiss').click();
      await fixture.whenStable();
      expect(fixture.nativeElement.textContent).not.toContain(banner);
      expect(router.url).toBe('/profile');
      await expect(TestBed.inject(SDK_REQUEST)('social.request')).rejects.toMatchObject({code:'integration_missing'});
      await fixture.whenStable();
      expect(fixture.nativeElement.textContent).toContain(banner);
      await router.navigateByUrl('/a/u/alice/settings?tab=theme');
      await fixture.whenStable();
      expect(fixture.nativeElement.textContent).not.toContain(banner);
    } finally { missingStandardLibraryIntegration.set(null); fixture.destroy(); }
  });

  it.each(['locked', 'focus_required'] as const)('defers protected startup reads for a %s renderer session', async kind => {
    TestBed.configureTestingModule({imports:[AppShell],providers:[
      {provide:PROFILE_EVENT_LISTEN,useValue:async()=>()=>{}},
      {provide:COMMUNITY_PRESENCE_LISTEN,useValue:async()=>()=>{}},
      ...[MESSAGE_BOARD_NATIVE_CHANGES, MESSAGE_BOARD_READINESS_CHANGES, NATIVE_CALL_CHANGES, NATIVE_CATALOG_CHANGES, NATIVE_PRESENCE_CHANGES]
        .map(provide => ({provide, useValue: EMPTY})),
      provideRouter([]),
      {provide:PULCHRA_APP_CLIENT,useClass:FixturePresentationClient},
      {provide:PROTOTYPE_CLIENT,useClass:MissingProfilePrototypeClient},
      {provide:PULCHRA_AUTHENTICATION_CLIENT,useClass:RequiredAuthenticationClient},
    ]});
    const authentication=TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT);
    let finish!: (session: Awaited<ReturnType<AuthenticationClient['prepareRendererSession']>>) => void;
    vi.spyOn(authentication,'prepareRendererSession').mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
    const core=vi.spyOn(TestBed.inject(UiCoordinator),'initialize').mockResolvedValue();
    const network=vi.spyOn(TestBed.inject(PrototypeCoordinator),'initializeAccountState').mockResolvedValue();
    const fixture=TestBed.createComponent(AppShell);
    await fixture.whenStable();
    expect(authentication.prepareRendererSession).toHaveBeenCalledOnce();
    expect(core).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    finish(kind==='locked'?{kind}:{kind,username:'alice',policy:{windows_hello:false,pin:true}});
    await fixture.whenStable();
    expect(core).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).not.toContain('Test community');
    fixture.destroy();
  });
  // Synthetic blur events do not update the test document's focus state.
  beforeEach(() => { vi.spyOn(document, 'hasFocus').mockReturnValue(false); });
  beforeEach(() => TestBed.configureTestingModule({providers: [
    {provide: SessionService, useFactory: () => ({
      invalidate() {},
      async resume(mode: string, pin: string | null) {
        if (mode === 'focus') {
          const result = await TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT).verifyFocusUnlock(pin);
          if (result.kind !== 'verified') return result;
        }
        const client = TestBed.inject(PULCHRA_APP_CLIENT) as FixturePresentationClient;
        try { await client.handshake({api_major:APP_API_MAJOR, api_minor:APP_API_MINOR, schema_sha256:APP_API_SCHEMA_SHA256}); }
        catch { return {kind:'ready', api_info:null, node:null}; }
        client.info.lock_status = unlockedStatus();
        const node = await client.query({correlation_id:synthetic('correlation_resume'), query:{kind:'node_status'}});
        return {kind:'ready', api_info:client.info, node:node.kind === 'node_status' ? node.args.value : null};
      },
    })},
    {provide: WINDOW_FOCUS_SHIELD_ENABLED, useValue: true},
    {provide: AccountSecurityService, useValue: {lockOnBlur: () => true, setAccount: vi.fn()}},
    {provide: PULCHRA_APP_VERSION_READER, useValue: async () => '0.1.85'},
    {provide: MessageNotificationService, useValue: {start: vi.fn()}},
  ]}));
  it('shows a minimal account surface without protected navigation before account discovery', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        provideRouter([]),
        ...provideFixtureAuthenticationClient(),
        {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
      ],
    });
    const fixture = TestBed.createComponent(AppShell);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('header')).not.toBeNull();
    expect(root.querySelector('nav[aria-label="Primary navigation"]')).toBeNull();
    expect(root.querySelector('main#main-content')).not.toBeNull();
    expect(root.querySelector('footer')).toBeNull();
    expect(root.textContent).not.toContain('Checking this computer');
    expect(root.querySelector('input[autocomplete="username"]')).not.toBeNull();
    expect(Array.from(root.querySelectorAll('button')).some(button => button.textContent?.trim() === 'Reload Pulchra')).toBe(false);
    expect(root.querySelector('app-background .background-container')).not.toBeNull();
    expect(root.querySelector('.account-backdrop')).not.toBeNull();
    expect(root.querySelectorAll('.account-background-images img')).toHaveLength(0);
    const logo = root.querySelector<HTMLImageElement>('.account-logo');
    expect(logo?.getAttribute('src')).toBe('/logo-colorized.png');
    expect(logo?.getAttribute('alt')).toBe('Pulchra');
    expect(root.querySelector('select[aria-label="Active community"]')).toBeNull();
    expect(root.textContent).not.toContain('Add community');
    expect(root.textContent).not.toContain('Network settings');
    expect(root.textContent).not.toContain('Administration');
    expect(root.textContent).not.toContain('Local account access');
    expect(root.textContent).not.toContain('Private by design');
    const skip = root.querySelector<HTMLAnchorElement>('.skip-link');
    expect(skip?.getAttribute('href')).toBe('#main-content');
  });

  it('uses an accessible alert dialog for one-use confirmation and keeps native buttons keyboard operable', async () => {
    vi.mocked(document.hasFocus).mockReturnValue(true);
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CompletedLockedPrototypeClient,
        provideRouter([{path: 'message-boards', component: TestCommunityHome}, {path: 'community-hub', component: TestCommunityHome}]),
        ...provideFixtureAuthenticationClient(),
        {provide: PULCHRA_APP_CLIENT, useClass: ConfirmationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
      ],
    });
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT), 'prepareRendererSession').mockResolvedValue({kind: 'authenticated', username: 'alice'});
    const fixture = TestBed.createComponent(AppShell);
    await fixture.whenStable();
    TestBed.inject(MessageBoardService).accountUsername.set('alice');
    await TestBed.inject(Router).navigateByUrl('/community-hub');
    await TestBed.inject(UiCoordinator).beginConfirmed({kind: 'begin_recovery'});
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const dialog = document.body.querySelector('[role="alertdialog"]');
    const heading = dialog?.querySelector<HTMLElement>('[data-slot="alert-dialog-title"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.getAttribute('aria-labelledby')).toBe(heading?.id);
    expect(Array.from(dialog?.querySelectorAll('button') ?? []).every((button) => button.type === 'button')).toBe(true);
  });

  it('requires valid profile credentials before sending the one-use Core unlock', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CompletedLockedPrototypeClient,
        LockedUnlockClient,
        RequiredAuthenticationClient,
        provideRouter([
          {path: 'message-boards', component: TestCommunityHome},
          {path: 'community-hub', component: TestCommunityHub},
        ]),
        {provide: PULCHRA_APP_CLIENT, useExisting: LockedUnlockClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    vi.spyOn(TestBed.inject(MessageBoardService), 'initialize').mockResolvedValue();
    const fixture = TestBed.createComponent(AppShell);
    const client = TestBed.inject(LockedUnlockClient);
    const ui = TestBed.inject(UiCoordinator);
    await fixture.whenStable();
    await vi.waitFor(() => expect(fixture.nativeElement.querySelector('.privacy-shield')).not.toBeNull());
    expect(fixture.nativeElement.querySelector('nav[aria-label="Primary navigation"]:not(.focus-concealed *)')).toBeNull();
    expect(fixture.nativeElement.querySelector('select[aria-label="Active community"]:not(.focus-concealed *)')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Test community');
    expect(fixture.nativeElement.textContent).not.toContain('Second community');
    expect(fixture.nativeElement.textContent).not.toContain('Add community');
    expect(TestBed.inject(CompletedLockedPrototypeClient).listAttempts).toBe(0);

    setInput(fixture.nativeElement, 'input[autocomplete="username"]', 'alice');
    setInput(fixture.nativeElement, 'input[autocomplete="current-password"]', 'correct horse battery staple');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('h1')?.textContent).toContain('Sign in');
    findButton(fixture.nativeElement, 'Login').click();
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    await fixture.whenStable();
    expect(client.unlockChecks).toBe(0);
    expect(TestBed.inject(RequiredAuthenticationClient).attempts).toEqual([
      {username: 'alice', passphrase: 'correct horse battery staple', mfaCode: null},
    ]);
    expect(TestBed.inject(CompletedLockedPrototypeClient).connectAttempts).toBe(1);
    expect(ui.unlockReceipt()).toBeNull();
    expect(ui.shielded()).toBe(false);
    expect(ui.view.rows().length).toBeGreaterThan(0);
    expect(fixture.nativeElement.querySelector('.privacy-shield')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Check unlock status');
    expect(fixture.nativeElement.textContent).toContain('Community home');
    expect(TestBed.inject(Router).url).toBe('/a/c/community_legacy?tab=messages');
    expect(fixture.nativeElement.querySelector('site-header')).not.toBeNull();
    const headerLogo = (fixture.nativeElement as HTMLElement).querySelector<HTMLImageElement>('site-header .site-logo');
    expect(headerLogo?.getAttribute('src')).toBe('/logo-colorized.png');
    expect(headerLogo?.getAttribute('alt')).toBe('Pulchra');
    const communityHubLink = headerLogo?.closest('button');
    expect(communityHubLink?.getAttribute('aria-label')).toBe('Open communities');
    const currentAccount = (fixture.nativeElement as HTMLElement).querySelector(
      'site-header .current-account',
    );
    expect(currentAccount?.getAttribute('aria-label')).toBe(
      'Open account menu',
    );
    expect(currentAccount?.querySelector('user-display')).not.toBeNull();
    // Authentication alone must not reveal presence before the account profile loads.
    expect(currentAccount?.querySelector('.status-indicator')).toBeNull();
    expect(fixture.nativeElement.querySelector('.switch-account')).toBeNull();
    expect(document.body.textContent).not.toContain('Opening your profile...');
    expect(document.body.textContent).not.toContain('Welcome back.');
  });

  it('leaves admission decisions to the shared management queue', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CompletedLockedPrototypeClient,
        LockedUnlockClient,
        RequiredAuthenticationClient,
        provideRouter([
          {path: 'message-boards', component: TestCommunityHome},
          {path: 'a/c/:communityId/community-management/invites', component: TestCommunityHome},
          {path: 'community-hub', component: TestCommunityHub},
        ]),
        {provide: PULCHRA_APP_CLIENT, useExisting: LockedUnlockClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    const fixture = TestBed.createComponent(AppShell);
    const client = TestBed.inject(CompletedLockedPrototypeClient);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    await vi.waitFor(() => expect(root.querySelector('input[autocomplete="username"]')).not.toBeNull());
    setInput(root, 'input[autocomplete="username"]', 'alice');
    setInput(root, 'input[autocomplete="current-password"]', 'correct horse battery staple');
    await fixture.whenStable();
    findButton(root, 'Login').click();
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    await fixture.whenStable();
    await TestBed.inject(Router).navigateByUrl('/message-boards');
    client.automaticState = {
      phase: 'approval_required',
      invite_uri: `https://pulchra.mors/join/${'a'.repeat(128)}`,
      expires_at_unix_ms: Date.now() + 60_000,
      preview: null,
      pending_request: {
        username: 'bob',
        identity_id: 'identity_bob',
        device_id: 'device_bob',
        identity_created_at_unix_ms: Date.now(),
      },
    };
    await TestBed.inject(PrototypeCoordinator).refresh();
    await fixture.whenStable();

    expect(root.textContent).toContain('Community home');
    expect(document.body.textContent).not.toContain('Allow this person to join?');
    expect(document.body.textContent).not.toContain('bob');

    await TestBed.inject(Router).navigateByUrl('/a/c/community_legacy/community-management/invites');
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/a/c/community_legacy/community-management/invites');
    expect(document.body.textContent).not.toContain('Allow this person to join?');
    await TestBed.inject(Router).navigateByUrl('/message-boards');
    await fixture.whenStable();
    expect(document.body.textContent).not.toContain('Allow this person to join?');

    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    expect(root.textContent).toContain('Pulchra is currently locked');
    expect(document.body.textContent).not.toContain('Allow this person to join?');
    expect(client.disconnectAttempts).toBe(0);

    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();
    expect(root.textContent).toContain('Community home');
    expect(document.body.textContent).not.toContain('Allow this person to join?');

    expect(client.automaticApprovalAttempts).toBe(0);
  });

  it('renders the migrated create-account state and enrolls local credentials without loading communities', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CompletedLockedPrototypeClient,
        EnrollmentAuthenticationClient,
        LockedUnlockClient,
        provideRouter([]),
        {provide: PULCHRA_APP_CLIENT, useExisting: LockedUnlockClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: EnrollmentAuthenticationClient},
      ],
    });
    const fixture = TestBed.createComponent(AppShell);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    await vi.waitFor(() => expect(root.querySelector('h1')?.textContent).toContain('Create your account'));
    expect(root.querySelectorAll('input[autocomplete="new-password"]')).toHaveLength(2);
    expect(root.querySelector('nav[aria-label="Primary navigation"]')).toBeNull();
    expect(TestBed.inject(CompletedLockedPrototypeClient).listAttempts).toBe(0);
    // Shared password helpers use the global utility; this fixture loads scoped component styles.
    const accessibilityText = Array.from(root.querySelectorAll<HTMLElement>('app-login label.visually-hidden'));
    expect(accessibilityText).toHaveLength(3);
    expect(
      accessibilityText.every((element) => getComputedStyle(element).position === 'absolute'),
    ).toBe(true);

    setInput(root, 'input[autocomplete="username"]', 'alice');
    setInput(root, '#register-passphrase', 'Correct horse battery staple 1!');
    setInput(root, '#register-repeat-passphrase', 'Correct horse battery staple 1!');
    await fixture.whenStable();
    findButton(root, 'Create Account').click();
    await fixture.whenStable();

    expect(TestBed.inject(EnrollmentAuthenticationClient).enrollments).toEqual([
      {
        username: 'alice',
        passphrase: 'Correct horse battery staple 1!',
        enableMfa: false,
      },
    ]);
  });

  it('starts a fresh isolated account from the locked login page without listing existing accounts', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        {provide: ADMIN_HOST, useValue: ()=>({})},
        CompletedLockedPrototypeClient,
        LockedUnlockClient,
        RequiredAuthenticationClient,
        provideRouter([{path: 'community-hub', component: TestCommunityHome}]),
        {provide: PULCHRA_APP_CLIENT, useExisting: LockedUnlockClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    const fixture = TestBed.createComponent(AppShell);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    await vi.waitFor(() => expect(findButton(root, 'Create an account')).toBeDefined());
    expect(root.textContent).not.toContain('Test community');
    expect(root.textContent).not.toContain('Second community');
    findButton(root, 'Create an account').click();
    await fixture.whenStable();

    const prototype = TestBed.inject(CompletedLockedPrototypeClient);
    expect(prototype.beginAddAttempts).toBe(0);
    expect(prototype.listAttempts).toBe(0);
    expect(root.querySelector('h1')?.textContent).toContain('Create your account');
    expect(root.textContent).toContain('Already have an account?');
    expect(root.textContent).not.toContain('Test community');
    expect(root.textContent).not.toContain('Second community');
  });

  it('keeps the signed-in header and community content mounted during selection', async () => {
    vi.mocked(document.hasFocus).mockReturnValue(true);
    TestBed.configureTestingModule({imports: [AppShell], providers: [
      CompletedLockedPrototypeClient, RequiredAuthenticationClient,
      provideRouter([{path: 'message-boards', component: TestCommunityHome}, {path: 'community-hub', component: TestCommunityHome}]),
      {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
      {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
    ]});
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT), 'prepareRendererSession').mockResolvedValue({kind: 'authenticated', username: 'alice'});
    TestBed.inject(MessageBoardService).accountUsername.set('alice');
    const fixture = TestBed.createComponent(AppShell);
    await fixture.whenStable();
    const ui = TestBed.inject(UiCoordinator);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/community-hub');
    await fixture.whenStable();
    const route = router.url;
    expect(ui.unlocked()).toBe(true);
    const header = fixture.nativeElement.querySelector('site-header');
    expect(header).not.toBeNull();
    let finish!: () => void;
    const selected = new Promise<void>(resolve => { finish = resolve; });
    const switching = ui.changeCommunity(() => selected);
    await fixture.whenStable();
    try {
      expect(ui.shielded()).toBe(false);
      expect(fixture.nativeElement.querySelector('site-header')).toBe(header);
      expect(fixture.nativeElement.textContent).toContain('Community home');
      expect(fixture.nativeElement.querySelector('main[inert]')).not.toBeNull();
      const overlays = TestBed.inject(OverlayContainer).getContainerElement();
      expect(overlays.inert).toBe(true);
      expect(overlays.classList.contains('focus-concealed')).toBe(false);
      expect(fixture.nativeElement.querySelector('app-login')).toBeNull();
      expect(router.url).toBe(route);
    } finally {
      finish();
      await switching;
    }
    await fixture.whenStable();
    expect(ui.unlocked()).toBe(true);
    expect(fixture.nativeElement.querySelector('app-login')).toBeNull();
    expect(fixture.nativeElement.querySelector('site-header')).not.toBeNull();
  });

  it.each(['notifications', 'my-feed'])('keeps %s open when a signed-in account loses its last community', async path => {
    TestBed.configureTestingModule({imports: [AppShell], providers: [
      provideRouter([{path, component: TestCommunityHub}]),
      {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
      {provide: PROTOTYPE_CLIENT, useClass: MissingProfilePrototypeClient},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useClass: RequiredAuthenticationClient},
    ]});
    const fixture = TestBed.createComponent(AppShell);
    await fixture.whenStable();
    const router = TestBed.inject(Router);
    TestBed.inject(MessageBoardService).accountUsername.set('alice');
    await fixture.whenStable();
    await router.navigateByUrl('/' + path);
    await fixture.whenStable();
    expect(router.url).toBe('/' + path);
    expect(fixture.nativeElement.querySelector('app-login')).toBeNull();
    expect(fixture.nativeElement.querySelector('router-outlet')).not.toBeNull();
    TestBed.inject(MessageBoardService).accountUsername.set(null);
    await fixture.whenStable();
    expect(router.url).toBe('/login');
    expect(fixture.nativeElement.querySelector('router-outlet')).toBeNull();
  });

  for (const route of ['community-hub', 'community-invite']) {
    it(`retains the signed-in ${route} when invite setup replaces the active community`, async () => {
      TestBed.configureTestingModule({imports: [AppShell], providers: [
        CompletedLockedPrototypeClient, RequiredAuthenticationClient,
        provideRouter([{path: 'message-boards', component: TestCommunityHome}, {path: route, component: TestCommunityHub}]),
        {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ]});
      const fixture = TestBed.createComponent(AppShell);
      await fixture.whenStable();
      TestBed.inject(MessageBoardService).accountUsername.set('alice');
      const router = TestBed.inject(Router);
      await router.navigateByUrl(`/${route}`);
      await fixture.whenStable();
      const outlet = fixture.nativeElement.querySelector('router-outlet');
      expect(outlet).not.toBeNull();
      await TestBed.inject(PrototypeCoordinator).beginAddCommunity();
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('app-login')).toBeNull();
      expect(fixture.nativeElement.querySelector('router-outlet')).toBe(outlet);
      expect(router.url).toBe(`/${route}`);
    });
  }

  it('returns to the signed-in hub when the last community leaves but cleanup fails', async () => {
    TestBed.configureTestingModule({imports: [AppShell], providers: [
      CompletedLockedPrototypeClient, LockedUnlockClient, RequiredAuthenticationClient,
      provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
      {provide: PULCHRA_APP_CLIENT, useExisting: LockedUnlockClient},
      {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
    ]});
    vi.spyOn(TestBed.inject(MessageBoardService), 'initialize').mockResolvedValue();
    const fixture = TestBed.createComponent(AppShell);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(root.querySelector('input[autocomplete="username"]')).not.toBeNull());
    setInput(root, 'input[autocomplete="username"]', 'alice');
    setInput(root, 'input[autocomplete="current-password"]', 'correct horse battery staple');
    await fixture.whenStable();
    findButton(root, 'Login').click();
    await new Promise(resolve => window.setTimeout(resolve, 150));
    await fixture.whenStable();
    expect(root.textContent).toContain('Community home');
    const native = TestBed.inject(CompletedLockedPrototypeClient);
    vi.spyOn(native, 'leaveCommunity').mockImplementation(async () => {
      vi.spyOn(native, 'profileState').mockResolvedValue({state: 'missing', disposable: false,
        community_name: null, network_id: null, identity_id: null, device_id: null,
        default_channel_id: null, relay_configured: false, relay_setup: 'not_configured'});
      vi.spyOn(native, 'listCommunities').mockResolvedValue([]);
      vi.spyOn(TestBed.inject(LockedUnlockClient), 'handshake').mockRejectedValue(new Error('No active Community/Core exists'));
      throw new Error('The process cannot access the file because it is being used by another process.');
    });
    expect(await TestBed.inject(PrototypeCoordinator).leaveCommunity('community_legacy')).toBe(false);
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/community-hub');
    expect(root.textContent).toContain('Community hub');
    expect(root.querySelector('input[autocomplete="current-password"]')).toBeNull();
    expect(TestBed.inject(RequiredAuthenticationClient).lockCalls).toBe(0);
    expect(TestBed.inject(RequiredAuthenticationClient).attempts).toHaveLength(1);
  });

  it('keeps the window visible when development focus shielding is disabled', async () => {
    TestBed.overrideProvider(WINDOW_FOCUS_SHIELD_ENABLED, {useValue: false});
    TestBed.configureTestingModule({imports: [AppShell], providers: [
      CompletedLockedPrototypeClient, RequiredAuthenticationClient,
      provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
      {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
      {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
    ]});
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT),'prepareRendererSession').mockResolvedValue({kind:'authenticated',username:'alice'});
    const fixture = TestBed.createComponent(AppShell);
    await fixture.whenStable();
    const refresh=vi.spyOn(TestBed.inject(PrototypeCoordinator),'refresh');
    const requery=vi.spyOn(TestBed.inject(UiCoordinator).view,'requery');
    fixture.componentInstance['trackAccountAuthentication']('Alice');
    await fixture.whenStable();
    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    expect(TestBed.inject(UiCoordinator).shielded()).toBe(false);
    expect(fixture.nativeElement.querySelector('site-header')).not.toBeNull();
    expect(TestBed.inject(RequiredAuthenticationClient).lockCalls).toBe(0);
    await fixture.componentInstance['restoreWhenWindowRegainsFocus']();
    await fixture.whenStable();
    expect(requery).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    TestBed.inject(UiCoordinator).view.requireResync();
    await fixture.componentInstance['restoreWhenWindowRegainsFocus']();
    await fixture.whenStable();
    expect(requery).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('does not schedule session reads while idle or when focus changes', async () => {
    let changed!: (focused: boolean) => void;
    TestBed.configureTestingModule({imports: [AppShell], providers: [
      CompletedLockedPrototypeClient, RequiredAuthenticationClient,
      provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
      {provide: DESKTOP_WINDOW, useValue: {onFocusChanged: (receive: (focused: boolean) => void) => {changed = receive; return () => {};}}},
      {provide: DesktopWindowService, useValue: {enabled: signal(false), maximized: signal(false), pending: signal(false)}},
      {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
      {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
    ]});
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT),'prepareRendererSession').mockResolvedValue({kind:'authenticated',username:'alice'});
    const fixture = TestBed.createComponent(AppShell);
    await fixture.whenStable();
    const renew = TestBed.inject(RequiredAuthenticationClient).keepSessionAlive;
    expect(renew).not.toHaveBeenCalled();
    changed(false);
    await fixture.whenStable();
    changed(true);
    await fixture.whenStable();
    expect(renew).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('uses native window focus rather than iframe blur in Desktop', async () => {
    let changed!: (focused: boolean) => void;
    const stop = vi.fn();
    TestBed.configureTestingModule({imports: [AppShell], providers: [
      CompletedLockedPrototypeClient, RequiredAuthenticationClient,
      provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
      {provide: DESKTOP_WINDOW, useValue: {onFocusChanged: (receive: (focused: boolean) => void) => {changed = receive; return stop;}}},
      {provide: DesktopWindowService, useValue: {enabled: signal(false), maximized: signal(false), pending: signal(false)}},
      {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
      {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
    ]});
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT),'prepareRendererSession').mockResolvedValue({kind:'authenticated',username:'alice'});
    const fixture = TestBed.createComponent(AppShell);
    await fixture.whenStable();
    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    expect(TestBed.inject(UiCoordinator).shielded()).toBe(false);
    changed(false); await fixture.whenStable();
    expectFocusShield(fixture.nativeElement);
    expect(fixture.nativeElement.querySelector('focus-lock-screen')).not.toBeNull();
    fixture.destroy(); expect(stop).toHaveBeenCalledOnce();
  });

  it('temporarily shields an authenticated account and restores its page without signing in again', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const act = vi.fn();
    TestBed.overrideProvider(DesktopWindowService, {useValue: {
      enabled: signal(true), maximized: signal(false), pending: signal(false), act,
    }});
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CompletedLockedPrototypeClient,
        RequiredAuthenticationClient,
        provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
        {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT),'prepareRendererSession').mockResolvedValue({kind:'authenticated',username:'alice'});
    const fixture = TestBed.createComponent(AppShell);
    const prototype = TestBed.inject(CompletedLockedPrototypeClient);
    const authentication = TestBed.inject(RequiredAuthenticationClient);
    const ui = TestBed.inject(UiCoordinator);
    await fixture.whenStable();
    await TestBed.inject(Router).navigateByUrl('/message-boards');
    await fixture.whenStable();
    expect(prototype.connectAttempts).toBe(1);
    expect(ui.shielded()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Community home');

    const retainedPage = fixture.nativeElement.querySelector('main.authenticated-main');
    const retainedProfile = TestBed.inject(PrototypeCoordinator).profile();
    expect(fixture.nativeElement.querySelector('site-header header.desktop-titlebar')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('window-controls button[data-sdk-drag-region]')).toBeNull();

    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    expectFocusShield(fixture.nativeElement);
    expect(prototype.connectAttempts).toBe(1);
    expect(authentication.lockCalls).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('Pulchra is currently locked');
    expect(fixture.nativeElement.querySelector('.account-titlebar[data-sdk-drag-region]')).not.toBeNull();
    fixture.nativeElement.querySelector('.account-titlebar button[aria-label="Minimize window"]').click();
    expect(act).toHaveBeenCalledWith('minimize');
    expect(fixture.nativeElement.textContent).not.toContain('& encrypted');
    expect(fixture.nativeElement.textContent).not.toContain('Continue to sign in');
    expect(fixture.nativeElement.querySelector('focus-lock-screen ng-icon')).toBeNull();
    expect(fixture.nativeElement.querySelector('nav[aria-label="Primary navigation"]:not(.focus-concealed *)')).toBeNull();
    expect(fixture.nativeElement.querySelector('select[aria-label="Active community"]:not(.focus-concealed *)')).toBeNull();
    expectFocusShield(fixture.nativeElement);

    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();
    expect(ui.shielded()).toBe(false);
    expect(prototype.connectAttempts).toBe(1);
    expect(fixture.nativeElement.querySelector('main.authenticated-main')).toBe(retainedPage);
    expect(TestBed.inject(PrototypeCoordinator).profile()).toBe(retainedProfile);
    expect(fixture.nativeElement.textContent).toContain('Community home');
    expect(fixture.nativeElement.textContent).not.toContain('Pulchra is currently locked');
    expect(fixture.nativeElement.querySelector('.account-titlebar')).toBeNull();
    expect(fixture.nativeElement.querySelector('site-header window-controls')).not.toBeNull();
    expect(TestBed.inject(Router).url).toBe('/a/c/community_legacy?tab=messages');
  });

  it('shows unlocking throughout delayed focus recovery and then restores the page', async () => {
    TestBed.configureTestingModule({imports: [AppShell], providers: [
      CompletedLockedPrototypeClient, RequiredAuthenticationClient,
      provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
      {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
      {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
      {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
    ]});
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT),'prepareRendererSession').mockResolvedValue({kind:'authenticated',username:'alice'});
    const fixture = TestBed.createComponent(AppShell);
    const authentication = TestBed.inject(RequiredAuthenticationClient);
    const ui = TestBed.inject(UiCoordinator);
    await fixture.whenStable();
    await TestBed.inject(Router).navigateByUrl('/message-boards');
    await fixture.whenStable();

    const deferred = <T,>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((complete) => { resolve = complete; });
      return {promise, resolve};
    };
    const policy = deferred<{windows_hello: boolean; pin: boolean}>();
    const verification = deferred<FocusUnlockAttempt>();
    const restoration = deferred<void>();
    vi.spyOn(authentication, 'focusUnlockPolicy').mockReturnValueOnce(policy.promise);
    vi.spyOn(authentication, 'verifyFocusUnlock').mockReturnValueOnce(verification.promise);
    const session = TestBed.inject(SessionService);
    const resume = session.resume.bind(session);
    vi.spyOn(session, 'resume').mockImplementationOnce(async (...args) => {
      const result = await resume(...args);
      await restoration.promise;
      return result;
    });
    const root = fixture.nativeElement as HTMLElement;
    const expectUnlocking = () => {
      expect(root.querySelector('#focus-lock-title')?.textContent).toContain('Unlocking');
      expect(root.querySelector('hlm-spinner[aria-label="Unlocking"]')).not.toBeNull();
      expectFocusShield(root);
    };

    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    expect(root.textContent).toContain('Pulchra is currently locked');
    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();
    expectUnlocking();

    policy.resolve({windows_hello: false, pin: false});
    await fixture.whenStable();
    expectUnlocking();
    verification.resolve({kind: 'verified'});
    await fixture.whenStable();
    expectUnlocking();
    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();
    expectUnlocking();
    expect(authentication.verifyFocusUnlock).toHaveBeenCalledTimes(1);

    restoration.resolve();
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(root.querySelector('focus-lock-screen')).toBeNull();
      expect(root.textContent).toContain('Community home');
    });
  });

  it('reopens a native session that expires while the focus shield is active', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CompletedLockedPrototypeClient,
        RequiredAuthenticationClient,
        ExpiringFocusPresentationClient,
        provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
        {provide: PULCHRA_APP_CLIENT, useExisting: ExpiringFocusPresentationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT),'prepareRendererSession').mockResolvedValue({kind:'authenticated',username:'alice'});
    const fixture = TestBed.createComponent(AppShell);
    const authentication = TestBed.inject(RequiredAuthenticationClient);
    const presentation = TestBed.inject(ExpiringFocusPresentationClient);
    await fixture.whenStable();
    await TestBed.inject(Router).navigateByUrl('/message-boards');
    await fixture.whenStable();

    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    presentation.expireSession();
    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();
    await new Promise((resolve) => window.setTimeout(resolve, 150));

    const root = fixture.nativeElement as HTMLElement;
    expect(authentication.focusPins).toEqual([null]);
    expect(presentation.unlockChecks).toBe(0);
    expect(TestBed.inject(UiCoordinator).unlocked()).toBe(true);
    expect(root.textContent).toContain('Community home');
    expect(root.textContent).not.toContain('Pulchra is currently locked');
    expect(root.textContent).not.toContain('Something went wrong');
  });

  it('returns to sign in when the native focus-resume permit was revoked', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CompletedLockedPrototypeClient,
        RequiredAuthenticationClient,
        provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
        {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT),'prepareRendererSession').mockResolvedValue({kind:'authenticated',username:'alice'});
    const fixture = TestBed.createComponent(AppShell);
    const authentication = TestBed.inject(RequiredAuthenticationClient);
    authentication.focusAttempts = [{kind: 'sign_in_required'}];
    await fixture.whenStable();
    await TestBed.inject(Router).navigateByUrl('/message-boards');
    await fixture.whenStable();

    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Sign in');
    expect(root.textContent).not.toContain('Pulchra is currently locked');
    expect(authentication.lockCalls).toBe(1);
    expect(TestBed.inject(Router).url).toBe('/login');
  });

  it('ignores duplicate blur notifications during one focus-lock cycle', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CompletedLockedPrototypeClient,
        RequiredAuthenticationClient,
        provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
        {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT),'prepareRendererSession').mockResolvedValue({kind:'authenticated',username:'alice'});
    const fixture = TestBed.createComponent(AppShell);
    const authentication = TestBed.inject(RequiredAuthenticationClient);
    await fixture.whenStable();
    await TestBed.inject(Router).navigateByUrl('/message-boards');
    await fixture.whenStable();

    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();

    expect(authentication.focusPolicyCalls).toBe(1);
    expect(fixture.nativeElement.textContent).toContain('Pulchra is currently locked');

    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();

    expect(authentication.focusPins).toEqual([null]);
    expect(fixture.nativeElement.textContent).toContain('Community home');
  });

  it('replaces the lock screen with sign in while still blurred when native resume is revoked', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CompletedLockedPrototypeClient,
        RequiredAuthenticationClient,
        RequiredSessionInvalidationInbox,
        provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
        {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
        {provide: SessionInvalidationInbox, useExisting: RequiredSessionInvalidationInbox},
      ],
    });
    const authentication = TestBed.inject(RequiredAuthenticationClient);
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT), 'prepareRendererSession').mockResolvedValue({
      kind:'focus_required',username:'alice',policy:{pin:true,windows_hello:false},
    });
    const fixture = TestBed.createComponent(AppShell);
    const invalidations = TestBed.inject(RequiredSessionInvalidationInbox);
    await fixture.whenStable();
    await TestBed.inject(Router).navigateByUrl('/message-boards');
    await fixture.whenStable();

    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Pulchra is currently locked');

    invalidations.invalidate('focus_required');
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Pulchra is currently locked');
    expect(TestBed.inject(Router).url).toBe('/message-boards');

    invalidations.invalidate();
    await fixture.whenStable();

    expect(fixture.nativeElement.textContent).toContain('Sign in');
    expect(fixture.nativeElement.textContent).not.toContain('Pulchra is currently locked');
    expect(TestBed.inject(Router).url).toBe('/login');
    expect(authentication.lockCalls).toBe(0);
  });

  it('does not lock or discard the current page while a trusted native picker owns focus', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CompletedLockedPrototypeClient,
        RequiredAuthenticationClient,
        provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
        {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT),'prepareRendererSession').mockResolvedValue({kind:'authenticated',username:'alice'});
    const fixture = TestBed.createComponent(AppShell);
    const ui = TestBed.inject(UiCoordinator);
    await fixture.whenStable();
    await TestBed.inject(Router).navigateByUrl('/message-boards');
    await fixture.whenStable();

    let closeDialog = (): void => undefined;
    const dialog = TestBed.inject(NativeDialogTracker).run(
      () => new Promise<void>((resolve) => (closeDialog = resolve)),
    );
    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();

    expect(ui.shielded()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Community home');
    expect(fixture.nativeElement.textContent).not.toContain('Pulchra is currently locked');

    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();
    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    expectFocusShield(fixture.nativeElement);
    expect(fixture.nativeElement.textContent).toContain('Pulchra is currently locked');

    closeDialog();
    await dialog;
  });

  it('shows exactly one desktop toolbar through sign-in, profile, focus lock and restore', async () => {
    TestBed.overrideProvider(DesktopWindowService, {useValue: {
      enabled: signal(true), maximized: signal(false), pending: signal(false), act: vi.fn(),
    }});
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        MissingProfilePrototypeClient,
        RequiredAuthenticationClient,
        provideRouter([{path: 'community-hub', component: TestCommunityHome}]),
        {provide: PULCHRA_APP_CLIENT, useClass: NoActiveCommunityPresentationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: MissingProfilePrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    const fixture = TestBed.createComponent(AppShell);
    const authentication = TestBed.inject(RequiredAuthenticationClient);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const expectOneToolbar = () => expect(root.querySelectorAll('window-controls:not(.focus-concealed *)')).toHaveLength(1);
    expectOneToolbar();
    expect(root.querySelector('.account-titlebar')).not.toBeNull();

    setInput(root, 'input[autocomplete="username"]', 'alice');
    setInput(root, 'input[autocomplete="current-password"]', 'correct horse battery staple');
    await fixture.whenStable();
    findButton(root, 'Login').click();
    await fixture.whenStable();

    expect(root.textContent).toContain('Own profile');
    expect(root.querySelector('site-header')).not.toBeNull();
    expectOneToolbar();
    expect(root.querySelector('.account-titlebar')).toBeNull();
    expect(TestBed.inject(UiCoordinator).unlocked()).toBe(false);
    expect(TestBed.inject(UiCoordinator).hasCapability('unlock')).toBe(false);

    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();

    expect(authentication.lockCalls).toBe(0);
    expect(root.textContent).toContain('Pulchra is currently locked');
    expectFocusShield(root);
    expectOneToolbar();
    expect(root.querySelector('.account-titlebar')).not.toBeNull();

    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();

    expect(root.textContent).toContain('Own profile');
    expect(root.textContent).not.toContain('Pulchra is currently locked');
    expect(root.textContent).not.toContain('Sign in');
    expect(TestBed.inject(UiCoordinator).unlocked()).toBe(true);
    expectOneToolbar();
    expect(root.querySelector('.account-titlebar')).toBeNull();
    expect(authentication.attempts).toHaveLength(1);
    expect(authentication.lockCalls).toBe(0);
    expect(TestBed.inject(Router).url).toBe('/profile');
  });

  it('opens a community created during a hub session instead of trapping focus restore', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CommunityCreatedDuringHubSessionClient,
        RequiredAuthenticationClient,
        provideRouter([{path: 'community-hub', component: TestCommunityHome}]),
        {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CommunityCreatedDuringHubSessionClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    const fixture = TestBed.createComponent(AppShell);
    const prototypeClient = TestBed.inject(CommunityCreatedDuringHubSessionClient);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    setInput(root, 'input[autocomplete="username"]', 'alice');
    setInput(root, 'input[autocomplete="current-password"]', 'correct horse battery staple');
    await fixture.whenStable();
    findButton(root, 'Login').click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/profile');
    await TestBed.inject(Router).navigateByUrl('/community-hub');
    await fixture.whenStable();

    prototypeClient.created = true;
    await TestBed.inject(PrototypeCoordinator).refresh();
    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    expect(root.textContent).toContain('Pulchra is currently locked');

    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();

    expect(root.textContent).not.toContain('Pulchra is currently locked');
    expect(root.querySelector('site-header')).not.toBeNull();
    expect(TestBed.inject(UiCoordinator).unlocked()).toBe(true);
    expect(TestBed.inject(Router).url).toBe('/community-hub');
  });

  it('rebinds the UI when an approved join gives a zero-community account its first Core', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CommunityCreatedDuringHubSessionClient,
        CommunityAppearingPresentationClient,
        RequiredAuthenticationClient,
        provideRouter([{path: 'community-hub', component: TestCommunityHome}]),
        {provide: PULCHRA_APP_CLIENT, useExisting: CommunityAppearingPresentationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CommunityCreatedDuringHubSessionClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    const fixture = TestBed.createComponent(AppShell);
    const prototypeClient = TestBed.inject(CommunityCreatedDuringHubSessionClient);
    const presentationClient = TestBed.inject(CommunityAppearingPresentationClient);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    setInput(root, 'input[autocomplete="username"]', 'alice');
    setInput(root, 'input[autocomplete="current-password"]', 'correct horse battery staple');
    await fixture.whenStable();
    findButton(root, 'Login').click();
    await fixture.whenStable();
    expect(TestBed.inject(UiCoordinator).unlocked()).toBe(false);

    presentationClient.available = true;
    prototypeClient.created = true;
    prototypeClient.automaticState = {
      phase: 'complete',
      invite_uri: null,
      expires_at_unix_ms: null,
      preview: null,
      pending_request: null,
    };
    TestBed.inject(PrototypeCoordinator).receiveAutomaticSetup(prototypeClient.automaticState);
    await fixture.whenStable();
    fixture.detectChanges();

    await vi.waitFor(() => expect(TestBed.inject(UiCoordinator).unlocked()).toBe(true));
    fixture.detectChanges();
    expect(root.querySelector('site-header')).not.toBeNull();
    expect(root.textContent).toContain('Own profile');
    expect(root.textContent).not.toContain('Sign in');
  });

  it('tries Windows Hello before exposing the configured PIN fallback', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CompletedLockedPrototypeClient,
        RequiredAuthenticationClient,
        provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
        {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT),'prepareRendererSession').mockResolvedValue({kind:'authenticated',username:'alice'});
    const fixture = TestBed.createComponent(AppShell);
    const authentication = TestBed.inject(RequiredAuthenticationClient);
    authentication.focusPolicy = {windows_hello: true, pin: true};
    authentication.focusAttempts = [{kind: 'pin_required'}, {kind: 'verified'}];
    await fixture.whenStable();
    await TestBed.inject(Router).navigateByUrl('/message-boards');
    await fixture.whenStable();

    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();

    const root = fixture.nativeElement as HTMLElement;
    expect(authentication.focusPins).toEqual([]);
    expect(root.textContent).toContain('Windows Hello is required first');
    findButton(root, 'Unlock with Windows Hello').click();
    await fixture.whenStable();

    expect(authentication.focusPins).toEqual([null]);
    expect(root.textContent).toContain('Enter your Pulchra PIN');
    expectFocusShield(root);

    setInput(root, '#focus-unlock-pin', '2468');
    fixture.detectChanges();
    findButton(root, 'Unlock').click();
    await fixture.whenStable();

    expect(authentication.focusPins).toEqual([null, '2468']);
    expect(root.textContent).toContain('Community home');
    expect(TestBed.inject(Router).url).toBe('/a/c/community_legacy?tab=messages');
  });

  it('returns directly to sign in when focus-policy lookup cannot restore the session', async () => {
    TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [
        CompletedLockedPrototypeClient,
        RequiredAuthenticationClient,
        provideRouter([{path: 'message-boards', component: TestCommunityHome}]),
        {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient},
        {provide: PROTOTYPE_CLIENT, useExisting: CompletedLockedPrototypeClient},
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useExisting: RequiredAuthenticationClient},
      ],
    });
    vi.spyOn(TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT),'prepareRendererSession').mockResolvedValue({kind:'authenticated',username:'alice'});
    const fixture = TestBed.createComponent(AppShell);
    const authentication = TestBed.inject(RequiredAuthenticationClient);
    authentication.focusPolicyFailures = 1;
    await fixture.whenStable();
    await TestBed.inject(Router).navigateByUrl('/message-boards');
    await fixture.whenStable();

    window.dispatchEvent(new Event('blur'));
    await fixture.whenStable();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Sign in');
    expect(root.textContent).not.toContain('Pulchra is currently locked');

    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();

    expect(authentication.focusPolicyCalls).toBe(1);
    expect(authentication.lockCalls).toBe(1);
    expect(root.textContent).toContain('Sign in');
    expect(root.textContent).not.toContain('Pulchra is currently locked');
    expect(TestBed.inject(Router).url).toBe('/login');
  });
});

function findButton(root: HTMLElement, copy: string): HTMLButtonElement {
  const button = Array.from(root.querySelectorAll('button')).find(
    (item) => item.textContent?.includes(copy) || item.getAttribute('aria-label') === copy,
  );
  if (button === undefined) throw new Error(`Missing button: ${copy}`);
  return button;
}

function setInput(root: HTMLElement, selector: string, value: string): void {
  const input = root.querySelector<HTMLInputElement>(selector);
  if (input === null) throw new Error(`Missing input: ${selector}`);
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

function lockedStatus(): LockStatus {
  return {phase: 'locked', inactivity_deadline_ms: null, absolute_deadline_ms: null, degraded_reason: null} as const;
}

function unlockedStatus(): LockStatus {
  return {
    phase: 'unlocked',
    inactivity_deadline_ms: synthetic('60000'),
    absolute_deadline_ms: synthetic('600000'),
    degraded_reason: null,
  } as const;
}

function createdCommunityProfileState(): PrototypeProfileState {
  return {
    state: 'ready',
    disposable: true,
    community_name: 'Recovered community',
    network_id: 'network_recovered',
    identity_id: 'identity_recovered',
    device_id: 'device_recovered',
    default_channel_id: `resource_${'c'.repeat(64)}`,
    relay_configured: false,
    relay_setup: 'not_configured',
  };
}

function expectFocusShield(root: HTMLElement): void {
  const content = root.querySelector('.session-content');
  expect(content?.classList.contains('focus-concealed')).toBe(true);
  expect(content?.hasAttribute('inert')).toBe(true);
  expect(content?.getAttribute('aria-hidden')).toBe('true');
  const overlays = TestBed.inject(OverlayContainer).getContainerElement();
  expect(overlays.inert).toBe(true);
  expect(overlays.classList.contains('focus-concealed')).toBe(true);
}
