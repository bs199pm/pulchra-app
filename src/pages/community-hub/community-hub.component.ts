import {ChangeDetectionStrategy, Component, computed, effect, inject, OnInit, signal, TemplateRef, viewChild} from '@angular/core';
import {HeaderContent} from '@shared/layout/header/header-content.service';
import {CommunityDownloads} from '@core/services/community-downloads';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import {HlmBadgeImports} from '@spartan-ng/helm/badge';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {Router} from '@angular/router';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {AppNotificationService} from '@core/services/app-notification.service';
import type {CommunitySummary} from '@core/interfaces/prototype-api';
import {CommunityActionDialogs} from '@shared/components/community-action-dialogs/community-action-dialogs.component';
import {CommunityCard} from '@shared/components/community-card/community-card.component';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucidePlus, lucideLogOut, lucideRefreshCw, lucideGlobe, lucideLock, lucideX, lucideSearch, lucideUsers, lucideCompass} from '@ng-icons/lucide';

@Component({
  selector: 'app-community-hub',
  imports: [
    NotificationSeenDirective,
    CommunityCard,
    CommunityActionDialogs,
    NgIcon,
    HlmBadgeImports,
    HlmButtonImports,
    HlmInputGroupImports,
    HlmSpinnerImports,
  ],
  providers: [provideIcons({lucidePlus, lucideLogOut, lucideRefreshCw, lucideGlobe, lucideLock, lucideX, lucideSearch, lucideUsers, lucideCompass})],
  templateUrl: './community-hub.component.html',
  styleUrl: './community-hub.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityHub implements OnInit {
  private readonly appNotifications = inject(AppNotificationService);
  protected readonly prototype = inject(PrototypeCoordinator);
  private readonly ui = inject(UiCoordinator);
  private readonly router = inject(Router);
  private lastHubError: string | null = null;
  private readonly hubErrorToast = effect(() => {
    const error = this.prototype.communityActionError() ?? this.prototype.error();
    if (error === null) {
      this.lastHubError = null;
      return;
    }
    if (this.prototype.profile() && error !== this.lastHubError) {
      this.lastHubError = error;
      this.appNotifications.sendAppNotification({level: 'error', message: error, important: true});
    }
  });

  ngOnInit(): void {
    void Promise.all([this.prototype.initialize(), this.ui.initialize()]).then(() => {
      if (this.ui.unlocked()) this.prototype.startAutomaticConnection();
    });
  }

  protected async createCommunity(): Promise<void> {
    if (!this.prototype.busy()) await this.router.navigateByUrl('/create-community');
  }

  protected async beginPublicCommunityFromSearch(listingId: string): Promise<void> {
    await this.prototype.previewPublicCommunity(listingId);
    if (['invite_preview', 'waiting_for_approval'].includes(this.prototype.automatic()?.phase ?? '')) await this.router.navigateByUrl('/community-invite');
  }

  protected async beginPrivateCommunityFromSearch(inviteUri: string): Promise<void> {
    const link = new URL(inviteUri);
    await this.router.navigateByUrl(link.pathname + link.hash);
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

  private readonly header = inject(HeaderContent);
  private readonly searchTemplate = viewChild<TemplateRef<unknown>>('discoverySearch');

  constructor() {
    effect(onCleanup => {
      const template = this.searchTemplate();
      if (!template) return;
      this.header.search.set(template);
      onCleanup(() => {
        if (this.header.search() === template) this.header.search.set(null);
      });
    });
  }

  private readonly downloads = inject(CommunityDownloads);
  protected readonly syncPercent = computed(() => {
    const values = new Map<string, number>();
    if (this.downloads.unavailable()) return values;
    for (const row of this.downloads.progress()) {
      const progress = row.records;
      if (progress.total !== null && progress.total > 0) {
        values.set(row.community_id, Math.floor(100 * progress.completed / progress.total));
      }
    }
    return values;
  });
  protected readonly discoveryQuery = signal('');
  private readonly submittedInvite = signal(false);
  protected readonly openingInvite = computed(() => this.submittedInvite() && this.prototype.busy());
  protected readonly submittedPublicQuery = signal<string | null>(null);
  private readonly actionDialogs = viewChild.required(CommunityActionDialogs);
  protected readonly syncingCommunities = computed(() => this.prototype.communities().filter(community => community.admission_state === 'syncing'));
  protected readonly unavailableCommunities = computed(() => this.prototype.communities().filter(community => community.admission_state === 'unavailable'));
  protected readonly joinedCommunities = computed(() => this.prototype.communities().filter(community => community.admission_state === 'active'));
  protected readonly reconciledPendingCommunities = computed(() => this.prototype.communities().filter(community => community.admission_state === 'pending'));
  protected readonly communityCount = computed(() => this.prototype.communities().length + this.prototype.pendingCommunities().length);

  protected updateDiscoveryQuery(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    this.discoveryQuery.set(target.value);
    this.submittedPublicQuery.set(null);
  }

  protected submitDiscovery(): void {
    const query = this.discoveryQuery().trim();
    if (this.prototype.busy() || this.prototype.publicSearchBusy()) return;
    this.submittedInvite.set(this.isInviteLink(query));
    if (this.isInviteLink(query)) {
      void this.beginPrivateCommunityFromSearch(query);
      return;
    }
    if (query.length > 128) return;
    this.submittedPublicQuery.set(query);
    void this.prototype.searchPublicCommunities(query);
  }

  protected requestLeave(community: CommunitySummary): void {
    this.actionDialogs().requestLeave(community);
  }

  private isInviteLink(value: string): boolean {
    return value.trim().startsWith('https://pulchra.mors/join/');
  }
}
