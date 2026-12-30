import {VideoBuffering} from '../media-display/video-buffering';
import {DecimalPipe, NgTemplateOutlet} from '@angular/common';
import {Component, computed, effect, inject, DestroyRef, input, output, signal, WritableSignal} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmSliderImports} from '@spartan-ng/helm/slider';
import {HlmSwitchImports} from '@spartan-ng/helm/switch';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideGauge, lucideGem, lucidePause, lucidePlay, lucideRotateCcw, lucideScaling, lucideScissors, lucideTriangleAlert, lucideVolume2} from '@ng-icons/lucide';
import {MAX_MEDIA_FILE_SIZE_BYTES} from '@core/services/media.service';
import {AUDIO_BITRATE, encodePostVideo, estimateVideoEdit, VideoMeasurement, hasPostVideoAudio, videoSettings, VideoEdit, VideoTooLarge} from '@core/services/posts/post-video';

type TrimSide = 'start' | 'end';

@Component({
  selector: 'post-video-editor',
  imports: [VideoBuffering, NgTemplateOutlet, DecimalPipe, HlmButtonImports, HlmDialogImports, HlmSliderImports, HlmSwitchImports, HlmTooltipImports, NgIcon],
  providers: [provideIcons({lucideGauge, lucideGem, lucidePause, lucidePlay, lucideRotateCcw, lucideScaling, lucideScissors, lucideTriangleAlert, lucideVolume2})],
  template: `
    @if (inlineTrim()) {
      <ng-container [ngTemplateOutlet]="editor" />
    } @else {
      <hlm-dialog state="open" (stateChanged)="$event === 'closed' && cancelled.emit()">
        <hlm-dialog-content *hlmDialogPortal class="video-editor">
          <hlm-dialog-header class="min-w-0 pe-8">
            <h2 hlmDialogTitle class="truncate" [title]="file().name">Edit {{ file().name }}</h2>
          </hlm-dialog-header>
          <ng-container [ngTemplateOutlet]="editor" />
        </hlm-dialog-content>
      </hlm-dialog>
    }
    <ng-template #editor>
        <div class="preview">
          <app-video-buffering #buffer [video]="preview" [active]="inlineTrim()" />
          <button type="button" [hidden]="!!previewError()" [attr.aria-label]="playing() ? 'Pause video' : 'Play video'"
            [disabled]="!valid() || locked()" (click)="togglePlayback(preview)">
            <video #preview [src]="url" [muted]="removeAudio()" [defaultPlaybackRate]="speed()"
              [playbackRate]="speed()" [preservesPitch]="false" playsinline preload="auto"
              (loadedmetadata)="loaded(preview, strip)" (error)="previewError.set('This video cannot be previewed on this device.')"
              (play)="trackPlayback(preview)" (pause)="trackPlayback(preview)"
              (ended)="inlineTrim() && preview.ended && playSelection(preview, false)"></video>
            @if (inlineTrim() && valid()) {
              <span class="post-video-toggle" [style.visibility]="buffer.buffering() ? 'hidden' : null" aria-hidden="true">
                @switch (feedback()) {
                  @case ('play') {
                    <ng-icon name="lucidePlay" (animationend)="feedback.set(null)" />
                  }
                  @case ('pause') {
                    <ng-icon name="lucidePause" (animationend)="feedback.set(null)" />
                  }
                  @default {
                    @if (!playing()) { <ng-icon class="paused" name="lucidePlay" /> }
                  }
                }
              </span>
            }
          </button>
          @if (previewError()) { <p role="alert">{{ previewError() }}</p> }
        </div>
        <div class="trim" [hidden]="activeTool() !== 'Trim'">
          <div class="timeline">
            <canvas #strip class="filmstrip" width="960" height="112" aria-hidden="true"
              (click)="scrub($event, strip, preview)"></canvas>
            @if (duration()) {
              <span class="excluded" [style.width.%]="100 * start() / duration()"></span>
              <span class="excluded" style="right: 0" [style.width.%]="100 * (duration() - end()) / duration()"></span>
              <div class="selection" [style.left.%]="100 * start() / duration()"
                [style.right.%]="100 * (duration() - end()) / duration()">
                @for (side of sides; track side) {
                  <button type="button" role="slider" [class]="'trim-' + side" [disabled]="locked()"
                    [class.dragging]="dragging?.side === side"
                    [attr.aria-label]="'Trim ' + side" [attr.aria-valuetext]="time(this[side]())"
                    [attr.aria-valuenow]="this[side]()" [attr.aria-valuemin]="side === 'start' ? 0 : start() + minimum()"
                    [attr.aria-valuemax]="side === 'start' ? end() - minimum() : duration()"
                    (pointerdown)="beginDrag($event, side, preview)"
                    (pointermove)="drag($event, strip, preview)" (lostpointercapture)="dragging = null"
                    (keydown)="adjust($event, side, preview)"></button>
                }
              </div>
              <span class="playhead" [style.left.%]="100 * position() / duration()"></span>
            }
          </div>
        </div>
        @if (duration() && activeTool() !== 'Trim') {
          <div class="setting">
            @if (activeTool() === 'Resolution') {
              <span>{{ settings().width }} × {{ settings().height }}</span>
              <hlm-slider aria-label="Resolution" [min]="minEdge()" [max]="maxEdge()" [step]="2" [value]="[edge()]"
                [disabled]="locked() || minEdge() === maxEdge()" (valueChange)="setSlider(edge, $event)" />
            } @else if (activeTool() === 'Quality') {
              <span>{{ settings().bitrate / 1000000 | number:'1.2-2' }} Mbps</span>
              <hlm-slider aria-label="Quality" [min]="0" [max]="100" [step]="1" [value]="[quality()]"
                [disabled]="locked()" (valueChange)="setSlider(quality, $event)" />
            } @else if (activeTool() === 'Speed') {
              <span class="tabular-nums">{{ speed() }}&times; <span class="text-muted-foreground">&middot; {{ time(outputDuration()) }}</span></span>
              <hlm-slider aria-label="Playback speed" [min]="0.5" [max]="4" [step]="0.25" [value]="[speed()]"
                [disabled]="locked()" (valueChange)="setSlider(speed, $event)" />
            } @else if (hasAudio()) {
              <div class="flex items-center gap-2">
                <span class="me-auto">{{ audioBitrate() / 1000 }} kbps</span>
                <label for="remove-video-audio">Remove audio</label>
                <hlm-switch inputId="remove-video-audio" aria-label="Remove audio" [checked]="removeAudio()"
                  [disabled]="locked()" (checkedChange)="removeAudio.set($event); error.set('')" />
              </div>
              <hlm-slider aria-label="Audio bitrate in kbps" [min]="32" [max]="128" [step]="16" [value]="[audioKbps()]"
                [disabled]="removeAudio() || locked()" (valueChange)="setSlider(audioKbps, $event)" />
            } @else {
              <span class="text-muted-foreground">This video has no audio track.</span>
            }
            @if (activeTool() !== 'Audio' || hasAudio()) {
              <button hlmBtn type="button" variant="ghost" size="icon-xs" class="reset-tool"
                [attr.aria-label]="'Reset ' + activeTool()" [hlmTooltip]="'Reset ' + activeTool()"
                [disabled]="!edited()[activeTool()] || locked()" (click)="resetTool()">
                <ng-icon name="lucideRotateCcw" aria-hidden="true" />
              </button>
            }
          </div>
        }
        @if (error()) { <p role="alert">{{ error() }}</p> }
        @else if (tooLarge()) { <p role="alert">Over 100 MB. Shorten the clip or lower the resolution.</p> }
        @else if (atRisk()) { <p role="alert">Likely to exceed 100 MB. Adjust the edits to restart compression.</p> }
        @if (!inlineTrim()) {
          <div class="video-tools -my-2" role="group" aria-label="Video editing tools">
            @for (tool of tools; track tool.name) {
              <button hlmBtn type="button" variant="ghost" class="h-11 flex-col gap-0.5 px-1 text-xs"
                [attr.aria-label]="edited()[tool.name] ? tool.name + ', edited' : null"
                [attr.aria-pressed]="activeTool() === tool.name" [disabled]="!duration() || locked()"
                (click)="activeTool.set(tool.name)">
                <span class="relative flex" aria-hidden="true">
                  <ng-icon [name]="tool.icon" class="text-xl" />
                  @if (edited()[tool.name]) { <span class="edit-dot"></span> }
                </span>
                {{ tool.name }}
              </button>
            }
          </div>
          <hlm-dialog-footer class="flex-row flex-wrap items-center justify-end">
            @if (valid()) {
              <output class="estimate" [attr.aria-label]="prepared() ? 'File size' : tooLarge() ? 'Over limit' : 'Estimated size'"
                [attr.data-bytes]="prepared()?.size" [attr.data-status]="sizeStatus()">
                @if (tooLarge()) { &gt; 100 MB }
                @else { {{ estimate().value | number:estimate().digits }} {{ estimate().unit }} }
                @if (tooLarge() || bytes() > limit) {
                  <span role="img" tabindex="0" [aria-label]="limitWarning" [hlmTooltip]="limitWarning">
                    <ng-icon name="lucideTriangleAlert" aria-hidden="true" />
                  </span>
                }
              </output>
            }
            <button hlmBtn type="button" variant="outline" (click)="cancelled.emit()">Cancel</button>
            <button hlmBtn type="button" [disabled]="!valid() || applying() || tooLarge()" (click)="apply(preview)">
              {{ !applying() ? 'Apply edits' : 'Compressing · ' + progress() + '%' }}
            </button>
          </hlm-dialog-footer>
        }
    </ng-template>
  `,
  styleUrl: '../media-display/playback-feedback.css',
  styles: `
    :host { display: contents; }
    .video-editor {
      width: min(32rem, 94vw); max-width: 94vw;
      height: calc(100dvh - var(--desktop-titlebar-height, 0px) - 1.5rem); overflow-y: auto;
      grid-template-rows: auto minmax(6rem, 1fr);
    }
    p { overflow-wrap: anywhere; }
    .preview { position: relative; min-width: 0; min-height: 0; border-radius: var(--radius); }
    .post-video-toggle { position: absolute; inset: 0; display: grid; place-items: center; pointer-events: none; }
    .preview button { position: relative; width: 100%; height: 100%; cursor: pointer; border-radius: inherit; }
    .preview p { display: grid; place-items: center; height: 100%; padding: 1rem; text-align: center; color: var(--foreground); }
    video { display: block; width: auto; max-width: 100%; height: 100%; margin-inline: auto; object-fit: contain; border-radius: inherit; }
    .trim:not([hidden]), .setting {
      display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; height: 3.5rem; align-content: center; gap: .4rem;
    }
    .video-tools { display: grid; grid-template-columns: repeat(5, 1fr); width: 100%; justify-self: center; }
    .video-tools button { color: var(--muted-foreground); }
    .video-tools button[aria-pressed=true] { color: var(--foreground); }
    .edit-dot { position: absolute; top: 0; left: calc(100% + .15rem); width: .4rem; height: .4rem; border-radius: 50%; background: var(--primary); }
    .setting { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
    .reset-tool { grid-column: 2; grid-row: 1; }
    hlm-slider { grid-column: 1 / -1; padding-block: .5rem; }
    .trim { --grip: 1.6rem; min-width: 0; user-select: none; font-variant-numeric: tabular-nums; }
    .timeline { position: relative; margin-inline: var(--grip); background: var(--muted); }
    .filmstrip { display: block; width: 100%; height: 3.5rem; cursor: crosshair; }
    .selection { position: absolute; inset-block: 0; pointer-events: none; border-block: 3px solid var(--primary); }
    .excluded {
      position: absolute; inset-block: 0; pointer-events: none;
      background: color-mix(in srgb, var(--pm-color-c006c7e3ab) 65%, transparent);
    }
    .selection button {
      position: absolute; top: -3px; bottom: -3px; width: var(--grip); background: var(--primary);
      display: grid; place-items: center; pointer-events: auto; touch-action: none; cursor: ew-resize; z-index: 1;
    }
    .selection button::after { content: ''; width: 3px; height: 1.4rem; background: var(--primary-foreground); border-radius: 2px; }
    .selection button:focus-visible { outline: 2px solid var(--foreground); outline-offset: 2px; }
    .selection button:is(:hover, :focus-visible, .dragging)::before {
      content: attr(aria-valuetext); position: absolute; bottom: calc(100% + .5rem);
      transform: translateX(-50%); pointer-events: none;
      background: var(--foreground); color: var(--background); border-radius: var(--radius);
      padding: .25rem .625rem; font-size: .75rem; line-height: 1rem; white-space: nowrap;
    }
    .selection .trim-start::before { left: 100%; }
    .selection .trim-end::before { left: 0; }
    .trim-start { right: 100%; border-radius: var(--radius) 0 0 var(--radius); }
    .trim-end { left: 100%; border-radius: 0 var(--radius) var(--radius) 0; }
    .playhead {
      position: absolute; inset-block: -3px; width: 3px; transform: translateX(-50%); z-index: 2;
      background: var(--pm-color-018fa96a44); box-shadow: 0 0 0 1px var(--pm-color-c006c7e3ab);
      border-radius: 2px; pointer-events: none;
    }
    .estimate { display: inline-flex; align-items: center; gap: .35rem; margin-right: auto; font-variant-numeric: tabular-nums; }
    .estimate[data-status]::before { content: attr(data-status); color: var(--muted-foreground); font-weight: 400; }
    .estimate span { display: flex; color: var(--warning); cursor: help; font-size: 1rem; }
    [role=alert] { color: var(--destructive); }
  `,
})
export class PostVideoEditor {
  readonly file = input.required<File>();
  readonly inlineTrim = input(false);
  readonly maxSeconds = input<number>();
  readonly applied = output<File>();
  readonly cancelled = output<void>();
  readonly limit = MAX_MEDIA_FILE_SIZE_BYTES;
  readonly limitWarning = "You're over the 100 MB limit.";
  readonly tools = [
    {name: 'Trim', icon: 'lucideScissors'},
    {name: 'Resolution', icon: 'lucideScaling'},
    {name: 'Quality', icon: 'lucideGem'},
    {name: 'Audio', icon: 'lucideVolume2'},
    {name: 'Speed', icon: 'lucideGauge'},
  ] as const;
  readonly activeTool = signal<typeof this.tools[number]['name']>('Trim');
  readonly duration = signal(0);
  readonly start = signal(0);
  readonly end = signal(0);
  readonly position = signal(0);
  readonly playing = signal(false);
  readonly feedback = signal<'play' | 'pause' | null>(null);
  private frame = 0;
  readonly sides = ['start', 'end'] as const;
  readonly minimum = computed(() => Math.min(.1, this.duration()));
  dragging: {side: TrimSide; x: number; time: number; pointer: number} | null = null;
  readonly edge = signal(1920);
  readonly quality = signal(50);
  readonly speed = signal(1);
  readonly outputDuration = computed(() => (this.end() - this.start()) / this.speed());
  private readonly compression = computed(() => 100 - this.quality());
  readonly hasAudio = signal(true);
  readonly removeAudio = signal(false);
  readonly audioKbps = signal(AUDIO_BITRATE / 1000);
  readonly audioBitrate = computed(() => this.hasAudio() && !this.removeAudio() ? this.audioKbps() * 1000 : 0);
  readonly progress = signal(0);
  readonly applying = signal(false);
  readonly prepared = signal<File | null>(null);
  readonly tooLarge = signal(false);
  private readonly previous = signal<VideoMeasurement | null>(null);
  private readonly projected = signal<number | null>(null);
  readonly atRisk = computed(() => (this.projected() ?? 0) > this.limit && !this.prepared());
  readonly locked = computed(() => this.applying() && !this.atRisk());
  private job?: AbortController;
  readonly previewError = signal('');
  readonly error = signal('');
  private readonly dimensions = signal({width: 0, height: 0});
  private readonly controller = new AbortController();
  url = '';

