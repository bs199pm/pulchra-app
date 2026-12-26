import {DeviceAuthorizationService} from '@core/services/device-authorization.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {PROFILE_EVENT_LISTEN} from '@core/services/realtime.service';
import {COMMUNITY_PRESENCE_LISTEN} from '@core/services/community-presence.service';
import {MESSAGE_BOARD_NATIVE_CHANGES, MESSAGE_BOARD_READINESS_CHANGES, NATIVE_CALL_CHANGES, NATIVE_CATALOG_CHANGES, NATIVE_PRESENCE_CHANGES} from '@core/services/message-board-native-changes';
import {EMPTY} from 'rxjs';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Router, provideRouter} from '@angular/router';
import {PrototypeProfileState} from '@core/interfaces/prototype-api';
import {
  AuthenticationBoundaryError,
  AuthenticationClient,
  AuthenticationEnrollment,
  AuthenticationAttempt,
  AuthenticationStatus,
  PULCHRA_AUTHENTICATION_CLIENT,
} from '@core/services/authentication-client';
import {PULCHRA_APP_VERSION_READER} from '@core/services/app-version';
import {ChannelService} from '@core/services/channel.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityRulesService} from '@core/services/community-rules.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {LoginPage, authenticationSetupFailureCopy} from '@pages/login/login.component';
import {AppNotificationService} from '@core/services/app-notification.service';

const READY_PROFILE: PrototypeProfileState = {
  state: 'ready',
  disposable: true,
  community_name: 'Existing community',
  network_id: 'network_existing',
  identity_id: 'identity_existing',
  device_id: 'device_existing',
  default_channel_id: `resource_${'a'.repeat(64)}`,
  relay_configured: false,
  relay_setup: 'not_configured',
};

