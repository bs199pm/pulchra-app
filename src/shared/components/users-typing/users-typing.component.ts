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
        <p>{{ label() }}</p>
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

  readonly label = computed(() => {
    const count = this.anonymousCount();
    if (count > 0) return count === 1 ? '1 anonymous user is typing…' : `${count} anonymous users are typing…`;
    if (this.users().length > 3 || this.directUsers().length > 3) return 'Several people are typing…';
    const names = this.visibleUsers().map(user => user.profile.displayName);
    if (names.length === 0) return '';
    if (names.length === 1) return `${names[0]} is ${this.visibleUsers()[0].profile.typingIndicator ?? 'typing'}\u2026`;
    return `${names.length} people are typing\u2026`;
  });
}
