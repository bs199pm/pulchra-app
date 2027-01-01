import {DeviceAuthorizationService} from '@core/services/device-authorization.service';
import {ChannelService} from '@core/services/channel.service';
import {channelIconsLoading} from '@core/services/channel-icon-queue';
import {accountTransition} from '@core/services/standard-library-bridge';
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

  private readonly rules = inject(CommunityRulesService);

  constructor() {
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
    let rendered!: () => void;
    const routeReady = new Promise<void>(resolve => { rendered = resolve; });
    try {
      await this.authenticateAndOpenAccount(routeReady);
    } finally {
      this.authenticationBusy.set(false);
      this.signingInChange.emit(false);
      const account = accountTransition;
      if (this.prototype.boardOpening?.()) {
        // The shell mounts its outlet only after signingInChange. Let the
        // sidebar enqueue its icon reads before starting catalog-wide work.
        // A gap between icon batches doesn't mean history has painted.
        // Require two quiet frames, with a deadline for background windows.
        await new Promise<void>(resolve => {
          let quietSince = 0;
          let lastInput = -Infinity;
          const typing = () => { lastInput = performance.now(); };
          document.addEventListener('input', typing);
          const finish = () => {
            document.removeEventListener('input', typing);
            cancelAnimationFrame(frame);
            clearTimeout(deadline);
            resolve();
          };
          const check = (now:number) => {
            // A long layout between callbacks isn't an idle frame. Give an
            // active composer priority while the user types and submits.
            const pending = channelIconsLoading() || this.boards.loginWorkPending() || now - lastInput < 400;
            if (account !== accountTransition || (!pending && quietSince && now - quietSince < 50)) return finish();
            quietSince = pending ? 0 : now;
            frame = requestAnimationFrame(check);
          };
          let frame = requestAnimationFrame(check);
          const deadline = setTimeout(finish, 5000);
        });
      }
      rendered();
      resumeInvitations();
      if (account === accountTransition) this.prototype.finishLogin();
    }
  }

  private initializeDevices(password: string, code: string|null): void {
    void this.devices.initialize(password, code).catch(error => {
      if (this.showClockFailure(error)) return;
      this.appNotifications.sendAppNotification({level:'warning',message:'Could not check device authorization. Open Security settings to retry.',important:false});
    });
  }

  private showClockFailure(error: unknown): boolean {
    const failure = clockFailureCopy(error);
    if (!failure) return false;
    reportError(error, 'authentication.sdk.' + failure.code);
    this.appNotifications.sendAppNotification({level:'error', message:failure.title, description:failure.description, important:true});
    return true;
  }

  private async authenticateAndOpenAccount(routeReady: Promise<void>): Promise<void> {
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
      if (this.showClockFailure(caughtError)) {
        if (this.approval()) this.returnToCredentials();
        return;
      }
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
    // Compile the route while the authenticated host opens its server session.
    void import('@pages/message-boards/message-boards.component').catch(error => reportError(error, 'login.preload'));
    await this.prototype.refresh(true, undefined, scope => {
      this.rules.prepareLogin(scope, routeReady);
      this.boards.prepareLoginCatalog(scope, routeReady);
    });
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
        await this.boards.initialize(true, routeReady);
        await this.router.navigateByUrl(`/a/c/${encodeURIComponent(profile.network_id!)}?tab=messages`);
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

function clockFailureCopy(error: unknown) {
  if (!error || typeof error !== 'object' || !('registrationReason' in error)) return null;
  const code = error.registrationReason;
  if (typeof code !== 'string') return null;
  if (code === 'clock_measurement_slow') return {code, title:'The server time check took too long.',
    description:'The response took over 10 seconds. Check your connection and try again. (' + code + ')'};
  if (code === 'clock_invalid') return {code, title:'Check your computer’s date and time.',
    description:'Enable automatic time synchronization and try again. (' + code + ')'};
  const match = /^clock_offset_exceeded_(ahead|behind)_([0-9]{1,9})$/.exec(code);
  if (!match) return null;
  const minutes = Math.round(Number(match[2]) / 60);
  const direction = match[1] === 'ahead' ? 'ahead of' : 'behind';
  return {code, title:'Your computer and the server are more than 15 minutes out of sync.',
    description:`Your clock appears to be about ${minutes} minutes ${direction} the server. Sync your clock and try again. If it’s already correct, contact the server operator. (${code})`};
}

const registrationFailures: Record<string, [string, string]> = {
  username_format: ['Check the username.', 'Use 3–32 letters, numbers or underscores.'],
  password_policy: ['The password did not meet the requirements.', 'Check the password requirements and try again.'],
  attempt_limit: ['Too many attempts on this device.', 'Wait five minutes before trying again.'],
  local_account_exists: ['An account is already set up on this device.', 'Return to sign in. To create a different account, sign out first.'],
  setup_mismatch: ['An earlier sign-up is unfinished.', 'Sign in on this device with the exact username and password you used the first time.'],
  local_account: ['The app could not open or prepare the local account.', 'Restart Pulchra and check that this device can access its account storage.'],
  local_save: ['The app could not save the account on this device.', 'Check available disk space and access to the system credential store.'],
  windows_hello: ['Windows Hello verification did not finish.', 'Try again or turn off Windows Hello for setup.'],
  device_identity: ['The app could not prepare this device for registration.', 'Check the selected server and restart Pulchra.'],
  server_verification: ['The selected server could not be verified.', 'Check the server connection and review its identity in server settings.'],
  verification_untrusted: ['The server identity has not been approved.', 'Confirm the fingerprint with the server operator before approving it in server settings.'],
  verification_deployment: ['The server address or network identity changed.', 'Check the selected server and confirm the change with its operator before continuing.'],
  challenge_request: ['The app could not get a sign-up challenge.', 'Check the server connection and try again.'],
  challenge_invalid: ['The server returned an invalid sign-up challenge.', 'Check the server address and ask the server operator to check the registration service.'],
  challenge_server: ['The sign-up challenge belongs to a different server.', 'Check that the selected server and its mirrors point to the same server.'],
  challenge_expired: ['The sign-up challenge expired.', 'Sync the date and time on this device and try again. If it repeats, ask the operator to check the server clock.'],
  challenge_future: ['The sign-up challenge expires too far in the future.', 'Sync the date and time on this device and ask the operator to check the server clock.'],
  challenge_sign: ['This device could not sign the server challenge.', 'Restart Pulchra and sign in with the original username and password.'],
  registration_request: ['The server did not confirm registration.', 'Check your connection and try signing in with the same username and password.'],
  registration_save: ['The server accepted your account, but local setup could not finish.', 'Check device storage and sign in with the same username and password.'],
  transport: ['The app lost contact with its local host.', 'Restart Pulchra and try signing in with the same username and password.'],
  invalid_request: ['The app could not prepare the sign-up request.', 'Check the username and password requirements and try again.'],
  request_too_large: ['The sign-up request is too large.', 'Check the length of the username and password.'],
  response_too_large: ['The local host returned too much data during sign-up.', 'Check for updates and try signing in with the same username and password.'],
  invalid_response: ['The local host returned an unexpected response.', 'Restart Pulchra and check for updates.'],
};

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
  const reason = error.registrationReason;
  const clock = clockFailureCopy(error);
  if (clock) return {title:clock.title, description:clock.description};
  if (reason && Object.hasOwn(registrationFailures, reason)) {
    const [title, action] = registrationFailures[reason];
    return {title, description: action + ' (' + reason + ')'};
  }
  const connection = reason?.match(/^(verification|challenge|registration)_(fingerprint|certificate|timeout|unreachable|interrupted)$/);
  if (connection) {
    const stage = connection[1] === 'verification' ? 'verifying the server' :
      connection[1] === 'challenge' ? 'requesting the sign-up challenge' : 'registering the account';
    const messages: Record<string, [string, string]> = {
      fingerprint: ['The server fingerprint changed', 'Stop and confirm the new fingerprint with the server operator before approving it.'],
      certificate: ['TLS certificate verification failed', 'Check your clock and server address. Ask the operator to verify the certificate.'],
      timeout: ['The connection timed out', 'Check your connection and try again.'],
      unreachable: ['The app could not connect', 'Check your network, server address and mirror settings.'],
      interrupted: ['The connection was interrupted', 'Check your network and try again.'],
    };
    const [title, action] = messages[connection[2]];
    const recovery = connection[1] === 'registration' && ['timeout','interrupted'].includes(connection[2])
      ? 'The server may have created your account. Try signing in with the same username and password.' : action;
    return {title: title + ' while ' + stage + '.', description: recovery + ' (' + reason + ')'};
  }
  const http = reason?.match(/^(verification|challenge|registration|local)_(route_)?http_([1-5][0-9]{2})$/);
  if (http) {
    const stage = http[1] === 'verification' ? 'Verifying the server' :
      http[1] === 'challenge' ? 'Requesting the sign-up challenge' :
      http[1] === 'registration' ? 'Registering the account' : 'Local account setup';
    const source = http[2] ? 'The connection route returned this error. Ask the operator to check the endpoint, mirror or proxy.' :
      http[1] === 'local' ? 'Restart Pulchra and try signing in with the same username and password.' :
      'The Pulchra server returned this status. Share it with the server operator.';
    const action = http[3] === '429' ? 'Wait a few minutes before trying again. ' + source : source;
    return {title: stage + ' failed (HTTP ' + http[3] + ').', description: action + ' (' + reason + ')'};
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
