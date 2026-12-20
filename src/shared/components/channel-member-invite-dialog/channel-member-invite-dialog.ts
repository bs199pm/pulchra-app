import {newRequestId} from '@pulchra/standard-library/browser';
import { Component, computed, inject, resource, signal } from '@angular/core';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideSearch, lucideX } from '@ng-icons/lucide';

import {
  ChannelService,
  type ChannelHistoryAccessRequest,
  type ChannelMember,
  type PendingChannelInvitation,
} from '@core/services/channel.service';
import type { UUIDv4 } from '@core/types/id.types';
import { UserService, type PublicUserProfile, type UserID } from '@core/services/user.service';
import { BrnDialogRef, injectBrnDialogContext } from '@spartan-ng/brain/dialog';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { UserDisplayComponent } from '../user-display/user-display';

export interface ChannelMemberInviteDialogData {
  channelID: UUIDv4;
  excludedUserIDs: readonly UserID[];
}

const HISTORY_OPTIONS = [
  { value: 'all', label: 'All history' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'from_now', label: 'From now on' },
  { value: 'custom', label: 'Last X days' },
] as const;
type HistorySelection = typeof HISTORY_OPTIONS[number]['value'];

@Component({
  selector: 'channel-member-invite-dialog',
  templateUrl: './channel-member-invite-dialog.html',
  host: { class: 'grid min-w-0 gap-4' },
  imports: [
    HlmDialogImports,
    UserDisplayComponent,
    NgIcon,
    HlmAlertImports,
    HlmButtonImports,
    HlmFieldImports,
    HlmInputGroupImports,
    HlmSelectImports,
    HlmSpinnerImports,
  ],
  providers: [provideIcons({ lucideSearch, lucideX })],
})
export class ChannelMemberInviteDialogComponent {
  private readonly users = inject(UserService);
  private readonly channelService = inject(ChannelService);
  private readonly dialog = inject<BrnDialogRef<readonly (ChannelMember | PendingChannelInvitation)[]>>(BrnDialogRef);
  readonly data = injectBrnDialogContext<ChannelMemberInviteDialogData>();
  readonly historyOptions = HISTORY_OPTIONS;
  readonly historyLabel = (value: unknown) => this.historyOptions.find(option => option.value === value)?.label ?? '';

  readonly query = signal('');
  readonly selectedUsers = signal<readonly Partial<PublicUserProfile>[]>([]);
  readonly historySelection = signal<HistorySelection>('all');
  readonly customHistoryDays = signal('30');
  private readonly invitedUserIDs = signal<readonly UserID[]>([]);
  readonly invitePending = signal(false);
  readonly errorMessage = signal<string | undefined>(undefined);
  readonly selectedUserIDs = computed(() =>
    this.selectedUsers()
      .map(user => user.userID)
      .filter((userID): userID is UserID => userID !== undefined)
  );
  private readonly viewerID = computed(() => this.users.myUser()?.userID);
  private readonly excludedUserIDs = computed(() => new Set([
    this.viewerID(),
    ...this.data.excludedUserIDs,
    ...this.invitedUserIDs(),
  ]));
  readonly searchTerm = computed(() => this.query().trim().toLowerCase());
  readonly directory = resource({
    params: () => {
      const term = this.searchTerm();
      // The directory supports browsing or a minimum of three characters.
      if (term && Array.from(term).length < 3) return undefined;
      return { term, excluded: this.excludedUserIDs() };
    },
    loader: async ({ params: { term, excluded }, abortSignal }) => {
      if (term) await new Promise(resolve => setTimeout(resolve, 200));
      const matches = new Map<UserID, Partial<PublicUserProfile>>();
      let cursor: string | undefined;
      do {
        abortSignal.throwIfAborted();
        const page = await this.users.searchUserProfiles(term, { limit: 2, cursor });
        for (const user of page.items) {
          if (user.userID && !excluded.has(user.userID)) matches.set(user.userID, user);
          if (matches.size === 9) break;
        }
        if (!page.cursor || page.cursor === cursor) break;
        cursor = page.cursor;
      } while (matches.size < 9);
      return [...matches.values()];
    },
  });
  readonly suggestions = computed(() => {
    if (this.directory.hasValue()) return this.directory.value();
    const term = this.searchTerm();
    return (term ? this.users.searchCachedUsers(term) : this.users.users())
      .filter(user => !this.excludedUserIDs().has(user.userID))
      .slice(0, 9);
  });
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

  setHistorySelection(value: unknown): void {
    const option = this.historyOptions.find(item => item.value === value);
    if (this.invitePending() || !option) return;
    this.historySelection.set(option.value);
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

  toggleUser(user: Partial<PublicUserProfile>): void {
    const userID = user.userID;
    if (this.invitePending() || !userID) return;
    if (this.selectedUserIDs().includes(userID)) {
      this.removeSelectedUser(userID);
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
      this.dialog.close();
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

    const batchId = newRequestId();
    const results = await Promise.allSettled(
      selectedUsers.map(user =>
        this.channelService.addChannelMemberInApi(
          this.data.channelID,
          { userID: user.userID, historyAccess, batchId }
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
      this.dialog.close(invitedMembers);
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
