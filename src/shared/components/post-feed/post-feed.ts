import {postContentWarning} from '@core/services/posts/post.service';
import {SpoilerCoverComponent} from '../spoiler-cover/spoiler-cover.component';
import {MarkdownRendererComponent} from '../markdown-renderer/markdown-renderer';
import {reportError} from '@core/services/report-error';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import { DatePipe } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { interval, map } from 'rxjs';
import {
  afterNextRender,
  afterRenderEffect,
  Component,
  computed,
  contentChildren,
  Directive,
  type TemplateRef,
  DestroyRef,
  ElementRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideEye,
  lucideMenu,
  lucideShare2,
  lucideVolume2,
  lucideVolumeX,
  lucideX,
} from '@ng-icons/lucide';
import {AppNotificationService} from '@core/services/app-notification.service';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCarousel, HlmCarouselImports } from '@spartan-ng/helm/carousel';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';

import {
  PostService,
  type ProfilePost,
} from '@core/services/posts/post.service';
import {MessageReaction} from '../message-reaction/message-reaction.component';
import type { EmojiItem } from '../emoji-panel/emoji-panel';
import { EmojiSelectorComponent } from '../emoji-selector/emoji-selector';
import { MediaDisplayComponent } from '../media-display/media-display';
import { PostViewTrackerDirective } from '@core/directives/post-view-tracker.directive';
import { Skeleton } from '../skeleton/skeleton';
import { UserDisplayComponent } from '../user-display/user-display';

interface PostReaction {
  readonly emoji: string;
  readonly count: number;
}

export function postAge(timestamp: number, now: number): string {
  const minutes = Math.floor((now - timestamp * 1000) / 60_000);
  if (minutes < 1) return 'just now';
  const ago = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'} ago`;
  if (minutes < 60) return ago(minutes, 'min');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return ago(hours, 'hr');
  const days = Math.floor(hours / 24);
  if (days < 7) return ago(days, 'day');
  if (days < 30) return ago(Math.floor(days / 7), 'wk');
  if (days < 365) return ago(Math.min(11, Math.floor(days / 30)), 'mth');
  return ago(Math.floor(days / 365), 'yr');
}

@Component({
  selector: 'post-caption',
  imports: [MarkdownRendererComponent],
  template: `
    <div class="preview" [class.collapsed]="!expanded()">
      <markdown-renderer #content [markdown]="text()" [enlargeEmojiOnly]="true" />
    </div>
    @if (overflows()) {
      <button type="button" [attr.aria-expanded]="expanded()"
        [attr.aria-label]="expanded() ? 'Collapse caption' : 'Expand caption'"
        (click)="expanded.set(!expanded())">{{ expanded() ? 'Show less' : '…' }}</button>
    }
  `,
  styles: `
    :host { display: block; position: relative; min-width: 0; }
    .collapsed { max-height: 2lh; overflow: clip; padding-inline-end: 1.75rem; }
    markdown-renderer { white-space: pre-wrap; overflow-wrap: anywhere; }
    button { cursor: pointer; font-weight: 600; text-shadow: inherit; }
    button[aria-expanded=false] {
      position: absolute; inset-inline-end: 0; bottom: 0;
      width: 1.75rem; height: 1lh;
    }
  `,
})
export class PostCaption {
  readonly text = input.required<string>();
  readonly expanded = linkedSignal({source: this.text, computation: () => false});
  readonly overflows = signal(false);
  private readonly content = viewChild.required('content', {read: ElementRef<HTMLElement>});

  constructor() {
    afterRenderEffect(onCleanup => {
      const element = this.content().nativeElement;
      const observer = new ResizeObserver(([entry]) => {
        const line = parseFloat(getComputedStyle(element.parentElement!).lineHeight);
        this.overflows.set(entry.contentRect.height > 2 * line + 0.5);
      });
      observer.observe(element);
      onCleanup(() => observer.disconnect());
    });
  }
}

@Directive({selector: 'hlm-carousel[postMedia]', exportAs: 'postMedia'})
export class PostMedia {
  private readonly carousel = inject(HlmCarousel);
  private readonly slides = contentChildren(MediaDisplayComponent, {descendants: true});
  readonly current = computed(() => this.slides()[this.carousel.currentSlide()]);
}

