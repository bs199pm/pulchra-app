import {postContentWarning} from '@core/services/posts/post.service';
import {SpoilerCoverComponent} from '../spoiler-cover/spoiler-cover.component';
import {MarkdownRendererComponent} from '../markdown-renderer/markdown-renderer';
import {reportError} from '@core/services/report-error';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import { DatePipe } from '@angular/common';
import {
  afterRenderEffect,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucidePencil,
  lucideFlag,
  lucideEye,
  lucideGlobe2,
  lucideGripVertical,
  lucideMenu,
  lucidePin,
  lucideShare2,
  lucideTrash2,
  lucideUsers,
  lucideX,
} from '@ng-icons/lucide';
import {AppNotificationService} from '@core/services/app-notification.service';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCarouselImports } from '@spartan-ng/helm/carousel';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';

import {
  type PostAudience,
  PostService,
  type ProfilePost,
} from '@core/services/posts/post.service';
import {MessageReaction} from '../message-reaction/message-reaction.component';
import type { EmojiItem } from '../emoji-panel/emoji-panel';
import { EmojiSelectorComponent } from '../emoji-selector/emoji-selector';
import { MediaDisplayComponent } from '../media-display/media-display';
import { ReportDialogService } from '../report-dialog/report-dialog.service';
import { PostViewTrackerDirective } from '@core/directives/post-view-tracker.directive';
import { Skeleton } from '../skeleton/skeleton';
import { UserDisplayComponent } from '../user-display/user-display';

interface PostReaction {
  readonly emoji: string;
  readonly count: number;
}

export interface PostAudienceChange {
  readonly post: ProfilePost;
  readonly audience: PostAudience;
}

@Component({
  selector: 'post-feed',
  imports: [
    SpoilerCoverComponent,
    MarkdownRendererComponent,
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
      lucidePencil,
      lucideFlag,
      lucideEye,
      lucideGlobe2,
      lucideGripVertical,
      lucideMenu,
      lucidePin,
      lucideShare2,
      lucideTrash2,
      lucideUsers,
      lucideX,
    }),
  ],
  templateUrl: './post-feed.html',
  styleUrl: './post-feed.css',
})
export class PostFeed {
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
  readonly globalPostsPermission = input<'anyone' | 'followers' | 'nobody'>('anyone');
  readonly mutatingPostID = input<string | null>(null);
  readonly postUploadActive = input(false);
  readonly sharingAllowed = input(true);

  readonly postsChange = output<readonly ProfilePost[]>();
  readonly loadMore = output<void>();
  readonly visiblePostChange = output<string>();
  readonly atTopChange = output<boolean>();
  readonly closeRequested = output<void>();
  readonly togglePinRequested = output<ProfilePost>();
  readonly editRequested = output<ProfilePost>();
  readonly audienceChangeRequested = output<PostAudienceChange>();
  readonly reorderRequested = output<void>();
  readonly deleteRequested = output<ProfilePost>();
  readonly shareRequested = output<ProfilePost>();

  private readonly feed = viewChild<ElementRef<HTMLElement>>('feed');
  private readonly destroyRef = inject(DestroyRef);
  private readonly postsService = inject(PostService);
  private readonly reportDialog = inject(ReportDialogService);
  private lastSelectedPostID: string | null | undefined;
  private lastVisiblePostID: string | undefined;
  private lastAtTop = true;
  private pendingScrollPostID: string | undefined;
  private snapSettleTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly viewRequests = new Set<string>();

  constructor() {
    this.destroyRef.onDestroy(() => this.cancelSnapSettle());

    afterRenderEffect({
      mixedReadWrite: () => {
        const postID = this.selectedPostID();
        this.posts();
        const feed = this.feed()?.nativeElement;
        if (postID !== this.lastSelectedPostID) {
          this.lastSelectedPostID = postID;
          this.pendingScrollPostID = postID && postID !== this.lastVisiblePostID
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
        this.lastVisiblePostID = pendingPostID;
        post.scrollIntoView({ behavior: 'auto', block: 'start' });
      },
    });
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
    if (!postID || postID === this.lastVisiblePostID) return;

    this.lastVisiblePostID = postID;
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
    if (feed.clientHeight <= 0 || typeof feed.scrollTo !== 'function') return;

    const maximumScrollTop = Math.max(0, feed.scrollHeight - feed.clientHeight);
    const nearestPostTop = Math.min(
      maximumScrollTop,
      Math.round(feed.scrollTop / feed.clientHeight) * feed.clientHeight,
    );
    if (Math.abs(feed.scrollTop - nearestPostTop) <= 1) return;

    feed.scrollTo({ top: nearestPostTop, behavior: 'auto' });
  }

  requestAudienceChange(post: ProfilePost, audience: PostAudience): void {
    this.audienceChangeRequested.emit({ post, audience });
  }

  requestReorder(): void {
    this.closeRequested.emit();
    this.reorderRequested.emit();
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

  report(post: ProfilePost): void {
    const mediaID = post.media[0]?.mediaID;
    if (!mediaID || this.ownProfile()) return;
    this.reportDialog.open({
      contentType: 'image',
      contentID: mediaID,
      subjectLabel: 'this post',
    });
  }

  mediaLabel(post: ProfilePost, index: number): string {
    const suffix = post.media.length > 1 ? `, item ${index + 1} of ${post.media.length}` : '';
    return `${post.description || 'Post media'}${suffix}`;
  }

  async recordView(post: ProfilePost): Promise<void> {
    if (this.warningHidden(post) || this.ownProfile() || this.viewRequests.has(post.postID)) return;

    this.viewRequests.add(post.postID);
    try {
      const viewCount = await this.postsService.recordView(post.postID,post);
      this.postsChange.emit(this.posts().map((item) => item.postID === post.postID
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
      this.postsChange.emit(this.posts().map((item) =>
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
