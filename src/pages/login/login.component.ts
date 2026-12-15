import {AuthenticatorQr} from '@shared/components/authenticator-qr';
import {switchDesktopServer} from '@core/runtime/client.mjs';
import {NgTemplateOutlet} from '@angular/common';
import type {ServerEntry} from '@core/interfaces/desktop';
import {ServerStatuses, ServerStatusIcon} from './server-status';
import {ServerSettingsPage} from './server-settings';
import {newPasswordValid} from '@core/utils/password-requirements';
import {PasswordRequirements} from '@shared/components/password-requirements/password-requirements';
import {reportError} from '@core/services/report-error';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {Router, RouterOutlet} from '@angular/router';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {BrnInputOtp} from '@spartan-ng/brain/input-otp';
import {AppNotificationService} from '@core/services/app-notification.service';
import {
  lucideKeyRound,
  lucideLockKeyhole,
  lucideSettings,
  lucideUser,
} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {HlmCheckboxImports} from '@spartan-ng/helm/checkbox';
import {HlmFieldImports} from '@spartan-ng/helm/field';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {HlmInputOtpImports} from '@spartan-ng/helm/input-otp';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {
  AuthenticationBoundaryError,
  AuthenticationEnrollment,
  AuthenticationStatus,
  PULCHRA_AUTHENTICATION_CLIENT,
  WindowsHelloAvailability,
} from '@core/services/authentication-client';
import {PULCHRA_APP_VERSION_READER} from '@core/services/app-version';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityRulesService} from '@core/services/community-rules.service';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {SiteHeader} from '@shared/layout/header/header.component';
import {AccountTitlebar} from '@shared/components/account-titlebar/account-titlebar.component';

