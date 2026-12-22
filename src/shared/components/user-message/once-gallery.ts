import {ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, input, signal, viewChild} from '@angular/core';
import {AppNotificationService} from '@core/services/app-notification.service';
import {CaptureProtectionService} from '@core/services/capture-protection.service';
import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/browser';
import {Skeleton} from '../skeleton/skeleton';
import {imageAspectRatio} from '../media-display/media-aspect-ratio';
import {VideoControls} from '../media-display/video-controls';

interface GalleryMessage {
  messageID?: string;
  channelID: string;
  galleryIDs?: readonly string[];
  localGalleryCount?: number;
  expiresAtMs?: number;
  isOwnMessage?: boolean;
}

@Component({
  selector: 'once-gallery',
  imports: [Skeleton, VideoControls],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {'(window:pageshow)': 'tick()', '(document:visibilitychange)': 'tick()', '(window:pagehide)': 'close()'},
  template: `
    <button type="button" class="open" [class.opened]="spent()"
      [attr.aria-label]="description()" [disabled]="!message().galleryIDs?.length || spent() || busy()"
      (click)="$event.stopPropagation(); open()">
      <svg class="mark" viewBox="0 0 22 22" aria-hidden="true">
        <rect x="1" y="1" width="20" height="20" rx="4" stroke="currentColor" stroke-width="2" />
      </svg>
      {{ label() }}
    </button>
    <dialog #viewer aria-label="View once"
      (click)="$event.stopPropagation(); ($event.target === viewer || $event.target === region) && close()" (cancel)="$event.preventDefault(); close()"
      (keydown.arrowleft)="move(-1)" (keydown.arrowright)="move(1)" (contextmenu)="$event.preventDefault()">
      @if (media() || busy()) {
        <div class="view-progress" aria-hidden="true">
          @for (id of message().galleryIDs; track $index) {
            <div [class.complete]="$index < index()">
              @if ($index === index() && progress(); as clock) {
                <span [style.animation-duration.ms]="clock.duration" [style.animation-delay.ms]="-clock.elapsed"
                  [style.animation-iteration-count]="message().isOwnMessage && count() === 1 ? 'infinite' : '1'"></span>
              }
            </div>
          }
        </div>
      }
      <button type="button" class="dismiss glass" aria-label="Close" (click)="close()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
      <div #region class="media-slot">
        <div class="media-surface" [style.--ratio]="ratio()" (contextmenu)="$event.preventDefault()">
          @if (media(); as item) {
            @if (item.video) {
              <video #video [src]="item.url" autoplay playsinline controlsList="nodownload" disablePictureInPicture
                aria-label="View-once video" (click)="controls.toggle()"
                (loadedmetadata)="sizeMedia(video.videoWidth, video.videoHeight); video.loop = video.duration < 30"
                (playing)="start(video.duration)" (error)="failed()"></video>
              <app-video-controls #controls [video]="video" />
            } @else {
              <img #photo [src]="item.url" alt="View-once attachment" draggable="false" [class.ready]="loadedPhoto() === photo"
                (click)="move($event.offsetX < photo.clientWidth / 2 ? -1 : 1)"
                (load)="photoLoaded(photo)" (error)="failed()" />
            }
          } @else {
            <div class="media-loading" role="status" aria-label="Loading attachment" [style.visibility]="ratio() ? null : 'hidden'">
              <app-skeleton />
            </div>
          }
          @if (seconds(); as remaining) {
            <span class="remaining glass">{{ remaining }}s remaining</span>
          }
        </div>
      </div>
    </dialog>
  `,
  styles: [`
    :host { display:block; margin-block:.125rem; }
    .open {
      display:flex; align-items:center; gap:.375rem; min-height:1.75rem;
      padding:0; background:transparent; border:0; border-radius:.25rem;
      font-size:.875rem; line-height:1.25rem; font-weight:650;
      color:var(--view-once-accent); opacity:1;
    }
    .mark { width:1.375rem; height:1.375rem; fill:currentColor; }
    .open:not(.opened) .mark {
      mask-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 22 22'%3E%3Crect width='22' height='22' fill='white'/%3E%3Cg fill='none' stroke='black' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath stroke-width='2' d='M11 4a7 7 0 1 1-7 7M4.5 8.4l.5-1M6.8 5.4l1-.6'/%3E%3Cpath stroke-width='2.3' d='M9.3 9.3 11.5 8v6'/%3E%3C/g%3E%3C/svg%3E");
      mask-mode:luminance;
      mask-size:100% 100%;
    }
    .opened .mark { fill:none; }
    .open:enabled { cursor:pointer; }
    .open:enabled:hover { text-decoration:underline; text-underline-offset:3px; }
    .open:focus-visible { outline:2px solid currentColor; outline-offset:3px; }
    @media (prefers-reduced-motion:no-preference) {
      .mark { transition:transform 140ms ease; }
      .open:enabled:hover .mark { transform:scale(1.1); }
      .open:enabled:active .mark { transform:scale(.94); }
    }
    dialog {
      /* Keep the protected media window below the fixed close button. */
      inset:calc(var(--desktop-titlebar-height, 0px) + 30px) 0 0; margin:auto; padding:0; border:0;
      width:min(calc(100vw - 34px), 90rem); max-width:none; max-height:none; background:transparent;
      color:var(--foreground); overflow:visible; outline:none;
    }
    dialog::backdrop {
      background:rgb(0 0 0 / 70%); backdrop-filter:blur(4px);
      clip-path:inset(var(--desktop-titlebar-height, 0px) 0 0);
    }
    .media-slot { width:100%; }
    .view-progress {
      position:fixed; inset:var(--desktop-titlebar-height, 0px) 0 auto; height:3px; overflow:hidden;
      display:flex; gap:4px; pointer-events:none;
    }
    .view-progress > div { flex:1; background:rgb(255 255 255 / 25%); }
    .view-progress > .complete { background:white; }
    .view-progress span {
      display:block; height:100%; border-radius:inherit; background:white; transform-origin:left;
      animation:gallery-progress linear both;
    }
    @keyframes gallery-progress { from { transform:scaleX(0); } to { transform:scaleX(1); } }
    .media-surface {
      --available:calc(var(--capture-viewport, 100dvh) - var(--desktop-titlebar-height, 0px) - 64px);
      width:min(var(--capture-width, 100%), calc(var(--available) * var(--ratio, 1)));
      margin:auto;
      position:relative; display:grid; place-items:center;
      aspect-ratio:var(--ratio, 1); border-radius:var(--radius, .625rem); overflow:hidden;
      color:var(--foreground, white); font-size:.8125rem; font-variant-numeric:tabular-nums;
    }
    .media-loading { position:absolute; inset:0; border-radius:inherit; }
    .media-loading app-skeleton { width:100%; height:100%; border-radius:inherit; }
    video,img { position:absolute; inset:0; display:block; width:100%; height:100%; object-fit:contain; }
    @media (prefers-reduced-motion:no-preference) {
      img { opacity:0; }
      img.ready { opacity:1; transition:opacity 180ms ease-out 32ms; }
      .media-loading { animation:reveal-placeholder 120ms ease-out 100ms backwards; }
    }
    @keyframes reveal-placeholder { from { opacity:0; } to { opacity:1; } }
    .glass {
      position:absolute; display:flex; align-items:center; justify-content:center;
      background:color-mix(in srgb, var(--background, black) 62%, transparent);
      border:1px solid color-mix(in srgb, currentColor 18%, transparent);
      border-radius:var(--radius-md, .5rem); backdrop-filter:blur(16px) saturate(55%) brightness(.78);
    }
    .dismiss {
      position:fixed; top:calc(var(--desktop-titlebar-height, 0px) + 11px); right:1rem;
      width:1.75rem; height:1.75rem; padding:0; color:inherit; cursor:pointer;
    }
    .dismiss:hover { background:var(--accent, #333); }
    .dismiss svg { width:1rem; height:1rem; fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; }
    .remaining { top:.5rem; left:.5rem; padding:.25rem .5rem; }
  `]
})
export class OnceGallery implements OnDestroy {
  private readonly host = centralHost;
  readonly message = input.required<GalleryMessage>();
  readonly viewer = viewChild.required<ElementRef<HTMLDialogElement>>('viewer');
  readonly region = viewChild.required<ElementRef<HTMLElement>>('region');
  readonly index = signal(0);
  readonly ratio = signal<number|null>(null);
  readonly seconds = signal<number|null>(null);
  readonly progress = signal<{duration:number; elapsed:number; until:number}|null>(null);
  readonly busy = signal(false);
  readonly canNavigate = computed(() => !this.busy() && (!!this.message().isOwnMessage || this.seconds() !== null));
  readonly spent = signal(false);
  readonly count = computed(() => this.message().galleryIDs?.length || this.message().localGalleryCount || 0);
  readonly label = computed(() => this.spent() ? 'Opened' : this.busy() ? 'Opening…'
    : this.count() === 1 ? 'View 1 attachment' : `View ${this.count()} attachments`);
  readonly description = computed(() => this.spent() || this.busy() ? this.label() : this.label() + ' · View once');
  private readonly notifications = inject(AppNotificationService);
  private readonly protection = inject(CaptureProtectionService);
  private capture?: ReturnType<CaptureProtectionService['protectElement']>;
  readonly media = signal<{url:string; video:boolean}|null>(null);
  readonly loadedPhoto = signal<HTMLImageElement|null>(null);
  private session?: {attempt:string; scopeId:string; operationId:string};
  private controller?: AbortController;
  private timer?: ReturnType<typeof setInterval>;
  private deadline = 0;
  private wallDeadline = 0;
  private starting = false;
  private sender = false;

