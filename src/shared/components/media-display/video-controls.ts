import {ChangeDetectionStrategy, Component, effect, input, signal} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucidePause, lucidePlay} from '@ng-icons/lucide';

@Component({
  selector: 'app-video-controls',
  imports: [NgIcon],
  providers: [provideIcons({lucidePause, lucidePlay})],
  templateUrl: './video-controls.html',
  styleUrl: './video-controls.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VideoControls {
  readonly video = input.required<HTMLVideoElement>();
  readonly active = input(true);
  readonly playback = signal({playing:false, time:0, duration:0, buffered:'none', error:false});

  constructor() {
    effect(onCleanup => {
      const video = this.video();
      const sync = () => this.sync(video);
      const events = ['loadedmetadata','durationchange','timeupdate','progress','loadeddata','seeked','play','pause','ended','emptied'];
      events.forEach(event => video.addEventListener(event, sync));
      sync();
      onCleanup(() => {
        events.forEach(event => video.removeEventListener(event, sync));
        video.pause();
      });
    });
    effect(() => { if (!this.active()) this.video().pause(); });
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
    if (!video.paused) { video.pause(); return; }
    try { await video.play(); }
    catch { this.sync(video); this.playback.update(state=>({...state,error:true})); }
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
