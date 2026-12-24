import {effect, computed, untracked, ChangeDetectionStrategy, Component, ElementRef, inject, signal, viewChild} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmAlertDialogImports} from '@spartan-ng/helm/alert-dialog';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {StoryReplyComponent} from './story-reply.component';
import {UserService, type User} from '@core/services/user.service';
import {ActiveStories, type Story} from '@core/services/posts/active-stories';
import {PostService, type ProfilePost} from '@core/services/posts/post.service';
import {MediaDisplayComponent} from '@shared/components/media-display/media-display';
import {Skeleton} from '@shared/components/skeleton/skeleton';
import {UserDisplayComponent} from '@shared/components/user-display/user-display';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideTrash2, lucideX} from '@ng-icons/lucide';

@Component({
  selector: 'app-story-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MediaDisplayComponent, Skeleton, NgIcon, UserDisplayComponent, HlmButtonImports, HlmDialogImports, HlmAlertDialogImports, StoryReplyComponent],
  providers: [provideIcons({lucideTrash2, lucideX})],
  template: `
    <hlm-dialog [state]="active() ? 'open' : 'closed'" (stateChanged)="onViewerChange($event)">
      <ng-container *hlmDialogPortal>
        <div class="story-backdrop" aria-hidden="true"></div>
        <div class="story-progress" aria-hidden="true">
          @for (story of siblings(); track story.operationId) {
            <div [class.complete]="$index < index()">
              @if ($index === index()) { <span #progress></span> }
            </div>
          }
        </div>
        <hlm-dialog-content class="story-dialog story-viewer" [showCloseButton]="false"
          (click)="navigateStory($event)" (keydown.arrowleft)="navigateStory($event)" (keydown.arrowright)="navigateStory($event)">
          <h2 hlmDialogTitle class="sr-only">Story</h2>
          @for (post of media(); track post.postID) {
            <media-display class="min-h-0 h-full w-full" [mediaID]="post.media[0].mediaID" alt="Story"
              [showProcessingMessage]="false" />
          } @empty {
            @if (failed()) {
              <p class="place-self-center">Story unavailable.</p>
            } @else {
              <div class="story-loading" role="status" aria-label="Loading story">
                <app-skeleton />
              </div>
            }
          }
          <header class="story-header">
            @if (author(); as user) {
              <user-display [userSnapshot]="user" [profilePictureSize]="36" [showActivityStatus]="false"
                [showUsername]="false" [clickable]="false" [animateDisplayName]="true" />
            }
            <time>{{ age() }}</time>
            @if (ownPost()) {
              <button hlmBtn variant="destructive-ghost" class="story-delete" size="icon-sm" type="button" aria-label="Delete story" (click)="askDelete()">
                <ng-icon name="lucideTrash2" />
              </button>
            }
            <button hlmDialogClose hlmBtn variant="ghost" size="icon-sm" type="button" aria-label="Close story">
              <ng-icon name="lucideX" />
            </button>
          </header>
          @let recipient = author();
          @let story = active();
          @if (story && recipient && account() && recipient.userID !== account()?.userID) {
            <app-story-reply [author]="recipient" [story]="story" (editing)="setReplyFocus($event)" />
          }
        </hlm-dialog-content>
      </ng-container>
    </hlm-dialog>
    <hlm-alert-dialog [state]="pendingDelete() ? 'open' : 'closed'" (stateChanged)="$event === 'closed' && cancelDelete()">
      <hlm-alert-dialog-content *hlmAlertDialogPortal>
        <hlm-alert-dialog-header>
          <h2 hlmAlertDialogTitle>Delete this story?</h2>
          <p hlmAlertDialogDescription>This permanently deletes this story for everyone. This canâ€™t be undone.</p>
        </hlm-alert-dialog-header>
        @if (deleteFailed()) {
          <p role="alert" class="text-sm text-destructive">Couldnâ€™t delete this story. Please try again.</p>
        }
        <hlm-alert-dialog-footer>
          <button hlmAlertDialogCancel type="button" [disabled]="deleting()">Cancel</button>
          <button hlmAlertDialogAction variant="destructive" type="button" [disabled]="deleting()" (click)="confirmDelete()">
            {{ deleting() ? 'Deletingâ€¦' : 'Delete story' }}
          </button>
        </hlm-alert-dialog-footer>
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>
  `,
  styles: `
    :host { display:contents; }
    .story-dialog {
      width:min(48rem, 100dvw);
      max-width:100dvw;
      height:calc(100dvh - var(--desktop-titlebar-height, 0px));
      grid-template: minmax(0, 1fr) / minmax(0, 1fr);
      border-radius:0;
    }
    .story-backdrop {
      position:fixed; inset:var(--desktop-titlebar-height, 0px) 0 0;
      max-width:var(--profile-panel-max-width); margin-inline:auto;
      background:black; pointer-events:none;
    }
    .story-viewer {
      width:min(100dvw, var(--profile-panel-max-width));
      padding-inline:0;
      row-gap:.5rem;
      background:transparent;
      border:0;
      box-shadow:none;
    }
    .story-loading app-skeleton { width:100%; height:100%; border-radius:inherit; }
    .story-loading, .story-viewer > media-display {
      justify-self:center;
      width:min(46rem, 100% - 2rem);
      --media-renderer-background:black;
      background:black;
      overflow:hidden;
      border-radius:var(--radius);
    }
    .story-viewer > *:not(h2) { grid-area:1 / 1; }
    .story-viewer > app-story-reply { grid-area:2 / 1; margin-inline:1rem; min-width:0; }
    .story-header {
      align-self:start; display:flex; align-items:center; gap:.5rem; z-index:3;
      padding:.875rem .75rem 2rem 1rem; color:white; pointer-events:none;
      border-radius:var(--radius) var(--radius) 0 0;
      background:linear-gradient(to bottom, rgb(0 0 0 / .55), transparent);
      text-shadow:0 1px 3px rgb(0 0 0 / .65);
    }
    .story-progress {
      position:fixed; inset:var(--desktop-titlebar-height, 0px) 0 auto; height:3px;
      display:flex; gap:4px; pointer-events:none; overflow:hidden;
    }
    .story-progress > div { flex:1; overflow:hidden; background:rgb(255 255 255 / 25%); }
    .story-progress .complete { background:white; }
    .story-progress span { display:block; height:100%; background:white; transform-origin:left; transform:scaleX(0); }
    .story-header user-display { min-width:0; }
    .story-header time { margin-inline-end:auto; font-size:.8125rem; opacity:.75; white-space:nowrap; }
    .story-header :is([hlmDialogClose], .story-delete):not(:hover):not(:focus-visible) { color:inherit; opacity:.75; }
    .story-header button { pointer-events:auto; filter:drop-shadow(0 1px 2px #0006); }
  `,
})
export class StoryViewerComponent {
  private readonly users = inject(UserService);
  protected readonly account = this.users.myUser;
  private readonly stories = inject(ActiveStories);
  private readonly posts = inject(PostService);
  private readonly items = this.stories.items;
  protected readonly author = signal<User | undefined>(undefined);
  protected readonly active = signal<Story | null>(null);
  protected readonly age = signal('');
  protected readonly media = signal<ProfilePost[]>([]);
  protected readonly ownPost = computed(() => {
    const post = this.media()[0];
    return post && post.userID === this.account()?.userID && post.postID === this.active()?.operationId ? post : null;
  });
  protected readonly pendingDelete = signal<ProfilePost | null>(null);
  protected readonly deleting = signal(false);
  protected readonly deleteFailed = signal(false);
  private playback?: Animation | HTMLVideoElement;
  private resumePlayback = false;
  private replying = false;
  private readonly display = viewChild(MediaDisplayComponent);
  private readonly progress = viewChild<ElementRef<HTMLElement>>('progress');
  protected readonly failed = signal(false);
  protected readonly siblings = computed(() => this.items().filter(item => item.identityId === this.active()?.identityId));
  protected readonly index = computed(() => this.siblings().findIndex(item => item.operationId === this.active()?.operationId));
  protected onViewerChange(state: string): void {
    if (state === 'closed') {
      this.pendingDelete.set(null);
      this.stories.viewerRequest.set(null);
      this.author.set(undefined);
      this.active.set(null);
      this.media.set([]);
    }
  }

