import { ChangeDetectionStrategy, Component, computed, effect, inject, OnInit, signal } from '@angular/core';
import { FormField, form, maxLength, required, submit } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';
import {AppNotificationService} from '@core/services/app-notification.service';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {
  DirectConnectionDiagnostics,
} from '@core/interfaces/prototype-api';
import { UiCoordinator } from '@core/services/orchestration/ui-coordinator';
import { CommunityHub } from './community-hub/community-hub.component';

@Component({
  selector: 'app-prototype',
  imports: [
    FormField,
    CommunityHub,
    RouterLink,
    HlmAlertImports,
    HlmAlertDialogImports,
    HlmBadgeImports,
    HlmButtonImports,
    HlmCardImports,
    HlmProgressImports,
    HlmSpinnerImports,
    HlmTextareaImports,
  ],
  templateUrl: './prototype.component.html',
  styleUrl: './prototype.component.scss',
  host: {
    '[class.community-hub-page]': 'communityHubVisible()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Prototype implements OnInit {
  private readonly appNotifications = inject(AppNotificationService);
  protected readonly prototype = inject(PrototypeCoordinator);
  protected readonly ui = inject(UiCoordinator);
  private readonly router = inject(Router);
  private readonly openedAsCommunityHub =
    inject(ActivatedRoute).snapshot.routeConfig?.path === 'community-hub';
  private lastHubError: string | null = null;
  protected readonly model = this.prototype.setupModel;
  protected readonly setupView = this.prototype.requestedSetupView;
  protected readonly cancelConfirmation = signal(false);
  protected readonly communityChoiceAvailable = computed(() => {
    const bootstrap = this.prototype.bootstrap();
    const automaticPhase = this.prototype.automatic()?.phase;
    return (
      bootstrap === null ||
      bootstrap.next_action === 'choose_create_or_import_offer' ||
      automaticPhase === 'invite_preview' ||
      automaticPhase === 'waiting_for_approval'
    );
  });
  protected readonly communityHubVisible = computed(
    () =>
      this.setupView() === 'home' &&
      (this.openedAsCommunityHub || this.communityChoiceAvailable()),
  );
  private readonly hubErrorToast = effect(() => {
    const error = this.prototype.communityActionError() ?? this.prototype.error();
    if (error === null) {
      this.lastHubError = null;
      return;
    }
    if (this.communityHubVisible() && this.prototype.profile() && error !== this.lastHubError) {
      this.lastHubError = error;
      this.appNotifications.sendAppNotification({level: 'error', message: error, important: true});
    }
  });
  protected readonly communityName = computed(() => {
    const saved = this.prototype.profile()?.community_name;
    const entered = this.model().displayName.trim();
    return saved ?? (entered || 'New community');
  });
  protected readonly prototypeForm = form(this.model, (path) => {
    required(path.inviteUri);
    maxLength(path.inviteUri, 12 * 1024);
  });
  protected readonly setupStep = computed(() => {
    switch (this.prototype.bootstrap()?.phase) {
      case 'not_started':
        return 1;
      case 'final_approval_ready':
        return 3;
      case 'complete':
        return 3;
      default:
        return 2;
    }
  });
  ngOnInit(): void {
    void Promise.all([this.prototype.initialize(), this.ui.initialize()]).then(() => {
      if (this.ui.unlocked()) this.prototype.startAutomaticConnection();
    });
  }

  protected async showSetupView(view: 'home' | 'join'): Promise<void> {
    if (this.prototype.busy()) return;
    this.cancelConfirmation.set(false);
    this.prototype.setRequestedSetupView(view);
  }

  protected async createCommunity(): Promise<void> {
    if (!this.prototype.busy()) await this.router.navigateByUrl('/create-community');
  }

  protected async beginPublicCommunityFromSearch(listingId: string): Promise<void> {
    await this.prototype.previewPublicCommunity(listingId);
    if (['invite_preview', 'waiting_for_approval'].includes(this.prototype.automatic()?.phase ?? '')) await this.router.navigateByUrl('/community-invite');
  }

  protected async beginPrivateCommunityFromSearch(inviteUri: string): Promise<void> {
    this.model.update((value) => ({...value, inviteUri}));
    const link=new URL(inviteUri);
    await this.router.navigateByUrl(link.pathname+link.hash);
  }

  protected async openCommunity(communityId: string): Promise<void> {
    if (this.prototype.communities().find(community => community.community_id === communityId)?.admission_state !== 'active') return;
    const alreadyOpen =
      this.ui.unlocked() && this.prototype.profile()?.state === 'ready' &&
      this.prototype.activeCommunity()?.community_id === communityId;
    if (!alreadyOpen && !(await this.prototype.selectCommunity(communityId))) return;
    if (!this.ui.unlocked() || this.prototype.profile()?.state !== 'ready' ||
        this.prototype.activeCommunity()?.community_id !== communityId) return;
    this.prototype.startAutomaticConnection();
    await this.router.navigate(['/a/c', communityId]);
  }

  protected async leaveCommunity(communityId: string): Promise<void> {
    if (await this.prototype.leaveCommunity(communityId)) {
      this.prototype.setRequestedSetupView('home');
    }
  }

  protected requestCancelSetup(): void {
    this.cancelConfirmation.set(true);
  }

  protected keepSetup(): void {
    this.cancelConfirmation.set(false);
  }

  protected cancelSetup(): void {
    this.cancelConfirmation.set(false);
    this.prototype.setRequestedSetupView('home');
    this.model.update((value) => ({ ...value, inviteUri: '' }));
    void this.prototype.cancelSetup();
  }

  protected joinAutomaticInvite(): void {
    submit(this.prototypeForm.inviteUri, async () => {
      await this.prototype.joinAutomaticInvite(this.model().inviteUri);
    });
  }

  protected cancelAutomaticJoin(): void {
    void this.prototype.cancelAutomaticJoin();
  }

  protected pollAutomaticSetup(): void {
    void this.prototype.pollAutomaticSetup();
  }

  protected async importInvitation(): Promise<void> {
    const uri = await this.prototype.importInvitation();
    if (uri !== null) {const link=new URL(uri);await this.router.navigateByUrl(link.pathname+link.hash);}
  }

  protected refreshNativeStatus(): void {
    void this.prototype.refresh();
  }

  protected connectSimply(): void {
    this.prototype.retryAutomaticConnection();
  }

  protected requestSync(): void {
    void this.prototype.requestSync();
  }

  protected formatTransport(value: string | null): string {
    switch (value) {
      case 'quic_v1':
        return 'QUIC v1';
      case 'tcp_noise_yamux':
        return 'Direct Internet connection';
      case 'circuit_relay_v2':
        return 'Internet relay';
      default:
        return 'None';
    }
  }

  protected formatRelayExpiry(value: number | null): string {
    return value === null ? 'Not configured' : new Date(value).toISOString();
  }

  protected formatHopCount(transport: string | null): string {
    if (transport === 'circuit_relay_v2') return 'Through one relay';
    return transport === null ? 'Not connected' : 'Direct';
  }

  protected formatAttemptTime(value: number | null): string {
    return value === null ? 'Not started' : new Date(value).toLocaleTimeString();
  }

  protected formatConnectionResult(diagnostics: DirectConnectionDiagnostics): string {
    if (diagnostics.last_attempt_started_unix_ms !== null && diagnostics.last_attempt_finished_unix_ms === null) {
      return 'Trying now';
    }
    switch (diagnostics.last_failure) {
      case 'listener_unavailable': return 'This computer could not listen';
      case 'discovery_unavailable': return 'Nearby search was blocked';
      case 'other_computer_not_found': return 'Other computer did not answer';
      case 'connection_failed': return 'Secure connection failed';
      case 'verification_failed': return 'Profiles did not match';
      default: return diagnostics.stage === 'connected' ? 'Connected' : 'Waiting to try';
    }
  }

  protected formatConnectionPhase(value: string | null): string {
    switch (value) {
      case 'locked': return 'Locked';
      case 'offline': return 'Not connected';
      case 'connecting': return 'Connecting';
      case 'authenticated': return 'Connected';
      case 'syncing': return 'Updating';
      case 'converged': return 'Up to date';
      case 'failed': return 'Needs attention';
      default: return 'Checking';
    }
  }

  protected formatRelayPhase(value: string): string {
    switch (value) {
      case 'not_configured': return 'Not set up';
      case 'authorization_required': return 'Needs approval';
      case 'authorizing': return 'Signing in';
      case 'adjacent_authenticated':
      case 'reserving': return 'Getting ready';
      case 'circuit_ready': return 'Ready';
      case 'expired': return 'Expired';
      case 'unavailable': return 'Unavailable';
      default: return 'Needs attention';
    }
  }
}