  async open(): Promise<void> {
    const row = this.message();
    if (this.capture || !row.messageID || !row.galleryIDs?.length || this.spent()) return;
    if (row.expiresAtMs != null && row.expiresAtMs <= Date.now()) return;
    this.sender = !!row.isOwnMessage;
    const session = {attempt:newRequestId(),scopeId:row.channelID,operationId:row.messageID};
    this.busy.set(true);
    this.index.set(0);
    // Wait for native exclusion where available. Unsupported clients can still view.
    const capture = this.capture = this.protection.protectElement(this.region().nativeElement);
    await capture.ready;
    if (capture !== this.capture) return;
    if (this.message().messageID !== row.messageID || (row.expiresAtMs ?? Infinity) <= Date.now()) {
      this.close();
      return;
    }
    this.session = session;
    try {
      if (this.sender) {
        this.timer = setInterval(()=>this.tick(), 100);
      } else {
        await this.host().message.gallery({...session,action:'reserve'});
        if (session !== this.session) {
          await this.host().message.gallery({...session,action:'close'});
          return;
        }
      }
      this.viewer().nativeElement.showModal();
      await this.load();
    } catch {
      if (this.session === session) {
        this.close();
        this.notifications.sendAppNotification({level:'error', message:'Gallery unavailable. It may already have been opened.'});
      }
    }
  }