const MISSING_PROFILE: PrototypeProfileState = {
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

class FakeAuthenticationClient implements AuthenticationClient {
  keepSessionAlive = vi.fn(async () => {});
  prepareRendererSession() { return Promise.resolve({kind: 'locked'} as const); }
  statusValue: AuthenticationStatus = {kind: 'ready'};
  enrollments: Array<{
    username: string;
    passphrase: string;
    enableMfa: boolean;
    enableWindowsHello: boolean;
    focusPin: string | null;
  }> = [];
  attempts: Array<{username: string; passphrase: string; mfaCode: string | null}> = [];
  requireMfa = false;
  lockCalls = 0;

  status(): Promise<AuthenticationStatus> {
    return Promise.resolve(this.statusValue);
  }

  beginEnrollment(
    username: string,
    passphrase: string,
    enableMfa: boolean,
    enableWindowsHello: boolean,
    focusPin: string | null,
  ): Promise<AuthenticationEnrollment> {
    this.enrollments.push({username, passphrase, enableMfa, enableWindowsHello, focusPin});
    this.statusValue = {kind: 'ready'};
    return Promise.resolve({kind: 'configured'});
  }

  completeEnrollment(): Promise<AuthenticationStatus> {
    this.statusValue = {kind: 'ready'};
    return Promise.resolve(this.statusValue);
  }

  authenticate(
    username: string,
    passphrase: string,
    mfaCode: string | null,
  ): Promise<AuthenticationAttempt> {
    this.attempts.push({username, passphrase, mfaCode});
    if (this.requireMfa && mfaCode === null) return Promise.resolve({kind: 'mfa_required'});
    return Promise.resolve({kind: 'authenticated'});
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
    this.lockCalls += 1;
    return Promise.resolve();
  }
}

class FakePrototypeCoordinator {
  readonly communities = signal<readonly {community_id: string}[]>([]);
  private readonly profileState = signal<PrototypeProfileState | null>(READY_PROFILE);
  readonly profile = this.profileState.asReadonly();
  readonly busy = signal(false).asReadonly();
  beginAddAccountCalls = 0;
  cancelSetupCalls = 0;
  clearProtectedStateCalls = 0;
  refreshCalls = 0;

  constructor(private readonly authentication: FakeAuthenticationClient) {}

  stopAutomaticConnection(): void {}


  resetCommunityCreationDraft(): void {}

  clearProtectedState(): void {
    this.clearProtectedStateCalls += 1;
  }

  async beginAddAccount(): Promise<boolean> {
    this.beginAddAccountCalls += 1;
    this.authentication.statusValue = {kind: 'enrollment_required'};
    this.profileState.set(MISSING_PROFILE);
    return true;
  }

  async cancelSetup(): Promise<void> {
    this.cancelSetupCalls += 1;
    this.authentication.statusValue = {kind: 'ready'};
    this.profileState.set(READY_PROFILE);
  }

  showFirstAccountSetup(): void {
    this.authentication.statusValue = {kind: 'enrollment_required'};
    this.profileState.set(MISSING_PROFILE);
  }

  setProfile(value:PrototypeProfileState):void {this.profileState.set(value);}

  failProfileCheck(): void {
    this.profileState.set(null);
  }

  showRecoveredAccount(): void {
    this.authentication.statusValue = {kind: 'ready'};
    this.profileState.set(MISSING_PROFILE);
  }

  finishLogin(): void {}

  refresh(): Promise<void> {
    this.refreshCalls += 1;
    return Promise.resolve();
  }

  startAutomaticConnection(): void {}
}

class FakeUiCoordinator {
  readonly retainingCreationForm = signal(false).asReadonly();
  readonly busy = signal(false).asReadonly();
  readonly unlocked = signal(false).asReadonly();
  prepareForAccountUnlockCalls = 0;
  unlockCalls = 0;
  unlockCapability = true;

  closeEvents(): Promise<void> {
    return Promise.resolve();
  }

  shieldImmediately(): void {}

  hasCapability(capability: string): boolean {
    return capability === 'unlock' && this.unlockCapability;
  }

  prepareForAccountUnlock(): Promise<void> {
    this.prepareForAccountUnlockCalls += 1;
    return Promise.resolve();
  }

  unlock(): Promise<boolean> {
    this.unlockCalls += 1;
    return Promise.resolve(false);
  }
}

@Component({template: '<p>Community setup marker</p>'})
class CommunitySetupStub {}

@Component({template: '<p>Own profile marker</p>'})
class OwnProfileStub {}

beforeEach(() => TestBed.configureTestingModule({providers: [
  {provide: PROFILE_EVENT_LISTEN, useValue: async () => () => {}},
  {provide: COMMUNITY_PRESENCE_LISTEN, useValue: async () => () => {}},
  ...[MESSAGE_BOARD_NATIVE_CHANGES, MESSAGE_BOARD_READINESS_CHANGES, NATIVE_CALL_CHANGES, NATIVE_CATALOG_CHANGES, NATIVE_PRESENCE_CHANGES]
    .map(provide => ({provide, useValue: EMPTY})),
  {provide: CommunityRoleIconsService, useValue: {forMember: () => null}},
  {provide: CommunityProfileService, useValue: {isBot: () => false, retain: () => () => {}, accountID: () => undefined}},
]}));

describe('LoginPage', () => {
  let authentication: FakeAuthenticationClient;
  let prototype: FakePrototypeCoordinator;
  let ui: FakeUiCoordinator;

  beforeEach(async () => {
    authentication = new FakeAuthenticationClient();
    prototype = new FakePrototypeCoordinator(authentication);
    ui = new FakeUiCoordinator();
    await TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        provideRouter([
          {path: '', component: CommunitySetupStub},
          {path: 'login', component: CommunitySetupStub},
          {path: 'community-hub', component: CommunitySetupStub},
          {path: 'profile', component: OwnProfileStub},
          {path: 'a/c/:communityId', component: CommunitySetupStub},
        ]),
        {provide: PULCHRA_AUTHENTICATION_CLIENT, useValue: authentication},
        {provide: ChannelService, useValue: {dmChannels: () => [], refreshDirectChannels: vi.fn().mockResolvedValue(undefined)}},
        {provide: CommunityRulesService, useValue: {}},
        {provide: PULCHRA_APP_VERSION_READER, useValue: () => Promise.resolve('9.8.7')},
        {
          provide: MessageBoardService,
          useValue: {
            initialize: vi.fn().mockResolvedValue(undefined),
            currentUser: signal(null).asReadonly(),
            accountUsername: signal<string | null>(null),
            prototype,
            ui,
          },
        },
        {provide: PrototypeCoordinator, useValue: prototype},
        {provide: UiCoordinator, useValue: ui},
      ],
    }).compileComponents();
  });

  it.each([true, false])('labels the server gear when the saved list is empty (%s)', async empty => {
    const entries = empty ? [] : [{url: 'https://example.test', nickname: 'Test'}];
    vi.stubGlobal('pulchraDesktop', {savedServers: entries.map(entry => entry.url), serverList: async () => entries});
    try {
      const fixture = TestBed.createComponent(LoginPage);
      await fixture.whenStable();
      const gear = fixture.nativeElement.querySelector('.server-gear');
      expect(gear.querySelector('ng-icon')).toBeTruthy();
      expect(gear.textContent.trim()).toBe(empty ? 'Configure server' : '');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows the application version on the login page', async () => {
    const fixture = TestBed.createComponent(LoginPage);

    await fixture.whenStable();

    const version = (fixture.nativeElement as HTMLElement).querySelector('.account-version');
    expect(version?.textContent).toContain('Version 9.8.7');
    expect((fixture.nativeElement as HTMLElement).querySelector('app-about-pulchra')).toBeNull();
  });

  it.each(['ready', 'enrollment_required'] as const)('loads %s account status before a profile is available', async kind => {
    prototype.failProfileCheck();
    authentication.statusValue = {kind};
    const status = vi.spyOn(authentication, 'status');
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();
    expect(status).toHaveBeenCalledOnce();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h1')?.textContent).toContain(kind === 'ready' ? 'Sign in' : 'Create your account');
    const version = root.querySelector<HTMLElement>('.account-version');
    expect(version?.style.visibility).toBe('');
    expect(version?.textContent).toContain('Version 9.8.7');
  });

  it('keeps the sign-in form visible while checking authentication', async () => {
    let resolveStatus!: (status: AuthenticationStatus) => void;
    vi.spyOn(authentication, 'status').mockReturnValue(new Promise(resolve => { resolveStatus = resolve; }));
    const fixture = TestBed.createComponent(LoginPage);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).not.toContain('Checking your account');
    const version = root.querySelector<HTMLElement>('.account-version');
    expect(version).not.toBeNull();
    expect(version!.style.visibility).toBe('hidden');
    const username = root.querySelector<HTMLInputElement>('input[autocomplete="username"]')!;
    const password = root.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!;
    expect(username).not.toBeNull();
    expect(password).not.toBeNull();
    username.value = 'AccountFirst';
    username.dispatchEvent(new Event('input'));
    password.value = 'Correct horse battery staple 7!';
    password.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    resolveStatus({kind: 'ready'});
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.querySelector('input[autocomplete="username"]')).toBe(username);
    expect(root.querySelector('.account-version')).toBe(version);
    expect(version!.style.visibility).toBe('');
    expect(username.value).toBe('AccountFirst');
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
  });

  for (const failure of ['authentication', 'profile']) {
  it(`shows usable sign-in when the ${failure} check fails`, async () => {
    if (failure === 'profile') prototype.failProfileCheck();
    vi.spyOn(authentication, 'status').mockRejectedValue(new Error('unavailable'));
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).not.toContain('Reload Pulchra');
    expect(root.textContent).not.toContain('Could not check');
    const username = root.querySelector<HTMLInputElement>('input[autocomplete="username"]')!;
    const password = root.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!;
    username.value = 'AccountFirst';
    username.dispatchEvent(new Event('input'));
    password.value = 'Correct horse battery staple 7!';
    password.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
    root.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
    await fixture.whenStable();
    expect(authentication.attempts).toHaveLength(1);
  });
  }

  it('opens a dedicated create-account screen and returns to sign in without host mutation', async () => {
    let fixture = TestBed.createComponent(LoginPage);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Sign in');
    expect(fixture.nativeElement.textContent).toContain('Create an account');
    expect(fixture.nativeElement.querySelector('.account-background-images')).toBeNull();
    expect(fixture.nativeElement.querySelector('.account-logo')?.getAttribute('src')).toBe(
      '/logo-colorized.png',
    );
    expect(fixture.nativeElement.textContent).not.toContain('Pulchra cannot recover');
    expect(fixture.nativeElement.textContent).not.toContain('Pulchra locks again');
    expect(fixture.nativeElement.textContent).not.toContain('Local account access');
    expect(fixture.nativeElement.textContent).not.toContain('Private by design');

    clickButton(fixture.nativeElement, 'Create an account');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(prototype.beginAddAccountCalls).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('Create your account');
    expect(fixture.nativeElement.textContent).toContain('Already have an account?');

    clickButton(fixture.nativeElement, 'Sign in');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(prototype.cancelSetupCalls).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('New user?');
  });

  it('renders every credential control through Spartan UI primitives', async () => {
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('#login-username')?.getAttribute('data-slot')).toBe(
      'input-group-control',
    );
    expect(root.querySelector('#login-passphrase')?.getAttribute('data-slot')).toBe(
      'input-group-control',
    );
    expect(root.querySelectorAll('[data-slot="input-group"]')).toHaveLength(2);

    clickButton(root, 'Create an account');
    await fixture.whenStable();

    expect(root.querySelector('#register-username')?.getAttribute('data-slot')).toBe(
      'input-group-control',
    );
    expect(root.querySelector('#register-passphrase')?.getAttribute('data-slot')).toBe(
      'input-group-control',
    );
    expect(root.querySelector('#register-repeat-passphrase')?.getAttribute('data-slot')).toBe(
      'input-group-control',
    );
    expect(root.querySelector('hlm-checkbox[data-slot="checkbox"]')).toBeNull();
  });

  it('shows the reason and recovery step when registration fails', async () => {
    prototype.showFirstAccountSetup();
    const notify = vi.spyOn(TestBed.inject(AppNotificationService),'sendAppNotification');
    vi.spyOn(authentication,'beginEnrollment').mockRejectedValue(
      new AuthenticationBoundaryError('unauthorized','unexpected_failure',null,'challenge_expired'));
    const fixture = TestBed.createComponent(LoginPage);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    setInput(fixture.nativeElement,'#register-username','NewUser');
    for (const field of ['#register-passphrase','#register-repeat-passphrase'])
      setInput(fixture.nativeElement,field,'Correct horse battery staple 1!');
    await fixture.whenStable();
    clickButton(fixture.nativeElement,'Create Account');
    await fixture.whenStable();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({
      message:'The sign-up challenge expired.',description:expect.stringMatching(/Sync.*challenge_expired/),
    }));
  });

  it('collects credentials before showing first-community setup', async () => {
    prototype.showFirstAccountSetup();
    const fixture = TestBed.createComponent(LoginPage);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    setInput(fixture.nativeElement, '#register-username', 'NewUser');
    setInput(
      fixture.nativeElement,
      '#register-passphrase',
      'Correct horse battery staple 1!',
    );
    setInput(
      fixture.nativeElement,
      '#register-repeat-passphrase',
      'Correct horse battery staple 1!',
    );
    await fixture.whenStable();
    clickButton(fixture.nativeElement, 'Create Account');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(authentication.enrollments).toEqual([
      {
        username: 'NewUser',
        passphrase: 'Correct horse battery staple 1!',
        enableMfa: false,
        enableWindowsHello: false,
        focusPin: null,
      },
    ]);
    expect(TestBed.inject(Router).url).toBe('/profile');
    expect(fixture.nativeElement.textContent).toContain('Own profile marker');
    const root = fixture.nativeElement as HTMLElement;
    const backdrop = root.querySelector<HTMLElement>('.account-backdrop');
    const onboarding = root.querySelector<HTMLElement>('.account-onboarding');
    expect(backdrop).not.toBeNull();
    expect(onboarding).not.toBeNull();
    expect(getComputedStyle(backdrop!).overflowY).toBe('hidden');
    expect(root.querySelector('.account-version')).toBeNull();
    expect(root.querySelector('app-about-pulchra')).toBeNull();
    expect(getComputedStyle(onboarding!).borderTopStyle).toBe('none');
    expect(getComputedStyle(onboarding!).boxShadow).toBe('none');
  });

  it('requires login for a recovered account with no communities, then opens its profile', async () => {
    prototype.showRecoveredAccount();
    ui.unlockCapability = false;
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.textContent).toContain('Sign in');
    expect(root.textContent).not.toContain('Community setup marker');

    setInput(root, '#login-username', 'ZeroCommunityUser');
    setInput(root, '#login-passphrase', 'Correct horse battery staple 3!');
    await fixture.whenStable();
    fixture.detectChanges();
    const login = [...root.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === 'Login',
    );
    expect(login).toBeInstanceOf(HTMLButtonElement);
    expect((login as HTMLButtonElement).disabled).toBe(false);
    clickButton(root, 'Login');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(authentication.attempts).toEqual([
      {
        username: 'ZeroCommunityUser',
        passphrase: 'Correct horse battery staple 3!',
        mfaCode: null,
      },
    ]);
    expect(prototype.refreshCalls).toBe(1);
    expect(ui.prepareForAccountUnlockCalls).toBe(0);
    expect(ui.unlockCalls).toBe(0);
    expect(TestBed.inject(Router).url).toBe('/profile');
    expect(root.textContent).toContain('Own profile marker');
    expect(root.querySelector('site-header')).not.toBeNull();
    expect(root.querySelector('site-header .current-account')?.getAttribute('aria-label')).toBe('Open account menu');

    root.querySelector<HTMLButtonElement>('site-header .current-account')!.click();
    await fixture.whenStable();
    clickButton(document.body, 'Log out');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(authentication.lockCalls).toBe(1);
    expect(prototype.clearProtectedStateCalls).toBe(1);
    expect(root.querySelector('site-header')).toBeNull();
    expect(root.textContent).toContain('Sign in');
    expect(TestBed.inject(Router).url).toBe('/login');
  });

  it.each([0, 1])('opens the correct account destination with %i communities and no selection',async count=>{
    prototype.setProfile({...MISSING_PROFILE,state:'ready',disposable:false});
    prototype.communities.set(count ? [{community_id:'joined'}] : []);
    ui.unlockCapability = false;
    vi.spyOn(ui,'unlock').mockResolvedValue(true);
    const fixture=TestBed.createComponent(LoginPage);await fixture.whenStable();
    setInput(fixture.nativeElement,'#login-username','ReturningUser');
    setInput(fixture.nativeElement,'#login-passphrase','Correct horse battery staple 3!');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.account-form button[type="submit"]').disabled).toBe(false);
    clickButton(fixture.nativeElement,'Login');await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe(count ? '/community-hub' : '/profile');
    expect(TestBed.inject(MessageBoardService).initialize).not.toHaveBeenCalled();
  });

  it('shows clock skew instead of a password error on remote sign-in', async () => {
    vi.spyOn(authentication, 'authenticate').mockRejectedValue(new AuthenticationBoundaryError('unauthorized'));
    const notify = vi.spyOn(TestBed.inject(AppNotificationService),'sendAppNotification');
    vi.spyOn(TestBed.inject(DeviceAuthorizationService), 'login').mockRejectedValue({
      status:403, registrationReason:'clock_offset_exceeded_behind_1200',
    });
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    setInput(root, '#login-username', 'ReturningUser');
    setInput(root, '#login-passphrase', 'Correct horse battery staple 3!');
    await fixture.whenStable();
    clickButton(root, 'Login');
    await fixture.whenStable();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({
      message:expect.stringContaining('15 minutes'),description:expect.stringContaining('20 minutes behind'),
    }));
  });

  it('waits for a matching approval before opening a restored account', async () => {
    vi.spyOn(authentication, 'authenticate').mockRejectedValue(new AuthenticationBoundaryError('unauthorized'));
    const devices = TestBed.inject(DeviceAuthorizationService);
    vi.spyOn(devices, 'login').mockResolvedValue({status:'pending', verification:'fab031ff30', requestId:'request'});
    let approve!: () => void;
    const waiting = new Promise<void>(resolve=>approve=resolve);
    vi.spyOn(devices, 'wait').mockReturnValue(waiting);
    vi.spyOn(devices, 'finish').mockResolvedValue({status:'ready'});
    vi.spyOn(ui, 'unlock').mockResolvedValue(true);
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    setInput(root, '#login-username', 'ReturningUser');
    setInput(root, '#login-passphrase', 'Correct horse battery staple 3!');
    await fixture.whenStable();
    clickButton(root, 'Login');
    await fixture.whenStable();
    expect(root.textContent).toContain('fab031ff30');
    expect(ui.prepareForAccountUnlockCalls).toBe(0);
    expect(root.textContent).not.toContain('Check approval');
    expect(root.textContent).toContain('30 minutes');
    expect(devices.wait).toHaveBeenCalledTimes(1);
    expect(devices.finish).not.toHaveBeenCalled();
    const back = Array.from(root.querySelectorAll('button')).find(b=>b.textContent?.includes('Back to sign in'));
    expect(back?.disabled).toBe(false);
    approve();
    await vi.waitFor(()=>expect(devices.finish).toHaveBeenCalledWith('request'));
    await fixture.whenStable();
    expect(devices.finish).toHaveBeenCalledWith('request');
    expect(ui.prepareForAccountUnlockCalls).toBe(1);
  });

  it('cancels the approval wait and ignores a late decision after going back', async () => {
    vi.spyOn(authentication, 'authenticate').mockRejectedValue(new AuthenticationBoundaryError('unauthorized'));
    const devices = TestBed.inject(DeviceAuthorizationService);
    vi.spyOn(devices,'login').mockResolvedValue({status:'pending',verification:'fab031ff30',requestId:'request'});
    let approve!: () => void;
    const wait = vi.spyOn(devices,'wait').mockReturnValue(new Promise<void>(resolve=>approve=resolve));
    const finish = vi.spyOn(devices,'finish');
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    setInput(root,'#login-username','ReturningUser');
    setInput(root,'#login-passphrase','Correct horse battery staple 3!');
    await fixture.whenStable();
    clickButton(root,'Login');
    await fixture.whenStable();
    clickButton(root,'Back to sign in');
    await fixture.whenStable();
    expect(wait.mock.calls[0][1].aborted).toBe(true);
    approve();
    await fixture.whenStable();
    expect(finish).not.toHaveBeenCalled();
    expect(root.querySelector('#login-username')).toBeTruthy();
  });

  it('opens the remembered community after successful account and Core unlock', async () => {
    const startNetwork = vi.spyOn(prototype, 'startAutomaticConnection');
    vi.spyOn(ui, 'unlock').mockResolvedValue(true);
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    setInput(root, '#login-username', 'ReturningUser');
    setInput(root, '#login-passphrase', 'Correct horse battery staple 3!');
    await fixture.whenStable();
    clickButton(root, 'Login');
    await fixture.whenStable();
    expect(ui.prepareForAccountUnlockCalls).toBe(1);
    expect(TestBed.inject(Router).url).toBe('/a/c/network_existing?tab=messages');
    expect(TestBed.inject(ChannelService).refreshDirectChannels).toHaveBeenCalledWith({backgroundReadStates: true});
    expect(TestBed.inject(MessageBoardService).initialize).toHaveBeenCalled();
    expect(vi.mocked(TestBed.inject(MessageBoardService).initialize).mock.invocationCallOrder[0])
      .toBeLessThan(startNetwork.mock.invocationCallOrder[0]);
  });

  it('rechecks a missing community snapshot after account authentication', async () => {
    prototype.showRecoveredAccount();
    vi.spyOn(prototype, 'refresh').mockImplementation(async () => { await prototype.cancelSetup(); });
    vi.spyOn(ui, 'unlock').mockResolvedValue(true);
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    setInput(root, '#login-username', 'ReturningUser');
    setInput(root, '#login-passphrase', 'Correct horse battery staple 3!');
    await fixture.whenStable();
    clickButton(root, 'Login');
    await fixture.whenStable();
    expect(ui.prepareForAccountUnlockCalls).toBe(1);
    expect(TestBed.inject(Router).url).toBe('/a/c/network_existing?tab=messages');
  });

  it('shows clear password rules without byte terminology', async () => {
    prototype.showFirstAccountSetup();
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('12 or more characters');
    expect(text).toContain('One uppercase letter');
    expect(text).toContain('One lowercase letter');
    expect(text).toContain('One number');
    expect(text).toContain('One symbol');
    expect(text).not.toContain('bytes');
  });

  it('translates bounded enrollment failures into specific recovery guidance', () => {
    const reason = (value:string) => authenticationSetupFailureCopy(
      new AuthenticationBoundaryError('unauthorized','unexpected_failure',null,value));
    expect(reason('registration_http_403').title).toContain('Registering the account failed (HTTP 403)');
    expect(reason('challenge_http_429').description).toContain('Wait');
    expect(reason('verification_fingerprint').title).toContain('fingerprint changed');
    expect(reason('verification_certificate').title).toContain('TLS certificate');
    expect(reason('challenge_unreachable').title).toContain('could not connect');
    expect(reason('registration_timeout').description).toContain('may have created');
    expect(reason('clock_offset_exceeded_ahead_1380').description).toContain('23 minutes ahead of the server');
    expect(reason('clock_offset_exceeded_behind_1200').description).toContain('20 minutes behind the server');
    expect(reason('clock_measurement_slow').description).toContain('10 seconds');
    expect(reason('challenge_route_http_403').description).toContain('mirror or proxy');
    expect(reason('challenge_http_403').description).toContain('Pulchra server');
    expect(reason('request_too_large').title).toContain('too large');
    expect(reason('local_account_exists').title).toContain('already set up');
    expect(reason('setup_mismatch').description).toContain('exact username');
    expect(authenticationSetupFailureCopy(new AuthenticationBoundaryError('unauthorized')).description).toContain('try signing in');
    expect(authenticationSetupFailureCopy(
      new AuthenticationBoundaryError('internal', 'resource_unavailable'),
    )).toEqual({
      title: 'Account setup is temporarily unavailable.',
      description: 'Try creating your account again in a moment.',
    });
    expect(
      authenticationSetupFailureCopy(
        new AuthenticationBoundaryError(
          'internal',
          'resource_unavailable',
          'credential_store',
        ),
      ),
    ).toEqual({
      title: 'Pulchra could not save your account credentials on this device.',
      description: "Check that your device's credential store is unlocked and accessible, then try again.",
    });
    expect(
      authenticationSetupFailureCopy(
        new AuthenticationBoundaryError('invalid_input', 'invalid_request', 'username'),
      ).title,
    ).toBe('That username is already taken on this server.');
    expect(
      authenticationSetupFailureCopy(
        new AuthenticationBoundaryError('invalid_input', 'invalid_request', 'windows_hello'),
      ),
    ).toEqual({
      title: 'Windows Hello verification was not completed.',
      description: 'Try again, or turn off Windows Hello to create the account without it.',
    });
  });

  it('asks for an authentication code only after primary credentials require MFA', async () => {
    authentication.requireMfa = true;
    const fixture = TestBed.createComponent(LoginPage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('#login-mfa-code')).toBeNull();
    expect(root.textContent).not.toContain('Authentication Code (if enabled)');

    setInput(root, '#login-username', 'alice');
    setInput(root, '#login-passphrase', 'correct horse battery staple');
    await fixture.whenStable();
    clickButton(root, 'Login');
    await fixture.whenStable();

    expect(root.querySelector('#login-username')).toBeNull();
    expect(root.querySelector('#login-passphrase')).toBeNull();
    expect(root.querySelector('#login-mfa-code')).not.toBeNull();
    expect(root.querySelector('brn-input-otp[data-slot="input-otp"]')).not.toBeNull();
    expect(root.querySelectorAll('hlm-input-otp-slot[data-slot="input-otp-slot"]')).toHaveLength(
      6,
    );
    expect(root.querySelector('h1')?.textContent).toContain('Authentication code');

    setInput(root, '#login-mfa-code', '123456');
    await fixture.whenStable();
    clickButton(root, 'Verify');
    await fixture.whenStable();

    expect(authentication.attempts).toEqual([
      {username: 'alice', passphrase: 'correct horse battery staple', mfaCode: null},
      {username: 'alice', passphrase: 'correct horse battery staple', mfaCode: '123456'},
    ]);
  });
});

function clickButton(root: HTMLElement, label: string): void {
  const button = [...root.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!(button instanceof HTMLButtonElement)) throw new Error(`Missing button: ${label}`);
  button.click();
}

function setInput(root: HTMLElement, selector: string, value: string): void {
  const input = root.querySelector(selector);
  if (!(input instanceof HTMLInputElement)) throw new Error(`Missing input: ${selector}`);
  input.value = value;
  input.dispatchEvent(new Event('input', {bubbles: true}));
}
