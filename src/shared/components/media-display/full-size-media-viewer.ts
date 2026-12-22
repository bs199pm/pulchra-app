import {CaptureProtectionService} from '@core/services/capture-protection.service';
import {VideoControls} from './video-controls';
import {reportError} from '@core/services/report-error';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Input,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import {
  lucideEyeOff,
  lucideFlag,
  lucideMenu,
  lucideTrash2,
  lucideX
} from '@ng-icons/lucide';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmTooltipImports } from '@spartan-ng/helm/tooltip';
import {
  HlmCarousel,
  HlmCarouselImports
} from '@spartan-ng/helm/carousel';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';

import { FormatDatePipe } from '@core/pipes/format-date.pipe';
import { EpochSecond } from '@core/types/datetime.types';
import { UserID, UUIDv4 } from '@core/types/id.types';
import { OVERLAY_DATA, OVERLAY_REF, OverlayRef } from '../../overlay';
import { UserDisplayComponent } from '../user-display/user-display';
import { Skeleton } from '../skeleton/skeleton';
import { SpoilerCoverComponent } from '../spoiler-cover/spoiler-cover.component';

export interface FullSizeMediaDetails {
  userID?: UserID;
  isAnonymous?: boolean;
  isOwnMessage?: boolean;
  createdAt: EpochSecond;
  messageJump: () => void;
}

export interface FullSizeMediaActions {
  canDelete: boolean;
  delete: () => void;
  report: () => void;
}

export interface FullSizeMediaItem {
  mediaID: UUIDv4;
  url: string;
  fallbackUrl?: string;
  thumbnailUrl?: string;
  mimeType: string;
  alt: string;
  width?: number;
  height?: number;
  mediaActions?: FullSizeMediaActions;
  spoilered?: boolean;
  initiallyRevealed?: boolean;
  /** Local encrypted attachments resolve only when selected and revealed. */
  load?: () => Promise<Pick<FullSizeMediaItem, 'url' | 'mimeType' | 'alt'> | null>;
  loadPreview?: () => Promise<Pick<FullSizeMediaItem, 'url' | 'mimeType' | 'alt' | 'thumbnailUrl'> | null>;
}

export interface FullSizeMediaData {
  captureProtection?: boolean;
  items: readonly FullSizeMediaItem[];
  initialIndex: number;
  details?: FullSizeMediaDetails;
  spoilerVisibilityChanged?: (mediaID: UUIDv4, revealed: boolean) => void;
}

export interface MediaPreviewTransitionOrigin {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius: string;
  opacity?: number;
  filter?: string;
  /** Re-measure the source on close; it may have moved while the viewer was open. */
  resolve?: (mediaID?: string) => MediaPreviewTransitionOrigin | null;
}

