import {channelIconsLoading} from '@core/services/channel-icon-queue';
import {deferInvitationsForLogin} from '@core/runtime/client.mjs';
import {ServerTrustDialog} from './server-trust-dialog';
import {DeviceApprovalDialog} from './device-approval-dialog';
import {NATIVE_CATALOG_CHANGES} from '@core/services/message-board-native-changes';
import {accountLockPending} from '@core/services/standard-library-bridge';
import {ApiService} from '@core/services/api.service';
import {reportError} from '@core/services/report-error';
import {DeviceAuthorizationService} from '@core/services/device-authorization.service';
import {AccountSecurityService} from '@core/services/account-security.service';
import {DESKTOP_WINDOW} from '@core/services/desktop-window.service';
import {listenWindowFocus} from '@core/services/window-focus';
import {listenStandardLibrary} from '@core/services/standard-library-events';
import {AccountTitlebar} from '@shared/components/account-titlebar/account-titlebar.component';
import {missingStandardLibraryIntegration} from '@core/services/standard-library-bridge';
import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  afterRenderEffect,
  effect,
  inject,
  isDevMode,
  InjectionToken,
  OnInit,
  signal,
  untracked,
} from '@angular/core';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {DOCUMENT, Location} from '@angular/common';
import {communityTheme} from '@core/utils/community-theme';
import {CommunityThemePreview} from '@core/services/community-theme-preview';
import {OverlayContainer} from '@angular/cdk/overlay';
import {NavigationEnd, NavigationStart, Router, RouterOutlet} from '@angular/router';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {ProfileSkeleton} from '@pages/profile/profile-skeleton';
import {AppNotificationService} from '@core/services/app-notification.service';
import {HlmAlertDialogImports} from '@spartan-ng/helm/alert-dialog';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmToasterImports} from '@spartan-ng/helm/sonner';
import {filter, map} from 'rxjs';
import {displayCopy} from '@core/services/display-copy';
import {NativeDialogTracker} from '@core/services/native-dialog-tracker';
import {DeepLinkInbox} from '@core/services/deep-link-inbox';
import {SessionInvalidationInbox} from '@core/services/session-invalidation-inbox';
import {MessageBoardService} from '@core/services/message-board.service';
import {MessageNotificationService} from '@core/services/message-notification.service';
import {NotificationFaviconService} from '@core/services/notification-favicon.service';
import {
  FocusUnlockPolicy,
  PULCHRA_AUTHENTICATION_CLIENT,
} from '@core/services/authentication-client';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {LoginPage} from '@pages/login/login.component';
import {Background} from '@shared/layout/background/background.component';
import {FocusLockScreen} from '@shared/layout/focus-lock/focus-lock.component';
import type {FocusLockPhase} from '@shared/layout/focus-lock/focus-lock.component';
import {SiteHeader} from '@shared/layout/header/header.component';
import {OverlayHostComponent} from '../../overlay/overlay-host';
import {OverlayService as ProfileOverlayService} from '../../overlay/overlay.service';
import {LoginService as ProfileLoginService} from '@core/services/login.service';
import {CallPopout} from '@shared/components/call-popout/call-popout.component';
import {CallRuntimeService} from '@core/services/call-runtime.service';

export const WINDOW_FOCUS_SHIELD_ENABLED = new InjectionToken<boolean>('Window focus shield enabled', {
  providedIn: 'root', factory: () => !isDevMode(),
});

