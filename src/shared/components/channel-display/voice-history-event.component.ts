import {ChangeDetectionStrategy, Component, inject, input, output, signal} from '@angular/core';
import {UserService} from '@core/services/user.service';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideLogOut, lucidePhone, lucidePhoneOff, lucidePin, lucideUserPlus, lucideUserX} from '@ng-icons/lucide';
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
  providers: [provideIcons({lucideLogOut, lucidePhone, lucidePhoneOff, lucidePin, lucideUserPlus, lucideUserX})],
  template: `
    <ng-icon [name]="event().icon" [class]="event().target || event().icon === 'lucideLogOut' ? '' : event().starter && event().icon !== 'lucideUserX' ? 'text-success' : 'text-destructive'"
      size="17px" aria-hidden="true" />
    <div class="event-body">
      @if (event().starter; as starter) {
        <user-display [userID]="starter" [profilePreview]="actorProfile()" [profilePictureSize]="20" [showUsername]="false"
          [animateDisplayName]="nameHovered()" [showActivityStatus]="false" [showRoleIcon]="false" [clickable]="false" />
      }
      @if (event().members; as members) {
        <span>{{ event().text }}</span>
        @for (id of members; track id) {
          @if ($last && !$first) { <span>and</span> }
          <user-display [userID]="id" [profilePreview]="users.getUserByID(id)" [showProfilePicture]="false" [showUsername]="false"
            [animateDisplayName]="nameHovered()" [showActivityStatus]="false" [showRoleIcon]="false" [clickable]="false" />
          @if (!$last && members.length > 2) { <span class="-ms-1">,</span> }
        }
        <span>{{ event().icon === 'lucideUserPlus' ? additionText(event().historyDays) : 'from the chat.' }}</span>
      } @else if (event().target; as target) {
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
  additionText(days?: number|null): string {
    if (days == null) return 'to the chat and shared all chat history.';
    if (days === 0) return 'to the chat without sharing prior chat history.';
    return `to the chat and shared ${days} ${days === 1 ? 'day' : 'days'} of chat history.`;
  }

  readonly users = inject(UserService);
  readonly actorProfile = input<UserDisplayPreview>();
  readonly messageSelected = output<string>();
  readonly nameHovered = signal(false);
  readonly event = input.required<VoiceEvent>({alias: 'voiceHistoryEvent'});
}