  readonly valid = computed(() => this.start() >= 0 && this.start() < this.end() && this.end() <= this.duration());
  readonly maxEdge = computed(() => {
    const {width, height} = this.dimensions();
    return Math.min(1920, 2 * Math.floor(Math.max(width, height) / 2));
  });
  readonly minEdge = computed(() => this.maxEdge() > 320 ? 320 : Math.max(2, 2 * Math.floor(this.maxEdge() / 4)));
  readonly edited = computed(() => ({
    Trim: this.start() !== 0 || this.end() !== this.duration(),
    Resolution: !!this.duration() && this.edge() !== this.maxEdge(),
    Quality: this.quality() !== 50,
    Speed: this.speed() !== 1,
    Audio: this.hasAudio() && this.audioBitrate() !== AUDIO_BITRATE,
  }));
  readonly settings = computed(() => {
    const {width, height} = this.dimensions();
    return videoSettings(width, height, this.edge(), this.compression());
  });
  private readonly edit = computed<VideoEdit>(() => ({
    start: this.start(), end: this.end(), longEdge: this.edge(), compression: this.compression(),
    audioBitrate: this.audioBitrate(), speed: this.speed(),
  }));
  // WebCodecs can substantially overshoot its bitrate target. Only a finished file has a known size.
  private readonly initialEstimate = computed(() => {
    const previous = this.previous();
    return previous && estimateVideoEdit(this.edit(), this.settings().bitrate, previous);
  });
  readonly bytes = computed(() => this.prepared()?.size ?? this.projected() ?? this.initialEstimate()
    ?? this.outputDuration() * (this.settings().bitrate + this.audioBitrate()) / 8 * 1.02);
  readonly sizeStatus = computed(() => {
    if (this.prepared() || this.tooLarge()) return null;
    const label = this.projected() === null && this.initialEstimate() === null ? 'Target' : 'Est.';
    return this.progress() && !this.applying() ? this.progress() + '% · ' + label : label;
  });
  readonly estimate = computed(() => {
    const bytes = this.bytes();
    if (bytes >= 1024 ** 3) return {value: bytes / 1024 ** 3, digits: '1.2-2', unit: 'GB'};
    if (bytes >= 1024 ** 2) {
      const digits = bytes < 5 * 1024 ** 2 && this.initialEstimate() !== null ? '1.2-2' : '1.1-1';
      return {value: bytes / 1024 ** 2, digits, unit: 'MB'};
    }
    return {value: bytes / 1024, digits: '1.1-1', unit: 'KB'};
  });