  protected askDelete(): void {
    const post = this.ownPost();
    if (!post || this.pendingDelete()) return;
    this.deleteFailed.set(false);
    this.pendingDelete.set(post);
    this.pausePlayback();
  }

  protected setReplyFocus(focused: boolean): void {
    if (focused === this.replying) return;
    this.replying = focused;
    if (focused) this.pausePlayback();
    else if (this.resumePlayback) this.play();
  }

  private pausePlayback(): void {
    const player = this.playback;
    this.resumePlayback = player instanceof HTMLVideoElement ? !player.paused : player?.playState === 'running';
    player?.pause();
  }

  protected cancelDelete(): void {
    if (!this.pendingDelete() || this.deleting()) return;
    this.pendingDelete.set(null);
    if (this.resumePlayback) this.play();
  }

  protected async confirmDelete(): Promise<void> {
    const post = this.pendingDelete();
    if (!post || post !== this.ownPost() || this.deleting()) return;
    this.deleting.set(true);
    this.deleteFailed.set(false);
    try {
      await this.posts.remove(post.postID, post);
      if (this.pendingDelete() === post) this.onViewerChange('closed');
      this.stories.refresh();
    } catch {
      this.deleteFailed.set(true);
    } finally {
      this.deleting.set(false);
    }
  }

