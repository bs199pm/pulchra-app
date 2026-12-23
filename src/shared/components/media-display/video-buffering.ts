import {ChangeDetectionStrategy, Component, effect, input, signal} from '@angular/core';

@Component({
  selector: 'app-video-buffering',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (buffering() && active()) {
      <span class="video-buffering" role="status" aria-label="Buffering video"></span>
    }
  `,
  styles: `
    :host { display: contents; pointer-events: none; }
    .video-buffering {
      position: absolute;
      z-index: 1;
      inset: 0;
      margin: auto;
      width: 2.75rem;
      height: 2.75rem;
      display: grid;
      place-items: center;
      border-radius: 50%;
      background: var(--media-play-hover-background);
    }
    .video-buffering::before {
      content: '';
      width: 1.375rem;
      height: 1.375rem;
      border: 2px solid color-mix(in srgb, var(--media-play-foreground) 30%, transparent);
      border-top-color: var(--media-play-foreground);
      border-radius: 50%;
      animation: video-buffer-spin 850ms linear infinite;
    }
    @keyframes video-buffer-spin { to { transform: rotate(1turn); } }
    @media (prefers-reduced-motion: reduce) {
      .video-buffering::before { animation: none; }
    }
  `,
})
export class VideoBuffering {
  readonly video = input.required<HTMLVideoElement>();
  readonly active = input(true);
  readonly buffering = signal(false);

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
      onCleanup(() => {
        clearBuffering();
        video.removeEventListener('waiting', waiting);
        stopEvents.forEach(event => video.removeEventListener(event, clearBuffering));
      });
    });
  }
}