@Component({
  selector: 'post-feed',
  imports: [
    PostMedia,
    SpoilerCoverComponent,
    PostCaption,
    NotificationSeenDirective,
    DatePipe,
    MessageReaction,
    EmojiSelectorComponent,
    HlmButtonImports,
    HlmCarouselImports,
    HlmDropdownMenuImports,
    MediaDisplayComponent,
    NgIcon,
    PostViewTrackerDirective,
    UserDisplayComponent,
    Skeleton,
  ],
  providers: [
    provideIcons({
      lucideEye,
      lucideMenu,
      lucideShare2,
      lucideVolume2,
      lucideVolumeX,
      lucideX,
    }),
  ],
  templateUrl: './post-feed.html',
  styleUrl: './post-feed.css',
})
export class PostFeed {
  readonly postAge = postAge;
  readonly now = toSignal(interval(60_000).pipe(map(() => Date.now())), {initialValue: Date.now()});
  readonly revealedPosts = signal<ReadonlyMap<string, string>>(new Map());
  readonly postContentWarning = postContentWarning;
  warningHidden(post: ProfilePost): boolean { return !!postContentWarning(post) && this.revealedPosts().get(post.postID) !== postContentWarning(post); }
  revealPost(post: ProfilePost): void {
    this.revealedPosts.update(ids => new Map(ids).set(post.postID, postContentWarning(post)));
    void this.recordView(post);
  }
  private readonly appNotifications = inject(AppNotificationService);
  readonly reactionFeedback = signal({postID: '', emoji: '', revision: 0});
  readonly posts = input.required<readonly ProfilePost[]>();
  readonly selectedPostID = input<string | null>(null);
  readonly hasMore = input(false);
  readonly loadingMore = input(false);
  readonly showCloseButton = input(false);
  readonly ownProfile = input(false);
  readonly viewerID = input<string>();
  readonly sharingAllowed = input(true);
  readonly shareRequested = output<ProfilePost>();
  readonly postActionsMenu = input.required<TemplateRef<{post: ProfilePost}>>();
  readonly mutatingPostID = input<string | null>(null);

  // A page can arrive before Angular delivers the new input. Apply changes
  // to the parent's current list so a late view or reaction cannot drop it.
  readonly postsChange = output<(posts: readonly ProfilePost[]) => readonly ProfilePost[]>();
  readonly loadMore = output<void>();
  readonly visiblePostChange = output<string>();
  readonly atTopChange = output<boolean>();
  readonly closeRequested = output<void>();

  private readonly feed = viewChild<ElementRef<HTMLElement>>('feed');
  private readonly carousels = viewChildren(HlmCarousel);
  private readonly destroyRef = inject(DestroyRef);
  private readonly postsService = inject(PostService);
  private lastSelectedPostID: string | null | undefined;
  readonly visiblePostID = signal<string | undefined>(undefined);
  private lastAtTop = true;
  private pendingScrollPostID: string | undefined;
  private keyboardTarget: number | undefined;
  private snapSettleTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly viewRequests = new Set<string>();

  constructor() {
    this.destroyRef.onDestroy(() => this.cancelSnapSettle());
    afterNextRender(() => {
      const feed = this.feed()?.nativeElement;
      const dialog = feed?.closest<HTMLElement>('[role="dialog"]') ?? feed;
      if (!feed || !dialog) return;
      // Capture before the previously focused carousel handles the key.
      const navigate = (event: KeyboardEvent) => this.navigateByArrow(event, feed);
      dialog.addEventListener('keydown', navigate, true);
      if (!dialog.contains(document.activeElement)) feed.focus({preventScroll: true});
      this.destroyRef.onDestroy(() => dialog.removeEventListener('keydown', navigate, true));
    });

    afterRenderEffect({
      mixedReadWrite: () => {
        const postID = this.selectedPostID();
        this.posts();
        const feed = this.feed()?.nativeElement;
        if (postID !== this.lastSelectedPostID) {
          this.lastSelectedPostID = postID;
          this.pendingScrollPostID = postID && postID !== this.visiblePostID()
            ? postID
            : undefined;
        }

        const pendingPostID = this.pendingScrollPostID;
        if (!pendingPostID || !feed) return;

        const post = Array.from(
          feed.querySelectorAll<HTMLElement>('[data-post-id]'),
        ).find((element) => element.dataset['postId'] === pendingPostID);
        if (!post) return;

        this.pendingScrollPostID = undefined;
        this.visiblePostID.set(pendingPostID);
        post.scrollIntoView({ behavior: 'auto', block: 'start' });
      },
    });
  }

