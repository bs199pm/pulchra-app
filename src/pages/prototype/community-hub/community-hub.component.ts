import {ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, TemplateRef, viewChild} from '@angular/core';
import {HeaderContent} from '@shared/layout/header/header-content.service';
import {CommunityDownloads} from '@core/services/community-downloads';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import {HlmAlertDialogImports} from '@spartan-ng/helm/alert-dialog';
import {HlmBadgeImports} from '@spartan-ng/helm/badge';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import type {
  PendingCommunitySummary,
  CommunitySummary,
  PublicCommunityListing,
} from '@core/interfaces/prototype-api';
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
    HlmAlertDialogImports,
    HlmBadgeImports,
    HlmButtonImports,
    HlmInputGroupImports,
    HlmInputImports,
    HlmSpinnerImports,
  ],
  providers: [provideIcons({lucidePlus, lucideLogOut, lucideRefreshCw, lucideGlobe, lucideLock, lucideX, lucideSearch, lucideUsers, lucideCompass})],
  templateUrl: './community-hub.component.html',
  styleUrl: './community-hub.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityHub {
  private readonly header = inject(HeaderContent);
  private readonly searchTemplate = viewChild.required<TemplateRef<unknown>>('discoverySearch');

  constructor() {
    effect(onCleanup => {
      const template = this.searchTemplate();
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
  readonly publicListings = input<readonly PublicCommunityListing[]>([]);
  readonly searching = input(false);
  readonly searchError = input<string | null>(null);
  readonly searchPublicCommunities = output<string>();
  readonly joinPublicCommunity = output<string>();
  readonly communities = input.required<readonly CommunitySummary[]>();
  readonly busy = input(false);
  readonly pendingCommunities = input<readonly PendingCommunitySummary[]>([]);

  readonly openCommunity = output<string>();
  readonly createCommunity = output<void>();
  readonly connectPrivateCommunity = output<string>();
  readonly leaveCommunity = output<string>();
  readonly cancelJoinRequest = output<string>();

  protected readonly discoveryQuery = signal('');
  private readonly submittedInvite = signal(false);
  protected readonly openingInvite = computed(() => this.submittedInvite() && this.busy());
  protected readonly submittedPublicQuery = signal<string | null>(null);
  private readonly actionDialogs = viewChild.required(CommunityActionDialogs);
  protected readonly discoveryQueryEmpty = computed(() => this.discoveryQuery().trim().length === 0);
  protected readonly syncingCommunities = computed(() => this.communities().filter(community => community.admission_state === 'syncing'));
  protected readonly unavailableCommunities = computed(() => this.communities().filter(community => community.admission_state === 'unavailable'));
  protected readonly joinedCommunities = computed(() => this.communities().filter(community => community.admission_state === 'active'));
  protected readonly reconciledPendingCommunities = computed(() => this.communities().filter(community => community.admission_state === 'pending'));
  protected readonly communityCount = computed(() => this.communities().length + this.pendingCommunities().length);

  protected updateDiscoveryQuery(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    this.discoveryQuery.set(target.value);
    this.submittedPublicQuery.set(null);
  }

  protected submitDiscovery(): void {
    const query = this.discoveryQuery().trim();
    if (this.busy() || this.searching()) return;
    this.submittedInvite.set(this.isInviteLink(query));
    if (this.isInviteLink(query)) {
      this.connectPrivateCommunity.emit(query);
      return;
    }
    if (query.length > 128) return;
    this.submittedPublicQuery.set(query);
    this.searchPublicCommunities.emit(query);
  }

  protected requestLeave(community: CommunitySummary): void {
    this.actionDialogs().requestLeave(community);
  }

  private isInviteLink(value: string): boolean {
    return value.trim().startsWith('https://pulchra.mors/join/');
  }
}
