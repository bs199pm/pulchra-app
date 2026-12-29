import {ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, output, resource, signal} from '@angular/core';
import {Router} from '@angular/router';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideChevronRight, lucideSearch} from '@ng-icons/lucide';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';
import {CommunityNavigation} from '@core/services/community-navigation';
import {sharedLinkKind} from '@core/services/deep-link-inbox';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UserService} from '@core/services/user.service';
import {CommunityAvatar} from '@shared/components/community-avatar/community-avatar.component';
import {UserDisplayComponent} from '@shared/components/user-display/user-display';

@Component({
  selector: 'app-discovery-search',
  imports: [NgIcon, HlmInputGroupImports, HlmSpinnerImports, CommunityAvatar, UserDisplayComponent],
  providers: [provideIcons({lucideChevronRight, lucideSearch})],
  templateUrl: './discovery-search.html',
  styleUrl: './discovery-search.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiscoverySearch {
  readonly initialQuery = input('');
  readonly queryEdited = output<void>();
  readonly publicSearch = output<string>();
  protected readonly prototype = inject(PrototypeCoordinator);
  protected readonly navigation = inject(CommunityNavigation);
  private readonly router = inject(Router);
  protected readonly openingLink = signal(false);
  protected readonly joinedCommunities = computed(() => this.prototype.communities().filter(community => community.admission_state === 'active'));
  protected readonly discoveryQuery = linkedSignal(this.initialQuery);
  protected readonly showSuggestions = signal(false);
  protected readonly query = computed(() => this.discoveryQuery().trim());
  protected readonly linkKind = computed(() => sharedLinkKind(this.query()));
  protected readonly nameQuery = computed(() => {
    const value = this.query();
    return this.showSuggestions() && value.length <= 128 && !value.includes('://') ? value : '';
  });
  private readonly settledQuery = signal('');
  private readonly debounceSearch = effect(onCleanup => {
    const query = this.nameQuery();
    this.settledQuery.set('');
    if (query) {
      const timer = setTimeout(() => this.settledQuery.set(query), 250);
      onCleanup(() => clearTimeout(timer));
    }
  });
  private readonly lookupQuery = computed(() => {
    const query = this.settledQuery();
    return query && query === this.nameQuery() ? query : undefined;
  });
  private readonly users = inject(UserService);
  private readonly client = inject(PROTOTYPE_CLIENT);
  protected readonly people = resource({
    params: this.lookupQuery,
    loader: async ({params}) => (await this.users.searchUserProfiles(params, {limit: 2})).items,
  });
  protected readonly listings = resource({
    params: this.lookupQuery,
    loader: async ({params}) => {
      if (!this.client.searchPublicCommunities) throw new Error('Community discovery is unavailable.');
      return (await this.client.searchPublicCommunities(params)).listings;
    },
  });
  protected readonly matchingMemberships = computed(() => {
    const query = this.nameQuery().toLowerCase();
    return query ? this.joinedCommunities().filter(row => row.community_name.toLowerCase().includes(query)) : [];
  });
  protected readonly publicMatches = computed(() => {
    const joined = new Set(this.joinedCommunities().map(row => row.community_id));
    return this.listings.hasValue() ? this.listings.value().filter(row => !joined.has(row.listing_id)) : [];
  });
  protected readonly searching = computed(() => !!this.nameQuery() &&
    (!this.lookupQuery() || this.people.isLoading() || this.listings.isLoading()));

  protected updateDiscoveryQuery(event: Event): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    this.discoveryQuery.set(target.value);
    this.showSuggestions.set(true);
    this.queryEdited.emit();
  }

  protected async submitDiscovery(): Promise<void> {
    const query = this.query();
    if (this.openingLink() || this.prototype.busy() || this.prototype.publicSearchBusy()) return;
    if (this.linkKind()) {
      this.showSuggestions.set(false);
      this.openingLink.set(true);
      try {
        const link = new URL(query);
        if (await this.router.navigateByUrl(link.pathname + link.search + link.hash)) this.discoveryQuery.set('');
      } finally {
        this.openingLink.set(false);
      }
      return;
    }
    if (query.includes('://') || query.length > 128) {
      this.showSuggestions.set(true);
      return;
    }
    this.showSuggestions.set(false);
    this.publicSearch.emit(query);
  }

  protected openProfile(username: string): void {
    this.showSuggestions.set(false);
    void this.router.navigate(['/a/u', username]);
  }

  protected navigateSuggestions(event: KeyboardEvent, form: HTMLFormElement, input: HTMLInputElement): void {
    if (event.key === 'Escape' && this.showSuggestions()) {
      input.focus();
      this.showSuggestions.set(false);
      event.preventDefault();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = Array.from(form.querySelectorAll<HTMLElement>(
      '.discovery-suggestions > button, .discovery-suggestions summary, .discovery-suggestions details[open] button'
    ));
    if (!rows.length) return;
    event.preventDefault();
    if (event.target === input && event.key === 'ArrowDown') {
      (rows.find(row => row.tagName === 'BUTTON') ?? rows[0]).focus();
      return;
    }
    const index = rows.findIndex(row => row === event.target);
    const next = event.key === 'ArrowDown' ? (index + 1) % rows.length : (index <= 0 ? rows.length - 1 : index - 1);
    rows[next].focus();
  }
}