  private navigateByArrow(event: KeyboardEvent, feed: HTMLElement): void {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key) ||
        !feed.clientHeight || !(event.target instanceof HTMLElement) ||
        event.target.closest('input, textarea, select, [contenteditable], [role="slider"], [role="menu"], app-video-controls')) return;

    const index = this.keyboardTarget ?? Math.round(feed.scrollTop / feed.clientHeight);
    const carousel = this.carousels()[index];
    if (!carousel) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'ArrowLeft') carousel.scrollPrev();
    else if (event.key === 'ArrowRight') carousel.scrollNext();
    else {
      const next = index + (event.key === 'ArrowDown' ? 1 : -1);
      if (!this.carousels()[next]) return;
      this.keyboardTarget = next;
      this.scheduleSnapSettle(feed);
      feed.focus({preventScroll: true});
      feed.scrollTo({top: next * feed.clientHeight, behavior: 'smooth'});
    }
  }

  onFeedScroll(event: Event): void {
    const feed = event.currentTarget as HTMLElement;
    this.scheduleSnapSettle(feed);
    const atTop = feed.scrollTop <= 1;
    if (atTop !== this.lastAtTop) {
      this.lastAtTop = atTop;
      this.atTopChange.emit(atTop);
    }
    this.emitVisiblePost(feed);

    if (!this.hasMore() || this.loadingMore()) return;

    const remaining = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
    if (remaining <= feed.clientHeight) {
      this.loadMore.emit();
    }
  }

  onFeedScrollEnd(event: Event): void {
    this.cancelSnapSettle();
    this.settleOnNearestPost(event.currentTarget as HTMLElement);
  }

  private emitVisiblePost(feed: HTMLElement): void {
    const posts = this.posts();
    if (posts.length === 0 || feed.clientHeight <= 0) return;

    const visibleIndex = Math.max(
      0,
      Math.min(posts.length - 1, Math.round(feed.scrollTop / feed.clientHeight)),
    );
    const postID = posts[visibleIndex]?.postID;
    if (!postID || postID === this.visiblePostID()) return;

    this.visiblePostID.set(postID);
    this.visiblePostChange.emit(postID);
  }

  private scheduleSnapSettle(feed: HTMLElement): void {
    this.cancelSnapSettle();
    this.snapSettleTimer = setTimeout(() => {
      this.snapSettleTimer = undefined;
      this.settleOnNearestPost(feed);
    }, 180);
  }

  private cancelSnapSettle(): void {
    if (this.snapSettleTimer === undefined) return;
    clearTimeout(this.snapSettleTimer);
    this.snapSettleTimer = undefined;
  }

  private settleOnNearestPost(feed: HTMLElement): void {
    this.keyboardTarget = undefined;
    if (feed.clientHeight <= 0 || typeof feed.scrollTo !== 'function') return;

    const maximumScrollTop = Math.max(0, feed.scrollHeight - feed.clientHeight);
    const nearestPostTop = Math.min(
      maximumScrollTop,
      Math.round(feed.scrollTop / feed.clientHeight) * feed.clientHeight,
    );
    if (Math.abs(feed.scrollTop - nearestPostTop) <= 1) return;

    feed.scrollTo({ top: nearestPostTop, behavior: 'auto' });
  }

  reactionsFor(post: ProfilePost): readonly PostReaction[] {
    return Object.entries(post.reactionSummaries)
      .filter(([, count]) => count > 0)
      .map(([emoji, count]) => ({ emoji, count }))
      .sort((left, right) => right.count - left.count || left.emoji.localeCompare(right.emoji));
  }

  async addReaction(post: ProfilePost, emoji: EmojiItem): Promise<void> {
    if (post.viewerReactions.includes(emoji.emoji)) return;
    await this.setReaction(post, emoji.emoji, true);
  }

  async toggleReaction(post: ProfilePost, emoji: string): Promise<void> {
    await this.setReaction(post, emoji, !post.viewerReactions.includes(emoji));
  }

  mediaLabel(post: ProfilePost, index: number): string {
    const suffix = post.media.length > 1 ? `, item ${index + 1} of ${post.media.length}` : '';
    return `${post.description || 'Post media'}${suffix}`;
  }

  async recordView(post: ProfilePost): Promise<void> {
    if (this.warningHidden(post) || this.ownProfile() || post.userID === this.viewerID() || this.viewRequests.has(post.postID)) return;

    this.viewRequests.add(post.postID);
    try {
      const viewCount = await this.postsService.recordView(post.postID,post);
      this.postsChange.emit(posts => posts.map((item) => item.postID === post.postID
        ? {
            ...item,
            viewCount: viewCount === null
              ? null
              : item.viewCount === null
                ? null
                : Math.max(item.viewCount, viewCount),
          }
        : item));
    } catch (caughtError) {reportError(caughtError,'post-feed.ts:275');
      // View recording is intentionally silent and must never disrupt browsing.
    } finally {
      this.viewRequests.delete(post.postID);
    }
  }

  private async setReaction(post: ProfilePost, emoji: string, active: boolean): Promise<void> {
    try {
      const result = await this.postsService.setReaction(post.postID, emoji, active, post);
      this.reactionFeedback.update(value => ({postID: post.postID, emoji, revision: value.revision + 1}));
      this.postsService.invalidateProfilePosts(post.userID);
      this.postsChange.emit(posts => posts.map((item) =>
        item.postID === post.postID
          ? {
              ...item,
              reactionCount: result.reactionCount,
              reactionSummaries: result.reactionSummaries,
              viewerReactions: active
                ? [...item.viewerReactions, emoji]
                : item.viewerReactions.filter((value) => value !== emoji),
            }
          : item,
      ));
    } catch (caughtError) {reportError(caughtError,'post-feed.ts:298');
      this.appNotifications.sendAppNotification({level: 'error', message: 'Unable to update this reaction.'});
    }
  }
}
