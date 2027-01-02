import {nameFontStyles} from '@core/utils/name-fonts';
import {ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked} from '@angular/core';
import type {CommunityRealtimeProfile} from '@core/interfaces/prototype-api';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {UserService, type UserID} from '@core/services/user.service';
import {UserDisplayComponent} from '../user-display/user-display';

@Component({
  selector: 'users-typing',
  imports: [UserDisplayComponent],
  template: `
    @if (label()) {
      <div class="users-typing" role="status">
        <div class="typing-avatars" aria-hidden="true">
          @for (user of visibleUsers(); track user.identity_id) {
            <div class="typing-avatar" animate.enter="avatar-enter" animate.leave="avatar-leave">
              <pm-user-display [userSnapshot]="user.profile" [profilePictureSize]="32"
                [showDisplayName]="false" [showUsername]="false" [showActivityStatus]="false"
                [clickable]="false" [profilePictureLoadImmediately]="true" />
            </div>
          }
        </div>
        @if (single(); as person) {
          <p><span [style]="person.font">{{ person.name }}</span>{{ person.suffix }}</p>
        } @else {
          <p>{{ label() }}</p>
        }
      </div>
    }
  `,
  host: {'animate.enter': 'typing-enter', 'animate.leave': 'typing-leave'},
  styleUrl: './users-typing.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsersTyping {
  private readonly communityProfiles = inject(CommunityProfileService);
  private readonly profiles = inject(UserService);
  readonly users = input<readonly CommunityRealtimeProfile[]>([]);
  readonly userIDs = input<readonly UserID[]>([]);
  readonly anonymousCount = input(0);

  constructor() {
    effect(onCleanup => {
      const users = this.users();
      const releases = untracked(() => users.map(user => this.communityProfiles.retain(user.identity_id)));
      onCleanup(() => releases.forEach(release => release()));
    });
  }

  private readonly directUsers = computed(() => {
    if (this.anonymousCount() > 0) return [];
    return this.userIDs().flatMap(identity_id => {
      const profile = this.profiles.getUserByID(identity_id);
      return profile ? [{identity_id, profile}] : [];
    });
  });

  readonly visibleUsers = computed(() => {
    if (this.anonymousCount() > 0) return [];
    if (this.userIDs().length) return this.directUsers().slice(0, 3);
    return this.users().slice(0, 3).map(user => {
      const accountID = this.communityProfiles.accountID(user.identity_id);
      return {
        identity_id: user.identity_id,
        profile: (accountID ? this.profiles.getUserByID(accountID) : undefined)
          ?? {username: user.username, displayName: user.username, typingIndicator: 'typing'},
      };
    });
  });

  readonly single = computed(() => {
    const users = this.visibleUsers();
    if (users.length !== 1 || this.anonymousCount()) return null;
    const {profile} = users[0];
    return {
      name: profile.displayName,
      font: nameFontStyles('displayNameStyle' in profile ? profile.displayNameStyle?.font : undefined),
      suffix: ` is ${profile.typingIndicator ?? 'typing'}\u2026`,
    };
  });

  readonly label = computed(() => {
    const count = this.anonymousCount();
    if (count > 0) return count === 1 ? '1 anonymous user is typing…' : `${count} anonymous users are typing…`;
    if (this.users().length > 3 || this.directUsers().length > 3) return 'Several people are typing…';
    const person = this.single();
    if (person) return person.name + person.suffix;
    const total = this.visibleUsers().length;
    return total ? `${total} people are typing\u2026` : '';
  });
}
