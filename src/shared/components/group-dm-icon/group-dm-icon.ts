import {
  Component,
  booleanAttribute,
  computed,
  inject,
  input,
  numberAttribute,
} from '@angular/core';

import { ChannelService } from '@core/services/channel.service';
import {
  DEFAULT_PROFILE_PICTURE_BACKGROUND_COLOR,
  type UserID,
  UserService,
} from '@core/services/user.service';
import type { UUIDv4 } from '@core/types/id.types';
import { GoogleIconComponent } from '../google-icon/google-icon';
import { MediaDisplayComponent } from '../media-display/media-display';

@Component({
  selector: 'group-dm-icon',
  templateUrl: './group-dm-icon.html',
  styleUrl: './group-dm-icon.css',
  host: {
    '[style.--group-dm-icon-size.px]': 'size()',
  },
  imports: [
    GoogleIconComponent,
    MediaDisplayComponent,
  ],
})
export class GroupDMIconComponent {
  private readonly channelService = inject(ChannelService);
  private readonly userService = inject(UserService);

  readonly channelID = input.required<UUIDv4>();
  readonly size = input(35, { transform: numberAttribute });
  readonly loadImmediately = input(false, { transform: booleanAttribute });
  readonly defaultProfilePictureBackgroundColor =
    DEFAULT_PROFILE_PICTURE_BACKGROUND_COLOR;

  readonly channel = computed(() =>
    this.channelService.getChannelByID(this.channelID())
  );

  readonly participants = computed(() => {
    const channel = this.channel();
    const viewer = this.userService.myUser()?.userID;
    if (!channel) return [];
    let ids: readonly UserID[];
    if (channel.dmType === 'direct') {
      const peer = this.channelService.directMessagePictureUserID(channel, viewer);
      ids = peer ? [peer] : [];
    } else {
      ids = channel.groupPictureUserIDs ?? this.channelService.channelMembers()
        .filter(member => member.channelID === this.channelID())
        .sort((leftMember, rightMember) =>
          (leftMember.creationTimestamp ?? 0) - (rightMember.creationTimestamp ?? 0)
          || leftMember.channelMemberID.localeCompare(rightMember.channelMemberID)
        )
        .map(member => member.userID);
      if (ids.length === 2 && viewer && ids.includes(viewer)) ids = ids.filter(id => id !== viewer);
      else if (ids.length === 1 && ids[0] === viewer) ids = [];
    }
    return ids.slice(0, 4).map(userID => {
      const user = this.userService.getUserByID(userID);
      return {userID, displayName: user?.displayName ?? 'Unknown user', profilePicture: user?.profilePicture};
    });
  });

  readonly usesFourCellLayout = computed(() =>
    this.participants().length >= 4
  );
}
