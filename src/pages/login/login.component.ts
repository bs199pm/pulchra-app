import {DeviceAuthorizationService} from '@core/services/device-authorization.service';
import {ChannelService} from '@core/services/channel.service';
import {deferInvitationsForLogin} from '@core/runtime/client.mjs';
import {serverControls} from '@core/runtime/server-controls.mjs';
import {switchServer} from '@core/runtime/client.mjs';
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
import {HlmFieldImports} from '@spartan-ng/helm/field';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {HlmInputOtpImports} from '@spartan-ng/helm/input-otp';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {
  AuthenticationBoundaryError,
  AuthenticationStatus,
  PULCHRA_AUTHENTICATION_CLIENT,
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
  imports: [ServerStatusIcon, ServerSettingsPage, NgTemplateOutlet,
    PasswordRequirements,
    FormsModule,
    NgIcon,
    RouterOutlet,
    BrnInputOtp,
    HlmButtonImports,
    HlmTooltipImports,
    HlmSelectImports,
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
  private readonly devices = inject(DeviceAuthorizationService);
  protected readonly approval = signal<{requestId:string,verification:string}|null>(null);
  private approvalDeadline = 0;
  private approvalRetries = 0;
  protected readonly approvalNotice = signal('');
  private readonly controls = serverControls();
  private readonly activeServer = signal(this.controls?.currentServer ? this.controls.currentServer() : this.controls?.server);
  protected get server(){return this.activeServer();}
  protected readonly savedServers = this.controls?.savedServers;
  protected get needsServer(){return this.savedServers != null && !this.server;}
  protected readonly serverPage = signal(false);
  protected readonly serverEntries = signal<ServerEntry[]>([]);
  protected readonly noServersConfigured = signal(false);
  protected readonly statuses = inject(ServerStatuses);
  protected checkPickerServers(state: string): void {
    if (state === 'open') {
      for (const entry of this.serverEntries()) {
        void this.statuses.check(entry.url, !!entry.mirrors?.length || this.statuses.values()[entry.url]?.status !== 'Reachable');
      }
    }
  }

  protected readonly serverError = signal('');
  protected readonly switchingServer = signal(false);

  protected async loadServers(): Promise<void> {
    this.serverPage.set(false);
    if (this.savedServers == null) return;
    try {
      const entries = await this.controls!.serverList!();
      this.serverEntries.set(entries);
      this.noServersConfigured.set(entries.length === 0);
      if (this.server) void this.statuses.check(this.server, true);
      if (!entries.some(entry => entry.url === this.failedServer())) {
        if (this.failedServer()) this.selectedServer.set(this.server ?? null);
        this.failedServer.set(null);
      }
      this.serverError.set('');
    } catch {
      this.noServersConfigured.set(false);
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
      this.approval.set(null);
      this.switchingServer.set(true);
      await switchServer(target);
      this.activeServer.set(target);
      void this.statuses.check(target,true);
      this.passphrase.set('');
      this.confirmedPassphrase.set('');
      this.mfaCode.set('');
      this.mfaRequired.set(false);

      this.accountCheckFailed.set(false);
      if (this.authenticationStatus()?.kind !== 'enrollment_required') {
        this.authenticationStatus.set({kind:'ready'});
      }
    } catch {
      this.statuses.set(target, {status:'Unavailable'});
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
  private readonly channels = inject(ChannelService);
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
  protected readonly authenticationBusy = signal(false);
  protected readonly appVersion = signal<string | null>(null);
  protected readonly username = signal('');
  protected readonly passphrase = signal('');
  protected readonly confirmedPassphrase = signal('');
  protected readonly mfaCode = signal('');
  protected readonly mfaRequired = signal(false);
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
    if (this.approval()) return true;
    if (this.mfaRequired()) return /^\d{6}$/u.test(this.mfaCode().trim());
    const passphraseBytes = new TextEncoder().encode(this.passphrase()).byteLength;
    return (
      this.username().trim().length > 0 &&
      passphraseBytes >= 12 &&
      passphraseBytes <= 128
    );
  });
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
    effect(onCleanup => {
      const request = this.approval();
      if (!request || this.authenticationBusy()) return;
      const controller = new AbortController();
      const expires = setTimeout(() => {
        if (this.approval() !== request) return;
        this.returnToCredentials();
        this.appNotifications.sendAppNotification({level:'error',message:'Sign-in request expired. Sign in again.',important:true});
      }, Math.max(0, this.approvalDeadline - Date.now()));
      const current = () => !controller.signal.aborted && this.approval() === request;
      let retry: ReturnType<typeof setTimeout> | undefined;
      const connect = () => {
        if (!current()) return;
        if (this.approvalRetries) retry = setTimeout(wait,Math.min(30000,1000 * 2 ** (this.approvalRetries-1)));
        else void wait();
      };
      const wait = async () => {
        if (!current()) return;
        try {
          await this.devices.wait(request.requestId,controller.signal);
        } catch (error) {
          if (!current()) return;
          if ((error as {status?:number})?.status !== 403) {
            this.approvalNotice.set('Connection interrupted. Reconnecting to the approval request…');
            this.approvalRetries++;
            connect();
            return;
          }
          this.returnToCredentials();
          this.appNotifications.sendAppNotification({level:'error',message:'Sign-in request denied or expired. Sign in again.',important:true});
          return;
        }
        if (current()) await this.unlock(true);
      };
      onCleanup(() => {controller.abort();clearTimeout(expires);clearTimeout(retry);});
      connect();
    });
    let retriedServer: string | undefined;
    effect(onCleanup => {
      const url = this.selectedServer();
      const status = url && this.statuses.values()[url]?.status;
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

  protected async unlock(decision = false): Promise<void> {
    if (this.authenticationBusy() || (this.approval() ? !decision : !this.unlockSubmissionReady())) return;
    this.authenticationBusy.set(true);
    this.signingInChange.emit(true);
    const resumeInvitations = deferInvitationsForLogin();
    try {
      await this.authenticateAndOpenAccount();
    } finally {
      this.authenticationBusy.set(false);
      this.signingInChange.emit(false);
      resumeInvitations();
      this.prototype.finishLogin();
    }
  }

  private initializeDevices(password: string, code: string|null): void {
    void this.devices.initialize(password, code).catch(() => {
      this.appNotifications.sendAppNotification({level:'warning',message:'Could not check device authorization. Open Security settings to retry.',important:false});
    });
  }

  private async authenticateAndOpenAccount(): Promise<void> {
    const completingMfa = this.mfaRequired();
    const username = this.username().trim();
    try {
      const code = completingMfa ? this.mfaCode().trim() : null;
      const pending = this.approval();
      const local = pending ? null : await this.authentication.authenticate(username, this.passphrase(), code).catch(() => null);
      const remote = local ? null : pending ? await this.devices.finish(pending.requestId)
        : await this.devices.login(username, this.passphrase(), code);
      if (local?.kind === 'mfa_required' || remote?.status === 'mfa_required') {
        this.mfaRequired.set(true);
        this.mfaCode.set('');
        return;
      }
      if (remote?.status === 'pending') {
        if (!pending) this.approvalDeadline = Date.now() + 30 * 60_000;
        this.approvalRetries = 0;
        this.approvalNotice.set('');
        this.approval.set(remote);
        this.passphrase.set('');
        this.mfaCode.set('');
        this.mfaRequired.set(false);
        return;
      }
      if (remote && remote.status !== 'ready') throw new AuthenticationBoundaryError();
      this.approval.set(null);
      if (local) this.initializeDevices(this.passphrase(), code);
    } catch (caughtError) {
      const failure = caughtError as {code?:string;status?:number};
      if (this.approval() && (failure?.code==='transport' || failure?.status===503 || failure?.status===429)) {
        this.approvalRetries++;
        this.approvalNotice.set('Could not complete sign-in. Reconnecting…');
        return;
      }
      reportError(caughtError,'login.component.ts:222');
      if (this.approval()) {
        this.returnToCredentials();
        this.appNotifications.sendAppNotification({level:'error',message:'Sign-in request denied or expired. Sign in again.',important:true});
        return;
      }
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
    // Resolve the authenticated landing page once. A saved community can open
    // before the unread totals and artwork for every community are available.
    await this.prototype.refresh(true);
    this.authenticatedUsername.set(username);
    this.setAccountAuthenticated(true);
    this.authenticationStatus.set({kind: 'ready'});
    if (this.prototype.profile()?.state === 'missing') {
      await this.router.navigateByUrl('/profile');
      return;
    }
    await this.ui.prepareForAccountUnlock();
    if (await this.ui.unlock()) {
      // Start the inbox before channel icons and presence requests fill the host queue.
      void this.channels.refreshDirectChannels({backgroundReadStates: true})
        .catch(error => reportError(error, 'login.direct-messages'));
      const profile = this.prototype.profile();
      const openBoards = profile?.state === 'ready' && profile.network_id !== null;
      // Load the authorized local projection before starting networking.
      // Native network startup otherwise queues ahead of the first channel reads.
      if (openBoards) {
        // Load the route code alongside the first authorized channel read.
        void import('@pages/message-boards/message-boards.component').catch(error => reportError(error, 'login.preload'));
        let rendered!: () => void;
        const routeReady = new Promise<void>(resolve => { rendered = resolve; });
        try {
          await this.boards.initialize(true, routeReady);
          await this.router.navigateByUrl(`/a/c/${encodeURIComponent(profile.network_id!)}?tab=messages`);
        } finally {
          requestAnimationFrame(rendered);
        }
      } else {
        await this.router.navigateByUrl(this.prototype.communities().length === 0 ? '/profile' : '/community-hub');
      }
      this.prototype.startAutomaticConnection();
    }
  }

  protected inputValue(event: Event): string {
    return event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement ? event.target.value : '';
  }

  protected returnToCredentials(): void {
    this.approval.set(null);
    this.mfaRequired.set(false);
    this.mfaCode.set('');
  }

  protected createAnotherAccount(): void {
    if (this.authenticationBusy() || this.prototype.busy() || this.ui.busy()) return;
    this.approval.set(null);
    this.username.set('');
    this.passphrase.set('');
    this.confirmedPassphrase.set('');
    this.mfaCode.set('');
    this.mfaRequired.set(false);

    this.authenticationStatus.set({kind: 'enrollment_required'});
  }

  protected async useExistingAccount(): Promise<void> {
    if (this.authenticationBusy() || this.prototype.busy()) return;
    this.authenticationBusy.set(true);
    this.username.set('');
    this.passphrase.set('');
    this.confirmedPassphrase.set('');
    this.mfaCode.set('');
    this.mfaRequired.set(false);

    this.authenticatedUsername.set(null);
    this.setAccountAuthenticated(false);
    // Signing in selects the existing account through account.authenticate.
    // setup.cancel requires authentication and cannot be used from this screen.
    this.authenticationStatus.set({kind: 'ready'});
    this.authenticationBusy.set(false);
  }

  protected async beginAuthenticationEnrollment(): Promise<void> {
    if (this.authenticationBusy()) return;
    const username = this.username().trim();
    const passphrase = this.passphrase();
    if (!this.enrollmentCredentialsComplete()) {
      this.appNotifications.sendAppNotification({level: 'error', message: 'Enter a valid username and matching passwords before creating the account.', important: true});
      return;
    }
    this.authenticationBusy.set(true);
    try {
      const enrollment = await this.authentication.beginEnrollment(username, passphrase, false, false, null);
      if (enrollment.kind !== 'configured') throw new AuthenticationBoundaryError();
      this.initializeDevices(passphrase, null);
      this.passphrase.set('');
      this.confirmedPassphrase.set('');

      await this.refreshAuthentication();
      this.authenticatedUsername.set(username);
      this.setAccountAuthenticated(true);
      this.username.set('');
      await this.router.navigateByUrl('/profile');
    } catch (error: unknown) {reportError(error,'login.component.ts:372');
      const failure = authenticationSetupFailureCopy(error);
      this.appNotifications.sendAppNotification({level: 'error', message: failure.title, description: failure.description, important: true});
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

    this.username.set('');
    this.passphrase.set('');
    this.confirmedPassphrase.set('');
    this.mfaCode.set('');
    this.mfaRequired.set(false);

    try {
      const status = await this.authentication.status();
      this.authenticationStatus.set(status);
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
