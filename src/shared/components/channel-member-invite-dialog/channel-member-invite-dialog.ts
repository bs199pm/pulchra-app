import { Component, computed, inject, signal } from '@angular/core';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';

import {
  ChannelService,
  type ChannelHistoryAccessRequest,
  type ChannelMember,
  type PendingChannelInvitation,
} from '@core/services/channel.service';
import type { UUIDv4 } from '@core/types/id.types';
import type { PublicUserProfile, UserID } from '@core/services/user.service';
import { OVERLAY_DATA, OVERLAY_REF, type OverlayRef } from '../../overlay';
import { MentionUserSearchComponent } from '../mention-user-search/mention-user-search';
import { UserDisplayComponent } from '../user-display/user-display';

export interface ChannelMemberInviteDialogData {
  channelID: UUIDv4;
  excludedUserIDs: readonly UserID[];
}

type HistorySelection = 'all' | '7' | '30' | '90' | 'from_now' | 'custom';

const HISTORY_SELECTIONS = new Set<HistorySelection>([
  'all',
  '7',
  '30',
  '90',
  'from_now',
  'custom',
]);

@Component({
  selector: 'channel-member-invite-dialog',
  templateUrl: './channel-member-invite-dialog.html',
  styleUrl: './channel-member-invite-dialog.css',
  imports: [
    MentionUserSearchComponent,
    UserDisplayComponent,
    NgIcon,
    HlmAlertImports,
    HlmButtonImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSelectImports,
    HlmSpinnerImports,
  ],
  providers: [provideIcons({ lucideX })],
})
export class ChannelMemberInviteDialogComponent {
  private readonly channelService = inject(ChannelService);
  private readonly overlayRef = inject(OVERLAY_REF) as OverlayRef<readonly (ChannelMember | PendingChannelInvitation)[]>;
  readonly data = inject(OVERLAY_DATA) as ChannelMemberInviteDialogData;

  readonly query = signal('');
  readonly selectedUsers = signal<readonly Partial<PublicUserProfile>[]>([]);
  readonly historySelection = signal<HistorySelection>('all');
  readonly customHistoryDays = signal('30');
  private readonly openedAt = Date.now();
  private readonly invitedUserIDs = signal<readonly UserID[]>([]);
  readonly invitePending = signal(false);
  readonly errorMessage = signal<string | undefined>(undefined);
  readonly selectedUserIDs = computed(() =>
    this.selectedUsers()
      .map(user => user.userID)
      .filter((userID): userID is UserID => userID !== undefined)
  );
  readonly excludedUserIDs = computed(() => [
    ...new Set([
      ...this.data.excludedUserIDs,
      ...this.invitedUserIDs(),
      ...this.selectedUserIDs(),
    ]),
  ]);
  readonly canInvite = computed(() =>
    this.selectedUserIDs().length > 0
    && this.historyAccessRequest() !== undefined
    && !this.invitePending()
  );
  readonly historyAccessRequest = computed<ChannelHistoryAccessRequest | undefined>(
    () => {
      const selection = this.historySelection();
      if (selection === 'all' || selection === 'from_now') {
        return { mode: selection };
      }
      const days = selection === 'custom'
        ? Number(this.customHistoryDays())
        : Number(selection);
      return Number.isSafeInteger(days) && days >= 1 && days <= 3650
        ? { mode: 'days', days }
        : undefined;
    }
  );
  readonly historyDescription = computed(() => {
    const access = this.historyAccessRequest();
    if (!access) {
      return 'Enter a whole number from 1 to 3650 days.';
    }
    if (access.mode === 'all') {
      return 'Selected people will be able to see the channelâ€™s complete history.';
    }
    if (access.mode === 'from_now') {
      return 'Selected people will only see messages posted after they are invited.';
    }
    const visibleFrom = new Date(
      this.openedAt - (access.days * 24 * 60 * 60 * 1000)
    );
    const formattedDate = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
    }).format(visibleFrom);
    return `Selected people will see messages posted since ${formattedDate}. `
      + 'This cutoff will not move.';
  });

  setHistorySelection(value: unknown): void {
    if (
      this.invitePending()
      || typeof value !== 'string'
      || !HISTORY_SELECTIONS.has(value as HistorySelection)
    ) {
      return;
    }
    this.historySelection.set(value as HistorySelection);
    this.errorMessage.set(undefined);
  }

  setCustomHistoryDays(value: string): void {
    if (!this.invitePending()) {
      this.customHistoryDays.set(value);
      this.errorMessage.set(undefined);
    }
  }

  setQuery(value: string): void {
    this.query.set(value);
    this.errorMessage.set(undefined);
  }

  selectUser(user: Partial<PublicUserProfile>): void {
    const userID = user.userID;
    if (
      this.invitePending()
      || !userID
      || this.selectedUserIDs().includes(userID)
    ) {
      return;
    }

    this.selectedUsers.update(users => [...users, user]);
    this.errorMessage.set(undefined);
  }

  removeSelectedUser(userID: UserID): void {
    if (this.invitePending()) {
      return;
    }

    this.selectedUsers.update(users =>
      users.filter(user => user.userID !== userID)
    );
    this.errorMessage.set(undefined);
  }

  cancel(): void {
    if (!this.invitePending()) {
      this.overlayRef.close();
    }
  }

  async invite(): Promise<void> {
    const selectedUsers = this.selectedUsers().filter(
      (user): user is Partial<PublicUserProfile> & { userID: UserID } =>
        user.userID !== undefined
    );
    if (selectedUsers.length === 0 || this.invitePending()) {
      return;
    }
    const historyAccess = this.historyAccessRequest();
    if (!historyAccess) {
      return;
    }

    this.invitePending.set(true);
    this.errorMessage.set(undefined);

    const results = await Promise.allSettled(
      selectedUsers.map(user =>
        this.channelService.addChannelMemberInApi(
          this.data.channelID,
          { userID: user.userID, historyAccess }
        )
      )
    );
    const invitedMembers: (ChannelMember | PendingChannelInvitation)[] = [];
    const failedUsers: typeof selectedUsers = [];
    let firstFailure: unknown;

    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        invitedMembers.push(result.value);
      } else {
        failedUsers.push(selectedUsers[index]);
        firstFailure ??= result.reason;
      }
    });

    if (failedUsers.length === 0) {
      this.overlayRef.close(invitedMembers);
    } else {
      this.selectedUsers.set(failedUsers);
      this.invitedUserIDs.update(userIDs => [
        ...new Set([
          ...userIDs,
          ...invitedMembers.map(member => member.userID),
        ]),
      ]);
      const failureDetail = firstFailure instanceof Error && firstFailure.message
        ? ` ${firstFailure.message}`
        : '';
      this.errorMessage.set(
        invitedMembers.length > 0
          ? `Invited ${invitedMembers.length} of ${selectedUsers.length} people. `
            + `${failedUsers.length} could not be invited.${failureDetail}`
          : `No one was invited.${failureDetail || ' Please try again.'}`
      );
    }

    this.invitePending.set(false);
  }
}
