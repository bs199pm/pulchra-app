import {ChangeDetectionStrategy, Component, input, output, signal} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucidePhone, lucidePhoneOff, lucidePin} from '@ng-icons/lucide';
import {UserDisplay, type UserDisplayPreview} from '../user-display/user-display.component';
import type {VoiceEvent} from './channel-voice-history';

@Component({
  selector: '[voiceHistoryEvent]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, UserDisplay],
  host: {
    '(pointerenter)': "nameHovered.set($event.pointerType !== 'touch')",
    '(pointerleave)': 'nameHovered.set(false)',
    '(pointercancel)': 'nameHovered.set(false)',
  },
  providers: [provideIcons({lucidePhone, lucidePhoneOff, lucidePin})],
  template: `
    <ng-icon [name]="event().icon" [class]="event().target ? '' : event().starter ? 'text-success' : 'text-destructive'"
      size="17px" aria-hidden="true" />
    <div class="event-body">
      @if (event().starter; as starter) {
        <user-display [userID]="starter" [profilePreview]="actorProfile()" [profilePictureSize]="20" [showUsername]="false"
          [animateDisplayName]="nameHovered()" [showActivityStatus]="false" [showRoleIcon]="false" [clickable]="false" />
      }
      @if (event().target; as target) {
        <span>pinned a <button type="button" (click)="messageSelected.emit(target)">message</button>.</span>
      } @else {
        <span>{{ event().text }}</span>
      }
    </div>
  `,
  styles: `
    :host { display: grid; grid-template-columns: 40px minmax(0, 1fr); align-items: center;
      gap: .75rem; padding: .3rem 1rem; color: var(--muted-foreground); }
    ng-icon { justify-self: center; }
    .event-body { display: flex; align-items: center; flex-wrap: wrap; gap: .25rem; }
    button { color: var(--foreground); text-decoration: underline; cursor: pointer; }
    user-display { min-width: 0; max-width: 100%; }
  `,
})
export class VoiceHistoryEvent {
  readonly actorProfile = input<UserDisplayPreview>();
  readonly messageSelected = output<string>();
  readonly nameHovered = signal(false);
  readonly event = input.required<VoiceEvent>({alias: 'voiceHistoryEvent'});
}
