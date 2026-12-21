import {ChangeDetectionStrategy, Component, computed, effect, ElementRef, input, signal, viewChild} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucidePause, lucidePlay} from '@ng-icons/lucide';

@Component({
  selector: 'app-video-controls',
  host: {'[class.post-mode]': 'postMode()'},
  imports: [NgIcon],
  providers: [provideIcons({lucidePause, lucidePlay})],
  templateUrl: './video-controls.html',
  styleUrl: './video-controls.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VideoControls {
  readonly video = input.required<HTMLVideoElement>();
  readonly active = input(true);
  readonly postMode = input(false);
  readonly buffering = signal(false);
  readonly feedback = signal<'play' | 'pause' | null>(null);
  readonly playback = signal({playing:false, time:0, duration:0, buffered:'none', error:false});
  private readonly seekBar = viewChild.required<ElementRef<HTMLInputElement>>('seekBar');
  private readonly animateProgress = computed(() => this.postMode() && this.active() && this.playback().playing);

  constructor() {
    effect(onCleanup => {
      const video = this.video();
      let delay: number | undefined;
      const clearBuffering = () => {
        window.clearTimeout(delay);
        delay = undefined;
        this.buffering.set(false);
      };
      const waiting = () => {
        if (delay !== undefined || video.paused) return;
        delay = window.setTimeout(() => {
          if (this.active() && !video.paused && !video.ended && !video.error) {
            this.buffering.set(true);
          }
        }, 300);
      };
      const stopEvents = ['playing', 'pause', 'ended', 'emptied', 'abort', 'error'];
      video.addEventListener('waiting', waiting);
      stopEvents.forEach(event => video.addEventListener(event, clearBuffering));
      const sync = () => this.sync(video);
      const events = ['loadedmetadata','durationchange','timeupdate','progress','loadeddata','seeked','play','pause','ended','emptied'];
      events.forEach(event => video.addEventListener(event, sync));
      sync();
      onCleanup(() => {
        clearBuffering();
        video.removeEventListener('waiting', waiting);
        stopEvents.forEach(event => video.removeEventListener(event, clearBuffering));
        events.forEach(event => video.removeEventListener(event, sync));
        video.pause();
      });
    });
    effect(() => {
      const video = this.video();
      if (!this.active()) {
        this.feedback.set(null);
        video.pause();
      }
      else if (this.postMode()) void this.startPost(video);
    });
    effect(onCleanup => {
      if (!this.animateProgress()) return;
      const video = this.video();
      const bar = this.seekBar().nativeElement;
      // Only paint the track between media events. Keep buffering and accessible
      // time labels on the normal event cadence.
      const paint = () => {
        const {currentTime, duration} = video;
        if (Number.isFinite(duration) && duration > 0) {
          bar.style.setProperty('--progress', `${currentTime / duration * 100}%`);
        }
        frame = requestAnimationFrame(paint);
      };
      let frame = requestAnimationFrame(paint);
      onCleanup(() => cancelAnimationFrame(frame));
    });
  }

  private async startPost(video: HTMLVideoElement): Promise<void> {
    try { await video.play(); }
    catch (error) {
      // Browsers may require muted autoplay until the first user gesture.
      if (!(error instanceof DOMException && error.name === 'NotAllowedError')
        || !this.active() || video.muted) return;
      video.muted = true;
      try { await video.play(); } catch { /* The surface still supports manual play. */ }
    }
  }

  private sync(video: HTMLVideoElement): void {
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const ranges: string[] = [];
    if (duration > 0) {
      for (let range=0; range<video.buffered.length; range++) {
        const start=Math.max(0,Math.min(100,video.buffered.start(range)/duration*100));
        const end=Math.max(start,Math.min(100,video.buffered.end(range)/duration*100));
        ranges.push(`linear-gradient(to right, transparent ${start}%, var(--video-buffer-color) ${start}%, var(--video-buffer-color) ${end}%, transparent ${end}%)`);
      }
    }
    this.playback.set({playing:!video.paused && !video.ended,
      time:Number.isFinite(video.currentTime)?video.currentTime:0,
      duration, buffered:ranges.join(', ') || 'none', error:false});
  }

  async toggle(): Promise<void> {
    const video=this.video();
    if (!video.paused) {
      video.pause();
      if (this.postMode()) this.feedback.set('pause');
      return;
    }
    try {
      await video.play();
      if (this.postMode() && this.active() && !video.paused) this.feedback.set('play');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      this.sync(video);
      this.playback.update(state=>({...state,error:true}));
    }
  }

  seek(event: Event): void {
    const video=this.video();
    if (!Number.isFinite(video.duration) || video.duration<=0) return;
    video.currentTime=Math.min(video.duration,Math.max(0,Number((event.target as HTMLInputElement).value)));
    this.sync(video);
  }

  videoTime(seconds: number): string {
    const total=Math.max(0,Math.floor(seconds));
    return `${Math.floor(total/60)}:${String(total%60).padStart(2,'0')}`;
  }
}