  private play(): void {
    if (this.playback instanceof HTMLVideoElement) void this.playback.play().catch(() => {});
    else this.playback?.play();
  }

  protected async open(item: Story): Promise<void> {
    if (!item || item.expires <= Date.now()) return;
    this.replying = false;
    this.active.set(item);
    this.media.set([]);
    this.failed.set(false);
    try {
      const post = await this.posts.readStory(item.operationId, item.identityId);
      if (this.active() === item && item.expires > Date.now()) this.media.set([post]);
    } catch {
      if (this.active() === item) this.failed.set(true);
    }
  }
  protected navigateStory(event: Event): void {
    const story = this.active();
    const target = event.target;
    if (!story || this.pendingDelete() || !(target instanceof Element)
        || target.closest('app-story-reply, input, textarea, [contenteditable]')) return;
    let forward: boolean;
    if (event instanceof MouseEvent) {
      if (target.closest('button')) return;
      const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
      // Leave the native video control strip to Chromium.
      if (target instanceof HTMLVideoElement && target.controls && event.clientY >= target.getBoundingClientRect().bottom - 48) return;
      forward = event.clientX >= bounds.left + bounds.width / 2;
    } else {
      if (!(event instanceof KeyboardEvent) || target instanceof HTMLVideoElement || event.repeat) return;
      forward = event.key === 'ArrowRight';
    }
    event.preventDefault();
    this.advance(story, forward ? 1 : -1);
  }

  private advance(story: Story, direction: 1 | -1 = 1): void {
    if (this.active() !== story || this.pendingDelete() || this.replying) return;
    const next = this.siblings()[this.index() + direction];
    if (next) void this.open(next);
    else if (direction === 1) this.onViewerChange('closed');
  }
  constructor() {
    effect(() => {
      const request = this.stories.viewerRequest();
      if (!request) return;
      const {item, author} = request;
      if (item.expires <= Date.now()) {
        this.onViewerChange('closed');
        return;
      }
      this.author.set(author);
      if (!author) {
        untracked(() => this.users.loadUserSummaries([item.identityId]).then(users => {
          if (this.stories.viewerRequest() === request) this.author.set(users.find(user => user.userID === item.identityId));
        }).catch(() => {}));
      }
      void untracked(() => this.open(item));
    });
    effect(cleanup => {
      const story = this.active();
      const display = this.display();
      const bar = this.progress()?.nativeElement;
      if (!story || !bar || !display?.contentLoaded()) return;
      untracked(() => this.stories.markViewed(story));
      if (display.isImage()) {
        const fill = bar.animate([{transform:'scaleX(0)'}, {transform:'scaleX(1)'}], {duration:30_000, fill:'forwards'});
        this.playback = fill;
        if (untracked(this.pendingDelete) || this.replying) {
          this.resumePlayback = true;
          fill.pause();
        }
        fill.onfinish = () => this.advance(story);
        cleanup(() => { this.playback = undefined; fill.cancel(); });
        return;
      }
      const video = display.videoElement()?.nativeElement;
      if (!video) return;
      const ended = () => this.advance(story);
      const update = () => {
        if (video.duration > 0) bar.style.transform = 'scaleX(' + video.currentTime / video.duration + ')';
      };
      video.addEventListener('timeupdate', update);
      video.addEventListener('ended', ended);
      // Native playback controls remain available when autoplay is blocked.
      this.playback = video;
      if (untracked(this.pendingDelete) || this.replying) this.resumePlayback = true;
      else this.play();
      cleanup(() => {
        this.playback = undefined;
        video.removeEventListener('timeupdate', update);
        video.removeEventListener('ended', ended);
        video.pause();
      });
    });
    effect(cleanup => {
      const story = this.active();
      if (!story) return;
      const update = () => {
        const minutes = Math.floor((Date.now() - story.postedAt) / 60_000);
        this.age.set(minutes < 1 ? 'Just now' : minutes < 60 ? minutes + 'm' : Math.floor(minutes / 60) + 'h');
      };
      update();
      const timer = setInterval(update, 60_000);
      cleanup(() => clearInterval(timer));
    });
    effect(() => {
      const active = this.active();
      if (active && !this.items().some(item => item.operationId === active.operationId)) this.onViewerChange('closed');
    });
  }
}
