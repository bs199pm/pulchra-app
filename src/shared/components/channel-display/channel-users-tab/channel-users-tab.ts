import { Component, EventEmitter, Input, Output } from '@angular/core';

import type { User, UserID } from '@core/services/user.service';
import type { ChannelMember } from '@core/services/channel.service';
import { Skeleton } from '../../skeleton/skeleton';
import { UserDisplayComponent } from '../../user-display/user-display';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCrown, lucideEllipsisVertical, lucideSearch, lucideUserMinus, lucideUserPlus, lucideX } from '@ng-icons/lucide';

@Component({
  selector: 'channel-users-tab',
  templateUrl: './channel-users-tab.html',
  styleUrl: './channel-users-tab.css',
  imports: [
    UserDisplayComponent,
    NgIcon,
    HlmAlertImports,
    HlmBadgeImports,
    HlmButtonImports,
    HlmDropdownMenuImports,
    HlmEmptyImports,
    HlmInputGroupImports,
    HlmSpinnerImports,
    Skeleton,
  ],
  providers: [provideIcons({ lucideCrown, lucideEllipsisVertical, lucideSearch, lucideUserMinus, lucideUserPlus, lucideX })],
})
export class ChannelUsersTabComponent {
  readonly loadingPlaceholders = [0, 1, 2, 3, 4];

  @Input() channelSelected = false;
  @Input() privateChannel = false;
  @Input() directMessage = false;
  @Input() currentUserIsOwner = false;
  @Input() ownerUserID?: UserID;
  @Input() usersError?: string;
  @Input() managementError?: string;
  @Input() usersLoading = false;
  @Input() actionPendingUserID?: UserID;
  @Input() search = '';
  @Input() hasSearch = false;
  @Input() users: readonly User[] = [];
  @Input() members: readonly ChannelMember[] = [];

  @Output() readonly searchChange = new EventEmitter<string>();
  @Output() readonly inviteRequested = new EventEmitter<void>();
  @Output() readonly kickRequested = new EventEmitter<User>();
  @Output() readonly ownershipTransferRequested = new EventEmitter<User>();

  canManageMembers(): boolean {
    return this.privateChannel && this.currentUserIsOwner
      && (!this.directMessage || this.members.filter(member => member.accepted !== false).length >= 3);
  }

  canViewHistoryAccess(): boolean {
    return this.currentUserIsOwner && !this.directMessage;
  }

  historyAccessLabel(userID: UserID): string {
    const member = this.members.find(value => value.userID === userID);
    if (!member?.historyAccessMode) {
      return 'History unavailable';
    }
    if (member.historyAccessMode === 'all') {
      return 'All history';
    }
    if (member.historyAccessMode === 'from_now') {
      return 'From invite';
    }
    if (member.historyVisibleFrom !== undefined) {
      return `Since ${new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date(Number(member.historyVisibleFrom) * 1000))}`;
    }
    return member.historyLookbackDays
      ? `Previous ${member.historyLookbackDays} days`
      : 'Limited history';
  }
}