  constructor() {
    effect(onCleanup => {
      if (this.inlineTrim()) return;
      const edit = this.edit();
      if (!this.valid() || this.previewError()) return;
      const timer = setTimeout(() => this.prepare(edit), 180);
      onCleanup(() => {
        clearTimeout(timer);
        this.job?.abort();
        this.job = undefined;
        this.prepared.set(null);
        this.projected.set(null);
        this.tooLarge.set(false);
        this.progress.set(0);
        this.applying.set(false);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      cancelAnimationFrame(this.frame);
      this.controller.abort();
      URL.revokeObjectURL(this.url);
    });
  }

  ngOnInit(): void {
    this.url = URL.createObjectURL(this.file());
    if (this.inlineTrim()) return;
    // If probing fails, keep the audio controls available and let the encoder validate the file.
    void hasPostVideoAudio(this.file()).then(present => this.hasAudio.set(present)).catch(() => {});
  }

  setSlider(setting: WritableSignal<number>, [value]: number[]): void {
    setting.set(value);
    this.error.set('');
  }

  resetTool(): void {
    switch (this.activeTool()) {
      case 'Resolution': this.edge.set(this.maxEdge()); break;
      case 'Quality': this.quality.set(50); break;
      case 'Speed': this.speed.set(1); break;
      case 'Audio':
        this.removeAudio.set(false);
        this.audioKbps.set(AUDIO_BITRATE / 1000);
        break;
    }
    this.error.set('');
  }

  time(seconds: number): string {
    const tenths = Math.round(seconds * 10);
    return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
  }

  loaded(video: HTMLVideoElement, strip: HTMLCanvasElement): void {
    if (!Number.isFinite(video.duration) || !video.duration || !video.videoWidth) {
      this.previewError.set('Could not read video duration or resolution.');
      return;
    }
    this.previewError.set('');
    this.dimensions.set({width: video.videoWidth, height: video.videoHeight});
    this.edge.set(this.maxEdge());
    this.duration.set(video.duration);
    this.end.set(Math.min(video.duration, this.maxSeconds() ?? Infinity));
    if (video.readyState >= 1) this.paintFrames(strip);
  }

  private paintFrames(strip: HTMLCanvasElement): void {
    // A separate decoder keeps thumbnail seeks independent of the preview.
    const context = strip.getContext('2d');
    if (!context) return;
    const source = document.createElement('video');
    source.muted = true;
    source.playsInline = true;
    const count = 10, width = strip.width / count, height = strip.height;
    let index = 0;
    const stop = () => {
      source.onloadedmetadata = source.onseeked = source.onerror = null;
      source.removeAttribute('src');
      source.load();
      this.controller.signal.removeEventListener('abort', stop);
    };
    const next = () => { source.currentTime = (index + .5) * this.duration() / count; };
    source.onloadedmetadata = next;
    source.onseeked = () => {
      const scale = Math.max(width / source.videoWidth, height / source.videoHeight);
      const w = width / scale, h = height / scale;
      context.drawImage(source, (source.videoWidth - w) / 2, (source.videoHeight - h) / 2,
        w, h, index * width, 0, width, height);
      if (++index === count) stop();
      else next();
    };
    source.onerror = stop;
    this.controller.signal.addEventListener('abort', stop, {once:true});
    source.src = this.url;
  }

  beginDrag(event: PointerEvent, side: TrimSide, video: HTMLVideoElement): void {
    if (event.button !== 0 || this.dragging || this.locked()) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.dragging = {side, x:event.clientX, time:this[side](), pointer:event.pointerId};
    this.seek(video, this[side]());
  }

  drag(event: PointerEvent, strip: HTMLCanvasElement, video: HTMLVideoElement): void {
    const drag = this.dragging;
    if (!drag || drag.pointer !== event.pointerId || this.locked()) return;
    this.setEdge(drag.side, drag.time + (event.clientX - drag.x) / strip.getBoundingClientRect().width * this.duration(), video);
  }

  adjust(event: KeyboardEvent, side: TrimSide, video: HTMLVideoElement): void {
    const step = event.shiftKey ? 1 : .1;
    const value = this[side]();
    const keys: Record<string, number> = {Home:0, End:this.duration(), ArrowLeft:value-step,
      ArrowDown:value-step, ArrowRight:value+step, ArrowUp:value+step};
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    this.setEdge(side, keys[event.key], video);
  }

  private setEdge(side: TrimSide, value: number, video: HTMLVideoElement): void {
    const low = side === 'start' ? 0 : this.start() + this.minimum();
    const high = side === 'start' ? this.end() - this.minimum() : this.duration();
    this[side].set(Math.max(low, Math.min(value, high)));
    const limit = this.maxSeconds();
    if (limit !== undefined && this.end() - this.start() > limit) {
      if (side === 'end') this.start.set(this.end() - limit);
      else this.end.set(this.start() + limit);
    }
    this.seek(video, this[side]());
  }

  scrub(event: MouseEvent, strip: HTMLCanvasElement, video: HTMLVideoElement): void {
    const rect = strip.getBoundingClientRect();
    this.seek(video, (event.clientX - rect.left) / rect.width * this.duration());
  }

  seek(video: HTMLVideoElement, time: number): void {
    this.error.set('');
    video.pause();
    video.currentTime = Math.max(this.start(), Math.min(time, this.end()));
    this.position.set(video.currentTime);
  }

  async togglePlayback(video: HTMLVideoElement): Promise<void> {
    if (!video.paused) {
      video.pause();
      if (this.inlineTrim()) this.feedback.set('pause');
      return;
    }
    await this.playSelection(video, true);
  }

  async playSelection(video: HTMLVideoElement, showFeedback: boolean): Promise<void> {
    // A seek to the end handle can settle slightly early. Restart if the
    // remaining media would finish within one 60 Hz preview frame.
    if (video.currentTime < this.start() || this.end() - video.currentTime <= video.playbackRate / 60) {
      video.currentTime = this.start();
    }
    try {
      await video.play();
      if (showFeedback && this.inlineTrim() && !video.paused) this.feedback.set('play');
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        this.error.set('Could not play this video.');
      }
    }
  }

  trackPlayback(video: HTMLVideoElement): void {
    cancelAnimationFrame(this.frame);
    this.playing.set(!video.paused);
    const update = () => {
      if (video.currentTime >= this.end()) {
        if (!this.inlineTrim()) {
          this.seek(video, this.end());
          return;
        }
        if (!video.paused) video.currentTime = this.start();
      }
      this.position.set(video.currentTime);
      if (!video.paused) this.frame = requestAnimationFrame(update);
    };
    update();
  }

  apply(video: HTMLVideoElement): void {
    if (!this.valid() || this.applying() || this.tooLarge()) return;
    video.pause();
    const file = this.prepared();
    if (file) {
      this.applied.emit(file);
      return;
    }
    this.applying.set(true);
    void this.prepare(this.edit());
  }

  private async prepare(edit: VideoEdit): Promise<void> {
    if (this.job || this.tooLarge() || this.prepared()) return;
    this.error.set('');
    this.job = new AbortController();
    const {signal} = this.job;
    const initial = this.initialEstimate();
    try {
      const file = await encodePostVideo(this.file(), this.limit, edit, (percent, estimate) => {
        if (signal.aborted) return;
        this.progress.set(percent);
        if (estimate === undefined) return;
        // A full measurement of these frames is more reliable than the first
        // few chunks. Give the current pass more weight as it progresses.
        const weight = percent / 100;
        this.projected.set(initial === null ? estimate : initial + weight * (estimate - initial));
      }, signal);
      if (signal.aborted || edit !== this.edit()) return;
      this.previous.set({edit, bitrate: this.settings().bitrate, bytes: file.size});
      this.prepared.set(file);
      if (this.applying()) this.applied.emit(file);
    } catch (error) {
      if (signal.aborted) return;
      this.job = undefined;
      this.applying.set(false);
      this.progress.set(0);
      this.projected.set(null);
      if (error instanceof VideoTooLarge) this.tooLarge.set(true);
      else this.error.set('Could not encode this video. Try a lower resolution or another file.');
    }
  }
}