@Component({
  selector: 'app-login',
  imports: [AuthenticatorQr, ServerStatusIcon, ServerSettingsPage, NgTemplateOutlet,
    PasswordRequirements,
    FormsModule,
    NgIcon,
    RouterOutlet,
    BrnInputOtp,
    HlmButtonImports,
    HlmTooltipImports,
    HlmSelectImports,
    HlmCheckboxImports,
    HlmFieldImports,
    HlmInputGroupImports,
    HlmInputOtpImports,
    HlmSpinnerImports,
    SiteHeader,
    AccountTitlebar,
  ],
  providers: [
    ServerStatuses,
    provideIcons({
      lucideKeyRound,
      lucideLockKeyhole,
      lucideSettings,
      lucideUser,
    }),
  ],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  private readonly activeServer = signal(window.pulchraDesktop?.currentServer ? window.pulchraDesktop.currentServer() : window.pulchraDesktop?.server);
  protected get server(){return this.activeServer();}
  protected readonly savedServers = globalThis.window.pulchraDesktop?.savedServers;
  protected get needsServer(){return this.savedServers != null && !this.server;}
  protected readonly serverPage = signal(false);
  protected readonly serverEntries = signal<ServerEntry[]>([]);
  protected readonly statuses = inject(ServerStatuses);
  protected checkPickerServers(state: string): void {
    if (state === 'open') {
      for (const entry of this.serverEntries()) {
        void this.statuses.check(entry.url, this.statuses.values()[entry.url] !== 'Reachable');
      }
    }
  }

  protected readonly serverError = signal('');
  protected readonly switchingServer = signal(false);

  protected async loadServers(): Promise<void> {
    this.serverPage.set(false);
    if (this.savedServers == null) return;
    try {
      const entries = await window.pulchraDesktop!.serverList!();
      this.serverEntries.set(entries);
      if (this.server) void this.statuses.check(this.server);
      if (!entries.some(entry => entry.url === this.failedServer())) {
        if (this.failedServer()) this.selectedServer.set(this.server ?? null);
        this.failedServer.set(null);
      }
      this.serverError.set('');
    } catch {
      this.serverError.set('Could not load saved servers.');
    }
  }

  protected readonly failedServer = signal<string | null>(null);
  protected readonly selectedServer = signal(this.server ?? null);
  protected readonly serverLabel = (url: string): string => {
    const nickname = this.serverEntries().find(entry => entry.url === url)?.nickname;
    return nickname || 'Saved server';
  };

  protected async chooseServer(target: string | null | undefined): Promise<void> {
    if (!target || this.authenticationBusy()) return;
    this.failedServer.set(null);
    this.selectedServer.set(target);
    if (target === this.server) return;
    this.authenticationBusy.set(true);
    this.serverError.set('');
    try {
      this.switchingServer.set(true);
      await switchDesktopServer(target);
      this.activeServer.set(target);
      this.passphrase.set('');
      this.confirmedPassphrase.set('');
      this.mfaCode.set('');
      this.mfaRequired.set(false);
      this.pendingMfa.set(null);
      this.enableWindowsHello.set(false);
      this.enableFocusPin.set(false);
      this.focusPin.set('');
      this.confirmedFocusPin.set('');
      this.enrollmentStep.set('credentials');
      this.accountCheckFailed.set(false);
      if(this.authenticationStatus()?.kind==='enrollment_required'){
        if (this.windowsDesktop) this.windowsHelloAvailability.set(await this.authentication.windowsHelloAvailability().catch(()=>({kind:'unavailable'} as const)));
      }else{
        this.authenticationStatus.set({kind:'ready'});
      }
    } catch {
      this.statuses.set(target, 'Unavailable');
      this.failedServer.set(target);
      this.selectedServer.set(null);
    } finally {
      this.switchingServer.set(false);
      this.authenticationBusy.set(false);
    }
  }

  private readonly appNotifications = inject(AppNotificationService);
  readonly authenticatedSessionUsername = input<string | null>(null);
  readonly accountAuthenticationChange = output<string | null>();
  readonly signingInChange = output<boolean>();
  protected readonly ui = inject(UiCoordinator);
  protected readonly prototype = inject(PrototypeCoordinator);
  private readonly boards = inject(MessageBoardService);
  private readonly authentication = inject(PULCHRA_AUTHENTICATION_CLIENT);
  private readonly readAppVersion = inject(PULCHRA_APP_VERSION_READER);
  private readonly router = inject(Router);

  protected readonly accountExists = computed(() => !this.ui.retainingCreationForm() && this.prototype.profile()?.state === 'ready');
  protected readonly accountRestartRequired = computed(
    () => this.prototype.profile()?.state === 'locked',
  );
  protected readonly authenticationStatus = signal<AuthenticationStatus | null>(null);
  protected readonly accountCheckFailed = signal(false);
  protected readonly pendingMfa = signal<
    Extract<AuthenticationEnrollment, {kind: 'mfa_pending'}> | null
  >(null);
  protected readonly authenticationBusy = signal(false);
  protected readonly appVersion = signal<string | null>(null);
  protected readonly username = signal('');
  protected readonly passphrase = signal('');
  protected readonly confirmedPassphrase = signal('');
  protected readonly mfaCode = signal('');
  protected readonly mfaRequired = signal(false);
  protected readonly enableMfa = signal(false);
  protected readonly windowsDesktop = window.pulchraDesktop?.platform === 'win32';
  protected readonly windowsHelloAvailability = signal<WindowsHelloAvailability | null>(null);
  protected readonly enableWindowsHello = signal(false);
  protected readonly enableFocusPin = signal(false);
  protected readonly focusPin = signal('');
  protected readonly confirmedFocusPin = signal('');
  protected readonly enrollmentStep = signal<'credentials' | 'mfa' | 'unlock'>('credentials');
  protected readonly authenticatedUsername = signal<string | null>(null);
  protected readonly currentAuthenticatedUsername = computed(
    () => this.authenticatedUsername() ?? this.authenticatedSessionUsername(),
  );
  private readonly accountAuthenticated = signal(false);
  protected readonly communitySetupReady = computed(
    () =>
      !this.authenticationBusy() &&
      (this.ui.retainingCreationForm() || this.prototype.profile()?.state === 'missing') &&
      this.authenticationStatus()?.kind === 'ready' &&
      (this.accountAuthenticated() || this.authenticatedSessionUsername() !== null),
  );
  protected readonly unlockCredentialsComplete = computed(() => {
    if (this.mfaRequired()) return /^\d{6}$/u.test(this.mfaCode().trim());
    const passphraseBytes = new TextEncoder().encode(this.passphrase()).byteLength;
    return (
      this.username().trim().length > 0 &&
      passphraseBytes >= 12 &&
      passphraseBytes <= 128
    );
  });
  protected readonly focusPinValid = computed(
    () =>
      !this.enableFocusPin() ||
      (/^\d{4,12}$/u.test(this.focusPin()) && this.focusPin() === this.confirmedFocusPin()),
  );
  protected readonly enrollmentCredentialsComplete = computed(() => {
    return (
      !this.needsServer && !this.failedServer() &&
      /^[a-zA-Z0-9_]{3,32}$/.test(this.username().trim()) &&
      newPasswordValid(this.passphrase(), this.confirmedPassphrase())
    );
  });
  protected readonly unlockSubmissionReady = computed(() => {
    if (this.authenticationStatus() === null && !this.accountCheckFailed() && this.prototype.profile() !== null) return false;
    if (this.needsServer || this.failedServer() || !this.unlockCredentialsComplete()) return false;
    const profileState = this.prototype.profile()?.state;
    // Password authentication belongs to the local host, independent of a
    // selected community's presentation capabilities.
    return profileState == null || this.accountCheckFailed() || profileState === 'missing' || profileState === 'ready';
  });
  private authenticationObservedProfilePhase: 'missing' | 'ready' | 'locked' | null | undefined = undefined;

  constructor() {
    // Begin the reactive rules read as soon as the authenticated community is
    // available, alongside local chat loading rather than after route creation.
    inject(CommunityRulesService);
    void this.loadAppVersion();
    void this.loadServers();
    let retriedServer: string | undefined;
    effect(onCleanup => {
      const url = this.selectedServer();
      const status = url && this.statuses.values()[url];
      if (!url || !status || status === 'Reachable' || status === 'Incompatible' || retriedServer === url) return;
      const timer = window.setTimeout(() => {
        retriedServer = url;
        void this.statuses.check(url, true);
      }, 5000);
      onCleanup(() => window.clearTimeout(timer));
    });
    effect(() => {
      // Creating a community changes the profile, not the authenticated account.
      if (this.ui.retainingCreationForm()) return;
      const profilePhase = this.prototype.profile()?.state ?? null;
      untracked(() => {
        // Account status is available while signed out, before any profile is loaded.
        if (profilePhase !== this.authenticationObservedProfilePhase) {
          this.authenticationObservedProfilePhase = profilePhase;
          if(!this.switchingServer())void this.refreshAuthentication();
        }
      });
    });
  }

  private async loadAppVersion(): Promise<void> {
    try {
      const version = (await this.readAppVersion()).trim();
      this.appVersion.set(version.length > 0 ? version : null);
    } catch (caughtError) {reportError(caughtError,'login.component.ts:200');
      this.appVersion.set(null);
    }
  }

  protected async unlock(): Promise<void> {
    if (!this.unlockSubmissionReady() || this.authenticationBusy()) return;
    this.authenticationBusy.set(true);
    this.signingInChange.emit(true);
    try {
      await this.authenticateAndOpenAccount();
    } finally {
      this.authenticationBusy.set(false);
      this.signingInChange.emit(false);
    }
  }

  private async authenticateAndOpenAccount(): Promise<void> {
    const completingMfa = this.mfaRequired();
    const username = this.username().trim();
    try {
      const attempt = await this.authentication.authenticate(
        username,
        this.passphrase(),
        completingMfa ? this.mfaCode().trim() : null,
      );
      if (attempt.kind === 'mfa_required') {
        this.mfaRequired.set(true);
        this.mfaCode.set('');
        return;
      }
    } catch (caughtError) {reportError(caughtError,'login.component.ts:222');
      this.appNotifications.sendAppNotification({level: 'error', message: completingMfa
          ? 'That authentication code was not accepted.'
          : 'The username or passphrase was not accepted.', important: true});
      if (completingMfa) this.mfaCode.set('');
      else this.passphrase.set('');
      return;
    }
    this.passphrase.set('');
    this.mfaCode.set('');
    this.mfaRequired.set(false);
    this.authenticatedUsername.set(username);
    this.setAccountAuthenticated(true);
    this.authenticationStatus.set({kind: 'ready'});
    if (this.prototype.profile() === null || this.prototype.profile()?.state === 'missing') {
      await this.prototype.refreshLoginProfile();
      // Authentication can restore a community that was hidden from the
      // locked account snapshot. Decide from the refreshed native state.
      if (this.prototype.profile()?.state === 'missing') {
        await this.router.navigateByUrl('/profile');
        return;
      }
    }
    await this.ui.prepareForAccountUnlock();
    if (await this.ui.unlock()) {
      await this.prototype.refresh();
      const profile = this.prototype.profile();
      const openBoards = profile?.state === 'ready' && profile.network_id !== null;
      // Load the authorized local projection before starting networking.
      // Native network startup otherwise queues ahead of the first channel reads.
      if (openBoards) await this.boards.initialize();
      await this.router.navigateByUrl(openBoards ? '/message-boards'
        : this.prototype.communities().length === 0 ? '/profile' : '/community-hub');
      this.prototype.startAutomaticConnection();
    }
  }

  protected inputValue(event: Event): string {
    return event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement ? event.target.value : '';
  }

  protected returnToCredentials(): void {
    this.mfaRequired.set(false);
    this.mfaCode.set('');
  }

  protected async createAnotherAccount(): Promise<void> {
    if (this.authenticationBusy() || this.prototype.busy() || this.ui.busy()) return;
    this.username.set('');
    this.passphrase.set('');
    this.confirmedPassphrase.set('');
    this.mfaCode.set('');
    this.mfaRequired.set(false);
    this.enrollmentStep.set('credentials');
    this.authenticationStatus.set({kind: 'enrollment_required'});
    if (this.windowsDesktop) this.windowsHelloAvailability.set(await this.authentication.windowsHelloAvailability().catch(() => ({kind: 'unavailable'} as const)));
  }

  protected async useExistingAccount(): Promise<void> {
    if (this.authenticationBusy() || this.prototype.busy()) return;
    this.authenticationBusy.set(true);
    this.username.set('');
    this.passphrase.set('');
    this.confirmedPassphrase.set('');
    this.mfaCode.set('');
    this.mfaRequired.set(false);
    this.enrollmentStep.set('credentials');
    this.authenticatedUsername.set(null);
    this.setAccountAuthenticated(false);
    // Signing in selects the existing account through account.authenticate.
    // setup.cancel requires authentication and cannot be used from this screen.
    this.authenticationStatus.set({kind: 'ready'});
    this.authenticationBusy.set(false);
  }

  protected showEnrollmentStep(step: 'credentials' | 'mfa' | 'unlock'): void {
    if (this.authenticationBusy()) return;
    if (step !== 'credentials' && !this.enrollmentCredentialsComplete()) return;
    this.enrollmentStep.set(step);
  }

  protected enrollmentSubmissionReady(): boolean {
    switch (this.enrollmentStep()) {
      case 'credentials':
        return this.enrollmentCredentialsComplete();
      case 'mfa':
        return true;
      case 'unlock':
        return this.focusPinValid();
    }
  }

  protected async advanceEnrollment(): Promise<void> {
    switch (this.enrollmentStep()) {
      case 'credentials':
        this.showEnrollmentStep('mfa');
        return;
      case 'mfa':
        this.showEnrollmentStep('unlock');
        return;
      case 'unlock':
        await this.beginAuthenticationEnrollment();
    }
  }

  protected previousEnrollmentStep(): void {
    this.showEnrollmentStep(this.enrollmentStep() === 'unlock' ? 'mfa' : 'credentials');
  }

  protected async beginAuthenticationEnrollment(): Promise<void> {
    if (this.authenticationBusy()) return;
    const username = this.username().trim();
    const passphrase = this.passphrase();
    if (
      !this.enrollmentCredentialsComplete()
      || !this.focusPinValid()
    ) {
      this.appNotifications.sendAppNotification({level: 'error', message: 'Complete every password and PIN requirement before creating the account.', important: true});
      return;
    }
    this.authenticationBusy.set(true);
    try {
      const enrollment = await this.authentication.beginEnrollment(
        username,
        passphrase,
        this.enableMfa(),
        this.windowsDesktop && this.enableWindowsHello(),
        this.enableFocusPin() ? this.focusPin() : null,
      );
      this.passphrase.set('');
      this.confirmedPassphrase.set('');
      this.focusPin.set('');
      this.confirmedFocusPin.set('');
      if (enrollment.kind === 'mfa_pending') {
        this.pendingMfa.set(enrollment);

      } else {
        await this.refreshAuthentication();
        this.authenticatedUsername.set(username);
        this.setAccountAuthenticated(true);
        this.username.set('');
        await this.router.navigateByUrl('/profile');
      }
    } catch (error: unknown) {reportError(error,'login.component.ts:372');
      if (error instanceof AuthenticationBoundaryError && error.fieldPath === 'username') {
        this.enrollmentStep.set('credentials');
      }
      const failure = authenticationSetupFailureCopy(error);
      this.appNotifications.sendAppNotification({level: 'error', message: failure.title, description: failure.description, important: true});
    } finally {
      this.authenticationBusy.set(false);
    }
  }

  protected async completeMfaEnrollment(): Promise<void> {
    if (this.authenticationBusy() || this.pendingMfa() === null) return;
    const username = this.username().trim();
    this.authenticationBusy.set(true);
    try {
      const status = await this.authentication.completeEnrollment(this.mfaCode().trim());
      this.authenticationStatus.set(status);
      this.authenticatedUsername.set(username);
      this.setAccountAuthenticated(true);
      this.pendingMfa.set(null);
      this.username.set('');
      this.mfaCode.set('');
      await this.router.navigateByUrl('/profile');
    } catch (caughtError) {reportError(caughtError,'login.component.ts:396');
      if (caughtError instanceof AuthenticationBoundaryError && caughtError.fieldPath === 'username') {
        this.pendingMfa.set(null);
        this.enrollmentStep.set('credentials');
        this.appNotifications.sendAppNotification({level:'error', message:authenticationSetupFailureCopy(caughtError).title, important:true});
      } else {
        this.appNotifications.sendAppNotification({level: 'error', message: 'That authenticator code was not accepted.', important: true});
      }
      this.mfaCode.set('');
    } finally {
      this.authenticationBusy.set(false);
    }
  }

  protected handleAccountLocked(): void {
    this.authenticatedUsername.set(null);
    this.setAccountAuthenticated(false);
  }

  private setAccountAuthenticated(authenticated: boolean): void {
    this.accountAuthenticated.set(authenticated);
    this.accountAuthenticationChange.emit(authenticated ? this.authenticatedUsername() : null);
  }

  private async refreshAuthentication(): Promise<void> {
    if(this.needsServer){this.authenticationStatus.set({kind:'ready'});return;}
    this.accountCheckFailed.set(false);
    this.authenticationStatus.set(null);
    this.pendingMfa.set(null);
    this.username.set('');
    this.passphrase.set('');
    this.confirmedPassphrase.set('');
    this.mfaCode.set('');
    this.mfaRequired.set(false);
    this.enableWindowsHello.set(false);
    this.enableFocusPin.set(false);
    this.focusPin.set('');
    this.confirmedFocusPin.set('');
    this.enrollmentStep.set('credentials');
    try {
      const status = await this.authentication.status();
      this.authenticationStatus.set(status);
      if (this.windowsDesktop && status.kind === 'enrollment_required') {
        try {
          this.windowsHelloAvailability.set(
            await this.authentication.windowsHelloAvailability(),
          );
        } catch (caughtError) {reportError(caughtError,'login.component.ts:435');
          this.windowsHelloAvailability.set({kind: 'unavailable'});
        }
      } else {
        this.windowsHelloAvailability.set(null);
      }
    } catch (caughtError) {reportError(caughtError,'login.component.ts:441');
      this.accountCheckFailed.set(true);
    }
  }
}

export function authenticationSetupFailureCopy(error: unknown): {
  title: string;
  description: string;
} {
  if (!(error instanceof AuthenticationBoundaryError)) {
    return {
      title: 'Pulchra could not read the authentication failure.',
      description: 'Restart Pulchra and try creating the account again.',
    };
  }
  if (error.fieldPath === 'username') {
    return {
      title: 'That username is already taken on this server.',
      description: 'Choose a different username or return to sign in.',
    };
  }
  if (error.fieldPath === 'credential_store') {
    return {
      title: 'Pulchra could not save your account credentials on this device.',
      description: "Check that your device's credential store is unlocked and accessible, then try again.",
    };
  }
  if (error.fieldPath === 'windows_hello') {
    return {
      title: 'Windows Hello verification was not completed.',
      description: 'Try again, or turn off Windows Hello to create the account without it.',
    };
  }
  if (error.fieldPath === 'account_setup' || error.code === 'unauthorized') {
    return {
      title: 'Account registration could not finish.',
      description: 'Check the selected server. If you already started setup on this device, try signing in with the same username and password.',
    };
  }
  if (error.displayCode === 'invalid_request') {
    return {
      title: 'The username or password format was not accepted.',
      description: 'Review the account fields and try again.',
    };
  }
  if (error.displayCode === 'resource_unavailable') {
    return {
      title: 'Account setup is temporarily unavailable.',
      description: 'Try creating your account again in a moment.',
    };
  }
  return {
    title: 'Pulchra encountered an internal authentication error.',
    description: `Reason code: ${error.code}. Restart Pulchra and try again.`,
  };
}
