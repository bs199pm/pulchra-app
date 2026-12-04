import {NgTemplateOutlet} from '@angular/common';
import {ChangeDetectionStrategy, Component, computed, input, TemplateRef, ViewEncapsulation} from '@angular/core';
import {GoogleIcon} from '../google-icon/google-icon.component';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideHatGlasses} from '@ng-icons/lucide';

const localTime = new Intl.DateTimeFormat(undefined, {timeStyle: 'short'});
const localDateTime = new Intl.DateTimeFormat(undefined, {dateStyle: 'short', timeStyle: 'short'});
const fullDateTime = new Intl.DateTimeFormat(undefined, {dateStyle: 'full', timeStyle: 'long'});

/** Shared board/inbox row. Identity templates are instantiated only for visible, identified authors. */
@Component({
  selector: '[messageRow]',
  imports: [NgTemplateOutlet, GoogleIcon, NgIcon],
  providers: [provideIcons({lucideHatGlasses})],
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
