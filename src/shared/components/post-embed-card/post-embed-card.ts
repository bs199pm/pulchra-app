import {UserService} from '@core/services/user.service';
import {postContentWarning} from '@core/services/posts/post.service';
import {reportError} from '@core/services/report-error';
import {
  Component,
  DestroyRef,
  HostListener,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {merge} from 'rxjs';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronLeft, lucideChevronRight, lucideEye, lucideImages } from '@ng-icons/lucide';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCarousel, HlmCarouselImports } from '@spartan-ng/helm/carousel';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';

import { PostService, type ProfilePost } from '@core/services/posts/post.service';
import {ApiError, ApiService} from '@core/services/api.service';
import {ChannelService} from '@core/services/channel.service';
import {RealtimeService} from '@core/services/realtime.service';
import { PostViewTrackerDirective } from '@core/directives/post-view-tracker.directive';
import { MediaDisplayComponent } from '../media-display/media-display';
import { UserDisplayComponent } from '../user-display/user-display';

@Component({
  selector: 'post-embed-card',
  templateUrl: './post-embed-card.html',
  styleUrl: './post-embed-card.css',
  imports: [
    HlmButtonImports,
    HlmCarouselImports,
    HlmSkeletonImports,
    MediaDisplayComponent,
    NgIcon,
    PostViewTrackerDirective,
    UserDisplayComponent,
  ],
  providers: [provideIcons({ lucideChevronLeft, lucideChevronRight, lucideEye, lucideImages })],
})
export class PostEmbedCardComponent {
  readonly postContentWarning = postContentWarning;
  readonly postID = input.required<string>();
  readonly ownerID = input<string>();

  private readonly posts = inject(PostService);
  private readonly api = inject(ApiService);
  private readonly channels = inject(ChannelService);
  private readonly realtime = inject(RealtimeService);
  private readonly router = inject(Router);
  private readonly users = inject(UserService);
  private readonly mediaCarousel = viewChild(HlmCarousel);
  private loadSequence = 0;
  private viewRequestPending = false;
  private reloadRequested = false;
  private readonly watchedOwnerChannel = signal<string | undefined>(undefined);

  readonly post = signal<ProfilePost | null>(null);
  readonly loading = signal(true);
  readonly unavailable = signal(false);
  readonly mediaIDs = computed(() => this.post()?.media.map((media) => media.mediaID) ?? []);
  readonly currentMediaNumber = computed(() =>
    (this.mediaCarousel()?.currentSlide() ?? 0) + 1
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => { ++this.loadSequence; });
    effect((onCleanup) => {
      const postID = this.postID();
      this.ownerID();
      this.api.sessionToken();
      void this.load(postID, ++this.loadSequence);
      onCleanup(() => { ++this.loadSequence; this.reloadRequested = false; });
    });
    effect((onCleanup) => {
      const owner = this.ownerID();
      const session = this.api.sessionToken();
      let disposed = false;
      let release: (() => void) | undefined;
      this.watchedOwnerChannel.set(undefined);
      if (owner) void this.channels.loadChannelsFromApi({kind: 'profile_chat', profileUserID: owner}).then(channels => {
        if (disposed || session !== this.api.sessionToken()) return;
        const channel = channels.find(channel => channel.kind === 'profile_chat' && channel.profileUserID === owner);
        if (channel) {
          release = this.realtime.retainProfileChannel(channel.channelID);
          this.watchedOwnerChannel.set(channel.channelID);
        }
      }).catch((caughtError) => {reportError(caughtError,'post-embed-card.ts:82');return undefined;});
      onCleanup(() => { disposed = true; release?.(); });
    });
    merge(...['profile.account.changed', 'profile.posts.changed', 'user.blocked', 'user.unblocked', 'user.followed', 'user.unfollowed']
      .map(type => this.realtime.onEvent(type))).pipe(takeUntilDestroyed()).subscribe(event => {
        const payload = event.payload as {userID?: unknown} | null;
        if ((event.channelID && event.channelID === this.watchedOwnerChannel()) || (this.ownerID() && payload?.userID === this.ownerID())) this.revalidate();
      });
  }

  openPost(event?: Event): void {
    if (event && this.isInteractiveTarget(event.target)) {
      return;
    }
    const post = this.post();
    if (!post) {
      return;
    }
    void this.users.getUserProfile(post.userID).then(user => this.router.navigate(['/a/u', user.username], {
      queryParams: { tab: 'posts', postID: post.postID },
    })).catch(error => reportError(error, 'post-profile'));
  }

  onKeydown(event: KeyboardEvent): void {
    if ((event.key !== 'Enter' && event.key !== ' ') || this.isInteractiveTarget(event.target)) {
      return;
    }
    event.preventDefault();
    this.openPost();
  }

  @HostListener('window:focus')
  revalidate(): void {
    if (this.loading()) { this.reloadRequested = true; return; }
    void this.load(this.postID(), ++this.loadSequence);
  }

  @HostListener('document:visibilitychange')
  revalidateWhenVisible(): void {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      this.revalidate();
    }
  }

  async recordView(): Promise<void> {
    const post = this.post();
    if (!post || postContentWarning(post) || this.viewRequestPending) return;

    this.viewRequestPending = true;
    try {
      const viewCount = await this.posts.recordView(post.postID,post);
      if (this.post()?.postID === post.postID) {
        this.post.update((current) => current
          ? {
              ...current,
              viewCount: viewCount === null
                ? null
                : current.viewCount === null
                  ? null
                  : Math.max(current.viewCount, viewCount),
            }
          : null);
      }
    } catch (caughtError) {reportError(caughtError,'post-embed-card.ts:152');
      // View recording is intentionally silent and must never disrupt a message.
    } finally {
      this.viewRequestPending = false;
    }
  }

  private async load(postID: string, sequence: number): Promise<void> {
    this.loading.set(true);
    this.unavailable.set(false);
    this.post.set(null);
    try {
      const post = await this.posts.getEmbed(postID, this.ownerID());
      if (sequence === this.loadSequence) {
        this.post.set(post);
      }
    } catch (error) {reportError(error,'post-embed-card.ts:168');
      if (sequence === this.loadSequence) {
        this.unavailable.set(true);
        const channel = this.watchedOwnerChannel();
        if (channel && (!(error instanceof ApiError) || ![403, 404].includes(error.status))) this.realtime.reconcileProfileOnNextRenewal(channel);
      }
    } finally {
      if (sequence === this.loadSequence) {
        this.loading.set(false);
        if (this.reloadRequested) { this.reloadRequested = false; this.revalidate(); }
      }
    }
  }

  private isInteractiveTarget(target: EventTarget | null): boolean {
    return target instanceof Element
      && !!target.closest('button, a, user-display, video, [role="button"]');
  }
}
