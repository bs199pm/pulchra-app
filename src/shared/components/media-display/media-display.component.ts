import {readChannelIcon, type ChannelIconView} from '@core/services/channel-icon-queue';
import {releaseMediaUrl} from '@core/services/video-url';
import {NATIVE_CATALOG_CHANGES} from '@core/services/message-board-native-changes';
import {mediaUrl} from '@core/runtime/client.mjs';
import {ChannelCapture} from '@core/directives/channel-capture.directive';
import {mediaTransitionOrigin} from './media-transition-origin';
import {reportError} from '@core/services/report-error';
import {ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, linkedSignal, signal} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideEyeOff, lucidePlay, lucidePause, lucideHash, lucideDownload} from '@ng-icons/lucide';
import {SpoilerCoverComponent} from '../spoiler-cover/spoiler-cover.component';
import {FileTypeIcon, fileAppearance} from './file-type-icon';
import {Skeleton} from '../skeleton/skeleton';
import {VideoIndicator} from './video-indicator';
import {imageAspectRatio} from './media-aspect-ratio';
import {AppNotificationService} from '@core/services/app-notification.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {accountTransition} from '@core/services/standard-library-bridge';
import {OverlayRef, OverlayService} from '../../overlay';
import type {FullSizeMediaData, FullSizeMediaItem} from './full-size-media-viewer';
import type {UUIDv4} from '@core/types/id.types';

type MediaView =
  | {readonly state: 'fallback' | 'loading' | 'unavailable'}
  | {
      readonly state: 'ready';
      readonly kind: 'image' | 'video' | 'audio' | 'download';
      readonly url: string;
      readonly displayName: string;
      readonly mediaType: string;
      readonly byteLength: number;
      readonly blob: Blob;
    };


// A sidebar and header can own the same URL. Only the last owner may
// return it to the board cache, and only after a successful browser load.
type MountedIcon = {view: ChannelIconView; owners: number; decoded: boolean};
const mountedIcons = new WeakMap<MessageBoardService, Map<string, MountedIcon>>();

