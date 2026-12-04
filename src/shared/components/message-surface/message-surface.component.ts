import {ChangeDetectionStrategy, Component, input} from '@angular/core';
@Component({
  selector: '[messageSurface]',
  templateUrl: './message-surface.component.html',
  styleUrl: './message-surface.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'class': 'message-container',
    '[class.same-user-above]': 'grouped()',
    '[class.jump-highlighted]': 'highlighted()',
  },
})
export class MessageSurface {
  readonly grouped = input(false);
  readonly highlighted = input(false);
}
