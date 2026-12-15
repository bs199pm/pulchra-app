import {reportError} from '../report-error';
import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {AppNotificationService} from '@core/services/app-notification.service';

import { RealtimeService } from '../realtime.service';
import { ApiService } from '../api.service';
import type { EpochSecond } from '../../types/datetime.types';
import { nowEpochSecond, toEpochSecond } from '../../utils/datetime.utils';
import { PostDraftService } from './post-draft.service';
import {
  PostService,
  type PostMediaItem,
  type PostMediaProcessingStage,
  type ProfilePost,
} from './post.service';

interface PostProgressMediaEvent {
  mediaID?: unknown;
  position?: unknown;
  progress?: unknown;
  stage?: unknown;
  updatedAt?: unknown;
}

interface PostProgressEvent {
  postID?: unknown;
  progress?: unknown;
  media?: PostProgressMediaEvent;
}

interface PostFailureEvent extends PostProgressEvent {
  mediaID?: unknown;
  reason?: unknown;
}

export interface PostProcessingFailure {
  readonly postID: string;
  readonly mediaID?: string;
  readonly message: string;
}

const STALLED_AFTER_SECONDS = 5 * 60;

@Injectable({ providedIn: 'root' })
export class PostNotificationService {
  private readonly appNotifications = inject(AppNotificationService);
  private readonly api = inject(ApiService);
  private readonly realtime = inject(RealtimeService);
  private readonly posts = inject(PostService);
  private readonly drafts = inject(PostDraftService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly processingPostState = signal<ProfilePost | null>(null);
  private readonly processingMediaState = signal<readonly PostMediaItem[]>([]);
  private readonly failureState = signal<PostProcessingFailure | null>(null);
  private readonly stalledMediaIDState = signal<ReadonlySet<string>>(new Set());
  private readonly mediaPreviewUrlState = signal<ReadonlyMap<number, string>>(new Map());
  private readonly uploadProgressState = signal(0);
  private readonly uploadingState = signal(false);
  private readonly recoveringMediaIDState = signal<string | null>(null);
  private readonly removingMediaIDState = signal<string | null>(null);
  private readonly cancellingState = signal(false);
  private stallTimer?: number;
  private started = false;

  readonly processingPost = this.processingPostState.asReadonly();
  readonly mediaItems = this.processingMediaState.asReadonly();
  readonly failure = this.failureState.asReadonly();
  readonly stalledMediaIDs = this.stalledMediaIDState.asReadonly();
  readonly mediaPreviewUrls = this.mediaPreviewUrlState.asReadonly();
  readonly uploadProgress = this.uploadProgressState.asReadonly();
  readonly uploading = this.uploadingState.asReadonly();
  readonly recoveringMediaID = this.recoveringMediaIDState.asReadonly();
  readonly removingMediaID = this.removingMediaIDState.asReadonly();
  readonly cancelling = this.cancellingState.asReadonly();
  readonly active = computed(() => this.uploadingState() || this.processingPostState() !== null);
  readonly visible = computed(() => this.active() || this.failureState() !== null);
  readonly progress = computed(() => Math.max(
    this.uploadProgressState(),
    this.processingPostState()?.progress ?? 0,
  ));

  constructor() {
    this.api.sessionChanged.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.stop());
    this.realtime.onEvent<{postID?: unknown; userID?: unknown}>('post.posted')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        const post = this.processingPostState();
        if (post && event.payload?.postID === post.postID && event.payload?.userID === post.userID) void this.complete();
      });

    this.realtime.onEvent<PostFailureEvent>('post.failed')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => this.applyFailure(event.payload));

    this.realtime.onEvent<PostProgressEvent>('post.processing.updated')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => this.applyProgress(event.payload));

    this.destroyRef.onDestroy(() => this.clearStallTimer());
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    void this.restoreProcessingPost();
  }

  stop(): void {
    this.started = false;
    this.clearStatus();
  }

  beginUpload(files: readonly (File | Blob)[] = []): void {
    this.failureState.set(null);
    this.processingMediaState.set([]);
    this.stalledMediaIDState.set(new Set());
    this.setMediaPreviews(files);
    this.uploadProgressState.set(0);
    this.uploadingState.set(true);
    this.refreshStallSchedule();
  }

  setProcessingPost(post: ProfilePost): void {
    this.processingPostState.set(post);
    this.processingMediaState.set(post.media);
    this.refreshStallSchedule();
  }

  updateUploadProgress(progress: number): void {
    this.uploadProgressState.set(Math.min(100, Math.max(0, Math.round(progress))));
  }

  markMediaUploading(mediaID: string): void {
    this.updateMedia(mediaID, {
      processingStage: 'uploading',
      processingUpdatedAt: nowEpochSecond() as EpochSecond,
    });
  }

  updateMediaUploadProgress(mediaID: string, progress: number): void {
    this.updateMedia(mediaID, {
      processingProgress: Math.min(40, Math.max(0, Math.round(progress))),
      processingStage: 'uploading',
      processingUpdatedAt: nowEpochSecond() as EpochSecond,
    });
  }

  markMediaUploaded(mediaID: string): void {
    this.updateMedia(mediaID, {
      processingProgress: 40,
      processingStage: 'uploaded',
      processingUpdatedAt: nowEpochSecond() as EpochSecond,
    });
  }

  markMediaUploadFailed(mediaID: string): void {
    this.updateMedia(mediaID, {
      processingStage: 'failed',
      processingUpdatedAt: nowEpochSecond() as EpochSecond,
    });
  }

  cancelledUpload(): void {
    this.clearStatus();
  }

  finishUpload(): void {
    this.uploadProgressState.set(40);
    this.uploadingState.set(false);
    this.refreshStallSchedule();
  }

  recoverAfterUploadFailure(error?: unknown): ProfilePost | null {
    this.uploadingState.set(false);
    const activePost = this.processingPostState();
    const failedMedia = this.processingMediaState().find(
      (item) => item.processingStage === 'failed',
    );
    if (activePost) {
      this.failureState.set({
        postID: activePost.postID,
        ...(failedMedia ? { mediaID: failedMedia.mediaID } : {}),
        message: error instanceof Error ? error.message : 'A media upload failed.',
      });
    } else {
      this.clearStatus();
    }
    this.refreshStallSchedule();
    return activePost;
  }

  confirmProcessingEnded(postID: string): void {
    if (this.processingPostState()?.postID === postID) {
      this.processingPostState.set(null);
    }
    this.uploadingState.set(false);
    this.refreshStallSchedule();
  }

  dismissFailure(): void {
    if (this.active()) return;
    this.failureState.set(null);
    this.processingMediaState.set([]);
    this.stalledMediaIDState.set(new Set());
    this.clearStallTimer();
  }

  async retryMedia(item: PostMediaItem): Promise<void> {
    const post = this.processingPostState();
    if (!post || this.recoveringMediaIDState() || this.removingMediaIDState() || this.cancellingState()) return;
    this.recoveringMediaIDState.set(item.mediaID);
    try {
      const draft = await this.drafts.load();
      if (!draft) throw Error('The saved post draft is unavailable.');
      const files = draft.media.map(media => new File([media.blob], media.name, {type: media.type}));
      await this.posts.publishFiles(draft.id, draft.description, draft.audience, files, draft,
        progress => this.updateUploadProgress(progress));
      await this.complete(false);
      this.appNotifications.sendAppNotification({level: 'success', message: `${this.mediaLabel(item)} is being retried.`});
    } catch (error) {reportError(error,'post-notification.service.ts:226');
      this.markMediaUploadFailed(item.mediaID);
      this.failureState.set({
        postID: post.postID,
        mediaID: item.mediaID,
        message: error instanceof Error ? error.message : 'The media item could not be retried.',
      });
      this.appNotifications.sendAppNotification({level: 'error', message: error instanceof Error ? error.message : 'The media item could not be retried.'});
    } finally {
      this.recoveringMediaIDState.set(null);
    }
  }

  async removeMedia(item: PostMediaItem): Promise<void> {
    const post = this.processingPostState();
    if (!post || this.recoveringMediaIDState() || this.removingMediaIDState() || this.cancellingState()) return;
    this.removingMediaIDState.set(item.mediaID);
    try {
      const updated = await this.posts.removeMedia(post.postID, item.mediaID);
      if (updated === null) this.clearStatus();
      else this.setProcessingPost(updated);
      if (this.failureState()?.mediaID === item.mediaID) this.failureState.set(null);
      this.appNotifications.sendAppNotification({level: 'success', message: `${this.mediaLabel(item)} was removed from the post.`});
    } catch (error) {reportError(error,'post-notification.service.ts:249');
      this.appNotifications.sendAppNotification({level: 'error', message: error instanceof Error ? error.message : 'The media item could not be removed.'});
    } finally {
      this.removingMediaIDState.set(null);
    }
  }

  async cancelPost(): Promise<void> {
    const post = this.processingPostState();
    if (!post || this.recoveringMediaIDState() || this.removingMediaIDState() || this.cancellingState()) return;
    this.cancellingState.set(true);
    try {
      await this.posts.remove(post.postID, post);
      this.clearStatus();
      this.appNotifications.sendAppNotification({level: 'success', message: 'Post cancelled. The draft is still saved on this device.'});
    } catch (error) {reportError(error,'post-notification.service.ts:264');
      this.appNotifications.sendAppNotification({level: 'error', message: error instanceof Error ? error.message : 'The post could not be cancelled.'});
    } finally {
      this.cancellingState.set(false);
    }
  }

  private applyProgress(payload: PostProgressEvent | undefined): void {
    const current = this.processingPostState();
    const progress = payload?.progress;
    if (
      !current
      || payload?.postID !== current.postID
      || typeof progress !== 'number'
      || !Number.isFinite(progress)
    ) {
      return;
    }

    const nextProgress = Math.min(100, Math.max(0, Math.round(progress)));
    this.processingPostState.set({ ...current, progress: nextProgress });
    const media = payload.media;
    const stage = this.processingStage(media?.stage);
    if (
      media
      && typeof media.mediaID === 'string'
      && typeof media.progress === 'number'
      && Number.isFinite(media.progress)
      && stage
    ) {
      this.updateMedia(media.mediaID, {
        processingProgress: Math.min(100, Math.max(0, Math.round(media.progress))),
        processingStage: stage,
        processingUpdatedAt: this.epochSecond(media.updatedAt),
      });
    }
  }

  private applyFailure(payload: PostFailureEvent | undefined): void {
    const current = this.processingPostState();
    if (!payload || typeof payload.postID !== 'string') return;
    if (current && payload.postID !== current.postID) return;

    const mediaID = typeof payload.mediaID === 'string' ? payload.mediaID : undefined;
    if (mediaID) {
      this.updateMedia(mediaID, {
        processingStage: 'failed',
        processingUpdatedAt: this.epochSecond(payload.media?.updatedAt),
      });
    }
    this.failureState.set({
      postID: payload.postID,
      ...(mediaID ? { mediaID } : {}),
      message: payload.reason === 'processing_timeout'
        ? 'Processing stopped because the post received no updates.'
        : 'A media item could not be processed.',
    });
    this.uploadingState.set(false);
    if (payload.reason === 'processing_timeout') this.processingPostState.set(null);
    this.refreshStallSchedule();
    this.appNotifications.sendAppNotification({level: 'error', message: 'Your post could not be processed. Your draft is still on this device.'});
  }

  private updateMedia(mediaID: string, patch: Partial<PostMediaItem>): void {
    const update = (items: readonly PostMediaItem[]) => items.map((item) =>
      item.mediaID === mediaID ? { ...item, ...patch } : item,
    );
    this.processingMediaState.update(update);
    this.processingPostState.update((post) => post ? { ...post, media: update(post.media) } : null);
    this.refreshStallSchedule();
  }

  private async restoreProcessingPost(): Promise<void> {
    const post = await this.posts.processing().catch((caughtError) => {reportError(caughtError,'post-notification.service.ts:337');return null;});
    if (!this.started || this.failureState()?.postID === post?.postID) return;
    this.processingPostState.set(post);
    this.processingMediaState.set(post?.media ?? []);
    if (post) await this.restoreMediaPreviews(post.postID);
    this.refreshStallSchedule();
  }

  async complete(notify = true): Promise<void> {
    this.clearStatus();
    await this.drafts.clear().catch((caughtError) => {reportError(caughtError,'post-notification.service.ts:347');return undefined;});
    if (notify) this.appNotifications.sendAppNotification({level: 'success', message: 'Your post is ready.'});
  }

  private clearStatus(): void {
    this.uploadingState.set(false);
    this.uploadProgressState.set(0);
    this.processingPostState.set(null);
    this.processingMediaState.set([]);
    this.failureState.set(null);
    this.recoveringMediaIDState.set(null);
    this.removingMediaIDState.set(null);
    this.stalledMediaIDState.set(new Set());
    this.setMediaPreviews([]);
    this.clearStallTimer();
  }

  private refreshStallSchedule(): void {
    this.clearStallTimer();
    if (!this.active()) {
      this.stalledMediaIDState.set(new Set());
      return;
    }

    const now = nowEpochSecond();
    const pending = this.processingMediaState().filter(
      (item) => item.processingStage !== 'ready' && item.processingStage !== 'failed',
    );
    const stalled = new Set(
      pending
        .filter((item) => now - item.processingUpdatedAt >= STALLED_AFTER_SECONDS)
        .map((item) => item.mediaID),
    );
    this.stalledMediaIDState.set(stalled);

    const nextStallAt = Math.min(
      ...pending
        .filter((item) => !stalled.has(item.mediaID))
        .map((item) => item.processingUpdatedAt + STALLED_AFTER_SECONDS),
    );
    const view = this.document.defaultView;
    if (view && Number.isFinite(nextStallAt)) {
      this.stallTimer = view.setTimeout(
        () => this.refreshStallSchedule(),
        Math.max(1, nextStallAt - now) * 1000,
      );
    }
  }

  private clearStallTimer(): void {
    const view = this.document.defaultView;
    if (view && this.stallTimer !== undefined) view.clearTimeout(this.stallTimer);
    this.stallTimer = undefined;
  }

  private async restoreMediaPreviews(postID: string): Promise<void> {
    const draft = await this.drafts.load().catch((caughtError) => {reportError(caughtError,'post-notification.service.ts:403');return null;});
    if (this.processingPostState()?.postID !== postID || !draft) return;
    this.setMediaPreviews(draft.media.map((item) => item.blob));
  }

  private setMediaPreviews(files: readonly (File | Blob)[]): void {
    const view = this.document.defaultView;
    for (const url of this.mediaPreviewUrlState().values()) {
      view?.URL.revokeObjectURL(url);
    }
    this.mediaPreviewUrlState.set(new Map(
      files.map((file, position) => [position, view?.URL.createObjectURL(file) ?? '']),
    ));
  }

  private processingStage(value: unknown): PostMediaProcessingStage | null {
    switch (value) {
      case 'reserved':
      case 'uploading':
      case 'uploaded':
      case 'verified':
      case 'normalizing':
      case 'normalized':
      case 'thumbnailing':
      case 'ready':
      case 'failed':
        return value;
      default:
        return null;
    }
  }

  private epochSecond(value: unknown): EpochSecond {
    const numeric = Number(value);
    return toEpochSecond(Number.isFinite(numeric) ? numeric : nowEpochSecond()) as EpochSecond;
  }

  private mediaLabel(item: PostMediaItem): string {
    return `${item.mimeType.startsWith('video/') ? 'Video' : 'Image'} ${item.position + 1}`;
  }
}