@Component({
  selector: 'full-size-media-viewer',
  templateUrl: './full-size-media-viewer.html',
  styleUrl: './full-size-media-viewer.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.--media-aspect-ratio]': 'currentAspectRatio()',
    '[class.has-gallery]': 'hasMultipleItems',
    '[class.media-transitioning]': 'transitioning()'
  },
  imports: [
    VideoControls,
    CdkTrapFocus,
    FormatDatePipe,
    HlmButtonImports,
    HlmTooltipImports,
    HlmCarouselImports,
    HlmDropdownMenuImports,
    NgIcon,
    Skeleton,
    SpoilerCoverComponent,
    UserDisplayComponent
  ],
  providers: [
    provideIcons({
      lucideEyeOff,
      lucideFlag,
      lucideMenu,
      lucideTrash2,
      lucideX
    })
  ]
})
export class FullSizeMediaViewerComponent implements AfterViewInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly overlayRef = inject(OVERLAY_REF) as OverlayRef<void>;
  readonly data = inject(OVERLAY_DATA) as FullSizeMediaData;
  private readonly carousel = viewChild(HlmCarousel);
  @Input() transitionOrigin?: MediaPreviewTransitionOrigin;
  private openingPanelAnimation?: Animation;
  private openingBackdropAnimation?: Animation;
  private closeAnimationStarted = false;
  readonly transitioning = signal(true);
  private closingAnimations: Animation[] = [];
  private readonly measuredAspectRatios = signal(new Map<number, number>());
  private readonly failedPreferredImageIDs = signal(new Set<UUIDv4>());
  private readonly revealedIndexes = signal(
    new Set(
      this.data.items
        .map((item, index) => item.initiallyRevealed ? index : -1)
        .filter(index => index >= 0)
    )
  );

  readonly items = signal(this.data.items);
  private readonly readyMediaIndexes = signal(new Set(
    this.data.items.flatMap((item, index) => item.initiallyRevealed && item.url ? [index] : [])
  ));
  readonly failedLoads = signal(new Set<number>());
  private readonly pendingLoads = new Set<number>();
  private readonly previewedIndexes = new Set<number>();
  readonly hasMultipleItems = this.items().length > 1;
  readonly initialIndex = Math.max(
    0,
    Math.min(this.data.initialIndex, this.items().length - 1)
  );
  readonly carouselOptions = {
    loop: this.hasMultipleItems,
    startIndex: this.initialIndex
  };
  readonly currentIndex = computed(
    () => this.carousel()?.slideCount() ? this.carousel()!.currentSlide() : this.initialIndex
  );
  readonly currentItem = computed(() => this.items()[this.currentIndex()]);
  readonly currentActions = computed(() => {
    const item = this.currentItem();
    return item?.mediaActions;
  });
  readonly currentAspectRatio = computed(() => {
    const index = this.currentIndex();
    const measuredAspectRatio = this.measuredAspectRatios().get(index);

    if (measuredAspectRatio) {
      return measuredAspectRatio;
    }

    const item = this.items()[index];

    if (item?.width && item.height) {
      return item.width / item.height;
    }

    return item && this.isVideo(item) ? 16 / 9 : 1;
  });

  constructor() {
    if (this.data.captureProtection) {
      const protection = inject(CaptureProtectionService);
      afterNextRender({write: () => {
        const slot = this.elementRef.nativeElement;
        const surface = slot.querySelector<HTMLElement>('.full-size-viewer')!;
        const region = protection.protectElement(slot, surface);
        this.destroyRef.onDestroy(region.release);
      }});
    }
    // Embla positions the initial slide in its afterNextRender write phase.
    // Measure only afterwards, otherwise later slides still have their offscreen positions.
    afterNextRender({read: () => this.animateFromThumbnail()});
    this.destroyRef.onDestroy(() => {
      this.openingPanelAnimation?.cancel();
      this.openingBackdropAnimation?.cancel();
      for (const animation of this.closingAnimations) animation.cancel();
    });
    effect(() => {
      const index = this.currentIndex();
      const item = this.items()[index];
      if (item?.load && !item.url && !this.isSpoilerConcealed(item, index)
          && !this.failedLoads().has(index)) this.loadItem(index);
      this.preloadGallery();
    });
  }

  loadItem(index: number, preview = false): void {
    const item = this.items()[index];
    const loader = preview ? item?.loadPreview : item?.load;
    if (!loader || this.isSpoilerConcealed(item, index) || this.pendingLoads.has(index)) return;
    this.pendingLoads.add(index);
    if (preview) this.previewedIndexes.add(index);
    this.failedLoads.update(previous => { const next = new Set(previous); next.delete(index); return next; });
    void loader().then(source => {
      if (this.destroyRef.destroyed) return;
      if (!source) throw new Error('Media unavailable');
      this.items.update(items => items.map((value, i) => i === index ? {...value, ...source} : value));
    }).catch((caughtError) => {reportError(caughtError,'full-size-media-viewer.ts:199');
      if (!this.destroyRef.destroyed) this.failedLoads.update(previous => new Set(previous).add(index));
    }).finally(() => {
      this.pendingLoads.delete(index);
      if (!this.destroyRef.destroyed) {
        if (preview && index === this.currentIndex() && !this.items()[index].url && !this.failedLoads().has(index)) this.loadItem(index);
        this.preloadGallery();
      }
    });
  }

  private preloadGallery(): void {
    // Resolve thumbnails in a small queue, without fetching concealed spoilers.
    for (const [index, item] of this.items().entries()) {
      if (this.pendingLoads.size >= 2) break;
      if (index !== this.currentIndex() && item.loadPreview && !item.url && !this.previewedIndexes.has(index) && !this.pendingLoads.has(index)
          && !this.failedLoads().has(index) && !this.isSpoilerConcealed(item, index)) {
        this.loadItem(index, true);
      }
    }
  }

  ngAfterViewInit(): void {
    this.overlayRef.setCloseHandler?.((_result, finishClose) => {
      this.animateToThumbnail(finishClose);
    });
  }

  close(): void {
    this.overlayRef.close();
  }

  selectItem(index: number): void {
    this.carousel()?.scrollTo(index);
  }

  isImage(item: FullSizeMediaItem): boolean {
    return item.mimeType.startsWith('image/');
  }

  isVideo(item: FullSizeMediaItem): boolean {
    return item.mimeType.startsWith('video/');
  }

  itemUrl(item: FullSizeMediaItem): string {
    return item.fallbackUrl && this.failedPreferredImageIDs().has(item.mediaID)
      ? item.fallbackUrl
      : item.url;
  }

  useFallbackImage(item: FullSizeMediaItem): void {
    if (!item.fallbackUrl || item.fallbackUrl === item.url) {
      return;
    }

    this.failedPreferredImageIDs.update(mediaIDs => {
      const updatedMediaIDs = new Set(mediaIDs);
      updatedMediaIDs.add(item.mediaID);
      return updatedMediaIDs;
    });
  }

  isSpoilerConcealed(item: FullSizeMediaItem, index: number): boolean {
    return !!item.spoilered && !this.revealedIndexes().has(index);
  }

  isSpoilerRevealing(item: FullSizeMediaItem, index: number): boolean {
    return !!item.spoilered && !this.isSpoilerConcealed(item, index)
      && !this.failedLoads().has(index)
      && ((!item.url && !!item.load)
        || ((this.isImage(item) || this.isVideo(item)) && !this.readyMediaIndexes().has(index)));
  }

  mediaLoadFailed(item: FullSizeMediaItem, index: number): void {
    if (this.isImage(item) && item.fallbackUrl && item.fallbackUrl !== item.url
        && !this.failedPreferredImageIDs().has(item.mediaID)) {
      this.useFallbackImage(item);
      return;
    }
    this.readyMediaIndexes.update(previous => new Set(previous).add(index));
  }

  revealSpoiler(index: number): void {
    this.revealedIndexes.update(revealedIndexes => {
      const updatedIndexes = new Set(revealedIndexes);
      updatedIndexes.add(index);
      return updatedIndexes;
    });
    this.data.spoilerVisibilityChanged?.(this.items()[index].mediaID, true);
  }

  hideSpoiler(index: number): void {
    this.readyMediaIndexes.update(previous => {
      const next = new Set(previous);
      next.delete(index);
      return next;
    });
    this.revealedIndexes.update(previous => {
      const next = new Set(previous);
      next.delete(index);
      return next;
    });
    this.data.spoilerVisibilityChanged?.(this.items()[index].mediaID, false);
  }

  itemAlt(item: FullSizeMediaItem, index: number): string {
    return this.hasMultipleItems
      ? `${item.alt} ${index + 1} of ${this.items().length}`
      : item.alt;
  }

  captureAspectRatio(index: number, event: Event): void {
    this.readyMediaIndexes.update(previous => new Set(previous).add(index));
    const media = event.currentTarget;
    const width = media instanceof HTMLImageElement
      ? media.naturalWidth
      : media instanceof HTMLVideoElement
        ? media.videoWidth
        : 0;
    const height = media instanceof HTMLImageElement
      ? media.naturalHeight
      : media instanceof HTMLVideoElement
        ? media.videoHeight
        : 0;

    if (width <= 0 || height <= 0) {
      return;
    }

    this.measuredAspectRatios.update(aspectRatios => {
      const updatedAspectRatios = new Map(aspectRatios);
      updatedAspectRatios.set(index, width / height);
      return updatedAspectRatios;
    });
  }

  jumpToMessage(): void {
    this.data.details?.messageJump();
    this.overlayRef.close();
  }

  deleteCurrentMedia(): void {
    const actions = this.currentActions();

    if (!actions?.canDelete) {
      return;
    }

    actions.delete();
    this.overlayRef.close();
  }

  reportCurrentMedia(): void {
    this.currentActions()?.report();
  }

  private animateFromThumbnail(): void {
    const origin = this.transitionOrigin;

    if (
      !origin
      || origin.width <= 0
      || origin.height <= 0
      || typeof window === 'undefined'
      || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      this.transitioning.set(false);
      return;
    }

    const panel = this.elementRef.nativeElement.closest<HTMLElement>('.overlay-panel');

    if (!panel || typeof panel.animate !== 'function') {
      this.transitioning.set(false);
      return;
    }

    const startFrame = this.thumbnailFrame(panel, origin);

    if (!startFrame) {
      this.transitioning.set(false);
      return;
    }

    const destinationBorderRadius = getComputedStyle(panel).borderRadius;

    this.openingPanelAnimation = panel.animate([
      startFrame,
      {
        transform: 'translate(-50%, -50%)',
        clipPath: `inset(0px 0px round ${destinationBorderRadius})`,
        borderRadius: destinationBorderRadius,
        opacity: 1,
        filter: 'grayscale(0)'
      }
    ], {
      duration: 300,
      easing: 'cubic-bezier(0.22, 0.8, 0.25, 1)'
    });
    void this.openingPanelAnimation.finished.then(() => {
      if (!this.destroyRef.destroyed && !this.closeAnimationStarted) this.transitioning.set(false);
    }, () => undefined);

    const backdrop = panel.previousElementSibling;

    if (
      backdrop instanceof HTMLElement
      && backdrop.classList.contains('overlay-backdrop')
      && typeof backdrop.animate === 'function'
    ) {
      this.openingBackdropAnimation = backdrop.animate(
        [{ opacity: 0 }, { opacity: 1 }],
        {
          duration: 300,
          easing: 'ease-out'
        }
      );
    }
  }

  private animateToThumbnail(finishClose: () => void): void {
    if (this.closeAnimationStarted) {
      return;
    }

    this.closeAnimationStarted = true;
    this.transitioning.set(true);
    const initialOrigin = this.transitionOrigin;
    const origin = initialOrigin?.resolve
      ? initialOrigin.resolve(this.items()[this.currentIndex()]?.mediaID)
      : this.currentIndex() === this.initialIndex ? initialOrigin : undefined;
    const panel = this.elementRef.nativeElement.closest<HTMLElement>('.overlay-panel');

    if (
      !panel
      || typeof panel.animate !== 'function'
      || typeof window === 'undefined'
      || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      finishClose();
      return;
    }

    // Capture the current frame before cancelling so closing mid-expansion stays continuous.
    const style = getComputedStyle(panel);
    const clipPath = !style.clipPath || style.clipPath === 'none'
      ? `inset(0px 0px round ${style.borderRadius || '0px'})` : style.clipPath;
    const startFrame = {transform: style.transform, clipPath,
      borderRadius: style.borderRadius, opacity: style.opacity, filter: style.filter};
    const backdrop = panel.previousElementSibling;
    const backdropOpacity = backdrop instanceof HTMLElement ? getComputedStyle(backdrop).opacity : '1';
    this.openingPanelAnimation?.cancel();
    this.openingBackdropAnimation?.cancel();
    const endFrame = origin && origin.width > 0 && origin.height > 0
      ? this.thumbnailFrame(panel, origin) : undefined;

    const panelAnimation = panel.animate([
      startFrame,
      endFrame ?? {...startFrame, opacity: 0}
    ], {
      duration: 260,
      easing: 'cubic-bezier(0.22, 0.8, 0.25, 1)',
      fill: 'forwards'
    });
    const animations: Promise<unknown>[] = [
      panelAnimation.finished.catch((caughtError) => {reportError(caughtError,'full-size-media-viewer.ts:464');return undefined;})
    ];
    this.closingAnimations.push(panelAnimation);

    if (
      backdrop instanceof HTMLElement
      && backdrop.classList.contains('overlay-backdrop')
      && typeof backdrop.animate === 'function'
    ) {
      const backdropAnimation = backdrop.animate(
        [{ opacity: backdropOpacity }, { opacity: 0 }],
        {
          duration: 260,
          easing: 'ease-out',
          fill: 'forwards'
        }
      );
      animations.push(backdropAnimation.finished.catch((caughtError) => {reportError(caughtError,'full-size-media-viewer.ts:481');return undefined;}));
      this.closingAnimations.push(backdropAnimation);
    }

    void Promise.all(animations).then(() => finishClose());
  }

  private thumbnailFrame(
    panel: HTMLElement,
    origin: MediaPreviewTransitionOrigin
  ): Keyframe | undefined {
    const destination = panel.getBoundingClientRect();

    if (destination.width <= 0 || destination.height <= 0) {
      return undefined;
    }

    const media = this.elementRef.nativeElement.querySelectorAll<HTMLElement>('.media-viewport')[this.currentIndex()];
    const bounds = media?.getBoundingClientRect() ?? destination;
    const ratio = this.currentAspectRatio();
    const paintedWidth = Math.min(bounds.width, bounds.height * ratio);
    const paintedHeight = paintedWidth / ratio;
    const centerX = bounds.left + bounds.width / 2 - destination.left;
    const centerY = bounds.top + bounds.height / 2 - destination.top;

    // A uniform scale plus cropping matches cover thumbnails without stretching the image.
    const scale = Math.max(origin.width / paintedWidth, origin.height / paintedHeight);
    const translateX = origin.left + origin.width / 2 - (destination.left + destination.width / 2)
      - (centerX - destination.width / 2) * scale;
    const translateY = origin.top + origin.height / 2 - (destination.top + destination.height / 2)
      - (centerY - destination.height / 2) * scale;
    const left = centerX - origin.width / scale / 2;
    const top = centerY - origin.height / scale / 2;
    const right = destination.width - centerX - origin.width / scale / 2;
    const bottom = destination.height - centerY - origin.height / scale / 2;
    const radius = (parseFloat(origin.borderRadius) || 0) / scale;
    const transform = [
      'translate(-50%, -50%)',
      `translate(${translateX}px, ${translateY}px)`,
      `scale(${scale})`
    ].join(' ');
    return {transform, clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round ${radius}px)`, borderRadius: `${radius}px`,
      opacity: origin.opacity ?? 1, filter: origin.filter ?? 'grayscale(0)'};
  }
}