@Component({
  selector: 'app-root',
  imports: [
    Background,
    ServerTrustDialog,
    DeviceApprovalDialog,
    AccountTitlebar,
    FocusLockScreen,
    LoginPage,
    RouterOutlet,
    SkeletonLayout,
    ProfileSkeleton,
    SiteHeader,
    HlmAlertDialogImports,
    HlmButtonImports,
    HlmToasterImports,
    OverlayHostComponent,
    CallPopout,
  ],
  templateUrl: './app-shell.component.html',
  styleUrl: './app-shell.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppShell implements OnInit {
  private readonly calls = inject(CallRuntimeService);
  private readonly security = inject(AccountSecurityService);
  private readonly devices = inject(DeviceAuthorizationService);
  private readonly accountSecurity = effect(onCleanup => {
    const username = this.authenticatedAccountUsername();
    untracked(() => this.security.setAccount(username));
    if (username) onCleanup(this.devices.monitor(message => {
      this.appNotifications.sendAppNotification({level:'info',message,important:true});
    }));
  });
  private readonly notificationFavicon = inject(NotificationFaviconService);
  private readonly messageNotifications = inject(MessageNotificationService);
  private readonly appNotifications = inject(AppNotificationService);
  protected readonly missingIntegration = missingStandardLibraryIntegration;
  private readonly focusShieldEnabled = inject(WINDOW_FOCUS_SHIELD_ENABLED);
  protected readonly ui = inject(UiCoordinator);
  protected readonly prototype = inject(PrototypeCoordinator);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly initialRouteUrl = this.location.path(true) || '/';
  private readonly application = inject(ApplicationRef);
  protected readonly initialProfile = /^\/(?:profile|a\/u\/[^/?#]+)\/?(?:[?#]|$)/u.test(this.initialRouteUrl);
  protected readonly initialBoard = /^\/(?:a\/c\/([^/?#]+)|message-boards)(?:[?#]|$)/u.exec(this.initialRouteUrl);
  private readonly authentication = inject(PULCHRA_AUTHENTICATION_CLIENT);
  private readonly nativeDialogs = inject(NativeDialogTracker);
  private readonly profileApi = inject(ApiService);
  private readonly deepLinks = inject(DeepLinkInbox);
  private readonly sessionInvalidations = inject(SessionInvalidationInbox);
  private readonly routeUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    {initialValue: this.router.url},
  );
  protected readonly boards = inject(MessageBoardService);
  private readonly themeDocument = inject(DOCUMENT);
  private readonly themePreview = inject(CommunityThemePreview);
  private readonly applyCommunityTheme = effect(onCleanup => {
    const inCommunity = /^\/(?:a\/c\/[^/?#]+|message-boards|community-management|community-notices)(?:[/?#]|$)/u.test(this.routeUrl());
    const community = this.prototype.activeCommunity();
    const preview = this.themePreview.current();
    const color = preview?.communityId === community?.community_id ? preview?.color : community?.theme_color;
    const showCommunityTheme = inCommunity && this.ui.unlocked()
      && !this.focusLockActive() && !this.sessionBootstrapPending();
    const tokens = communityTheme(showCommunityTheme ? color : null);
    const style = this.themeDocument.documentElement.style;
    for (const [name, value] of Object.entries(tokens)) style.setProperty(name, value);
    onCleanup(() => { for (const name of Object.keys(tokens)) style.removeProperty(name); });
  });
  protected readonly callPageChannelID = computed(() =>
    /^\/(?:a\/c\/[^/?#]+|message-boards)(?:[?#]|$)/u.test(this.routeUrl())
      ? this.boards.selectedChannel()?.channelID ?? null : null);
  protected readonly callPageTab = computed(() => {
    const params = this.router.parseUrl(this.routeUrl()).queryParams;
    if (params['selectedMessageID'] != null) return 'messages';
    const tab = params['tab'] ?? params['channelTab'];
    return tab === 'call' ? 'vc' : tab ?? 'messages';
  });

  private async openCommunityUrl(url: string): Promise<void> {
    const tree = this.router.parseUrl(url);
    const segments = tree.root.children['primary']?.segments.map(segment => segment.path) ?? [];
    const legacy = segments.length === 1 && segments[0] === 'message-boards';
    const scoped = segments[0] === 'a' && segments[1] === 'c'
      && (segments.length === 3 || segments[3] === 'community-management');
    if (!legacy && !scoped) return;
    await this.prototype.initialize();
    if (this.router.url !== url) return;
    const id = scoped ? segments[2] : this.prototype.activeCommunity()?.community_id;
    const community = this.prototype.communities().find(row => row.community_id === id);
    if (!id || !community || community.admission_state !== 'active') {
      await this.router.navigateByUrl('/community-hub', {replaceUrl: true});
      return;
    }
    if (this.prototype.activeCommunity()?.community_id !== id) {
      const selected = await this.prototype.selectCommunity(id);
      if (this.router.url !== url) return;
      if (!selected) {
        await this.router.navigateByUrl('/community-hub', {replaceUrl: true});
        return;
      }
      this.prototype.startAutomaticConnection();
    }
    if (legacy || segments.length === 3 && tree.queryParams['channelTab'] !== undefined) {
      const {channelTab, ...params} = tree.queryParams;
      await this.router.navigate(['/a/c', id], {replaceUrl: true,
        queryParams: {...params, tab: params['tab'] ?? channelTab ?? 'messages'}, fragment: tree.fragment ?? undefined});
    }
  }

  protected returnToCall(channelID: string): void {
    const communityID = this.prototype.activeCommunity()?.community_id;
    if (!communityID) return;
    void this.router.navigate(['/a/c', communityID], {
      queryParams: {selectedChannelID: channelID, tab: 'vc'},
    });
  }

  protected readonly communityEntryBlocked = computed(() => {
    const route = this.routeUrl();
    if (!/^\/(?:a\/c\/[^/?#]+|message-boards|community-management)(?:[/?#]|$)/u.test(route)) return false;
    const id = /^\/(?:a\/c|community-(?:management|notices))\/([^/?#]+)/u.exec(route)?.[1];
    const community = id ? this.prototype.communities().find(row => row.community_id === id) : this.prototype.activeCommunity();
    return community?.admission_state === 'syncing';
  });
  protected readonly appReady = computed(
    () => !this.ui.retainingCreationForm() && this.prototype.profile()?.state === 'ready' && this.ui.unlocked(),
  );
  protected readonly focusLockActive = signal(false);
  protected readonly retainFocusView = signal(false);
  protected readonly sessionBootstrapPending = signal(true);
  protected readonly signingIn = signal(false);
  protected readonly authenticatedViewReady = computed(
    () => !this.signingIn() && (this.appReady() || this.accountRouteReady()),
  );
  protected readonly suspendingView = computed(() => this.sessionBootstrapPending() || accountLockPending());
  private accountLifecycle = 0;
  protected readonly focusLockPhase = signal<FocusLockPhase>('locked');
  private readonly setupChanges = inject(NATIVE_CATALOG_CHANGES);
  protected readonly authenticatedAccountUsername = inject(MessageBoardService).accountUsername;
  private readonly profileLogin = inject(ProfileLoginService);
  private readonly profileOverlays = inject(ProfileOverlayService);
  private readonly overlayContainer = inject(OverlayContainer);
  // These routes belong to the signed-in account, not its selected community.
  // Invite inspection creates a temporary setup profile; retain the routed hub
  // rather than replacing it with LoginPage and losing its pending input state.
  protected readonly accountRouteReady = computed(() => this.authenticatedAccountUsername() !== null &&
    (/^\/(?:profile|notifications|my-feed|server-configuration|community-hub|community-notices|community-invite|create-community|join)(?:[/?#]|$)/u.test(this.routeUrl()) || /^\/a\/u\//u.test(this.routeUrl())
      || /^\/a\/dm(?:[/?#]|$)/u.test(this.routeUrl())));
  private focusLockRequest: Promise<void> | null = null;
  private focusUnlockRequest: Promise<void> | null = null;
  private signInRecoveryRequest: Promise<void> | null = null;
  protected readonly focusUnlockPolicy = signal<FocusUnlockPolicy>({
    windows_hello: false,
    pin: false,
  });
  private focusReturnUrl: string | null = null;
  private focusRestoreSequence = 0;
  private previousError: string | null = null;
  private pendingJoinLink: string | null = null;
  private deepLinkTransition: Promise<void> | null = null;
  private joinedCommunityActivation: Promise<void> | null = null;

  constructor() {
    // Resume catalog-wide presence and counts after the saved board renders.
    // Navigation, logout and an unavailable catalog must also release the hold.
    afterRenderEffect(() => {
      if (!this.restoringBoard() || this.sessionBootstrapPending()) return;
      if (this.appReady() && this.routeUrl().split(/[?#]/u)[0] === this.initialRouteUrl.split(/[?#]/u)[0]
          && (this.boards.channelLoadState() === 'loading' || channelIconsLoading())) return;
      untracked(() => this.finishBoardStartup());
    });
    this.router.events.pipe(filter(event => event instanceof NavigationStart), takeUntilDestroyed())
      .subscribe(() => missingStandardLibraryIntegration.set(null));
    let handledCommunityUrl: string | null = null;
    effect(() => {
      const url = this.routeUrl();
      if (this.sessionBootstrapPending() || this.signingIn() || this.focusLockActive()
          || this.ui.changingCommunity() || !this.appReady()) return;
      // A switcher selects first, then navigates. Do not reapply its previous URL
      // merely because the active community changed.
      if (url === handledCommunityUrl) return;
      handledCommunityUrl = url;
      untracked(() => void this.openCommunityUrl(url));
    });
    inject(DestroyRef).onDestroy(listenWindowFocus(window, inject(DESKTOP_WINDOW), focused => {
      if (focused) void this.restoreWhenWindowRegainsFocus();
      else this.shieldWhenWindowLosesFocus();
    }));
    this.messageNotifications.start();
    effect(() => {
      // Login navigates to the saved community after authentication. Deliver
      // the launch link only once that navigation has finished.
      if (!this.signingIn() && (this.profileLogin.authenticated() || this.authenticatedAccountUsername() !== null)) {
        queueMicrotask(() => void this.resumeJoinLink());
      }
    });
    effect(() => {
      if (this.sessionBootstrapPending() || this.signingIn() || this.ui.changingCommunity() || this.focusLockActive()) return;
      const onLogin = this.routeUrl().split(/[?#]/u)[0] === '/login';
      const authenticated = this.appReady() || this.authenticatedAccountUsername() !== null;
      if (!authenticated && !onLogin) {
        untracked(() => void this.router.navigateByUrl('/login', {replaceUrl: true}));
      } else if (authenticated && onLogin) {
        const destination = this.appReady() && this.prototype.profile()?.network_id ? '/message-boards'
          : this.prototype.communities().length === 0 ? '/profile' : '/community-hub';
        untracked(() => void this.router.navigateByUrl(destination, {replaceUrl: true}));
      }
    });
    effect(() => {
      const pending = this.prototype.activeCommunity()?.admission_state === 'pending' || this.communityEntryBlocked();
      const accountWithoutCommunity = this.authenticatedAccountUsername() !== null && this.prototype.profile()?.state === 'missing';
      const communityRoute = /^\/(?:a\/c\/[^/?#]+|message-boards|community-management)(?:[/?#]|$)/u.test(this.routeUrl());
      if ((pending || accountWithoutCommunity) && communityRoute && !this.ui.changingCommunity()) {
        untracked(() => void this.router.navigateByUrl('/community-hub'));
      }
    });
    inject(DestroyRef).onDestroy(() => { this.accountLifecycle++; this.resumeDiscovery?.(); });
    effect(() => {
      const concealed = this.focusLockActive() || this.sessionBootstrapPending();
      const shielded = concealed || this.ui.changingCommunity();
      const authenticated = this.appReady() || this.authenticatedAccountUsername() !== null;
      this.profileLogin.shielded.set(shielded || !authenticated);
      if (shielded || !authenticated) this.profileOverlays.closeAll();
      // Disable portals during navigation, allowing the switcher to animate
      // closed once. Privacy transitions still conceal the entire container.
      const overlays = this.overlayContainer.getContainerElement();
      overlays.inert = shielded;
      overlays.classList.toggle('focus-concealed', concealed);
    });
    effect(() => {
      const error = this.ui.error();

      untracked(() => {
        if (error !== null && error !== this.previousError) {
          this.appNotifications.sendAppNotification({level: 'error', message: displayCopy(error), important: true});
        }
        this.previousError = error;
      });
    });

    effect(onCleanup => {
      const authenticated = this.appReady() || this.authenticatedAccountUsername() !== null;
      if (!authenticated || this.focusLockActive() || this.restoringBoard()) return;
      let closed = false, stop: (() => void) | undefined;
      void listenStandardLibrary('pulchra-native-changed', event => {
        const topics = (event.payload as {topics?: number})?.topics ?? 0;
        if (!closed && (topics & 16)) void this.prototype.refreshPendingRequests(true);
      }).then(value => { if (closed) value(); else stop = value; });
      // Login/route initialization loads the catalog. Starting this listener
      // only needs the invitation queue; setup changes still refresh both.
      untracked(() => void this.prototype.refreshPendingRequests());
      onCleanup(() => {closed = true; stop?.();});
    });

    effect((onCleanup) => {
      const phase = this.prototype.automatic()?.phase;
      const authenticated =
        this.appReady() || this.authenticatedAccountUsername() !== null;
      if (
        !authenticated ||
        this.focusLockActive() ||
        this.prototype.busy() ||
        (phase !== 'invite_ready' &&
          phase !== 'waiting_for_join' &&
          phase !== 'approval_required' &&
          phase !== 'waiting_for_approval')
      ) {
        return;
      }
      const subscription = this.setupChanges.subscribe(scopes => {
        if (scopes !== null && !this.prototype.pendingCommunities().some(row => scopes.includes(row.community_id))) return;
        void this.prototype.pollAutomaticSetup(true);
      });
      // Establish the subscription before reading the initial decision snapshot.
      untracked(() => void this.prototype.pollAutomaticSetup(true));
      onCleanup(() => subscription.unsubscribe());
    });

    effect(() => {
      const joinedCommunityReady =
        this.prototype.automatic()?.phase === 'complete' &&
        this.prototype.profile()?.state === 'ready';
      if (
        !joinedCommunityReady ||
        this.authenticatedAccountUsername() === null ||
        this.focusLockActive() ||
        this.ui.unlocked()
      ) {
        return;
      }
      untracked(() => this.beginJoinedCommunityActivation());
    });
  }

  ngOnInit(): void {
    void this.deepLinks.initialize((uri) => this.receiveJoinLink(uri));
    void this.sessionInvalidations.initialize(reason => this.handleNativeSessionInvalidation(reason));
    void this.initializeApp();
  }

  protected shieldWhenWindowLosesFocus(hostRequiresFocus = false): void {
    // Keep the interface visible while switching to an editor during development.
    if (!hostRequiresFocus && (!this.focusShieldEnabled || !this.security.lockOnBlur())) return;
    if (!hostRequiresFocus && this.nativeDialogs.blurExempt()) return;
    // Windows can deliver more than one blur notification for a single focus
    // transition. The first notification owns the focus-resume permit and the
    // shield; later notifications must not start or disturb a
    // second lock cycle.
    if (this.focusLockActive()) return;
    const authenticated = this.appReady() || this.authenticatedAccountUsername() !== null;
    const closingEvents = authenticated ? this.ui.closeEvents() : Promise.resolve();
    if (!authenticated) return;

    this.retainFocusView.set(true);
    this.focusLockActive.set(true);
    this.focusLockPhase.set('locked');
    this.focusReturnUrl = this.routeUrl();
    // A normal window blur shields protected UI but does not end the native
    // account/Core session. Keep authenticated replication alive so another
    // Pulchra window taking focus cannot make this computer disappear from
    // the community. Explicit lock, logout, native session invalidation, and
    // Core timeout still own network teardown.
    this.focusLockRequest = this.prepareFocusShield(closingEvents);
  }

  protected async restoreWhenWindowRegainsFocus(): Promise<void> {
    if (this.nativeDialogs.blurExempt()) {
      this.nativeDialogs.windowRegainedFocus();
      return;
    }
    if (this.focusLockActive()) {
      if (this.focusLockPhase() === 'locked') this.focusLockPhase.set('unlocking');
      await this.focusLockRequest;
      if (!this.focusLockActive()) return;
      if (this.focusLockPhase() === 'failed') return;
      if (this.focusUnlockRequest !== null) return;
      await this.beginFocusUnlock();
      return;
    }
    // Once focus recovery has deliberately ended the authenticated session,
    // a later/duplicate focus event must not re-open a stale unlocked snapshot
    // behind the sign-in page.
    if (this.authenticatedAccountUsername() === null) return;
    // Blur does not close this session or its native change subscriptions.
    // Presence owns focus-driven updates; only a shielded/stale view needs
    // the broad recovery reads below. Native revocation still signs us out.
    if (!this.ui.view.resyncRequired() &&
        (this.ui.unlocked() || this.prototype.profile()?.state === 'missing')) return;
    await this.ui.restoreAfterWindowFocus();
    if (this.appReady()) {
      await this.prototype.refresh();
    } else if (this.prototype.profile()?.state === 'missing') {
      const path = this.routeUrl().split(/[?#]/u)[0];
      if (path === '/community-hub' || path === '/create-community') await this.prototype.refresh();
      else await this.prototype.refreshAccountState();
    }
  }

  protected trackAccountAuthentication(username: string | null): void {
    this.accountLifecycle++;
    this.authenticatedAccountUsername.set(username);
  }

  protected submitFocusPin(pin: string): void {
    if (this.focusUnlockRequest !== null) return;
    this.focusUnlockRequest = this.verifyFocusUnlock(pin);
  }

  protected retryWindowsHello(): void {
    if (this.focusUnlockRequest !== null) return;
    this.focusUnlockRequest = this.verifyFocusUnlock(null);
  }

  protected retryFocusUnlock(): void {
    if (!this.focusLockActive() || this.focusLockRequest !== null) return;
    this.focusLockPhase.set('unlocking');
    const preparation = this.prepareFocusShield(Promise.resolve());
    this.focusLockRequest = preparation;
    void this.resumeFocusUnlock(preparation);
  }

  private async resumeFocusUnlock(preparation: Promise<void>): Promise<void> {
    await preparation;
    if (this.focusLockPhase() === 'failed' || this.focusUnlockRequest !== null) return;
    await this.beginFocusUnlock();
  }

  private async prepareFocusShield(closingEvents: Promise<void>): Promise<void> {
    try {
      // Cut media synchronously. The host lock must not wait on network cleanup.
      const [, policy] = await Promise.all([
        Promise.all([this.calls.holdForFocus(), closingEvents]),
        this.authentication.focusUnlockPolicy(),
      ]);
      this.focusUnlockPolicy.set(policy);
    } catch (caughtError) {reportError(caughtError,'app-shell.component.ts:282');
      await this.returnToSignIn();
    } finally {
      this.focusLockRequest = null;
    }
  }

  private async beginFocusUnlock(): Promise<void> {
    if (this.focusUnlockPolicy().windows_hello) {
      this.focusLockPhase.set('hello_ready');
      return;
    }
    if (this.focusUnlockPolicy().pin) {
      this.focusLockPhase.set('pin');
      return;
    }
    this.focusUnlockRequest = this.verifyFocusUnlock(null);
  }

  private async verifyFocusUnlock(pin: string | null): Promise<void> {
    this.focusLockPhase.set(
      pin === null && this.focusUnlockPolicy().windows_hello ? 'verifying_hello' : 'unlocking',
    );
    try {
      const lifecycle = this.accountLifecycle;
      const retainedSession = this.appReady();
      const attempt = await this.ui.resumeSession('focus', pin);
      if (lifecycle !== this.accountLifecycle || !this.focusLockActive()) return;
      switch (attempt.kind) {
        case 'ready':
          await this.restoreFromFocusShield(retainedSession);
          return;
        case 'pin_required':
          this.focusLockPhase.set('pin');
          return;
        case 'hello_failed':
          this.focusLockPhase.set('hello_failed');
          return;
        case 'rejected':
          this.focusLockPhase.set('pin_rejected');
          return;
        case 'sign_in_required':
          await this.returnToSignIn();
          return;
      }
    } catch (caughtError) {reportError(caughtError,'app-shell.component.ts:324');
      await this.returnToSignIn();
    } finally {
      this.focusUnlockRequest = null;
      void this.resumeJoinLink();
    }
  }

  private async restoreFromFocusShield(retainedSession: boolean): Promise<void> {
    this.focusLockPhase.set('unlocking');
    const hasNoActiveCommunity = this.prototype.communities().length === 0;
    // Resume already authenticated and opened Core. Metadata is not an unlock gate.
    if (!retainedSession) void this.prototype.refresh();
    if (this.prototype.profile()?.state === 'ready') this.prototype.startAutomaticConnection();
    this.focusLockActive.set(false);
    this.retainFocusView.set(false);
    if (this.focusReturnUrl === '/' || this.focusReturnUrl?.split(/[?#]/u)[0] === '/login') {
      this.focusReturnUrl = this.appReady() && this.prototype.profile()?.network_id ? '/message-boards' : hasNoActiveCommunity ? '/profile' : '/community-hub';
    }
    await this.restorePreviousRoute();
    if (!this.focusLockActive()) await this.calls.resumeFromFocus();
    await this.resumeJoinLink();
  }

  private handleNativeSessionInvalidation(reason?: 'focus_required'): void {
    if (reason === 'focus_required') {
      // A host focus permit requires the existing shield, not password sign-out.
      // Full revocation below still discards that permit and protected UI.
      this.shieldWhenWindowLosesFocus(true);
      return;
    }
    this.accountLifecycle++;
    if (
      !this.focusLockActive() &&
      this.authenticatedAccountUsername() === null &&
      !this.appReady()
    ) {
      return;
    }
    void this.returnToSignIn(true);
  }

  private returnToSignIn(nativeSessionAlreadyClosed = false): Promise<void> {
    if (this.signInRecoveryRequest !== null) return this.signInRecoveryRequest;
    const request = this.completeReturnToSignIn(nativeSessionAlreadyClosed);
    this.signInRecoveryRequest = request;
    void request.finally(() => {
      if (this.signInRecoveryRequest === request) this.signInRecoveryRequest = null;
    });
    return request;
  }

  private async completeReturnToSignIn(nativeSessionAlreadyClosed: boolean): Promise<void> {
    this.accountLifecycle++;
    void this.calls.handleNativeLock();
    // A rejected focus-resume permit does not necessarily mean the native
    // session has already been cleared. Close it explicitly before exposing
    // login, otherwise the native boundary correctly rejects every new
    // password attempt as a second authentication until the process restarts.
    if (!nativeSessionAlreadyClosed) {
      try {
        await this.authentication.lockAccount();
      } catch (caughtError) {reportError(caughtError,'app-shell.component.ts:393');
        // The renderer must still fail closed. A subsequent login can report a
        // native recovery error without leaving protected UI visible.
      }
    }
    this.focusReturnUrl = null;
    this.authenticatedAccountUsername.set(null);
    this.prototype.clearProtectedState();
    this.ui.shieldImmediately();
    this.focusLockPhase.set('locked');
    this.focusLockActive.set(false);
    this.retainFocusView.set(false);
    await this.router.navigateByUrl('/login', {replaceUrl: true});
  }

  private async restorePreviousRoute(): Promise<void> {
    const returnUrl = this.focusReturnUrl;
    const state = this.location.getState() as Record<string, unknown>;
    this.focusReturnUrl = null;
    if (returnUrl === null) return;
    await new Promise<void>((resolve) => window.setTimeout(resolve));
    const temporaryTree = this.router.parseUrl(returnUrl);
    temporaryTree.queryParams = {
      ...temporaryTree.queryParams,
      pulchraFocusRestore: String(++this.focusRestoreSequence),
    };
    await this.router.navigateByUrl(temporaryTree, {replaceUrl: true, state});
    await this.router.navigateByUrl(returnUrl, {replaceUrl: true, state});
  }

  private readonly restoringBoard = signal(false);
  private resumeDiscovery?: () => void;

  private finishBoardStartup(): void {
    this.resumeDiscovery?.();
    this.resumeDiscovery = undefined;
    // A slow authenticated catalog can finish after the discovery deadline.
    if (this.restoringBoard() || this.prototype.boardOpening?.()) {
      this.restoringBoard.set(false);
      this.prototype.finishLogin();
    }
  }

  private async initializeApp(): Promise<void> {
    const lifecycle = this.accountLifecycle;
    if (this.initialBoard || this.initialProfile) {
      const resume = deferInvitationsForLogin();
      // Waiting for a rules decision or an unavailable board must never
      // suspend notifications indefinitely.
      const deadline = setTimeout(() => this.initialBoard ? this.finishBoardStartup() : this.resumeDiscovery?.(), 5000);
      this.resumeDiscovery = () => { clearTimeout(deadline); resume(); };
    }
    try {
      // A signed-out host has no active Core and rejects network reads.
      // Login/focus resume loads state only after authenticating the session.
      const session = await this.authentication.prepareRendererSession();
      if (lifecycle !== this.accountLifecycle) return;
      if (session.kind === 'authenticated') {
        if (this.initialBoard) {
          void import('@pages/message-boards/message-boards.component').catch(error => reportError(error, 'app-shell.preload'));
        }
        const resumed = await this.ui.resumeSession('authenticated');
        if (lifecycle !== this.accountLifecycle) return;
        if (resumed.kind !== 'ready') {await this.returnToSignIn(); return;}
        this.authenticatedAccountUsername.set(session.username);
        // A profile only needs the authenticated account. Community restoration
        // can continue while the profile route reads the directory and posts.
        if (this.initialProfile) {
          this.sessionBootstrapPending.set(false);
          // Subscribe immediately, but keep the inbox scan out of the initial
          // profile reads. Neither the catalog nor navigation waits for this.
          void this.application.whenStable().then(() => this.resumeDiscovery?.());
        }
        if (this.initialBoard) {
          // A verified board link can open before the full catalog is ready.
          this.restoringBoard.set(true);
          await this.prototype.refresh(true, this.initialBoard[1]);
          if (lifecycle !== this.accountLifecycle) return;
          const active = this.prototype.activeCommunity()?.community_id;
          if (this.initialBoard[1] && this.initialBoard[1] !== active) {
            await this.prototype.refresh();
          }
        } else {
          await this.prototype.refresh();
        }
        if (lifecycle !== this.accountLifecycle) return;
        if (this.prototype.profile()?.state === 'ready') this.prototype.startAutomaticConnection();
        if (this.initialRouteUrl === '/' || this.initialRouteUrl.split(/[?#]/u)[0] === '/login') {
          await this.router.navigateByUrl(this.appReady() && this.prototype.profile()?.network_id ? '/message-boards' : this.prototype.communities().length === 0 ? '/profile' : '/community-hub', {replaceUrl: true});
        }
        return;
      }
      if (session.kind === 'focus_required') {
        // A renderer reload loses its label and shield, but does not itself
        // close the native account. Reuse the native one-shot focus boundary,
        // including PIN/Hello, before rendering any protected profile content.
        this.focusLockActive.set(true);
        this.ui.shieldImmediately();
        this.authenticatedAccountUsername.set(session.username);
        this.focusUnlockPolicy.set(session.policy);
        // The initial lazy navigation may not have emitted NavigationEnd yet.
        this.focusReturnUrl = this.initialRouteUrl;
        if (document.hasFocus()) await this.beginFocusUnlock();
        return;
      }
    } catch (caughtError) {reportError(caughtError,'app-shell.component.ts:441');
      if (lifecycle === this.accountLifecycle) await this.returnToSignIn();
      return;
    } finally {
      this.sessionBootstrapPending.set(false);
      if (this.initialBoard && !this.restoringBoard()) this.finishBoardStartup();
      queueMicrotask(() => void this.resumeJoinLink());
    }
    if (this.appReady()) {
      await this.prototype.refresh();
      this.prototype.startAutomaticConnection();
      if (this.initialRouteUrl === '/') {
        await this.router.navigateByUrl('/message-boards', {replaceUrl: true});
      }
    }
    await this.resumeJoinLink();
  }

  private beginJoinedCommunityActivation(): void {
    if (this.joinedCommunityActivation !== null) return;
    const request = (async () => {
      // A zero-community account had no Core when the UI first initialized.
      // The approved profile is now the active production Core, so replace
      // that stale presentation snapshot before deciding whether to show the
      // authenticated application or the account screen.
      await this.ui.changeCommunity();
      if (!this.ui.unlocked()) return;
      await this.prototype.refresh();
      this.prototype.startAutomaticConnection();
    })();
    this.joinedCommunityActivation = request;
    void request.finally(() => {
      if (this.joinedCommunityActivation === request) {
        this.joinedCommunityActivation = null;
      }
    });
  }

  private receiveJoinLink(uri: string): void {
    this.pendingJoinLink = uri;
    void this.resumeJoinLink();
  }

  private async resumeJoinLink(): Promise<void> {
    if (
      this.pendingJoinLink === null ||
      this.signingIn() ||
      this.sessionBootstrapPending() ||
      this.focusLockActive() ||
      this.focusUnlockRequest !== null ||
      this.authenticatedAccountUsername() === null ||
      this.deepLinkTransition !== null
    ) {
      return;
    }
    const uri = this.pendingJoinLink;
    this.deepLinkTransition = (async () => {
      if (uri.startsWith('pulchra://notification/')) {
        this.pendingJoinLink = null;
        await this.messageNotifications.activateNotification(uri.slice('pulchra://notification/'.length));
        return;
      }
      const link=new URL(uri);
      const path=link.pathname+link.search+link.hash;
      const source = this.router.url;
      const state = /^\/(?:a\/c\/[^/?#]+|message-boards)(?:[?#]|$)/u.test(source)
        ? {inviteReturn: {url: source, communityId: this.prototype.activeCommunity()?.community_id ?? null}}
        : /^\/join\//u.test(source) ? this.location.getState() as Record<string, unknown> : undefined;
      const opened = await this.router.navigateByUrl(path, {state});
      if ((opened || this.router.url === path) && this.pendingJoinLink === uri) this.pendingJoinLink = null;
    })();
    try {
      await this.deepLinkTransition;
    } finally {
      this.deepLinkTransition = null;
    }
  }
}
