import {defaultAvatarColor} from '@core/utils/profile-color';
import {reportError} from '@core/services/report-error';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked} from '@angular/core';
import type {BoardUser} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {DEFAULT_PROFILE_PICTURE_BACKGROUND_COLOR, UserService as AccountUserService} from '@core/services/user.service';
import {UserDisplayComponent as AccountUserDisplay, type UserDisplaySnapshot} from './user-display';

import {CommunityProfileService} from '@core/services/community-profile.service';
import {toUUIDv4} from '@core/utils/uuid.utils';

export interface UserDisplayPreview extends UserDisplaySnapshot {
  avatarUrl?: string;
  isBot?: boolean;
}

@Component({
  selector: 'user-display',
  imports: [AccountUserDisplay],
  templateUrl: './user-display.component.html',
  styles: `:host { display: block; min-width: 0; }
    :host(.inline-user-mention-avatar) {
      /* Use the box bottom as the baseline, independent of initials, icons or photos. */
      display: inline-block;
      overflow: hidden;
      width: 14px;
      height: 14px;
      margin-inline-end: .25rem;
      /* Center the 14px picture on the font's capital letters. */
      vertical-align: calc(.5cap - 7px);
    }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserDisplay {
  readonly previewChannel = input<string>();
  readonly miniProfile = input(false);
  private readonly boards = inject(MessageBoardService);
  private readonly roleIcons = inject(CommunityRoleIconsService);
  readonly showRoleIcon = input(true);
  readonly roleIcon = computed(() => {
    if (!this.showRoleIcon()) return null;
    const identity = (this.userID() ?? this.userSnapshot()?.userID)?.replace(/^(?:profile05_|profile_)/u, '');
    return identity ? this.roleIcons.forMember(identity) : null;
  });
  private readonly profiles = inject(AccountUserService);
  private readonly communityProfiles = inject(CommunityProfileService);

  constructor() {
    effect(onCleanup => {
      const id = this.userID() ?? this.userSnapshot()?.userID;
      if (id && !this.accountProfile()) {
        const identity = id.replace(/^(?:profile05_|profile_)/u, '');
        onCleanup(untracked(() => this.communityProfiles.retain(identity)));
      }
    });
  }
  readonly userID = input<string | null | undefined>(undefined);
  readonly userSnapshot = input<BoardUser | null | undefined>(undefined);
  readonly profilePreview = input<UserDisplayPreview | null | undefined>(undefined);
  readonly showProfilePicture = input(true);
  readonly showDisplayName = input(true);
  readonly animateDisplayName = input(false);
  readonly showUsername = input(true);
  readonly showActivityStatus = input(true);
  readonly showStoryRing = input(true);
  readonly profilePictureSize = input(36);
  readonly clickable = input(true);
  readonly displayNameSize = input('text-base');
  readonly usernameSize = input('text-sm');
  readonly contentGap = input(0.5);

  readonly user = computed(() => this.userSnapshot() ?? this.boards.userByID(this.userID() ?? ''));
  readonly isBot = computed(() => {
    if (this.profilePreview()?.isBot) return true;
    const identity = (this.userID() ?? this.userSnapshot()?.userID)?.replace(/^(?:profile05_|profile_)/u, '');
    return !!identity && this.communityProfiles.isBot(identity);
  });
  readonly awaitingOwnProfile = computed(() => {
    const id = this.userID() ?? this.userSnapshot()?.userID;
    return !!id && id === this.boards.currentUser()?.userID && !this.profiles.myUser();
  });
  readonly accountProfile = computed(() => {
    const profile = this.profiles.myUser();
    const id = this.userID() ?? this.userSnapshot()?.userID;
    const local = this.boards.currentUser();
    const identity = id?.replace(/^(?:profile05_|profile_)/u, '');
    const own = identity && (identity === local?.userID.replace(/^(?:profile05_|profile_)/u, '') || identity === profile?.userID);
    return own ? profile : null;
  });
  readonly profile = computed<UserDisplaySnapshot | null>(() => {
    const preview = this.profilePreview();
    if (preview) return preview;
    const own = this.accountProfile();
    if (own) return own;
    const user = this.user();
    const id = this.userID() ?? user?.userID;
    if (!id && !user) return null;
    const identity = id?.replace(/^(?:profile05_|profile_)/u, '');
    const userID = identity ? this.communityProfiles.accountID(identity) : undefined;
    const cached = userID ? this.profiles.getUserByID(userID) : undefined;
    if (cached) return cached;
    let imageMediaID;
    if (user?.profilePicture?.imageMediaID) {
      try { imageMediaID = toUUIDv4(user.profilePicture.imageMediaID); }
      catch (caughtError) {reportError(caughtError,'user-display.component.ts:89'); /* Unsupported legacy media IDs retain the initials fallback. */ }
    }
    return {
      presenceVisible: !!user,
      userID, username: user?.username, displayName: user?.displayName || user?.username || undefined,
      profilePicture: {
        backgroundColor: user?.profilePicture?.backgroundColor ?? (identity?.startsWith('pid_') ? defaultAvatarColor(identity) : DEFAULT_PROFILE_PICTURE_BACKGROUND_COLOR),
        ...(imageMediaID ? {imageMediaID} : {}),
      },
    };
  });
}
