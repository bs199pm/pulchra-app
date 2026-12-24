import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, TemplateRef, untracked, viewChild} from '@angular/core';
import {Router, RouterLink} from '@angular/router';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideCalendarArrowDown, lucideCalendarArrowUp, lucideTrendingUp, lucideGlobe, lucideUsers} from '@ng-icons/lucide';
import {HeaderContent} from '@shared/layout/header/header-content.service';
import {DiscoverySearch} from '@shared/components/discovery-search/discovery-search';
import {firstValueFrom} from 'rxjs';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDropdownMenuImports} from '@spartan-ng/helm/dropdown-menu';
import {ApiService} from '@core/services/api.service';
import {PostService, type FeedRanking, type ProfilePost} from '@core/services/posts/post.service';
import {FeedPreferences} from './feed-preferences';
import {StoryPreviewComponent} from './story-preview.component';
import {UserService} from '@core/services/user.service';
import {reportError} from '@core/services/report-error';
import {PostFeed} from '@shared/components/post-feed/post-feed';
import {ReportDialogService} from '@shared/components/report-dialog/report-dialog.service';
import {ForwardMessageDialogComponent} from '@shared/components/forward-message-dialog/forward-message-dialog';
import {MobileForwardMessageDrawerComponent} from '@shared/components/mobile-forward-message-drawer/mobile-forward-message-drawer';
import {OverlayService} from '@shared/overlay/overlay.service';

