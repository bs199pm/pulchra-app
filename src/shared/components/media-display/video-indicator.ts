import {ChangeDetectionStrategy, Component} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucidePlay} from '@ng-icons/lucide';

@Component({
  selector: 'app-video-indicator',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {'class': 'media-video-indicator', 'aria-hidden': 'true'},
  imports: [NgIcon],
  providers: [provideIcons({lucidePlay})],
  template: `<ng-icon name="lucidePlay" size="2rem" />`,
  styles: [`
    :host {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      display: grid;
      place-items: center;
      width: 4rem;
      height: 4rem;
      border-radius: 50%;
      background: var(--media-play-hover-background);
      color: var(--media-play-foreground);
      pointer-events: none;
    }
    @media (forced-colors: active) { :host { background: Canvas; color: CanvasText; border: 1px solid CanvasText; } }
  `],
})
export class VideoIndicator {}