  private async load(): Promise<void> {
    const id = this.message().galleryIDs?.[this.index()];
    const session = this.session;
    if (!session || !id) return;
    this.controller?.abort();
    const {signal} = this.controller = new AbortController();
    this.busy.set(true);
    const leaving = this.fadeOutPhoto(signal);
    try {
      const parts: BlobPart[] = [];
      let mime = '', total = 1;
      for (let i=0; i<total; i++) {
        const piece = await this.host().file.galleryPiece(id,session.attempt,i,{signal});
        signal.throwIfAborted();
        if (piece.index!==i || piece.fileId!==id || piece.totalPieces<1 || piece.totalPieces>100 ||
            (i && (piece.totalPieces!==total || piece.mimeType!==mime))) throw Error('Invalid gallery piece');
        mime = piece.mimeType;
        total = piece.totalPieces;
        const bytes = Uint8Array.from(atob(piece.contentBase64), c=>c.charCodeAt(0));
        parts.push(bytes);
        if (i === 0 && mime.startsWith('image/')) {
          const ratio = imageAspectRatio(bytes);
          // Never resize the outgoing photo while it is still fading out.
          void leaving.then(() => {
            if (!signal.aborted) this.ratio.set(ratio);
          });
        }
      }
      if (!/^(image\/(jpeg|webp|avif|gif|png)|video\/(mp4|webm|ogg|quicktime))$/.test(mime)) throw Error('Unsupported media');
      await leaving;
      if (signal.aborted) return;
      this.tick();
      if (!signal.aborted) this.media.set({url:URL.createObjectURL(new Blob(parts,{type:mime})),video:mime.startsWith('video/')});
    } catch {
      if (!signal.aborted) this.failed();
    } finally {
      if (!signal.aborted) this.busy.set(false);
    }
  }

