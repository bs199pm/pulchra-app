import {AsyncPipe, NgTemplateOutlet} from '@angular/common';
import {distinctUntilChanged, interval, map, startWith, timer} from 'rxjs';
import {ChangeDetectionStrategy, Component, computed, input, TemplateRef, ViewEncapsulation} from '@angular/core';
import {GoogleIcon} from '../google-icon/google-icon.component';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {lucideHatGlasses, lucideTimer} from '@ng-icons/lucide';

const localTime = new Intl.DateTimeFormat(undefined, {timeStyle: 'short'});
const localDateTime = new Intl.DateTimeFormat(undefined, {dateStyle: 'short', timeStyle: 'short'});
const fullDateTime = new Intl.DateTimeFormat(undefined, {dateStyle: 'full', timeStyle: 'long'});

/** Shared board/inbox row. Identity templates are instantiated only for visible, identified authors. */
@Component({
  selector: '[messageRow]',
  imports: [AsyncPipe, NgTemplateOutlet, GoogleIcon, NgIcon, HlmTooltipImports],
  providers: [provideIcons({lucideHatGlasses, lucideTimer})],
  templateUrl: './message-row.component.html',
  styleUrl: './message-row.component.scss',
  host: {class: 'message-main-row message-row'},
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageRow {
  readonly grouped = input(false);
  readonly authorKind = input<'user' | 'anonymous' | 'blocked'>('user');
  readonly own = input(false);
  readonly avatar = input.required<TemplateRef<unknown>>();
  readonly author = input.required<TemplateRef<unknown>>();
  readonly expiresAtMs = input<number>();
  readonly expiryHint = computed(() => {
    const deadline = this.expiresAtMs();
    if (!deadline || !Number.isFinite(new Date(deadline).getTime())) return null;
    const posted = this.timestamp();
    return {
      label: `${posted ? posted.label + '. ' : ''}Disappears ${localDateTime.format(deadline)}`,
      // Align updates with the deadline's minute boundary, even when scrolling back into history.
      compact: timer(Math.max(0, deadline - Date.now()) % 60000, 60000).pipe(
        startWith(0),
        map(() => {
          const minutes = Math.ceil((deadline - Date.now()) / 60000);
          if (minutes >= 60) return `${Math.round(minutes / 60)}h`;
          return minutes > 1 ? `${minutes}m` : '<1m';
        }),
        distinctUntilChanged(),
      ),
      countdown: interval(1000).pipe(startWith(0), map(() => {
        const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
          .map(part => String(part).padStart(2, '0')).join(':');
        return posted ? `${posted.time} \u00b7 ${clock}` : clock;
      })),
    };
  });
  readonly timestampMs = input<number>();
  readonly timestamp = computed(() => {
    const value = this.timestampMs();
    if (value === undefined || !Number.isSafeInteger(value) || value < 0) return null;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return null;
    const time = localTime.format(date);
    return {
      iso: date.toISOString(), time,
      label: date.toDateString() === new Date().toDateString() ? time : localDateTime.format(date),
      full: fullDateTime.format(date),
    };
  });
}