@Component({
  selector: 'media-display',
  host: {
    '[class.media-natural-size]': 'naturalSize()',
    '[class.media-nonvisual]': 'nonVisual()',
    '[class.media-visual]': 'visual()',
    '[class.media-awaiting-type]': "presentationKind() === null && view().state !== 'unavailable'",
    '[class.media-document]': "presentationKind() === 'download'",
    '[class.media-audio]': "presentationKind() === 'audio'",
    '[class.media-awaiting-size]': 'naturalSize() && !imageReady()',
    '[class.media-viewer-open]': 'viewerExpanded()',
    '[class.media-respoiling]': 'spoilerHidden() && readyView() !== null',
    '[style.--media-aspect-ratio]': 'mediaAspectRatio()',
    '[attr.data-media-id]': 'mediaID()',
  },
  imports: [HlmButtonImports, HlmTooltipImports, NgIcon, SpoilerCoverComponent, Skeleton, FileTypeIcon, VideoIndicator],
  providers: [provideIcons({lucideEyeOff, lucidePlay, lucidePause, lucideHash, lucideDownload})],
  template: `
    @if (!visualOnly() || !nonVisual()) {
    @if (!spoilerHidden()) {
    @switch (view().state) {
      @case ('ready') {
        @if (readyView(); as media) {
          @switch (media.kind) {
            @case ('image') { <img [src]="media.url" [alt]="alt() || media.displayName" (load)="imageLoaded(media.url)" (error)="mediaFailed(media.url)" animate.leave="spoiler-media-leave" /> }
            @case ('video') {
              @if (!interactive()) {
                <video [src]="media.url" controls preload="metadata" [attr.aria-label]="alt() || media.displayName" (loadedmetadata)="imageLoaded(media.url)" (error)="mediaFailed(media.url)"></video>
              } @else if (media.url) {
                <img [src]="media.url" [alt]="alt() || media.displayName" (load)="imageLoaded(media.url)" (error)="mediaFailed(media.url)" animate.leave="spoiler-media-leave" />
              } @else {
                <div class="media-fallback" aria-label="Video"><ng-icon name="lucidePlay" /></div>
              }
            }
            @case ('audio') {
              <div class="audio-player" role="group" [attr.aria-label]="alt() || media.displayName">
                <audio #audio [src]="media.url" preload="metadata"
                  (loadedmetadata)="updateAudio(audio)" (durationchange)="updateAudio(audio)"
                  (timeupdate)="updateAudio(audio)" (play)="updateAudio(audio)" (pause)="updateAudio(audio)"
                  (ended)="updateAudio(audio)"
                  (error)="audioError.set('Audio could not be played.')"></audio>
                <button type="button" class="audio-button audio-play" [attr.aria-label]="audioPlaying() ? 'Pause audio' : 'Play audio'"
                  [disabled]="previewOnly()"
                  (click)="toggleAudio(audio)"><ng-icon [name]="audioPlaying() ? 'lucidePause' : 'lucidePlay'" aria-hidden="true" /></button>
                <div class="audio-progress">
                  <div class="audio-waveform-scroll" (wheel)="scrollAudioWaveform($event)">
                    <div class="audio-waveform-track" [style.width.px]="audioWaveform().length * 5">
                      <div class="audio-waveform-bars" aria-hidden="true">
                        @for (height of audioWaveform(); track $index) {
                          <span [style.height.px]="height" [class.played]="$index / audioWaveform().length < audioPosition() / audioDuration()"></span>
                        }
                      </div>
                      <input type="range" min="0" [max]="audioDuration() || 1" step="0.1" [value]="audioPosition()"
                        [disabled]="previewOnly() || !audioDuration()" aria-label="Seek audio" [attr.aria-valuetext]="audioTime(audioPosition()) + ' of ' + audioTime(audioDuration())"
                        (input)="seekAudio(audio, $event)" />
                    </div>
                  </div>
                  <span class="audio-time">{{ audioTime(audioPosition()) }} <span>/ {{ audioTime(audioDuration()) }}</span></span>
                </div>
              </div>
              @if (audioError()) { <p class="audio-error" role="alert">{{ audioError() }}</p> }
            }
            @default {
              <div class="media-download">
                <file-type-icon [name]="media.displayName" [mime]="media.mediaType" />
                <span class="file-details"><span class="file-name">{{ media.displayName }}</span><span class="file-meta">{{ fileAppearance(media.displayName, media.mediaType).label }} Â· {{ formatBytes(media.byteLength) }}</span></span>
                @if (!previewOnly()) {
                  <a class="file-download-button" [href]="media.url" [download]="media.displayName" [attr.aria-label]="'Download ' + media.displayName" hlmTooltip="Download">
                    <ng-icon class="file-download-icon" name="lucideDownload" aria-hidden="true" />
                  </a>
                }
              </div>
            }
          }
          @if (interactive() && !previewOnly() && (media.kind === 'image' || media.kind === 'video')) {
            @if (imageReady()) {
              <button type="button" class="media-open-button" [attr.aria-label]="(media.kind === 'video' ? 'View video: ' : 'View ') + (alt() || media.displayName) + ' full size'" (click)="openFullSize($event)">
                @if (media.kind === 'video') {
                  <app-video-indicator />
                }
              </button>
            } @else {
              <div class="media-loading-state" role="status" aria-label="Loading media"><app-skeleton /></div>
            }
          }
        }
      }
      @case ('loading') { <div class="media-loading-state" role="status" aria-label="Loading media"><app-skeleton /></div> }
      @case ('unavailable') { <div class="media-fallback" role="status">@if (channelIcon()) { <ng-icon name="lucideHash" aria-label="Default channel icon" /> } @else if (interactive()) { Media unavailable<button type="button" (click)="retry()">Retry media</button> }</div> }
      @default {
        <div class="media-fallback" [attr.aria-label]="alt() || fallbackLabel()"><ng-content /><span>{{ fallbackLabel() }}</span></div>
      }
    }
    }
    @if (spoilerHidden() || spoilerRevealing()) {
      <spoiler-cover [busy]="spoilerRevealing()" (reveal)="revealSpoiler()"
        animate.enter="spoiler-cover-enter" animate.leave="spoiler-cover-leave" />
    }
    @if (spoilered() && revealed() && !spoilerRevealing() && !viewerExpanded()) {
      <button hlmBtn variant="secondary" size="icon-sm" type="button" class="media-hide-spoiler"
        aria-label="Hide spoiler attachment" hlmTooltip="Hide spoiler" position="top" (click)="hideSpoiler($event)">
        <ng-icon name="lucideEyeOff" aria-hidden="true" />
      </button>
    }
    }
  `,
  styleUrl: './media-display.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MediaDisplay {
  private readonly appNotifications = inject(AppNotificationService);
  private readonly boards = inject(MessageBoardService);
  private readonly overlays = inject(OverlayService);
  private readonly capture = inject(ChannelCapture, {optional:true});
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);
  readonly mediaID = input<string | null>(null);
  readonly channelID = input<string | null>(null);
  readonly forwardReference = input<{token:string;digest:string}|undefined>(undefined);
  readonly spoilered = input(false);
  readonly galleryMediaIDs = input<readonly string[]>([]);
  readonly gallerySpoilerIDs = input<readonly string[]>([]);
  readonly revealed = linkedSignal(() => {
    this.channelID(); this.mediaID(); this.spoilered();
    return false;
  });
  readonly spoilerHidden = computed(() => this.spoilered() && !this.revealed());
  private readonly loadAllowed = linkedSignal(() => {
    this.channelID(); this.mediaID();
    return !this.spoilered();
  });
  readonly mediaAspectRatio = linkedSignal(() => { this.channelID(); this.mediaID(); return 1; });
  readonly sizeReady = linkedSignal(() => { this.channelID(); this.mediaID(); return false; });

  private setAspectRatio(ratio: number): void {
    this.mediaAspectRatio.set(ratio);
    this.sizeReady.set(true);
  }
  readonly alt = input('');
  readonly interactive = input(true);
  readonly previewOnly = input(false);
  readonly animate = input(true);
  readonly channelIcon = input(false);
  readonly naturalSize = input(false);
  readonly mediaType = input<string | null>(null);
  readonly visualOnly = input(false);
  private readonly loadingKind = linkedSignal<ReturnType<typeof mediaKind> | null>(() => { this.channelID(); this.mediaID(); return null; });
  readonly presentationKind = computed(() => this.readyView()?.kind ?? this.loadingKind()
    ?? (this.mediaType() ? mediaKind(this.mediaType()!) : null));
  readonly nonVisual = computed(() => ['audio', 'download'].includes(this.presentationKind() ?? ''));
  readonly visual = computed(() => ['image', 'video'].includes(this.presentationKind() ?? ''));
  readonly fallbackLabel = input('Media');
  readonly view = signal<MediaView>({state: 'fallback'});
  readonly readyView = signal<Extract<MediaView, {state: 'ready'}> | null>(null);
  // A verified URL can be ready before the browser has loaded its image.
  readonly imageReady = linkedSignal(() => { this.readyView(); return false; });
  readonly viewerExpanded = signal(false);
  readonly spoilerRevealing = computed(() => this.spoilered() && this.revealed()
    && (this.view().state === 'loading' || this.view().state === 'fallback'
      || (!!this.readyView() && ['image', 'video'].includes(this.readyView()!.kind) && !this.imageReady())));
  private readonly retrySequence = signal(0);
  private closeViewer?: () => void;
  private viewerOpening = false;
  private invalidateSharedIcon?: () => void;
  private displayedIcon?: MountedIcon;

  private audioAnimationFrame?: number;

  readonly audioPlaying = linkedSignal(() => { this.readyView(); return false; });
  readonly audioPosition = linkedSignal(() => { this.readyView(); return 0; });
  readonly audioDuration = linkedSignal(() => { this.readyView(); return 0; });
  readonly audioWaveform = linkedSignal<readonly number[]>(() => { this.readyView(); return []; });
  readonly audioError = linkedSignal(() => { this.readyView(); return ''; });

  audioTime(seconds: number): string {
    return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  }

  updateAudio(audio: HTMLAudioElement): void {
    this.audioPlaying.set(!audio.paused && !audio.ended);
    this.audioPosition.set(Number.isFinite(audio.currentTime) ? audio.currentTime : 0);
    this.audioDuration.set(Number.isFinite(audio.duration) ? audio.duration
      : this.audioDuration() || (audio.seekable.length ? audio.seekable.end(audio.seekable.length - 1) : 0));
    const viewport = this.element.nativeElement.querySelector<HTMLElement>('.audio-waveform-scroll');
    const track = viewport?.querySelector<HTMLElement>('.audio-waveform-track');
    if (viewport && track && this.audioDuration()) {
      // Keep eight bars of upcoming audio visible beyond the playback position.
      const position = this.audioPosition() / this.audioDuration() * track.offsetWidth;
      viewport.scrollLeft = Math.max(0, position - Math.max(0, viewport.clientWidth - 40));
    }
    if (this.audioPlaying() && this.audioAnimationFrame === undefined) {
      this.audioAnimationFrame = requestAnimationFrame(() => {
        this.audioAnimationFrame = undefined;
        this.updateAudio(audio);
      });
    } else if (!this.audioPlaying()) this.stopAudioAnimation();
  }

  private stopAudioAnimation(): void {
    if (this.audioAnimationFrame !== undefined) cancelAnimationFrame(this.audioAnimationFrame);
    this.audioAnimationFrame = undefined;
  }

  async toggleAudio(audio: HTMLAudioElement): Promise<void> {
    if (this.previewOnly()) return;
    this.audioError.set('');
    if (!audio.paused) { audio.pause(); return; }
    try { await audio.play(); }
    catch { this.audioError.set('Audio could not be played. Please try again.'); }
  }

  seekAudio(audio: HTMLAudioElement, event: Event): void {
    if (this.previewOnly() || !this.audioDuration()) return;
    audio.currentTime = Number((event.target as HTMLInputElement).value);
    this.updateAudio(audio);
  }

  scrollAudioWaveform(event: WheelEvent): void {
    if (this.previewOnly()) return;
    const viewport = event.currentTarget as HTMLElement;
    if (viewport.scrollWidth <= viewport.clientWidth || event.ctrlKey) return;
    event.preventDefault();
    viewport.scrollLeft += event.deltaX || event.deltaY;
  }

  imageLoaded(url: string): void {
    if (this.readyView()?.url !== url) return;
    if (this.displayedIcon) this.displayedIcon.decoded = true;
    const source = this.element.nativeElement.querySelector('img, video');
    const width = source instanceof HTMLImageElement ? source.naturalWidth : source instanceof HTMLVideoElement ? source.videoWidth : 0;
    const height = source instanceof HTMLImageElement ? source.naturalHeight : source instanceof HTMLVideoElement ? source.videoHeight : 0;
    if (width > 0 && height > 0) this.setAspectRatio(width / height);
    this.imageReady.set(true);
  }

  revealSpoiler(): void {
    this.loadAllowed.set(true);
    this.revealed.set(true);
  }

  hideSpoiler(event?: Event): void {
    event?.stopPropagation();
    this.revealed.set(false);
    this.imageReady.set(false);
  }

  mediaFailed(url: string): void {
    if (this.readyView()?.url !== url) return;
    this.invalidateSharedIcon?.();
    this.readyView.set(null);
    this.view.set({state: 'unavailable'});
    this.sizeReady.set(true);
  }

  async openFullSize(event: Event): Promise<void> {
    const media = this.readyView();
    const channelID = this.channelID();
    const mediaID = this.mediaID();
    if (!media || !channelID || !mediaID || !this.interactive() || this.previewOnly() || !this.imageReady()
        || this.spoilerHidden() || !['image', 'video'].includes(media.kind)
        || this.viewerOpening || this.closeViewer) return;
    event.preventDefault();
    event.stopPropagation();
    this.viewerOpening = true;
    const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    try {
      const {FullSizeMediaViewerComponent} = await import('./full-size-media-viewer');
      if (this.destroyRef.destroyed || this.readyView() !== media) return;
      const urls = new Set<string>();
      let active = true;
      let ref: OverlayRef<void> | undefined;
      const release = () => {
        active = false;
        for (const url of urls) releaseMediaUrl(url);
        urls.clear();
        this.closeViewer = undefined;
        this.viewerExpanded.set(false);
      };
      this.closeViewer = () => { if (ref) this.overlays.close(ref.id); release(); };
      const makeURL = (blob: Blob) => {
        const url = URL.createObjectURL(blob);
        urls.add(url);
        return url;
      };
      const requested = this.galleryMediaIDs().includes(mediaID) ? this.galleryMediaIDs() : [mediaID];
      const source = this.element.nativeElement.querySelector('img, video');
      const width = source instanceof HTMLImageElement ? source.naturalWidth : source instanceof HTMLVideoElement ? source.videoWidth : 0;
      const height = source instanceof HTMLImageElement ? source.naturalHeight : source instanceof HTMLVideoElement ? source.videoHeight : 0;
      const loadItem = async (id: string, preview: boolean) => {
        if (!active) return null;
        // Resolve video metadata/thumbnail without buffering the original file.
        const loaded = await this.boards.loadMedia(channelID, id, false, undefined, true, undefined, this.forwardReference());
        if (!active || !loaded) return null;
        if (!preview && loaded.openVideo) {
          const url = await loaded.openVideo();
          if (!active) { releaseMediaUrl(url); return null; }
          urls.add(url);
          return {url, mimeType: loaded.presentation.media_type, alt: loaded.presentation.display_name};
        }
        if (!preview && loaded.presentation.presentation_handle && loaded.presentation.media_type.startsWith('video/')) {
          return {url: mediaUrl(loaded.presentation.presentation_handle, loaded.presentation.media_type),
            mimeType: loaded.presentation.media_type, alt: loaded.presentation.display_name};
        }
        const bytes = new Uint8Array(loaded.bytes);
        return {url: loaded.thumbnailUrl !== undefined ? '' : makeURL(new Blob([bytes.buffer], {type: loaded.presentation.media_type})),
          ...(loaded.thumbnailUrl !== undefined ? {thumbnailUrl: loaded.thumbnailUrl || undefined} : {}),
          mimeType: loaded.presentation.media_type, alt: loaded.presentation.display_name};
      };
      const items: FullSizeMediaItem[] = [...new Set(requested)].map(id => id === mediaID ? {
        mediaID: id as UUIDv4, url: media.kind === 'video' ? '' : makeURL(media.blob), mimeType: media.mediaType,
        thumbnailUrl: media.kind === 'video' ? media.url || undefined : undefined,
        alt: this.alt() || media.displayName, initiallyRevealed: true, width, height,
        load: media.kind === 'video' ? () => loadItem(id, false) : undefined,
        spoilered: this.spoilered() || this.gallerySpoilerIDs().includes(id),
      } : {
        mediaID: id as UUIDv4, url: '', mimeType: '', alt: 'Attachment',
        spoilered: this.gallerySpoilerIDs().includes(id),
        load: () => loadItem(id, false), loadPreview: () => loadItem(id, true),
      });
      const data: FullSizeMediaData = {
        ...(this.capture?.protectedContent() ? {captureProtection:true} : {}),
        items, initialIndex: items.findIndex(item => item.mediaID === mediaID),
        spoilerVisibilityChanged: (id, revealed) => {
          if (active && id === mediaID) {
            if (revealed) this.revealSpoiler();
            else this.hideSpoiler();
          }
        },
      };
      // Decode the owned viewer URL before replacing the visible thumbnail.
      if (media.kind === 'image') {
        const preview = new Image();
        preview.src = items[data.initialIndex].url;
        if (typeof preview.decode === 'function') await preview.decode();
        if (this.destroyRef.destroyed || this.readyView() !== media || !active) { release(); return; }
      }
      const origin = mediaTransitionOrigin(this.element.nativeElement, requested);
      this.viewerExpanded.set(true);
      ref = this.overlays.openDialog(FullSizeMediaViewerComponent, {
        data, panelClass: 'media-preview-overlay', ariaLabel: 'Full-size message attachments',
        inputs: {transitionOrigin: origin ?? undefined},
      });
      ref.afterClosed.subscribe(() => { release(); if (trigger?.isConnected) trigger.focus(); });
    } catch (caughtError) {reportError(caughtError,'media-display.component.ts:217');
      this.closeViewer?.();
      this.appNotifications.sendAppNotification({level: 'error', message: 'Could not open the media viewer. Please try again.'});
    } finally { this.viewerOpening = false; }
  }

  retry(): void { this.retrySequence.update(value => value + 1); }

  constructor() {
    let retryAfterRead=false;
    const changes=inject(NATIVE_CATALOG_CHANGES).subscribe(scopes=>{
      if(!this.channelIcon() || !['unavailable','loading'].includes(this.view().state))return;
      const channel=this.channelID()?.replace(/^channel05_/,'');
      const community=this.boards.prototype.activeCommunity()?.community_id;
      if(scopes===null || scopes.includes(channel??'') || scopes.includes(community??'')) {
        if(this.view().state==='loading')retryAfterRead=true;else this.retry();
      }
    });
    this.destroyRef.onDestroy(()=>changes.unsubscribe());
    this.destroyRef.onDestroy(() => this.stopAudioAnimation());
    effect(onCleanup => {
      const media = this.readyView();
      this.stopAudioAnimation();
      if (media?.kind !== 'audio' || this.spoilerHidden() || this.visualOnly()) return;
      let active = true;
      const context = new AudioContext();
      onCleanup(() => { active = false; if (context.state !== 'closed') void context.close().catch(() => {}); });
      void media.blob.arrayBuffer().then(bytes => context.decodeAudioData(bytes)).then(buffer => {
        if (!active) return;
        const count = Math.max(48, Math.min(2400, Math.ceil(buffer.duration * 12)));
        const channels = Array.from({length: buffer.numberOfChannels}, (_, index) => buffer.getChannelData(index));
        const peaks = Array.from({length: count}, (_, index) => {
          const start = Math.floor(index * buffer.length / count);
          const end = Math.floor((index + 1) * buffer.length / count);
          let peak = 0;
          for (const channel of channels) for (let sample = start; sample < end; sample++) peak = Math.max(peak, Math.abs(channel[sample]));
          return peak;
        });
        const maximum = Math.max(...peaks, 0.01);
        this.audioWaveform.set(peaks.map(peak => Math.max(2, Math.sqrt(peak / maximum) * 26)));
        this.audioDuration.set(buffer.duration);
      }).catch(() => { if (active) this.audioError.set('Waveform unavailable. Audio can still be played.'); })
        .finally(() => { if (context.state !== 'closed') void context.close().catch(() => {}); });
    });
    this.destroyRef.onDestroy(() => this.closeViewer?.());
    effect((onCleanup) => {
      retryAfterRead=false;
      const mediaID = this.mediaID();
      const channelID = this.channelID();
      const animate = this.animate();
      const forwardReference = this.forwardReference();
      const retryDelays = this.channelIcon() ? [1000, 2000, 4000, 8000] : [];
      // Mosaic tiles need header dimensions before reveal. Short-circuiting
      // avoids reloading their bytes when the reveal flag changes.
      const canLoad = this.naturalSize() || this.loadAllowed();
      this.retrySequence();
      // Opening a community can precede transport authentication. Retry a
      // persisted attachment when the peer connection becomes available.
      const connected = this.boards.connected();
      this.readyView.set(null);
      this.invalidateSharedIcon = undefined;
      this.displayedIcon = undefined;
      if (mediaID === null || channelID === null || !canLoad) {
        this.view.set({state: 'fallback'});
        return;
      }
      this.view.set({state: 'loading'});
      let cancelled = false;
      let objectURL: string | null = null;
      let cancelRetry: (() => void) | undefined;
      let sharedIcon: MountedIcon | undefined;
      const shareIcon = this.channelIcon() && !this.interactive() && !this.naturalSize() && !this.spoilered() && !forwardReference;
      const cache = shareIcon && connected ? this.boards.channelIconCache : undefined;
      const session = cache?.session(channelID, mediaID);
      const iconKey = JSON.stringify([accountTransition, session, connected, channelID, mediaID, animate]);
      let icons = mountedIcons.get(this.boards);
      if (shareIcon && !icons) mountedIcons.set(this.boards, icons = new Map());
      const forgetIcon = () => {
        if (sharedIcon && icons?.get(iconKey) === sharedIcon) icons.delete(iconKey);
      };
      this.invalidateSharedIcon = forgetIcon;
      onCleanup(() => {
        this.closeViewer?.();
        cancelled = true;
        cancelRetry?.();
        if (sharedIcon) {
          if (--sharedIcon.owners === 0) {
            const retain = session && sharedIcon.decoded && icons?.get(iconKey) === sharedIcon
              && session === cache?.session(channelID, mediaID);
            forgetIcon();
            if (cache && retain) cache.keep(iconKey, sharedIcon.view);
            else URL.revokeObjectURL(sharedIcon.view.url);
          }
        } else if (objectURL) releaseMediaUrl(objectURL);
      });
      let existingIcon = shareIcon ? icons?.get(iconKey) : undefined;
      if (!existingIcon && session && cache) {
        const view = cache.take(iconKey);
        if (view) {
          existingIcon = {view, owners: 0, decoded: true};
          icons!.set(iconKey, existingIcon);
        }
      }
      if (existingIcon) {
        sharedIcon = existingIcon;
        sharedIcon.owners++;
        this.displayedIcon = sharedIcon;
        this.readyView.set(sharedIcon.view);
        this.view.set(sharedIcon.view);
        return;
      }
      const naturalSize = this.naturalSize(), preview = this.interactive();
      const load = () => this.boards.loadMedia(channelID, mediaID, false,
        naturalSize ? ratio => { if (!cancelled) this.setAspectRatio(ratio); } : undefined, true,
        mediaType => { if (!cancelled) this.loadingKind.set(mediaKind(mediaType)); }, forwardReference);
      const read = shareIcon ? () => readChannelIcon(() => cancelled ? Promise.resolve(null) : load()) : load;
      const reading = retryDelays.length ? (async () => {
        for (let attempt = 0; !cancelled; attempt++) {
          const loaded = await read().catch(error => { reportError(error, 'media-display:read'); return null; });
          if (loaded !== null || cancelled || attempt === retryDelays.length) return loaded;
          if(retryAfterRead){retryAfterRead=false;continue;}
          await new Promise<void>(resolve => {
            const timer = window.setTimeout(resolve, retryDelays[attempt]);
            cancelRetry = () => { window.clearTimeout(timer); resolve(); };
          });
          cancelRetry = undefined;
        }
        return null;
      })() : read();
      void reading.then(async (loaded) => {
        if (cancelled) return;
        if (loaded === null) {
          this.view.set({state: 'unavailable'});
          this.sizeReady.set(true);
          if(retryAfterRead){retryAfterRead=false;this.retry();}
          return;
        }
        if (mediaKind(loaded.presentation.media_type) === 'image') {
          const ratio = imageAspectRatio(loaded.bytes);
          if (ratio !== null) this.setAspectRatio(ratio);
        }
        const ownedBytes = new Uint8Array(loaded.bytes.byteLength);
        ownedBytes.set(loaded.bytes);
        let blob = new Blob([ownedBytes.buffer], {
          type: loaded.presentation.media_type,
        });
        // Older icons predate the persisted still asset. Decode only their first
        // frame without mounting an animated image while they are inactive.
        // Simple WebP files contain one VP8/VP8L frame. Only extended WebP
        // (VP8X) can animate, so static channel icons need no canvas round trip.
        const stillWebp = shareIcon && blob.type === 'image/webp' &&
          /^RIFF[\s\S]{4}WEBPVP8[ L]$/.test(String.fromCharCode(...ownedBytes.subarray(0, 16)));
        const stillPng = shareIcon && blob.type === 'image/png' && smallStillPng(ownedBytes);
        if (!animate && !stillWebp && !stillPng && mediaKind(loaded.presentation.media_type) === 'image') {
          const bitmap = await createImageBitmap(blob);
          try {
            if (cancelled) return;
            const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
            const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Still image decoding is unavailable.');
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            blob = await canvas.convertToBlob({type: 'image/png'});
          } finally { bitmap.close(); }
          if (cancelled) return;
        }
        objectURL = loaded.openVideo
          ? (preview ? '' : await loaded.openVideo())
          : URL.createObjectURL(blob);
        if (cancelled) { releaseMediaUrl(objectURL); objectURL = null; return; }
        let ready: Extract<MediaView, {state: 'ready'}> = {
          state: 'ready',
          kind: mediaKind(loaded.presentation.media_type),
          // Central file content is the video itself, not a legacy image thumbnail.
          // The existing viewer loads the original when the user opens the tile.
          url: loaded.openVideo ? objectURL : loaded.thumbnailUrl !== undefined ? loaded.thumbnailUrl ?? ''
            : preview && mediaKind(loaded.presentation.media_type) === 'video' ? '' : objectURL,
          displayName: loaded.presentation.display_name,
          mediaType: loaded.presentation.media_type,
          byteLength: Number(loaded.presentation.byte_length ?? loaded.bytes.byteLength),
          blob,
        };
        // Formats without parsed header dimensions (including video previews)
        // must establish their proportions before the mosaic becomes visible.
        if (naturalSize && !this.sizeReady() && ready.url && (ready.kind === 'image' || (preview && ready.kind === 'video'))) {
          const sizingImage = new Image();
          sizingImage.src = ready.url;
          await sizingImage.decode();
          if (cancelled) return;
          this.setAspectRatio(sizingImage.naturalWidth / sizingImage.naturalHeight);
        }
        if (ready.kind === 'audio' || ready.kind === 'download') this.sizeReady.set(true);
        if (shareIcon && ready.kind === 'image') {
          // Another mounted renderer may have finished the shared read first.
          sharedIcon = icons!.get(iconKey);
          if (sharedIcon) {
            sharedIcon.owners++;
            URL.revokeObjectURL(objectURL);
            objectURL = null;
            ready = sharedIcon.view;
          } else {
            sharedIcon = {view: {...ready, kind: 'image'}, owners: 1, decoded: false};
            icons!.set(iconKey, sharedIcon);
          }
          this.displayedIcon = sharedIcon;
        }
        this.readyView.set(ready);
        this.view.set(ready);
        if (ready.kind === 'video' && !ready.url) { this.setAspectRatio(16 / 9); this.imageReady.set(true); }
      }).catch((caughtError) => {reportError(caughtError,'media-display.component.ts:273');
        if (!cancelled) { this.view.set({state: 'unavailable'}); this.sizeReady.set(true); }
      });
    });
  }

  readonly fileAppearance = fileAppearance;

  formatBytes(byteLength: number): string {
    if (byteLength < 1024) return `${byteLength} B`;
    if (byteLength < 1024 * 1024) return `${(byteLength / 1024).toFixed(1)} KB`;
    return `${(byteLength / (1024 * 1024)).toFixed(1)} MB`;
  }
}

// APNG requires an acTL chunk before the first IDAT, even for image/png.
// Leave large images on the existing resize path.
function smallStillPng(bytes: Uint8Array): boolean {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 33 || data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a
    || data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452
    || data.getUint32(16) > 256 || data.getUint32(20) > 256) return false;
  for (let offset = 33; offset + 12 <= bytes.length; offset += data.getUint32(offset) + 12) {
    const type = data.getUint32(offset + 4);
    if (type === 0x6163544c) return false; // acTL
    if (type === 0x49444154) return true; // IDAT
  }
  return false;
}

function mediaKind(mediaType: string): 'image' | 'video' | 'audio' | 'download' {
  if (['image/apng', 'image/avif', 'image/gif', 'image/jpeg', 'image/png', 'image/webp'].includes(mediaType)) {
    return 'image';
  }
  if (['video/mp4', 'video/ogg', 'video/webm'].includes(mediaType)) return 'video';
  if (['audio/aac', 'audio/flac', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm'].includes(mediaType)) {
    return 'audio';
  }
  return 'download';
}