  private async fadeOutPhoto(signal: AbortSignal): Promise<void> {
    const photo = this.loadedPhoto();
    if (photo && window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
      const fade = photo.animate([{opacity:getComputedStyle(photo).opacity}, {opacity:0}], {duration:110, easing:'ease-in'});
      this.loadedPhoto.set(null);
      await fade.finished.catch(() => {});
    }
    if (!signal.aborted) this.releaseMedia();
  }

  photoLoaded(photo: HTMLImageElement): void {
    if (this.busy() || !this.session) return;
    this.sizeMedia(photo.naturalWidth, photo.naturalHeight);
    this.loadedPhoto.set(photo);
    void this.start();
  }

  sizeMedia(width: number, height: number): void {
    if (width > 0 && height > 0) this.ratio.set(width / height);
  }

  async start(videoSeconds = 0): Promise<void> {
    const session = this.session;
    if (!session || this.progress()) return;
    const now = performance.now(), wall = Date.now();
    if (!this.sender && !this.deadline) {
      if (this.starting) return;
      this.starting = true;
      try {
        const clock = await this.host().message.gallery({...session,action:'start'});
        if (this.session !== session) return;
        if (!clock.started || clock.untilMs <= clock.serverMs) throw Error('Expired');
        const duration = clock.untilMs - clock.serverMs;
        this.deadline = now + duration;
        this.wallDeadline = wall + duration;
        this.timer = setInterval(()=>this.tick(), 100);
      } catch {
        if (this.session === session) this.failed();
        return;
      }
    }
    const videoMs = Number.isFinite(videoSeconds) ? Math.ceil(videoSeconds * 1000) : 0;
    const itemMs = Math.max(30_000, videoMs + 5000);
    const duration = this.sender ? itemMs : Math.min(itemMs, this.deadline - now, this.wallDeadline - wall);
    this.progress.set({duration, elapsed:performance.now() - now, until:now + duration});
    this.tick();
  }

  tick(): void {
    if (this.session && (this.message().expiresAtMs ?? Infinity) <= Date.now()) {
      this.close();
      return;
    }
    if (this.deadline) {
      const left = Math.min(this.deadline-performance.now(), this.wallDeadline-Date.now());
      if (left<=0) return this.close();
      this.seconds.set(Math.ceil(left/1000));
    }
    const clock = this.progress();
    if (!clock || performance.now() < clock.until || (this.sender && this.count() === 1)) return;
    const next = this.index() + 1;
    if (next === this.count() && !this.sender) return this.close();
    this.showItem(next % this.count());
  }

  move(delta:-1 | 1): void {
    this.tick();
    if (delta < 0 && !this.sender) return;
    const next = this.index()+delta;
    if (!this.session || !this.canNavigate() || next<0 || next>=this.count()) return;
    this.showItem(next);
  }

  private showItem(next:number): void {
    this.progress.set(null);
    this.index.set(next);
    void this.load();
  }

  failed(): void {
    if (!this.session) return;
    this.close();
    this.notifications.sendAppNotification({
      level:'error', message:this.spent() ? 'Viewing ended.' : 'Unable to load. Try opening again.'
    });
  }

  private releaseMedia(): void {
    this.ratio.set(null);
    this.loadedPhoto.set(null);
    const item = this.media();
    this.media.set(null);
    if (item) URL.revokeObjectURL(item.url);
  }

  close(): void {
    const session = this.session;
    const capture = this.capture;
    if (!capture) return;
    this.capture = undefined;
    this.session = undefined;
    if (this.starting) this.spent.set(true);
    this.starting = false;
    clearInterval(this.timer);
    this.deadline = 0;
    this.progress.set(null);
    this.seconds.set(null);
    if (session && this.viewer().nativeElement.open) this.viewer().nativeElement.close();
    this.controller?.abort();
    this.releaseMedia();
    capture.release();
    this.busy.set(false);
    if (session && !this.sender) void this.host().message.gallery({...session,action:'close'}).catch(()=>{});
  }

  ngOnDestroy(): void { this.close(); }
}
