import {ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, input, signal, viewChild} from '@angular/core';
import {AppNotificationService} from '@core/services/app-notification.service';
import {CaptureProtectionService} from '@core/services/capture-protection.service';
import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/browser';

interface GalleryMessage {
  messageID?: string;
  channelID: string;
  galleryIDs?: readonly string[];
  expiresAtMs?: number;
  isOwnMessage?: boolean;
}

@Component({
  selector: 'once-gallery',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {'(window:pageshow)': 'tick()', '(document:visibilitychange)': 'tick()', '(window:pagehide)': 'close()'},
  template: `
    <button type="button" class="open" [class.opened]="spent()"
      [attr.aria-label]="description()" [disabled]="spent() || busy()"
      (click)="$event.stopPropagation(); open()">
      <svg class="mark" viewBox="0 0 22 22" aria-hidden="true">
        <rect x="1" y="1" width="20" height="20" rx="4" stroke="currentColor" stroke-width="2" />
      </svg>
      {{ label() }}
    </button>
    <dialog #viewer aria-label="View once" (cancel)="$event.preventDefault(); close()"
      (keydown.arrowleft)="move(-1)" (keydown.arrowright)="move(1)" (contextmenu)="$event.preventDefault()">
      <header>
        <strong>{{ index() + 1 }} / {{ message().galleryIDs?.length }}</strong>
        @if (!message().isOwnMessage) {
          <span>{{ seconds() === null ? 'View once' : seconds() + 's remaining' }}</span>
        }
        <button type="button" (click)="close()">Close</button>
      </header>
      <section>
        @if (media(); as item) {
          @if (item.video) {
            <video [src]="item.url" controls autoplay playsinline controlsList="nodownload" disablePictureInPicture
              (playing)="start()" (error)="failed()"></video>
          } @else {
            <img [src]="item.url" alt="View-once attachment" draggable="false" (load)="start()" (error)="failed()" />
          }
        } @else { <span role="status">Loading attachment…</span> }
      </section>
      @if ((message().galleryIDs?.length ?? 0) > 1) {
        <footer>
          <button type="button" [disabled]="!canNavigate() || !index()" (click)="move(-1)">Previous</button>
          <button type="button" [disabled]="!canNavigate() || index()+1 === count()" (click)="move(1)">Next</button>
        </footer>
      }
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
    dialog button { border-radius:.6rem; padding:.45rem .8rem; background:var(--secondary); color:var(--foreground); font-weight:600; }
    dialog button:not(:disabled):hover { background:var(--accent); }
    dialog button:disabled { color:var(--muted-foreground); }
    dialog { width:min(90vw,64rem); margin:auto; padding:1rem; border-radius:1rem; background:var(--background); color:var(--foreground); }
    dialog::backdrop { background:var(--shadow-deep); backdrop-filter:blur(6px); }
    header, footer { display:flex; align-items:center; justify-content:space-between; font-variant-numeric:tabular-nums; }
    section { display:grid; place-items:center; margin-block:.75rem; min-height:8rem; }
    video,img { max-width:100%; max-height:70dvh; border-radius:.5rem; }
  `]
})
export class OnceGallery implements OnDestroy {
  private readonly host = centralHost;
  readonly message = input.required<GalleryMessage>();
  readonly viewer = viewChild.required<ElementRef<HTMLDialogElement>>('viewer');
  readonly index = signal(0);
  readonly seconds = signal<number|null>(null);
  readonly busy = signal(false);
  readonly canNavigate = computed(() => !this.busy() && (!!this.message().isOwnMessage || this.seconds() !== null));
  readonly spent = signal(false);
  readonly count = computed(() => this.message().galleryIDs?.length ?? 0);
  readonly label = computed(() => this.spent() ? 'Opened' : this.busy() ? 'Opening…'
    : this.count() === 1 ? 'View 1 attachment' : `View ${this.count()} attachments`);
  readonly description = computed(() => this.spent() || this.busy() ? this.label() : this.label() + ' · View once');
  private readonly notifications = inject(AppNotificationService);
  private readonly protection = inject(CaptureProtectionService);
  private capture?: ReturnType<CaptureProtectionService['acquire']>;
  readonly media = signal<{url:string; video:boolean}|null>(null);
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
    const capture = this.capture = this.protection.acquire();
    await capture.ready;
    if (capture !== this.capture) return;
    if (this.message().messageID !== row.messageID || (row.expiresAtMs ?? Infinity) <= Date.now()) {
      this.close();
      return;
    }
    this.session = session;
    try {
      if (this.sender) {
        if (row.expiresAtMs != null) this.timer = setInterval(()=>this.tick(), 200);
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
    this.releaseMedia();
    const {signal} = this.controller = new AbortController();
    this.busy.set(true);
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
        parts.push(Uint8Array.from(atob(piece.contentBase64), c=>c.charCodeAt(0)));
      }
      if (!/^(image\/(jpeg|webp|avif|gif|png)|video\/(mp4|webm|ogg|quicktime))$/.test(mime)) throw Error('Unsupported media');
      this.tick();
      if (!signal.aborted) this.media.set({url:URL.createObjectURL(new Blob(parts,{type:mime})),video:mime.startsWith('video/')});
    } catch {
      if (!signal.aborted) this.failed();
    } finally {
      if (!signal.aborted) this.busy.set(false);
    }
  }

  async start(): Promise<void> {
    const session = this.session;
    if (!session || this.sender || this.starting || this.deadline) return;
    this.starting = true;
    const now = performance.now(), wall = Date.now();
    try {
      const clock = await this.host().message.gallery({...session,action:'start'});
      if (this.session !== session) return;
      if (!clock.started || clock.untilMs <= clock.serverMs) throw Error('Expired');
      this.deadline = now + clock.untilMs - clock.serverMs;
      this.wallDeadline = wall + clock.untilMs - clock.serverMs;
      this.timer = setInterval(()=>this.tick(), 200);
      this.tick();
    } catch {
      if (this.session === session) this.failed();
    }
  }

  tick(): void {
    if (this.session && (this.message().expiresAtMs ?? Infinity) <= Date.now()) {
      this.close();
      return;
    }
    if (!this.deadline) return;
    const left = Math.min(this.deadline-performance.now(), this.wallDeadline-Date.now());
    if (left<=0) this.close();
    else this.seconds.set(Math.ceil(left/1000));
  }

  move(delta:number): void {
    this.tick();
    const next = this.index()+delta;
    if (!this.session || !this.canNavigate() || next<0 || next>=this.count()) return;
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
    this.controller?.abort();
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
    this.seconds.set(null);
    if (session && this.viewer().nativeElement.open) this.viewer().nativeElement.close();
    this.releaseMedia();
    capture.release();
    this.busy.set(false);
    if (session && !this.sender) void this.host().message.gallery({...session,action:'close'}).catch(()=>{});
  }

  ngOnDestroy(): void { this.close(); }
}
