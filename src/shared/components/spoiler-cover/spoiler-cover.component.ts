import {ChangeDetectionStrategy, Component, input, output} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideEyeOff} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';

@Component({
  selector: 'spoiler-cover',
  imports: [HlmButtonImports, HlmSpinnerImports, NgIcon],
  providers: [provideIcons({lucideEyeOff})],
  template: `
    <button hlmBtn variant="ghost" type="button" class="media-spoiler"
      [attr.aria-label]="'Reveal ' + (label() === 'Spoiler' ? 'spoiler attachment' : label())" [disabled]="busy()"
      [attr.aria-busy]="busy()" (click)="reveal.emit()">
      <span class="spoiler-emblem" aria-hidden="true">
        @if (busy()) { <hlm-spinner /> }
        @else { <ng-icon name="lucideEyeOff" /> }
      </span>
      <strong>{{ label() }}</strong>
      <span class="spoiler-hint">{{ busy() ? 'Revealing…' : 'Click to reveal' }}</span>
    </button>
  `,
  styleUrl: './spoiler-cover.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SpoilerCoverComponent {
  readonly label = input('Spoiler');
  readonly busy = input(false);
  readonly reveal = output<void>();
}
