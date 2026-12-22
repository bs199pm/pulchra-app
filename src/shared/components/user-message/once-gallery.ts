import {ChangeDetectionStrategy, Component, ElementRef, OnDestroy, input, signal, viewChild} from '@angular/core';
import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/browser';

interface GalleryMessage {
  messageID?: string;
  channelID: string;
  galleryIDs?: readonly string[];
  isOwnMessage?: boolean;
}

@Component({
  selector: 'once-gallery',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {'(window:pageshow)': 'tick()', '(document:visibilitychange)': 'tick()', '(window:pagehide)': 'close()'},
  template: `
    <button type="button" class="open" [disabled]="!!message().isOwnMessage || spent() || busy()"
      (click)="$event.stopPropagation(); open()">
      {{ message().isOwnMessage ? 'Sent for one view' : spent() ? 'Viewed' : busy() ? 'Opening…' : 'View once' }}
      · {{ message().galleryIDs?.length }} {{ message().galleryIDs?.length === 1 ? 'attachment' : 'attachments' }}
    </button>
    @if (notice()) { <small role="status">{{ notice() }}</small> }
    <dialog #viewer aria-label="View once" (cancel)="$event.preventDefault(); close()"
      (keydown.arrowleft)="move(-1)" (keydown.arrowright)="move(1)" (contextmenu)="$event.preventDefault()">
      <header>
        <strong>{{ index() + 1 }} / {{ message().galleryIDs?.length }}</strong>
        <span>{{ seconds() === null ? 'View once' : seconds() + 's remaining' }}</span>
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
          <button type="button" [disabled]="busy() || !index() || seconds() === null" (click)="move(-1)">Previous</button>
          <button type="button" [disabled]="busy() || index()+1 === message().galleryIDs?.length || seconds() === null" (click)="move(1)">Next</button>
        </footer>
      }
    </dialog>
  `,
  styles: [`
    :host { display:block; margin-block:.35rem; }
    button { border-radius:.6rem; padding:.45rem .8rem; background:var(--secondary); color:var(--foreground); font-weight:600; }
    .open { border:1px solid var(--border); }
    button:not(:disabled):hover { background:var(--accent); }
    button:disabled, small { color:var(--muted-foreground); }
    small { display:block; }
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
  readonly spent = signal(false);
  readonly notice = signal('');
  readonly media = signal<{url:string; video:boolean}|null>(null);
  private session?: {attempt:string; scopeId:string; operationId:string};
  private controller?: AbortController;
  private timer?: ReturnType<typeof setInterval>;
  private deadline = 0;
  private wallDeadline = 0;
  private starting = false;

  async open(): Promise<void> {
    const row = this.message();
    if (this.session || !row.messageID || !row.galleryIDs?.length || row.isOwnMessage || this.spent()) return;
    const session = {attempt:newRequestId(),scopeId:row.channelID,operationId:row.messageID};
    this.session = session;
    this.busy.set(true);
    this.notice.set('');
    this.index.set(0);
    try {
      await this.host().message.gallery({...session,action:'reserve'});
      if (session !== this.session) {
        await this.host().message.gallery({...session,action:'close'});
        return;
      }
      this.viewer().nativeElement.showModal();
      await this.load();
    } catch {
      if (this.session === session) {
        this.close();
        this.notice.set('Gallery unavailable. It may already have been opened.');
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
    if (!session || this.starting || this.deadline) return;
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
    if (!this.deadline) return;
    const left = Math.min(this.deadline-performance.now(), this.wallDeadline-Date.now());
    if (left<=0) this.close();
    else this.seconds.set(Math.ceil(left/1000));
  }

  move(delta:number): void {
    this.tick();
    const next = this.index()+delta;
    if (this.busy() || !this.deadline || next<0 || next>=(this.message().galleryIDs?.length ?? 0)) return;
    this.index.set(next);
    void this.load();
  }

  failed(): void {
    if (!this.session) return;
    this.close();
    this.notice.set(this.spent() ? 'Viewing ended.' : 'Unable to load. Try opening again.');
  }

  private releaseMedia(): void {
    this.controller?.abort();
    const item = this.media();
    this.media.set(null);
    if (item) URL.revokeObjectURL(item.url);
  }

  close(): void {
    const session = this.session;
    if (!session) return;
    this.session = undefined;
    if (this.starting) this.spent.set(true);
    this.starting = false;
    clearInterval(this.timer);
    this.deadline = 0;
    this.seconds.set(null);
    this.viewer().nativeElement.close();
    this.releaseMedia();
    this.busy.set(false);
    void this.host().message.gallery({...session,action:'close'}).catch(()=>{});
  }

  ngOnDestroy(): void { this.close(); }
}
