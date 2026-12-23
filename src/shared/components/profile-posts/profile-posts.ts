import {NgTemplateOutlet} from '@angular/common';
import type {UserProfileTheme} from '@core/services/user.service';
import {PostComposerState, type ComposerFile} from '@core/services/posts/post-composer-state';
import {VideoTooLarge} from '@core/services/posts/post-video';
import {PostVideoEditor} from './post-video-editor';
import {IMAGE_INPUT_ACCEPT, imageInputType} from '@core/utils/image-input';
import {postContentWarning} from '@core/services/posts/post.service';
import {LoginService} from '@core/services/login.service';
import {protocolMediaUrl} from '@core/services/protocol-media-transfer.service';
import {NativeFileDialogDirective} from '@shared/directives/native-file-dialog.directive';
import {reportError} from '@core/services/report-error';
import {CentralHostError} from '@pulchra/standard-library/browser';
import { CdkDrag, CdkDragHandle, CdkDragPreview, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { CdkContextMenuTrigger } from '@angular/cdk/menu';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import type { CdkDragDrop } from '@angular/cdk/drag-drop';
import {
  Component,
  DestroyRef,
  ElementRef,
  TemplateRef,
  ViewChild,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  resource,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { firstValueFrom } from 'rxjs';
import {
  lucideCheck,
  lucideClock,
  lucideTriangleAlert,
  lucideUpload,
  lucidePencil,
  lucideFlag,
  lucideGlobe2,
  lucideGripVertical,
  lucideImages,
  lucideLockKeyhole,
  lucidePin,
  lucideRefreshCw,
  lucideShare2,
  lucideSparkles,
  lucideTrash2,
  lucideUsers,
  lucideX,
} from '@ng-icons/lucide';
import {AppNotificationService} from '@core/services/app-notification.service';
import type { BrnDialogState } from '@spartan-ng/brain/dialog';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import {HlmSwitchImports} from '@spartan-ng/helm/switch';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { MessageComposer } from '../message-composer/message-composer.component';

import { ApiError, ApiService, type ProfilePostListing } from '@core/services/api.service';
import { Skeleton } from '../skeleton/skeleton';
import { ACCEPTED_MEDIA_MIME_TYPES, ACCEPTED_VIDEO_MIME_TYPES } from '@core/services/media.service';
import { RealtimeService } from '@core/services/realtime.service';
import { UserSettingsService } from '@core/services/user-settings.service';
import { ReportDialogService } from '../report-dialog/report-dialog.service';
import { MediaDisplayComponent } from '../media-display/media-display';
import { PostFeed } from '../post-feed/post-feed';
import { OverlayRef } from '../../overlay/overlay-ref';
import { OverlayService } from '../../overlay/overlay.service';
import type { OverlayTemplateContext } from '../../overlay/overlay.types';
import { ForwardMessageDialogComponent } from '../forward-message-dialog/forward-message-dialog';
import {
  MobileForwardMessageDrawerComponent,
} from '../mobile-forward-message-drawer/mobile-forward-message-drawer';
import type { ShareableContent } from '@core/services/content-sharing.service';
import { PostDraft, PostDraftService } from '@core/services/posts/post-draft.service';
import { PostNotificationService } from '@core/services/posts/post-notification.service';
import {
  PostAudience,
  PostService,
  PostSort,
  PostSortDirection,
  ProfilePost,
} from '@core/services/posts/post.service';

interface PostActionTransitionOrigin {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly borderRadius: string;
}

export type ProfilePostSortOption =
  | 'curated'
  | 'newest'
  | 'oldest'
  | 'most-reactions'
  | 'least-reactions';

export const PROFILE_POST_PAGE_SIZE = 24;
const MAX_POST_MEDIA = 20;
const POST_QUERY_PARAM = 'postID';

@Component({
  selector: 'profile-posts',
  templateUrl: './profile-posts.html',
  styleUrl: './profile-posts.css',
  host: {
    '(document:keydown.escape)': 'onEscapeKey($event)',
  },
  imports: [
    NgTemplateOutlet,
    PostVideoEditor,
    HlmSwitchImports,
    NativeFileDialogDirective,
    CdkContextMenuTrigger,
    HlmDropdownMenuImports,
    CdkDrag,
    CdkDragHandle,
    CdkDragPreview,
    CdkDropList,
    MediaDisplayComponent,
    PostFeed,
    NgIcon,
    HlmAlertDialogImports,
    HlmButtonImports,
    HlmDialogImports,
    HlmSpinnerImports,
    MessageComposer,
    Skeleton,
    MobileForwardMessageDrawerComponent,
  ],
  providers: [
    provideIcons({
      lucideCheck,
      lucideClock,
      lucideTriangleAlert,
      lucideUpload,
      lucidePencil,
      lucideFlag,
      lucideGlobe2,
      lucideGripVertical,
      lucideImages,
      lucideLockKeyhole,
      lucidePin,
      lucideRefreshCw,
      lucideShare2,
      lucideSparkles,
      lucideTrash2,
      lucideUsers,
      lucideX,
    }),
  ],
})
export class ProfilePostsComponent {
  private readonly appNotifications = inject(AppNotificationService);
  readonly longPressDuration = 500;
  readonly longPressHapticDuration = 10;

  readonly userID = input.required<string>();
  readonly ownProfile = input(false);
  readonly profileBackdrop = input<TemplateRef<unknown> | null>(null);
  readonly profileTheme = input<UserProfileTheme | null>(null);
  readonly canReorder = input(false);

  private readonly postsService = inject(PostService);
  private readonly api = inject(ApiService);
  private readonly drafts = inject(PostDraftService);
  private readonly postNotifications = inject(PostNotificationService);
  private readonly realtime = inject(RealtimeService);
  private readonly settings = inject(UserSettingsService);
  private readonly reportDialog = inject(ReportDialogService);
  private readonly overlays = inject(OverlayService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private loadSequence = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private loadedPostsKey: string | null = null;
  private destroyed = false;
  private longPressTimeout: ReturnType<typeof setTimeout> | null = null;
  protected longPressPointerID: number | null = null;
  private longPressStartX = 0;
  private longPressStartY = 0;
  private longPressTriggerElement?: HTMLElement;
  private postActionsRef?: OverlayRef<unknown>;
  private postActionsAnchor?: HTMLElement;
  private postActionsOrigin?: PostActionTransitionOrigin;
  private postActionsClosing = false;
  private postActionsEntranceFrame?: number;
  private suppressedPostClickID?: string;
  private suppressedPostClickTimeout: ReturnType<typeof setTimeout> | null = null;
  private reorderSnapshot: readonly ProfilePost[] = [];

  @ViewChild('postActionsDrawer')
  private readonly postActionsDrawerRef?: TemplateRef<OverlayTemplateContext>;
  @ViewChild('mobilePostShareDrawer')
  private readonly mobilePostShareDrawerRef?: MobileForwardMessageDrawerComponent;

  readonly posts = signal<readonly ProfilePost[]>([]);
  readonly postToShare = signal<ProfilePost | null>(null);
  readonly shareablePost = computed<ShareableContent | undefined>(() => {
    const post = this.postToShare();
    return post ? { kind: 'post', post } : undefined;
  });
  readonly cursor = signal<string | null>(null);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  private readonly refreshing = signal(false);
  private readonly continuation = viewChild<ElementRef<HTMLElement>>('continuation');
  readonly postsPrivate = signal(false);
  readonly globalPostsPermission = signal<'anyone' | 'followers' | 'nobody'>('anyone');
  readonly postSharingEnabled = signal(true);
  readonly loadFailed = signal(false);
  readonly sortOption = signal<ProfilePostSortOption>('curated');
  readonly sort = computed<PostSort>(() =>
    this.sortOption() === 'curated'
      ? 'curated'
      : this.sortOption() === 'newest' || this.sortOption() === 'oldest'
        ? 'age'
        : 'reactions',
  );
  readonly direction = computed<PostSortDirection>(() =>
    this.sortOption() === 'curated' || this.sortOption() === 'oldest' || this.sortOption() === 'least-reactions' ? 'asc' : 'desc',
  );
  readonly selectedPostID = signal<string | null>(null);
  private readonly postViewer = viewChild<unknown, ElementRef<HTMLElement>>('postViewer', {read: ElementRef});
  private openingTile?: PostActionTransitionOrigin & {postID: string; ratio: number};
  private readonly postGrid = viewChild<ElementRef<HTMLElement>>('postGrid');
  private readonly viewerFeed = viewChild(PostFeed);
  private returnTile?: HTMLElement;
  readonly postPendingDeletion = signal<ProfilePost | null>(null);
  readonly deleteDialogState = signal<BrnDialogState>('closed');
  private readonly uploadRequested = signal(false);
  readonly composerOpen = signal(false);
  readonly composer = inject(PostComposerState);
  readonly composerFiles = this.composer.files;
  readonly editingVideo = signal<ComposerFile | null>(null);
  readonly hasOversizedVideo = computed(() => this.composerFiles().some(item => item.tooLarge));
  readonly uploadFailed = this.composer.failed;
  readonly hasDraftTile = computed(() => this.ownProfile() && (this.composerFiles().length > 0 || !!this.composerModel().description.trim()));
  readonly pendingUpload = computed(() => this.ownProfile() && this.postNotifications.uploading());
  readonly uploadLabel = computed(() => {
    const percent = this.postNotifications.uploadProgress();
    return percent === 100 ? 'Publishing post…' : percent + '% uploaded';
  });
  readonly postUploadActive = this.postNotifications.active;
  readonly submitting = computed(() => !!this.composer.upload());
  readonly editingLocked = computed(() => this.submitting() || this.composer.saving());
  readonly mutatingPostID = signal<string | null>(null);
  readonly postActionsOpen = signal(false);
  readonly actionPost = signal<ProfilePost | null>(null);
  readonly reordering = signal(false);
  readonly preparingReorder = signal(false);
  readonly savingReorder = signal(false);
  readonly paginationWarningState = signal<BrnDialogState>('closed');
  readonly pinnedCount = computed(() => this.posts().filter((post) => post.pinned).length);
  readonly hasReorderChanges = computed(() => {
    if (!this.reordering()) return false;
    const current = this.posts().filter((post) => !post.pinned).map((post) => post.postID);
    const original = this.reorderSnapshot.filter((post) => !post.pinned).map((post) => post.postID);
    return current.some((postID, index) => postID !== original[index]);
  });
  readonly canSortPost = (index: number, drag: CdkDrag<ProfilePost>): boolean =>
    !drag.data.pinned && index >= this.pinnedCount();
  readonly accept = [IMAGE_INPUT_ACCEPT, ...ACCEPTED_VIDEO_MIME_TYPES, '.mov'].join(',');
  readonly placeholders = Array.from({ length: 12 }, (_, index) => index);
  readonly loadMorePlaceholders = [0, 1, 2];

  readonly postContentWarning = postContentWarning;

  setContentWarning(field: 'nsfw' | 'spoilered', checked: boolean): void {
    if (this.editingLocked()) return;
    this.composer.edited = true;
    this.composerModel.update(model => ({...model, [field]: checked}));
    this.saveDraftInBackground();
  }

  readonly editingPost = signal<ProfilePost | null>(null);
  readonly editModel = signal({description: '', nsfw: false, spoilered: false});
  readonly editCharacterCount = computed(() => [...this.editModel().description].length);

  editPost(post: ProfilePost): void {
    if (!this.ownProfile() || this.mutatingPostID()) return;
    this.editModel.set({description: post.description, nsfw: post.nsfw === true, spoilered: post.spoilered === true});
    this.editingPost.set(post);
  }

  async editFromPostActions(): Promise<void> {
    const post = this.actionPost();
    if (!post || !this.ownProfile()) return;
    await this.closePostActions();
    this.editPost(post);
  }

  updateEdit(changes: Partial<{description: string; nsfw: boolean; spoilered: boolean}>): void {
    this.editModel.update(model => ({...model, ...changes}));
  }

  closeEdit(): void {
    if (!this.mutatingPostID()) this.editingPost.set(null);
  }

  async savePostEdit(): Promise<void> {
    const post = this.editingPost();
    if (!post || !this.ownProfile() || this.editCharacterCount() > 500) return;
    const session = this.api.sessionToken();
    const saved = await this.mutate(post, async () => {
      const updated = await this.postsService.edit(post.postID, this.editModel(), post);
      if (session !== this.api.sessionToken()) throw new Error('The post account session changed.');
      this.replace(updated);
    }, 'Post updated.');
    if (saved) this.editingPost.set(null);
  }

  readonly composerModel = this.composer.model;

  readonly selectedPost = computed(() =>
    this.posts().find((post) => post.postID === this.selectedPostID()),
  );
  readonly characterCount = computed(() => [...this.composerModel().description].length);
  readonly canSubmit = computed(
    () =>
      this.composerFiles().length >= 1 &&
      this.composerFiles().length <= MAX_POST_MEDIA &&
      this.characterCount() <= 500 &&
      !this.editingLocked() &&
      !this.composerFiles().some(item => item.processing || item.failed) &&
      !this.postUploadActive(),
  );

  private readonly login = inject(LoginService);
  private readonly countRevision = signal(0);
  private nextListing?: {cursor: string; sequence: number; session: string; listing: ProfilePostListing};
  private readonly visibleCount = resource({
    params: () => this.login.authenticated()
      ? {userID: this.userID(), session: this.api.sessionToken(), revision: this.countRevision()}
      : undefined,
    loader: ({params, abortSignal}) => this.postsService.countVisible(params.userID, abortSignal, (cursor, listing) => {
      if (this.loading() && this.sortOption() === 'curated') {
        this.nextListing = {cursor, sequence: this.loadSequence, session: params.session, listing};
      }
    }),
  });
  readonly postCount = computed(() => {
    if (this.postsPrivate()) return 0;
    if (this.visibleCount.hasValue()) return this.visibleCount.value();
    if (this.visibleCount.error() && !this.loading() && !this.loadFailed() && !this.cursor()) return this.posts().length;
    return undefined;
  });
  private draftNeedsSave = false;


  constructor() {
    // Measure after PostFeed scrolls the selected card into place.
    afterRenderEffect({read: onCleanup => {
      const panel = this.postViewer()?.nativeElement;
      const origin = this.openingTile;
      if (!panel || !origin || origin.postID !== this.selectedPostID()) return;
      const card = panel.querySelector<HTMLElement>(`[data-post-id="${CSS.escape(origin.postID)}"]`);
      const photo = card?.querySelector<HTMLElement>('.post-media-slide media-display');
      if (!card || !photo?.animate) return;
      const destination = photo.getBoundingClientRect();
      if (!origin.width || !origin.height || !destination.width || !destination.height) return;

      const tileFrame = this.postTileFrame(origin, destination);
      const animation = photo.animate([
        tileFrame,
        {transform: 'none', clipPath: 'inset(0px 0px round 0px)'},
      ], {duration: 300, easing: 'cubic-bezier(0.22, 0.8, 0.25, 1)'});
      // Reveal the controls and their contrast gradient as the photo settles.
      const fade: KeyframeAnimationOptions = {delay: 180, duration: 180, easing: 'ease-out', fill: 'backwards'};
      const opacity = [{opacity: 0}, {opacity: 1}];
      const controls = card.querySelectorAll('.post-stats, .post-media-actions, .post-media-dots, .post-card__body');
      const reveals = Array.from(controls, element => element.animate(opacity, fade));
      // Crossfade the profile into the viewer backdrop without dimming the moving photo.
      const backdrop = panel.querySelector('.post-viewer-backdrop');
      if (backdrop) reveals.push(backdrop.animate(opacity, {duration: 280, easing: 'ease-in-out'}));
      reveals.push(card.animate(opacity, {...fade, pseudoElement: '::after'}));
      onCleanup(() => {
        animation.cancel();
        reveals.forEach(reveal => reveal.cancel());
      });
    }});

    effect(() => { this.composer.revision(); this.composerOpen.set(false); });
    effect(() => {
      if (!this.uploadRequested() || !this.ownProfile()) return;
      this.uploadRequested.set(false);
      if (this.composer.upload() || this.composer.failed()) this.openComposer();
      void this.router.navigate([], {relativeTo: this.route, queryParams: {upload: null}, queryParamsHandling: 'merge', replaceUrl: true});
    });
    effect(onCleanup => {
      const target = this.continuation()?.nativeElement;
      if (!target || !this.cursor() || this.loading() || this.refreshing() || this.loadingMore() || this.loadFailed()
        || this.reordering() || this.preparingReorder() || this.selectedPostID()
        || typeof IntersectionObserver === 'undefined') return;
      const observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) void this.loadMore();
      }, {rootMargin: '0px 0px 300px 0px'});
      observer.observe(target);
      onCleanup(() => observer.disconnect());
    });
    effect(() => {
      if (this.login.authenticated()) untracked(() => {
        if (this.draftNeedsSave) this.saveDraftInBackground();
      });
    });
    effect(() => {
      const userID = this.userID();
      const sort = this.sort();
      const direction = this.direction();
      if (userID) void this.load(false, ++this.loadSequence, sort, direction);
    });

    effect(() => {
      if (this.ownProfile()) untracked(() => void this.restoreDraftAndProcessing());
    });

    this.realtime.onEvent<{ userID?: unknown }>('post.posted')
      .pipe(takeUntilDestroyed())
      .subscribe((event) => {
        if (this.reordering() || this.preparingReorder()) return;
        if (typeof event.payload?.userID !== 'string' && this.ownProfile()) {
          this.postsService.invalidateProfilePosts(this.userID(), true);
        }
      });

    this.postsService.profilePostsChanged
      .pipe(takeUntilDestroyed())
      .subscribe(({userID, published}) => {
        if (
          userID === this.userID()
          && !this.reordering()
          && !this.preparingReorder()
        ) {
          this.countRevision.update(value => value + 1);
          void this.load(false, ++this.loadSequence, this.sort(), this.direction(), true, 1000, published);
        }
      });

    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        this.uploadRequested.set(params.get('upload') === 'open');
        const postID = params.get(POST_QUERY_PARAM);
        const viewerWasOpen = this.selectedPostID() !== null;
        this.selectedPostID.set(postID);

        if (postID && viewerWasOpen) {
          this.scrollSelectedPostIntoView();
        }
      });

    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      clearTimeout(this.retryTimer);
      this.cancelLongPressTracking();
      this.clearSuppressedPostClick();
      if (this.postActionsEntranceFrame !== undefined) {
        cancelAnimationFrame(this.postActionsEntranceFrame);
      }
      this.postActionsRef?.setCloseHandler((_result, finishClose) => finishClose());
      this.postActionsRef?.close();

    });
  }

  setSortOption(option: unknown): void {
    if (
      option !== 'curated' &&
      option !== 'newest' &&
      option !== 'oldest' &&
      option !== 'most-reactions' &&
      option !== 'least-reactions'
    ) {
      return;
    }
    this.sortOption.set(option);
  }

  retryLoad(): void {
    this.refresh();
  }

  refresh(): void {
    this.countRevision.update(value => value + 1);
    void this.load(false, ++this.loadSequence, this.sort(), this.direction(), true);
  }

  openComposer(): void {
    if (!this.ownProfile()) return;
    this.composerOpen.set(true);
  }

  onComposerDialogStateChanged(state: BrnDialogState): void {
    if (state === 'closed') this.editingVideo.set(null);
    this.composerOpen.set(state === 'open');
  }

  applyVideoEdit(item: ComposerFile, file: File): void {
    this.editingVideo.set(null);
    if (this.editingLocked() || !this.composerFiles().some(entry => entry.id === item.id)) return;
    URL.revokeObjectURL(item.previewUrl);
    // A new ID isolates this edit from callbacks for the previous draft revision.
    this.composerFiles.update(items => items.map(entry => entry.id === item.id
      ? {id: crypto.randomUUID(), file, previewUrl: '', processing: true} : entry));
    this.composer.edited = true;
    this.saveDraftInBackground();
  }

  openPost(postID: string): void {
    if (this.route.snapshot.queryParamMap.get(POST_QUERY_PARAM) === postID) {
      this.selectedPostID.set(postID);
      return;
    }

    void this.updatePostQueryParam(postID);
  }

  onPostTileClick(event: MouseEvent, post: ProfilePost): void {
    if (this.reordering()) {
      event.preventDefault();
      return;
    }
    if (this.suppressedPostClickID === post.postID) {
      event.preventDefault();
      event.stopPropagation();
      this.clearSuppressedPostClick();
      return;
    }

    const tile = event.currentTarget as HTMLElement;
    const image = tile?.querySelector('img');
    this.openingTile = image?.naturalWidth && image.naturalHeight && !this.prefersReducedMotion()
      ? {...this.transitionOrigin(tile), postID: post.postID, ratio: image.naturalWidth / image.naturalHeight}
      : undefined;
    this.openPost(post.postID);
  }

  onPostPointerDown(event: PointerEvent, post: ProfilePost): void {
    if (this.reordering()) return;
    if (event.pointerType !== 'touch' || !event.isPrimary || event.button !== 0) {
      return;
    }

    this.cancelLongPressTracking();
    this.longPressPointerID = event.pointerId;
    this.longPressStartX = event.clientX;
    this.longPressStartY = event.clientY;
    this.longPressTriggerElement = event.currentTarget as HTMLElement;
    this.longPressTriggerElement.setPointerCapture?.(event.pointerId);

    this.longPressTimeout = setTimeout(() => {
      this.longPressTimeout = null;
      this.openPostActions(post, this.longPressTriggerElement);
    }, this.longPressDuration);
  }

  onPostPointerMove(event: PointerEvent): void {
    if (event.pointerId !== this.longPressPointerID || !this.longPressTimeout) {
      return;
    }

    const movement = Math.hypot(
      event.clientX - this.longPressStartX,
      event.clientY - this.longPressStartY,
    );

    if (movement > 10) {
      this.cancelLongPressTracking();
    }
  }

  onPostPointerEnd(event: PointerEvent): void {
    if (event.pointerId === this.longPressPointerID) {
      this.cancelLongPressTracking();
    }
  }

  onPostContextMenu(event: MouseEvent): void {
    if (this.longPressTimeout || this.postActionsOpen()) {
      event.preventDefault();
    }
  }

  closePostActions(): Promise<void> {
    const ref = this.postActionsRef;
    if (!ref) return Promise.resolve();

    const closed = firstValueFrom(ref.afterClosed).then(() => undefined);
    ref.close();
    return closed;
  }

  async togglePinFromPostActions(): Promise<void> {
    const post = this.actionPost();
    if (!post || !this.ownProfile()) return;
    await this.closePostActions();
    await this.togglePin(post);
  }

  async changeAudienceFromPostActions(audience: PostAudience): Promise<void> {
    const post = this.actionPost();
    if (!post || !this.ownProfile()) return;
    await this.closePostActions();
    await this.changeAudience(post, audience);
  }

  async deleteFromPostActions(): Promise<void> {
    const post = this.actionPost();
    if (!post || !this.ownProfile()) return;
    await this.closePostActions();
    this.requestDelete(post);
  }

  async reportFromPostActions(): Promise<void> {
    const post = this.actionPost();
    if (!post || this.ownProfile()) return;
    await this.closePostActions();
    this.report(post);
  }

  async beginReordering(): Promise<void> {
    await this.closePostActions();
    if (!this.ownProfile() || !this.canReorder() || this.postUploadActive()) return;
    if (!this.posts().some((post) => !post.pinned)) {
      this.appNotifications.sendAppNotification({level: 'info', message: 'There are no unpinned posts to reorder.'});
      return;
    }
    if (this.posts().filter((post) => !post.pinned).length > 99) {
      this.appNotifications.sendAppNotification({level: 'error', message: 'Reorder mode supports up to 99 loaded posts at a time.'});
      return;
    }
    if (this.sortOption() !== 'curated') {
      this.preparingReorder.set(true);
      this.sortOption.set('curated');
      return;
    }
    this.activateReordering();
  }

  async beginReorderingFromPostMenu(): Promise<void> {
    this.closePost();
    await this.beginReordering();
  }

  reorderPosts(event: CdkDragDrop<readonly ProfilePost[]>): void {
    if (!this.reordering() || event.item.data.pinned) return;
    const targetIndex = Math.max(this.pinnedCount(), event.currentIndex);
    if (event.previousIndex === targetIndex) return;
    const next = [...this.posts()];
    moveItemInArray(next, event.previousIndex, targetIndex);
    this.posts.set(next);
  }

  async saveReordering(): Promise<boolean> {
    if (!this.reordering() || this.savingReorder()) return false;
    if (!this.hasReorderChanges()) {
      this.finishReordering();
      return true;
    }
    this.savingReorder.set(true);
    try {
      const reordered = await this.postsService.reorder(
        this.posts().filter((post) => !post.pinned),
      );
      const positions = new Map(reordered.map((item) => [item.postID, item.position]));
      this.posts.update((posts) => posts.map((post) => ({
        ...post,
        position: positions.get(post.postID) ?? post.position,
      })));
      this.postsService.invalidateProfilePosts(this.userID());
      this.finishReordering();
      this.appNotifications.sendAppNotification({level: 'success', message: 'Post order saved.'});
      return true;
    } catch (error) {reportError(error,'profile-posts.ts:506');
      this.appNotifications.sendAppNotification({level: 'error', message: error instanceof Error ? error.message : 'Post order could not be saved.'});
      return false;
    } finally {
      this.savingReorder.set(false);
    }
  }

  cancelReordering(): void {
    if (this.preparingReorder()) {
      this.preparingReorder.set(false);
      return;
    }
    if (!this.reordering() || this.savingReorder()) return;
    this.posts.set(this.reorderSnapshot);
    this.finishReordering();
  }

  onEscapeKey(event: Event): void {
    if ((!this.reordering() && !this.preparingReorder()) || this.savingReorder()) return;
    event.preventDefault();
    this.cancelReordering();
  }

  private postTileFrame(origin: PostActionTransitionOrigin & {ratio: number}, destination: DOMRect) {
    // The grid fills a cropped tile, while the viewer contains the entire photo.
    // Scale both axes equally and reveal the cropped edges as the photo expands.
    const scale = Math.max(origin.width / origin.ratio, origin.height)
      / Math.min(destination.width / origin.ratio, destination.height);
    const x = origin.left + origin.width / 2 - destination.left - destination.width / 2;
    const y = origin.top + origin.height / 2 - destination.top - destination.height / 2;
    const insetX = (destination.width - origin.width / scale) / 2;
    const insetY = (destination.height - origin.height / scale) / 2;
    const radius = (parseFloat(origin.borderRadius) || 0) / scale;
    return {
      transform: `translate(${x}px, ${y}px) scale(${scale})`,
      clipPath: `inset(${insetY}px ${insetX}px round ${radius}px)`,
    };
  }

  private animateViewerExit(): void {
    const postID = this.viewerFeed()?.visiblePostID();
    const panel = this.postViewer()?.nativeElement;
    if (!postID || !panel) return;
    const id = CSS.escape(postID);
    const tile = this.postGrid()?.nativeElement.querySelector<HTMLElement>(`[data-grid-post-id="${id}"]`);
    if (!tile) return;
    this.returnTile = tile;
    tile.scrollIntoView?.({block:'nearest', inline:'nearest', behavior:'instant'});
    if (this.prefersReducedMotion()) return;

    const card = panel.querySelector<HTMLElement>(`[data-post-id="${id}"]`);
    const slide = card?.querySelector<HTMLElement>('.post-media-slide');
    const photo = slide?.querySelector<HTMLElement>('media-display');
    const image = tile.querySelector('img');
    if (!card || !slide || !photo?.animate || !image?.naturalWidth || !image.naturalHeight) return;
    const origin = this.transitionOrigin(tile);
    const destination = slide.getBoundingClientRect();
    // A later carousel slide doesn't match the grid cover.
    if (!origin.width || !origin.height || !destination.width || !destination.height ||
        Math.abs(destination.left - card.getBoundingClientRect().left) > 1) return;
    const tileFrame = this.postTileFrame({...origin, ratio:image.naturalWidth / image.naturalHeight}, destination);
    const style = getComputedStyle(photo);
    photo.animate([{transform:style.transform, clipPath:style.clipPath === 'none' ? 'inset(0px round 0px)' : style.clipPath}, tileFrame],
      {duration:260, easing:'cubic-bezier(0.4, 0, 0.2, 1)', fill:'forwards'});
    const hide = [{opacity:1}, {opacity:0}];
    const timing: KeyframeAnimationOptions = {duration:110, easing:'ease-out', fill:'forwards'};
    card.querySelectorAll('.post-stats, .post-media-actions, .post-media-dots, .post-card__body')
      .forEach(control => control.animate(hide, timing));
    card.animate(hide, {...timing, pseudoElement:'::after'});
  }

  restoreViewerFocus(): void {
    this.returnTile?.focus({preventScroll:true});
    this.returnTile = undefined;
  }

  closePost(): void {
    this.openingTile = undefined;
    this.selectedPostID.set(null);

    if (this.route.snapshot.queryParamMap.has(POST_QUERY_PARAM)) {
      void this.updatePostQueryParam(null, true);
    }
  }

  onViewerDialogStateChanged(state: BrnDialogState): void {
    if (state === 'open') {
      this.scrollSelectedPostIntoView();
    } else if (state === 'closed') {
      this.animateViewerExit();
      this.closePost();
    }
  }

  async loadMore(): Promise<void> {
    if (!this.cursor() || this.refreshing() || this.loadingMore()) return;
    await this.load(true, this.loadSequence, this.sort(), this.direction());
  }

  requestLoadMore(): void {
    if (this.reordering()) {
      this.paginationWarningState.set('open');
      return;
    }
    void this.loadMore();
  }

  onPaginationWarningStateChanged(state: BrnDialogState): void {
    this.paginationWarningState.set(state);
  }

  discardReorderingAndLoadMore(): void {
    this.cancelReordering();
    this.paginationWarningState.set('closed');
    void this.loadMore();
  }

  async saveReorderingAndLoadMore(): Promise<void> {
    if (await this.saveReordering()) {
      this.paginationWarningState.set('closed');
      await this.loadMore();
    }
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.addFiles(Array.from(input.files ?? []));
    input.value = '';
  }

  addFiles(files: readonly File[]): void {
    if (this.editingLocked()) return;
    this.composer.edited = true;
    const available = MAX_POST_MEDIA - this.composerFiles().length;
    const supported = files.map(file => {
      const generic = !file.type || file.type === 'application/octet-stream';
      const type = imageInputType(file.name, file.type) ?? (generic && /\.mov$/i.test(file.name) ? 'video/quicktime' : undefined);
      if (type === file.type) return file;
      return type ? new File([file], file.name, {type, lastModified: file.lastModified}) : file;
    }).filter(file => (ACCEPTED_MEDIA_MIME_TYPES as readonly string[]).includes(file.type));
    const accepted = supported.slice(0, available);
    if (supported.length < files.length) {
      this.appNotifications.sendAppNotification({level: 'warning', message: 'Some files are not supported images or videos.'});
    }
    if (supported.length > available) {
      this.appNotifications.sendAppNotification({level: 'warning', message: `A post can contain up to ${MAX_POST_MEDIA} images or videos.`});
    }
    this.composerFiles.update((current) => [
      ...current,
      ...accepted.map((file) => ({
        id: crypto.randomUUID(),
        file,
        previewUrl: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/apng'].includes(file.type)
          && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '',
        processing: true,
      })),
    ]);
    this.composerOpen.set(true);
    this.saveDraftInBackground();
  }

  removeComposerFile(id: string): void {
    if (this.editingLocked()) return;
    this.composer.edited = true;
    const item = this.composerFiles().find((candidate) => candidate.id === id);
    if (item) URL.revokeObjectURL(item.previewUrl);
    this.composerFiles.update((items) => items.filter((candidate) => candidate.id !== id));
    this.saveDraftInBackground();
  }

  reorderComposerMedia(event: CdkDragDrop<readonly ComposerFile[]>): void {
    if (this.editingLocked()) return;
    if (event.previousContainer !== event.container || event.previousIndex === event.currentIndex) {
      return;
    }
    this.composerFiles.update((items) => {
      const reordered = [...items];
      moveItemInArray(reordered, event.previousIndex, event.currentIndex);
      return reordered;
    });
    this.saveDraftInBackground();
  }

  setAudience(audience: PostAudience): void {
    if (this.editingLocked()) return;
    this.composer.edited = true;
    this.composerModel.update((model) => ({ ...model, audience }));
    this.saveDraftInBackground();
  }

  onDescriptionInput(description: string): void {
    if (this.editingLocked()) return;
    this.composer.edited = true;
    this.composerModel.update(model => ({...model, description}));
    this.saveDraftInBackground();
  }

  async saveDraft(): Promise<void> {
    if (this.editingLocked() || !this.hasDraftTile() || this.hasOversizedVideo()) return;
    const session = this.api.sessionToken();
    this.composer.saving.set(true);
    try {
      await this.persistDraft();
      if (session === this.api.sessionToken()) this.composerOpen.set(false);
    } catch (error) {
      if (session === this.api.sessionToken()) this.appNotifications.sendAppNotification({level:'error', message:'Your draft could not be saved. Try again.'});
    } finally {
      if (session === this.api.sessionToken()) this.composer.saving.set(false);
    }
  }

  cancelUpload(discard = false): void {
    if (!this.composer.committing()) this.composer.upload()?.abort(discard ? 'discard' : 'keep');
  }

  async discardDraft(): Promise<void> {
    if (this.editingLocked()) return;
    const session = this.api.sessionToken();
    this.composer.saving.set(true);
    try {
      await this.composer.writes;
      if (session !== this.api.sessionToken()) return;
      await this.drafts.clear();
      if (session === this.api.sessionToken()) this.composer.reset(this.globalPostsPermission() === 'anyone' ? 'anyone' : 'followers');
    } catch {
      if (session === this.api.sessionToken()) this.appNotifications.sendAppNotification({level:'error', message:'Your draft could not be deleted. Try again.'});
    } finally {
      if (session === this.api.sessionToken()) this.composer.saving.set(false);
    }
  }

  async publish(): Promise<void> {
    if (!this.canSubmit()) return;
    const session = this.api.sessionToken();
    const requireSession = () => {
      if (session !== this.api.sessionToken()) throw new Error('The post account session changed.');
    };
    this.uploadFailed.set(false);
    const controller = new AbortController();
    this.composer.upload.set(controller);
    const files = this.composerFiles().map((item) => item.file);
    this.composerFiles.update(items => items.map(item => ({...item, uploadPercent: undefined})));
    this.postNotifications.beginUpload(files);
    try {
      await this.persistDraft();
      controller.signal.throwIfAborted();
      const draft = await this.drafts.load();
      controller.signal.throwIfAborted();
      requireSession();
      if (!draft) throw Error('The saved post draft is unavailable.');
      await this.postsService.publishFiles(draft.id, draft.description, draft.audience,
        draft.media.map(item => new File([item.blob], item.name, {type: item.type})), draft,
        (percent, index, filePercent) => {
          requireSession();
          this.postNotifications.updateUploadProgress(percent);
          if (index !== undefined && filePercent !== undefined) {
            this.composerFiles.update(items => items.map((item, i) => i === index
              ? {...item, uploadPercent: filePercent} : item));
          }
        }, controller.signal, () => this.composer.committing.set(true));
      requireSession();
      this.composerOpen.set(false);
      await this.postNotifications.complete();
      requireSession();
      this.composer.reset(this.globalPostsPermission() === 'anyone' ? 'anyone' : 'followers');
    } catch (error) {
      if (session !== this.api.sessionToken()) return;
      if (controller.signal.aborted) {
        this.postNotifications.cancelledUpload();
        if (controller.signal.reason === 'discard') {
          try {
            await this.drafts.clear();
            requireSession();
            this.composer.reset(this.globalPostsPermission() === 'anyone' ? 'anyone' : 'followers');
          } catch {
            if (session === this.api.sessionToken()) this.appNotifications.sendAppNotification({level:'error', message:'Upload stopped. Your draft could not be deleted.'});
          }
        }
        return;
      }
      reportError(error,'profile-posts.publish');
      this.uploadFailed.set(true);
      this.postNotifications.recoverAfterUploadFailure(error);
      this.appNotifications.sendAppNotification({level: 'error', message: error instanceof Error ? error.message : 'The post could not be uploaded.'});
    } finally {
      if (this.composer.upload() === controller) {
        this.composer.committing.set(false);
        this.composer.upload.set(null);
      }
    }
  }

  async togglePin(post: ProfilePost): Promise<void> {
    await this.mutate(post, async () => {
      const updated = await this.postsService.setPinned(post.postID, !post.pinned, post);
      this.replace(updated);
      await this.load(false, ++this.loadSequence, this.sort(), this.direction());
    }, post.pinned ? 'Post unpinned.' : 'Post pinned.');
  }

  async changeAudience(post: ProfilePost, audience: PostAudience): Promise<void> {
    if (post.audience === audience) return;
    await this.mutate(post, async () => this.replace(await this.postsService.setAudience(post.postID, audience, post)), 'Audience updated.');
  }

  requestDelete(post: ProfilePost): void {
    if (this.mutatingPostID()) return;
    this.postPendingDeletion.set(post);
    this.deleteDialogState.set('open');
  }

  onDeleteDialogStateChanged(state: BrnDialogState): void {
    if (state === 'closed' && this.mutatingPostID()) {
      this.deleteDialogState.set('open');
      return;
    }

    this.deleteDialogState.set(state);
    if (state === 'closed') this.postPendingDeletion.set(null);
  }

  async confirmDelete(): Promise<void> {
    const post = this.postPendingDeletion();
    if (!post) return;
    const wasSelected = this.selectedPostID() === post.postID;

    const deleted = await this.mutate(post, async () => {
      await this.postsService.remove(post.postID, post);
      this.postsService.invalidateProfilePosts(post.userID);
      this.posts.update((items) => items.filter((item) => item.postID !== post.postID));
      if (this.visibleCount.hasValue()) this.visibleCount.set(Math.max(0, this.visibleCount.value() - 1));
      else this.countRevision.update(value => value + 1);
      if (wasSelected) this.closePost();
    }, 'Post deleted.');

    if (deleted) {
      this.postPendingDeletion.set(null);
      this.deleteDialogState.set('closed');
    }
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

  private async mutate(post: ProfilePost, action: () => Promise<void>, success: string): Promise<boolean> {
    if (this.mutatingPostID()) return false;
    this.mutatingPostID.set(post.postID);
    try {
      await action();
      this.appNotifications.sendAppNotification({level: 'success', message: success});
      return true;
    } catch (error) {reportError(error,'profile-posts.ts:762');
      this.appNotifications.sendAppNotification({level: 'error', message: error instanceof Error ? error.message : 'Unable to update this post.'});
      return false;
    } finally {
      this.mutatingPostID.set(null);
    }
  }

  private replace(post: ProfilePost): void {
    this.posts.update((items) => items.map((item) => (item.postID === post.postID ? post : item)));
  }

  sharePost(post: ProfilePost): void {
    if (!post.sharingEnabled || (this.ownProfile() && !this.postSharingEnabled())) {
      return;
    }
    this.postToShare.set(post);
    const content: ShareableContent = { kind: 'post', post };

    if (this.isMobileViewport()) {
      this.mobilePostShareDrawerRef?.open(content);
      return;
    }

    const ref = this.overlays.openDialog(ForwardMessageDialogComponent, {
      panelClass: 'forward-message-overlay',
      width: 'min(720px, calc(100vw - 32px))',
      maxHeight: 'calc(100vh - 32px)',
      ariaLabel: 'Share post',
      data: { content },
    });
    void firstValueFrom(ref.afterClosed).then((message) => {
      if (message) {
        this.incrementShareCount(post.postID);
      }
    });
  }

  recordCompletedShare(content: ShareableContent): void {
    if (content.kind === 'post') {
      this.incrementShareCount(content.post.postID);
    }
  }

  shareFromPostActions(): void {
    const post = this.actionPost();
    const ref = this.postActionsRef;
    if (!post) return;

    this.closePostActions();
    if (!ref) {
      this.sharePost(post);
      return;
    }
    void firstValueFrom(ref.afterClosed).then(() => this.sharePost(post));
  }

  private isMobileViewport(): boolean {
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 639px)').matches;
  }

  private incrementShareCount(postID: string): void {
    this.posts.update((posts) => posts.map((post) => post.postID === postID
      ? { ...post, shareCount: post.shareCount + 1 }
      : post));
  }

  private openPostActions(post: ProfilePost, anchor?: HTMLElement): void {
    const content = this.postActionsDrawerRef;
    if (!anchor || !content || this.postActionsRef) return;

    this.suppressPostClick(post.postID);
    this.actionPost.set(post);
    this.postActionsAnchor = anchor;
    this.postActionsOrigin = this.transitionOrigin(anchor);

    const ref = this.overlays.openDialog(content, {
      position: 'center',
      viewportMargin: 0,
      panelClass: 'post-actions-overlay',
      width: '100dvw',
      maxWidth: '100dvw',
      height: '100dvh',
      maxHeight: '100dvh',
      closeOnBackdrop: true,
      closeOnEscape: true,
      backdrop: {
        darken: true,
        opacity: 0.72,
        blur: 8,
      },
      ariaLabel: 'Post actions',
    });

    ref.setCloseHandler((_result, finishClose) => {
      this.animatePostActionsClosed(post.postID, finishClose);
    });
    this.postActionsRef = ref;
    this.postActionsOpen.set(true);
    this.triggerLongPressHaptic();
    this.schedulePostActionsEntrance(post.postID);

    ref.afterClosed.subscribe(() => {
      if (this.postActionsRef === ref) {
        if (this.postActionsEntranceFrame !== undefined) {
          cancelAnimationFrame(this.postActionsEntranceFrame);
          this.postActionsEntranceFrame = undefined;
        }
        this.postActionsRef = undefined;
        this.postActionsAnchor = undefined;
        this.postActionsOrigin = undefined;
        this.postActionsClosing = false;
        this.postActionsOpen.set(false);
        this.actionPost.set(null);
      }
    });
  }

  private schedulePostActionsEntrance(postID: string): void {
    if (this.prefersReducedMotion()) return;

    this.postActionsEntranceFrame = requestAnimationFrame(() => {
      this.postActionsEntranceFrame = undefined;
      const preview = this.postActionsElement('preview', postID);
      const drawer = this.postActionsElement('drawer', postID);
      const origin = this.postActionsOrigin;
      if (!preview || !origin || typeof preview.animate !== 'function') return;

      const destination = preview.getBoundingClientRect();
      const destinationRadius = getComputedStyle(preview).borderRadius;
      const previewAnimation = preview.animate([
        {
          borderRadius: origin.borderRadius,
          opacity: 0.92,
          transform: this.transitionTransform(origin, destination),
        },
        {
          borderRadius: destinationRadius,
          opacity: 1,
          transform: 'none',
        },
      ], {
        duration: 300,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
      });
      void previewAnimation.finished
        .catch((caughtError) => {reportError(caughtError,'profile-posts.ts:910');return undefined;})
        .then(() => previewAnimation.cancel());

      if (drawer && typeof drawer.animate === 'function') {
        const drawerAnimation = drawer.animate([
          { opacity: 0, transform: 'translateY(2rem)' },
          { opacity: 1, transform: 'none' },
        ], {
          duration: 240,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'both',
        });
        void drawerAnimation.finished
          .catch((caughtError) => {reportError(caughtError,'profile-posts.ts:923');return undefined;})
          .then(() => drawerAnimation.cancel());
      }
    });
  }

  private animatePostActionsClosed(postID: string, finishClose: () => void): void {
    if (this.postActionsClosing) return;
    this.postActionsClosing = true;

    if (this.postActionsEntranceFrame !== undefined) {
      cancelAnimationFrame(this.postActionsEntranceFrame);
      this.postActionsEntranceFrame = undefined;
    }

    const preview = this.postActionsElement('preview', postID);
    const drawer = this.postActionsElement('drawer', postID);
    const origin = this.currentTransitionOrigin();
    if (
      this.prefersReducedMotion()
      || !preview
      || !origin
      || typeof preview.animate !== 'function'
    ) {
      finishClose();
      return;
    }

    const previewStyle = getComputedStyle(preview);
    const currentTransform = previewStyle.transform;
    const currentOpacity = previewStyle.opacity;
    preview.getAnimations?.().forEach((animation) => animation.cancel());
    const destination = preview.getBoundingClientRect();
    const animations: Animation[] = [preview.animate([
      {
        borderRadius: previewStyle.borderRadius,
        opacity: currentOpacity,
        transform: currentTransform,
      },
      {
        borderRadius: origin.borderRadius,
        opacity: 0.92,
        transform: this.transitionTransform(origin, destination),
      },
    ], {
      duration: 260,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
      fill: 'both',
    })];

    if (drawer && typeof drawer.animate === 'function') {
      const drawerStyle = getComputedStyle(drawer);
      drawer.getAnimations?.().forEach((animation) => animation.cancel());
      animations.push(drawer.animate([
        { opacity: drawerStyle.opacity, transform: drawerStyle.transform },
        { opacity: 0, transform: 'translateY(2rem)' },
      ], {
        duration: 200,
        easing: 'cubic-bezier(0.4, 0, 1, 1)',
        fill: 'both',
      }));
    }

    void Promise.all(animations.map((animation) => animation.finished.catch((caughtError) => {reportError(caughtError,'profile-posts.ts:987');return undefined;})))
      .then(() => finishClose());
  }

  private postActionsElement(kind: 'preview' | 'drawer', postID: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(`[data-post-actions-${kind}="${postID}"]`);
  }

  private currentTransitionOrigin(): PostActionTransitionOrigin | undefined {
    const anchor = this.postActionsAnchor;
    return anchor?.isConnected ? this.transitionOrigin(anchor) : this.postActionsOrigin;
  }

  private transitionOrigin(element: HTMLElement): PostActionTransitionOrigin {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      borderRadius: getComputedStyle(element).borderRadius,
    };
  }

  private transitionTransform(
    origin: Pick<PostActionTransitionOrigin, 'left' | 'top' | 'width' | 'height'>,
    destination: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  ): string {
    const translateX = origin.left + origin.width / 2 - (destination.left + destination.width / 2);
    const translateY = origin.top + origin.height / 2 - (destination.top + destination.height / 2);
    const scaleX = destination.width > 0 ? origin.width / destination.width : 1;
    const scaleY = destination.height > 0 ? origin.height / destination.height : 1;
    return `translate3d(${translateX}px, ${translateY}px, 0) scale(${scaleX}, ${scaleY})`;
  }

  private prefersReducedMotion(): boolean {
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  private triggerLongPressHaptic(): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(this.longPressHapticDuration);
    }
  }

  private cancelLongPressTracking(): void {
    if (this.longPressTimeout) {
      clearTimeout(this.longPressTimeout);
      this.longPressTimeout = null;
    }

    if (
      this.longPressTriggerElement
      && this.longPressPointerID !== null
      && this.longPressTriggerElement.hasPointerCapture?.(this.longPressPointerID)
    ) {
      this.longPressTriggerElement.releasePointerCapture(this.longPressPointerID);
    }

    this.longPressPointerID = null;
    this.longPressTriggerElement = undefined;
  }

  private suppressPostClick(postID: string): void {
    this.clearSuppressedPostClick();
    this.suppressedPostClickID = postID;
    this.suppressedPostClickTimeout = setTimeout(() => {
      this.suppressedPostClickID = undefined;
      this.suppressedPostClickTimeout = null;
    }, 750);
  }

  private clearSuppressedPostClick(): void {
    if (this.suppressedPostClickTimeout) {
      clearTimeout(this.suppressedPostClickTimeout);
      this.suppressedPostClickTimeout = null;
    }
    this.suppressedPostClickID = undefined;
  }

  private activateReordering(): void {
    this.preparingReorder.set(false);
    this.reorderSnapshot = [...this.posts()];
    this.reordering.set(true);
  }

  private finishReordering(): void {
    this.reordering.set(false);
    this.paginationWarningState.set('closed');
    this.reorderSnapshot = [];
  }

  private async load(
    append: boolean,
    sequence: number,
    sort: PostSort,
    direction: PostSortDirection,
    force = false,
    retryDelay = 1000,
    published = false,
  ): Promise<void> {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    const userID = this.userID();
    const postsKey = JSON.stringify([userID, sort, direction]);
    const ahead = this.nextListing;
    this.nextListing = undefined;
    const keepVisible = force && this.loadedPostsKey === postsKey;
    append ? this.loadingMore.set(true) : this.loading.set(!keepVisible);
    if (!append) {
      this.refreshing.set(true);
      this.loadFailed.set(false);
      this.postsPrivate.set(false);
      if (!keepVisible) this.cursor.set(null);
    }
    try {
      const response = published && keepVisible
        ? await this.postsService.listAfterPublication(userID, this.posts(), sort, direction, PROFILE_POST_PAGE_SIZE)
        : await this.postsService.list(userID, {
          listing: append && ahead?.sequence === sequence && ahead.session === this.api.sessionToken() && ahead.cursor === this.cursor()
            ? ahead.listing : undefined,
          cursor: append ? this.cursor() : null,
          limit: PROFILE_POST_PAGE_SIZE,
          sort,
          direction,
          force,
        });
      if (sequence !== this.loadSequence) return;
      this.loadedPostsKey = postsKey;
      const page = append ? response.items : [...response.pinnedItems, ...response.items];
      this.posts.update((current) => append ? this.merge(current, page) : page);
      this.cursor.set(response.cursor);
      if (!append && this.preparingReorder() && sort === 'curated') {
        this.activateReordering();
      }
      if (!append && this.selectedPostID()) {
        this.scrollSelectedPostIntoView();
      }
    } catch (error) {
      if (sequence !== this.loadSequence || this.destroyed) return;
      if ((error instanceof CentralHostError || error instanceof ApiError) && error.status === 503) {
        if (retryDelay === 1000) reportError(error,'profile-posts.ts:1113');
        this.retryTimer = setTimeout(() => {
          if (sequence === this.loadSequence && !this.destroyed) {
            void this.load(append, sequence, sort, direction, force, Math.min(retryDelay * 2, 15000), published);
          }
        }, retryDelay);
        return;
      }
      reportError(error,'profile-posts.ts:1113');
      const privatePosts = error instanceof ApiError && error.status === 403;
      this.postsPrivate.set(privatePosts);
      this.loadFailed.set(!privatePosts && !keepVisible);
      if (!append && (!keepVisible || privatePosts)) {
        this.posts.set([]);
        this.loadedPostsKey = null;
      }
      if (keepVisible && !privatePosts) {
        this.appNotifications.sendAppNotification({level: 'error', message: 'Posts could not be refreshed. Please try again.'});
      }
      if (this.preparingReorder()) {
        this.preparingReorder.set(false);
        this.appNotifications.sendAppNotification({level: 'error', message: 'Curated posts could not be loaded for reordering.'});
      }
    } finally {
      if (sequence === this.loadSequence && this.retryTimer === undefined) {
        this.refreshing.set(false);
        this.loading.set(false);
        this.loadingMore.set(false);
      }
    }
  }

  private merge(current: readonly ProfilePost[], next: readonly ProfilePost[]): readonly ProfilePost[] {
    const values = new Map(current.map((post) => [post.postID, post]));
    next.forEach((post) => values.set(post.postID, post));
    return [...values.values()];
  }

  private scrollSelectedPostIntoView(): void {
    requestAnimationFrame(() => {
      const postID = this.selectedPostID();
      if (!postID) return;

      document.getElementById(`post-${postID}`)?.scrollIntoView({
        behavior: 'auto',
        block: 'start',
      });
    });
  }

  private updatePostQueryParam(postID: string | null, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [POST_QUERY_PARAM]: postID },
      queryParamsHandling: 'merge',
      replaceUrl,
    });
  }

  private async restoreDraftAndProcessing(): Promise<void> {
    const session = this.api.sessionToken();
    const [draft, settings] = await Promise.all([
      (this.composer.edited ? Promise.resolve(null) : this.drafts.load()).catch((caughtError) => {reportError(caughtError,'profile-posts.ts:1163');return null;}),
      this.settings.getOwnUserSettings().catch((caughtError) => {reportError(caughtError,'profile-posts.ts:1164');return null;}),
    ]);
    if (this.destroyed || session !== this.api.sessionToken()) return;
    if (draft && !this.composer.edited && this.composerFiles().length === 0) {
      this.composerModel.set({
        description: draft.description,
        nsfw: draft.nsfw === true,
        spoilered: draft.spoilered === true,
        audience: settings?.postsPermission === 'anyone' ? draft.audience : 'followers',
      });
      this.composerFiles.set(draft.media.map((item) => {
        const file = this.drafts.restoredFile(item);
        return { id: item.id, file, previewUrl: URL.createObjectURL(file) };
      }));
    }
    if (settings) {
      this.globalPostsPermission.set(settings.postsPermission);
      this.postSharingEnabled.set(settings.postSharingEnabled ?? true);
    }
    if (!draft && !this.composer.edited && settings?.postsPermission !== 'anyone') {
      this.composerModel.update((model) => ({ ...model, audience: 'followers' }));
    }
  }

  private async persistDraft(): Promise<void> {
    const session = this.api.sessionToken();
    // Capture the edit while the composer owns it. Saving belongs to the
    // signed-in session and can finish after navigation destroys this view.
    const model = this.composerModel();
    const media = this.composerFiles().map(({id, file, previewUrl}) => ({
      id, name: file.name, type: file.type, blob: file, hasPreview: !!previewUrl,
    }));
    const save = async () => {
      if (session !== this.api.sessionToken()) throw new Error('The draft account session changed.');
      const existing = await this.drafts.loadMetadata();
      if (session !== this.api.sessionToken()) throw new Error('The draft account session changed.');
      const now = Date.now();
      const draft: PostDraft = {
        ...model, media,
        id: existing?.id ?? crypto.randomUUID(),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      await this.drafts.save(draft, (id, asset) => {
        if (session !== this.api.sessionToken()) return;
        this.composerFiles.update(items => items.map(item => item.id === id
          ? {...item, previewUrl: asset ? protocolMediaUrl(asset.url) : item.previewUrl, processing: false, failed: false} : item));
      }, (id, progressLabel) => {
        if (session !== this.api.sessionToken()) return;
        this.composerFiles.update(items => items.map(item => item.id === id && item.processing
          ? {...item, progressLabel} : item));
      }, (id, error) => {
        if (session !== this.api.sessionToken()) return;
        this.composerFiles.update(items => items.map(item => {
          if (item.id !== id) return item;
          const tooLarge = error instanceof VideoTooLarge;
          const previewUrl = tooLarge && !item.previewUrl ? URL.createObjectURL(item.file) : item.previewUrl;
          return {...item, previewUrl, processing: false, failed: true, tooLarge};
        }));
      });
    };
    const pending = this.composer.writes.then(save);
    this.composer.writes = pending.catch(() => {});
    await pending;
  }

  retryComposerMedia(): void {
    this.composerFiles.update(items => items.map(item => item.failed && !item.tooLarge
      ? {...item, failed: false, processing: true} : item));
    this.saveDraftInBackground();
  }

  private saveDraftInBackground(): void {
    this.draftNeedsSave = true;
    if (!this.login.authenticated()) return;
    this.draftNeedsSave = false;
    const session = this.api.sessionToken();
    const attempted = new Set(this.composerFiles().map(item => item.id));
    void this.persistDraft().catch(error => {reportError(error,'profile-posts.ts:1209');
      if (!this.destroyed && session === this.api.sessionToken()) {
        this.draftNeedsSave = true;
        if (!this.login.authenticated()) return;
        this.composerFiles.update(items => items.map(item => attempted.has(item.id) && item.processing
          ? {...item, processing: false, failed: true} : item));
        if (error instanceof Error && error.cause instanceof VideoTooLarge) return;
        this.appNotifications.sendAppNotification({level: 'error', message: error instanceof Error ? error.message : 'Your draft could not be saved.'});
      }
    });
  }

}
