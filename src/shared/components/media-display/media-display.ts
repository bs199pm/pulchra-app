import {mediaTransitionOrigin} from './media-transition-origin';
import {reportError} from '@core/services/report-error';
import {
  AfterViewInit,
  booleanAttribute,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnDestroy,
  Output,
  computed,
  effect,
  inject,
  input,
  signal
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';

import { ApiError } from '@core/services/api.service';
import { MediaAsset, MediaService } from '@core/services/media.service';
import { EpochSecond } from '@core/types/datetime.types';
import { UserID, UUIDv4, UUIDv7 } from '@core/types/id.types';
import { toUUIDv4 } from '@core/utils/uuid.utils';
import { OverlayRef, OverlayService } from '../../overlay';
import type {
  FullSizeMediaData,
  FullSizeMediaItem,
  MediaPreviewTransitionOrigin
} from './full-size-media-viewer';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { Skeleton } from '../skeleton/skeleton';
import {VideoControls} from './video-controls';

export interface MediaDisplayDetails {
  userID?: UserID;
  isAnonymous?: boolean;
  isOwnMessage?: boolean;
  createdAt: EpochSecond;
  messageID: UUIDv7;
}

const PROFILE_PICTURE_RETRY_DELAYS_MS = [250, 1000, 3000, 8000] as const;
const MEDIA_LOAD_RETRY_DELAYS_MS = [250, 1000] as const;

export function isIOSBrowser(
  browserNavigator: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> | undefined
): boolean {
  if (!browserNavigator) {
    return false;
  }

  return /iPad|iPhone|iPod/i.test(browserNavigator.userAgent)
    || (browserNavigator.platform === 'MacIntel' && browserNavigator.maxTouchPoints > 1);
}

@Component({
  selector: 'media-display',
  templateUrl: './media-display.html',
  styleUrl: './media-display.css',
  host: {'[attr.data-media-id]': 'mediaIDSignal()'},
  imports: [HlmButtonImports, Skeleton, NgTemplateOutlet, VideoControls]
})
export class MediaDisplayComponent implements AfterViewInit, OnDestroy {
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly mediaService = inject(MediaService);
  private readonly overlayService = inject(OverlayService);

  protected readonly mediaIDSignal = signal<UUIDv4 | undefined>(undefined);
  private readonly galleryMediaIDsSignal = signal<readonly UUIDv4[]>([]);
  private readonly mediaDetailsSignal = signal<MediaDisplayDetails | undefined>(undefined);
  private readonly hasEnteredViewport = signal(false);
  readonly avatarOwner = input<UserID>();
  readonly isInViewport = signal(false);
  private readonly mediaLoadFailed = signal(false);
  private readonly apngLoadFailed = signal(false);
  readonly thumbnailLoaded = signal(false);
  private readonly thumbnailLoadFailed = signal(false);
  readonly contentLoaded = signal(false);
  private readonly contentLoadFailed = signal(false);
  readonly renderContent = signal(true);
  readonly renderThumbnail = signal(true);
  readonly spoilerRevealed = signal(false);
  private readonly refreshAttempt = signal(0);

  private observer?: IntersectionObserver;
  private mediaLoadRetryTimer?: ReturnType<typeof setTimeout>;
  private contentLoadRetryTimer?: ReturnType<typeof setTimeout>;
  private mediaLoadRetryCount = 0;
  private contentLoadRetryCount = 0;
  private destroyed = false;
  private lastMediaID?: UUIDv4;
  private lastContentUrl?: string;
  private lastApngUrl?: string;
  private lastThumbnailUrl?: string;
  private fullSizeOverlayRef?: OverlayRef<void>;
  private fullSizeOverlayOpening = false;

  @Input() set mediaID(value: string | UUIDv4 | null | undefined) {
    this.mediaIDSignal.set(value ? toUUIDv4(value) : undefined);
  }

  @Input() alt = 'Media attachment';
  @Input() fallbackLabel = 'Media unavailable';
  readonly loadImmediately = input(false, { transform: booleanAttribute });
  readonly customVideoControls = input(false);
  readonly playbackActive = input(true);
  readonly previewUrl = input('');
  readonly previewMimeType = input('');
  @Input({ transform: booleanAttribute }) enableFullSizeOverlay = false;
  @Input({ transform: booleanAttribute }) showVideoControls = true;
  @Input({ transform: booleanAttribute }) showMediaActions = false;
  @Input({ transform: booleanAttribute }) canDeleteMedia = false;
  @Input() set galleryMediaIDs(
    value: readonly (string | UUIDv4)[] | null | undefined
  ) {
    this.galleryMediaIDsSignal.set(
      [...new Set((value ?? []).map(mediaID => toUUIDv4(mediaID)))]
    );
  }
  @Input() set mediaDetails(value: MediaDisplayDetails | null | undefined) {
    this.mediaDetailsSignal.set(value ?? undefined);
  }
  @Output() readonly messageJump = new EventEmitter<UUIDv7>();
  @Output() readonly mediaDelete = new EventEmitter<UUIDv4>();
  @Output() readonly mediaReport = new EventEmitter<UUIDv4>();

  readonly mediaAsset = computed(() => {
    const mediaID = this.mediaIDSignal();

    return mediaID
      ? this.mediaService.getMediaAssetByID(mediaID)
      : undefined;
  });

  private readonly hasBeenActivated = computed(
    () => this.loadImmediately() || this.hasEnteredViewport()
  );

  readonly shouldLoadSource = computed(
    () => this.loadImmediately() || this.isInViewport()
  );

  readonly isLoading = computed(() => {
    if (!this.mediaIDSignal() || this.isUnavailable() || this.shouldRenderPreview()) {
      return false;
    }

    const asset = this.mediaAsset();

    if (!this.hasBeenActivated() || !asset) {
      return true;
    }

    if (!asset.url) {
      return asset.uploadStatus !== 'failed';
    }

    return !this.contentLoaded() && !this.thumbnailLoaded();
  });

  readonly isUnavailable = computed(() => {
    const asset = this.mediaAsset();
    const hasViableImageThumbnail = this.isImage()
      && !!asset?.thumbnailUrl
      && !this.thumbnailLoadFailed();

    return this.mediaLoadFailed()
      || (this.contentLoadFailed() && !hasViableImageThumbnail)
      || asset?.uploadStatus === 'failed';
  });

  readonly isProcessing = computed(() => {
    const asset = this.mediaAsset();

    return !!asset
      && !asset.url
      && asset.uploadStatus !== 'failed';
  });

  readonly isImage = computed(
    () => (this.mediaAsset()?.mimeType || this.previewMimeType()).startsWith('image/')
  );

  readonly isVideo = computed(
    () => (this.mediaAsset()?.mimeType || this.previewMimeType()).startsWith('video/')
  );

  readonly shouldRenderPreview = computed(() =>
    !!this.previewUrl() && !this.mediaAsset()?.url && (this.isImage() || this.isVideo())
  );

  readonly isSpoilerConcealed = computed(
    () => !!this.mediaAsset()?.spoilered && !this.spoilerRevealed()
  );

  private readonly preferAPNG = isIOSBrowser(
    this.elementRef.nativeElement.ownerDocument.defaultView?.navigator
  );

  readonly contentUrl = computed(() => {
    const asset = this.mediaAsset();

    if (
      this.preferAPNG
      && this.isImage()
      && asset?.apngUrl
      && !this.apngLoadFailed()
    ) {
      return asset.apngUrl;
    }

    return asset?.url ?? '';
  });

  private readonly resetLoadStateEffect = effect(() => {
    const asset = this.mediaAsset();
    const mediaID = this.mediaIDSignal();
    const contentUrl = asset?.url;
    const apngUrl = asset?.apngUrl;
    const thumbnailUrl = asset?.thumbnailUrl;
    const mediaChanged = mediaID !== this.lastMediaID;

    if (
      mediaChanged
      || contentUrl !== this.lastContentUrl
      || apngUrl !== this.lastApngUrl
    ) {
      this.clearMediaLoadRetry();
      this.clearContentLoadRetry();
      this.lastMediaID = mediaID;
      this.lastContentUrl = contentUrl;
      this.lastApngUrl = apngUrl;
      this.mediaLoadFailed.set(false);
      this.apngLoadFailed.set(false);
      this.contentLoaded.set(false);
      this.contentLoadFailed.set(false);
      this.renderContent.set(true);

      if (mediaChanged) {
        this.spoilerRevealed.set(false);
      }
    }

    if (thumbnailUrl !== this.lastThumbnailUrl) {
      this.lastThumbnailUrl = thumbnailUrl;
      this.thumbnailLoaded.set(false);
      this.thumbnailLoadFailed.set(false);
      this.renderThumbnail.set(true);
    }
  });

  private readonly loadMediaAssetEffect = effect(() => {
    const mediaID = this.mediaIDSignal();

    if (!mediaID || !this.hasBeenActivated()) {
      return;
    }

    // MediaService is the metadata cache. Avoid the API entirely when the
    // asset was loaded by another renderer or a channel media response.
    const cached = this.mediaService.getMediaAssetByID(mediaID);
    if (cached && (!mediaID.startsWith('blob_') || cached.url)) {
      return;
    }

    this.loadMediaAsset(mediaID);
  });

  private readonly refreshProcessingMediaEffect = effect((onCleanup) => {
    this.refreshAttempt();

    const mediaID = this.mediaIDSignal();
    const asset = this.mediaAsset();
    const needsUploadRefresh =
      asset?.uploadStatus === 'pending'
      || asset?.uploadStatus === 'processing';
    const needsThumbnailRefresh =
      asset?.uploadStatus === 'ready'
      && !asset.thumbnailUrl
      && (asset.thumbnailStatus === 'pending'
        || asset.thumbnailStatus === 'processing');

    if (
      !this.hasBeenActivated()
      || !mediaID
      || (!needsUploadRefresh && !needsThumbnailRefresh)
    ) {
      return;
    }

    const timer = setTimeout(() => {
      void this.mediaService
        .APILoadMediaAssetByID(mediaID, { force: true })
        .catch((caughtError) => {reportError(caughtError,'media-display.ts:284');return this.refreshAttempt.update(value => value + 1);});
    }, 750);

    onCleanup(() => clearTimeout(timer));
  });

  ngAfterViewInit(): void {
    if (typeof IntersectionObserver === 'undefined') {
      // Older webviews still get functional media; supported browsers use
      // IntersectionObserver to load and unload media as visibility changes.
      this.hasEnteredViewport.set(true);
      this.isInViewport.set(true);
      return;
    }

    this.observer = new IntersectionObserver(entries => {
      const entry = entries.find(
        candidate => candidate.target === this.elementRef.nativeElement
      );

      if (!entry) {
        return;
      }

      this.isInViewport.set(entry.isIntersecting);

      if (entry.isIntersecting) {
        this.hasEnteredViewport.set(true);
      }
    }, { threshold: 0.01 });

    this.observer.observe(this.elementRef.nativeElement);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.observer?.disconnect();
    this.clearMediaLoadRetry();
    this.clearContentLoadRetry();
    this.fullSizeOverlayRef?.close();
  }

  canOpenFullSize(): boolean {
    const asset = this.mediaAsset();

    return this.enableFullSizeOverlay
      && !this.isSpoilerConcealed()
      && !!asset?.url
      && (this.isImage() || this.isVideo())
      && this.contentLoaded()
      && !this.isUnavailable();
  }

  revealSpoiler(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.spoilerRevealed.set(true);
  }

  async openFullSize(event?: Event): Promise<void> {
    if (
      !this.canOpenFullSize()
      || this.fullSizeOverlayRef
      || this.fullSizeOverlayOpening
    ) {
      return;
    }

    const asset = this.mediaAsset();

    if (!asset?.url) {
      return;
    }

    event?.preventDefault();
    this.fullSizeOverlayOpening = true;
    const transitionOrigin = this.fullSizeTransitionOrigin();

    const currentMediaID = this.mediaIDSignal();
    if (!currentMediaID) {
      this.fullSizeOverlayOpening = false;
      return;
    }

    const requestedMediaIDs = this.galleryMediaIDsSignal().includes(currentMediaID)
      ? this.galleryMediaIDsSignal()
      : [currentMediaID];
    const unloadedMediaIDs = requestedMediaIDs.filter(
      mediaID => !this.mediaService.getMediaAssetByID(mediaID)
    );

    if (unloadedMediaIDs.length > 0) {
      await Promise.all(
        unloadedMediaIDs.map(mediaID =>
          this.mediaService.APILoadMediaAssetByID(mediaID).catch((caughtError) => {reportError(caughtError,'media-display.ts:380');return undefined;})
        )
      );
    }

    if (
      this.destroyed
      || this.mediaIDSignal() !== currentMediaID
      || this.fullSizeOverlayRef
    ) {
      this.fullSizeOverlayOpening = false;
      return;
    }

    const items = requestedMediaIDs
      .map(mediaID => this.fullSizeMediaItem(mediaID, currentMediaID))
      .filter((item): item is FullSizeMediaItem => !!item);
    const initialIndex = items.findIndex(item => item.mediaID === currentMediaID);

    if (initialIndex < 0) {
      this.fullSizeOverlayOpening = false;
      return;
    }

    const details = this.fullSizeDetails();
    const data: FullSizeMediaData = {
      items,
      initialIndex,
      ...(details ? { details } : {})
    };

    const viewerModule = await import('./full-size-media-viewer').catch((caughtError) => {reportError(caughtError,'media-display.ts:411');return undefined;});

    if (
      !viewerModule
      || this.destroyed
      || this.mediaIDSignal() !== currentMediaID
      || this.fullSizeOverlayRef
    ) {
      this.fullSizeOverlayOpening = false;
      return;
    }

    const { FullSizeMediaViewerComponent } = viewerModule;

    const overlayRef = this.overlayService.openDialog<
      InstanceType<typeof FullSizeMediaViewerComponent>,
      FullSizeMediaData,
      void
    >(FullSizeMediaViewerComponent, {
      data,
      inputs: { transitionOrigin },
      panelClass: 'media-preview-overlay',
      ariaLabel: `Full-size ${this.alt}`
    });

    this.fullSizeOverlayOpening = false;
    this.fullSizeOverlayRef = overlayRef;
    overlayRef.afterClosed.subscribe(() => {
      if (this.fullSizeOverlayRef === overlayRef) {
        this.fullSizeOverlayRef = undefined;
      }
    });
  }

  private fullSizeMediaItem(
    mediaID: UUIDv4,
    currentMediaID: UUIDv4
  ): FullSizeMediaItem | undefined {
    const asset = this.mediaService.getMediaAssetByID(mediaID);

    if (
      !asset?.url
      || (!asset.mimeType.startsWith('image/') && !asset.mimeType.startsWith('video/'))
    ) {
      return undefined;
    }

    const preferredImageUrl = this.preferredImageUrl(
      asset,
      mediaID === currentMediaID && this.apngLoadFailed()
    );

    return {
      mediaID,
      url: preferredImageUrl.url,
      ...(preferredImageUrl.fallbackUrl
        ? { fallbackUrl: preferredImageUrl.fallbackUrl }
        : {}),
      ...(asset.thumbnailUrl ? { thumbnailUrl: asset.thumbnailUrl } : {}),
      mimeType: asset.mimeType,
      alt: this.alt,
      ...(asset.imageWidthPixels && asset.imageHeightPixels
        ? {
          width: asset.imageWidthPixels,
          height: asset.imageHeightPixels
        }
        : {}),
      ...(this.showMediaActions
        ? {
          mediaActions: {
            canDelete: this.canDeleteMedia,
            delete: () => this.mediaDelete.emit(mediaID),
            report: () => this.mediaReport.emit(mediaID)
          }
        }
        : {}),
      ...(asset.spoilered ? { spoilered: true } : {}),
      ...(mediaID === currentMediaID && this.spoilerRevealed()
        ? { initiallyRevealed: true }
        : {})
    };
  }

  private fullSizeDetails(): FullSizeMediaData['details'] {
    const details = this.mediaDetailsSignal();

    if (!details) {
      return undefined;
    }

    return {
      ...(details.userID ? { userID: details.userID } : {}),
      ...(details.isAnonymous
        ? {
          isAnonymous: true,
          isOwnMessage: details.isOwnMessage === true
        }
        : {}),
      createdAt: details.createdAt,
      messageJump: () => this.messageJump.emit(details.messageID)
    };
  }

  private fullSizeTransitionOrigin(): MediaPreviewTransitionOrigin | undefined {
    return mediaTransitionOrigin(this.elementRef.nativeElement, this.galleryMediaIDsSignal()) ?? undefined;
  }

  markThumbnailLoaded(url: string): void {
    if (this.shouldLoadSource() && this.mediaAsset()?.thumbnailUrl === url) {
      this.thumbnailLoaded.set(true);
      this.thumbnailLoadFailed.set(false);
    }
  }

  markThumbnailLoadFailed(url: string): void {
    if (this.shouldLoadSource() && this.mediaAsset()?.thumbnailUrl === url) {
      this.thumbnailLoadFailed.set(true);
      this.renderThumbnail.set(false);
    }
  }

  markContentLoaded(url: string): void {
    if (this.shouldLoadSource() && this.contentUrl() === url) {
      this.clearContentLoadRetry();
      this.contentLoaded.set(true);
      this.contentLoadFailed.set(false);
      this.renderContent.set(true);
    }
  }

  markContentLoadFailed(url: string): void {
    const asset = this.mediaAsset();

    if (
      !this.shouldLoadSource()
      || !asset
      || this.contentUrl() !== url
      || this.contentLoadRetryTimer
    ) {
      return;
    }

    if (this.preferAPNG && asset?.apngUrl === url && asset.url !== url) {
      this.contentLoaded.set(false);
      this.contentLoadFailed.set(false);
      this.apngLoadFailed.set(true);
      this.renderContent.set(true);
      return;
    }

    this.contentLoaded.set(false);
    this.renderContent.set(false);

    const retryDelay = MEDIA_LOAD_RETRY_DELAYS_MS[this.contentLoadRetryCount];

    if (retryDelay === undefined) {
      this.contentLoadFailed.set(true);
      return;
    }

    this.contentLoadRetryCount += 1;
    const mediaID = asset.mediaID;

    this.contentLoadRetryTimer = setTimeout(() => {
      this.contentLoadRetryTimer = undefined;

      if (this.destroyed || this.mediaIDSignal() !== mediaID) {
        return;
      }

      // Refreshing metadata renews an expired signed URL. If the backend
      // returns the same URL, recreating the media element still gives a
      // transient browser/CDN failure a bounded retry.
      void this.mediaService
        .APILoadMediaAssetByID(mediaID, { force: true })
        .catch((caughtError) => {reportError(caughtError,'media-display.ts:599');return undefined;})
        .finally(() => {
          if (this.destroyed || this.mediaIDSignal() !== mediaID) {
            return;
          }

          if (this.thumbnailLoadFailed()) {
            this.thumbnailLoaded.set(false);
            this.thumbnailLoadFailed.set(false);
            this.renderThumbnail.set(true);
          }

          this.renderContent.set(true);
        });
    }, retryDelay);
  }

  readonly shouldRenderMedia = computed(
    () => this.hasBeenActivated() && !this.isUnavailable()
  );

  readonly showThumbnail = computed(
    () => !this.thumbnailLoadFailed() && !this.contentLoaded()
  );

  private loadMediaAsset(mediaID: UUIDv4, force = false): void {
    const avatarOwner = this.avatarOwner();
    const loadPromise = force || avatarOwner
      ? this.mediaService.APILoadMediaAssetByID(mediaID, { force, avatarOwner })
      : this.mediaService.APILoadMediaAssetByID(mediaID);

    void loadPromise
      .then(() => {
        if (this.mediaIDSignal() !== mediaID) {
          return;
        }

        this.clearMediaLoadRetry();
        this.mediaLoadFailed.set(false);
      })
      .catch(error => {reportError(error,'media-display.ts:631');
        if (error instanceof ApiError && error.status === 404) {
          this.clearMediaLoadRetry();
          this.mediaLoadFailed.set(true);
          return;
        }

        this.scheduleMediaLoadRetry(mediaID);
      });
  }

  private scheduleMediaLoadRetry(mediaID: UUIDv4): void {
    if (
      this.destroyed
      || this.mediaIDSignal() !== mediaID
      || this.mediaLoadRetryTimer
    ) {
      return;
    }

    const delays = this.avatarOwner()?.startsWith('pid_') ? PROFILE_PICTURE_RETRY_DELAYS_MS : MEDIA_LOAD_RETRY_DELAYS_MS;
    const retryDelay = delays[this.mediaLoadRetryCount];

    if (retryDelay === undefined) {
      this.mediaLoadFailed.set(true);
      return;
    }

    this.mediaLoadRetryCount += 1;
    this.mediaLoadRetryTimer = setTimeout(() => {
      this.mediaLoadRetryTimer = undefined;

      if (!this.destroyed && this.mediaIDSignal() === mediaID) {
        this.loadMediaAsset(mediaID, true);
      }
    }, retryDelay);
  }

  private clearMediaLoadRetry(): void {
    if (this.mediaLoadRetryTimer) {
      clearTimeout(this.mediaLoadRetryTimer);
      this.mediaLoadRetryTimer = undefined;
    }

    this.mediaLoadRetryCount = 0;
  }

  private clearContentLoadRetry(): void {
    if (this.contentLoadRetryTimer) {
      clearTimeout(this.contentLoadRetryTimer);
      this.contentLoadRetryTimer = undefined;
    }

    this.contentLoadRetryCount = 0;
  }

  private preferredImageUrl(asset: MediaAsset, apngLoadFailed = false): {
    url: string;
    fallbackUrl?: string;
  } {
    if (
      this.preferAPNG
      && asset.mimeType.startsWith('image/')
      && asset.apngUrl
      && !apngLoadFailed
    ) {
      return {
        url: asset.apngUrl,
        fallbackUrl: asset.url
      };
    }

    return { url: asset.url };
  }
}