@Component({
  selector: 'app-my-feed',
  imports: [NgIcon, DiscoverySearch, StoryPreviewComponent, PostFeed, HlmButtonImports, HlmDropdownMenuImports, RouterLink, MobileForwardMessageDrawerComponent],
  providers: [provideIcons({lucideCalendarArrowDown, lucideCalendarArrowUp, lucideTrendingUp, lucideGlobe, lucideUsers})],
  templateUrl: './my-feed.component.html',
  styles: `
    :host { display:block; height:100%; min-height:0; }
    .feed-tools {
      position:absolute; grid-area:2 / 1; inset:.4375rem 0 auto; z-index:5;
      display:grid; grid-template-columns:repeat(2, minmax(0, 1fr));
      place-items:center; pointer-events:none;
    }
    .feed-tools button {
      display:inline-flex; align-items:center; gap:.375rem;
      min-height:2rem; max-width:max(69%, calc(100% - 8rem)); padding:.125rem .375rem;
      background:transparent; color:color-mix(in srgb, var(--pm-color-018fa96a44) 85%, transparent);
      transition:color 150ms ease;
      font-size:.8125rem; font-weight:600; line-height:1.125; pointer-events:auto;
      text-shadow:0 1px 3px var(--pm-color-40d8cf5ce9);
    }
    .feed-tools button:is(:hover, :focus-visible) { color:var(--pm-color-018fa96a44); }
    .feed-tools ng-icon { flex:none; color:inherit; filter:drop-shadow(0 1px 2px var(--pm-color-40d8cf5ce9)); }
    .feed-panel { position:relative; width:min(100%, var(--profile-panel-max-width)); height:100%;
      margin-inline:auto; font-size:.875rem; display:grid; grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); }
    .feed-status { display:grid; justify-items:center; align-content:center; gap:.75rem; height:100%; }
    .feed-status.more { position:absolute; inset:auto 0 1rem; height:auto; z-index:3; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MyFeedComponent {
  private readonly header = inject(HeaderContent);
  private readonly router = inject(Router);
  private readonly search = viewChild.required<TemplateRef<unknown>>('feedSearch');
  private readonly service = inject(PostService);
  private readonly api = inject(ApiService);
  private readonly destroy = inject(DestroyRef);
  private readonly overlays = inject(OverlayService);
  private readonly drawer = viewChild.required(MobileForwardMessageDrawerComponent);
  protected readonly reports = inject(ReportDialogService);
  protected readonly users = inject(UserService);
  private readonly preferences = inject(FeedPreferences);
  private readonly account = computed(() => this.users.myUser()?.userID);
  protected readonly sources = [
    {id:'global', label:'Global', icon:'lucideGlobe'},
    {id:'following', label:'Following', icon:'lucideUsers'},
  ] as const;
  protected readonly source = signal<(typeof this.sources)[number]>(this.sources[0]);
  protected readonly orders = [
    {id:'', label:'Newest', icon:'lucideCalendarArrowDown'},
    {id:'-oldest', label:'Oldest', icon:'lucideCalendarArrowUp'},
    {id:'-most-reactions', label:'Most Reactions', icon:'lucideTrendingUp'},
  ] as const;
  protected readonly order = signal<(typeof this.orders)[number]>(this.orders[0]);
  private readonly ranking = computed<FeedRanking>(() => `${this.source().id}${this.order().id}` as const);
  protected readonly posts = signal<readonly ProfilePost[]>([]);
  protected readonly cursor = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly failed = signal(false);
  private generation = 0;

  constructor() {
    effect(onCleanup => {
      const template = this.search();
      this.header.search.set(template);
      onCleanup(() => {
        if (this.header.search() === template) this.header.search.set(null);
      });
    });
    effect(() => {
      this.api.sessionToken();
      const account = this.account();
      untracked(() => void this.restore(account));
    });
  }

  private reset(): number {
    this.posts.set([]);
    this.cursor.set(null);
    this.failed.set(false);
    this.loading.set(false);
    return ++this.generation;
  }

  private async restore(account?: string): Promise<void> {
    const generation = this.reset();
    this.source.set(this.sources[0]);
    this.order.set(this.orders[0]);
    if (account) {
      this.loading.set(true);
      const saved = await this.preferences.read(account).catch(() => undefined);
      if (this.destroy.destroyed || generation !== this.generation || account !== this.account()) return;
      for (const source of this.sources) {
        const order = this.orders.find(item => source.id + item.id === saved);
        if (order) {
          this.source.set(source);
          this.order.set(order);
        }
      }
      this.loading.set(false);
    }
    void this.load();
  }

  protected cycleSource(): void {
    this.source.update(source => this.sources[(this.sources.indexOf(source) + 1) % this.sources.length]);
    this.reloadSelection();
  }

  protected cycleOrder(): void {
    this.order.update(order => this.orders[(this.orders.indexOf(order) + 1) % this.orders.length]);
    this.reloadSelection();
  }

  private reloadSelection(): void {
    this.reset();
    const account = this.account();
    if (account) void this.preferences.save(account, this.ranking()).catch(error => reportError(error, 'save feed preferences'));
    void this.load();
  }

  protected openPublicSearch(query: string): void {
    void this.router.navigate(['/community-hub'], {queryParams: {q: query}});
  }

  protected async load(): Promise<void> {
    if (this.loading()) return;
    const session = this.api.sessionToken();
    const generation = this.generation;
    const current = () => !this.destroy.destroyed && this.generation === generation && this.api.sessionToken() === session;
    this.loading.set(true);
    this.failed.set(false);
    try {
      const initial = !this.posts().length;
      const page = await this.service.listFeed({scope:this.ranking(), cursor:this.cursor()}, initial ? post => {
        if (!current()) return;
        this.posts.set([post]);
        void this.users.loadUserSummaries([post.userID])
          .catch(error => { if (current()) reportError(error, 'feed author'); });
      } : undefined);
      if (!current()) return;
      this.cursor.set(page.cursor);
      // A reaction total can change between pages and move a post past the cursor.
      this.posts.update(posts => {
        const seen = new Set(posts.map(post => post.postID));
        return [...posts, ...page.items.filter(post => !seen.has(post.postID))];
      });
      void this.users.loadUserSummaries(page.items.map(post => post.userID))
        .catch(error => { if (current()) reportError(error, 'feed authors'); });
    } catch (error) {
      if (!current()) return;
      this.failed.set(true);
      reportError(error, 'load feed');
    } finally {
      if (current()) this.loading.set(false);
    }
  }

  protected async share(post: ProfilePost): Promise<void> {
    if (!post.sharingEnabled) return;
    const content = {kind:'post' as const, post};
    if (matchMedia('(max-width: 639px)').matches) {
      this.drawer().open(content);
      return;
    }
    const ref = this.overlays.openDialog(ForwardMessageDialogComponent, {
      panelClass:'forward-message-overlay', width:'min(720px, calc(100vw - 32px))',
      maxHeight:'calc(100vh - 32px)', ariaLabel:'Share post', data:{content},
    });
    if (await firstValueFrom(ref.afterClosed)) this.shared(post.postID);
  }

  protected shared(id: string): void {
    this.posts.update(posts => posts.map(post => post.postID === id ? {...post, shareCount:post.shareCount + 1} : post));
  }
}
