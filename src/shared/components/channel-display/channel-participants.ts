import {HlmDialogService} from '@spartan-ng/helm/dialog';
import {computed, inject, signal, type Signal} from '@angular/core';
import {ChannelService, type Channel} from '@core/services/channel.service';
import {UserService, type User, type UserID} from '@core/services/user.service';
import {reportError} from '@core/services/report-error';
import type {UUIDv4} from '@core/types/id.types';
import {OverlayService} from '../../overlay';
import {ChannelMemberInviteDialogComponent, type ChannelMemberInviteDialogData} from '../channel-member-invite-dialog/channel-member-invite-dialog';
import {ChannelMemberConfirmDialogComponent, type ChannelMemberConfirmAction, type ChannelMemberConfirmDialogData} from '../channel-member-confirm-dialog/channel-member-confirm-dialog';
import type {DirectMessageAcceptanceAction} from './channel-messages-tab/channel-messages-tab';

/** Membership, audience loading, and participant actions for one channel view. */
export class ChannelParticipants {
  private readonly channelService = inject(ChannelService);
  private readonly userService = inject(UserService);
  private readonly overlays = inject(OverlayService);
  private readonly dialogs = inject(HlmDialogService);

  constructor(
    private readonly channel: Signal<Channel | undefined>,
    private readonly channelOwnerUserID: Signal<UserID | undefined>,
    private readonly currentUserCanManagePrivateChannel: Signal<boolean>,
  ) {}

  resetForChannel(): void {
    this.search.set('');
    this.managementError.set(undefined);
    this.pendingUserID.set(undefined);
    this.acceptanceAction.set(undefined);
    this.acceptanceError.set(undefined);
  }

  private toErrorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
  }

  private readonly loadedMemberIDs = signal<readonly UUIDv4[]>([]);

  private readonly loadingMemberIDs = signal<readonly UUIDv4[]>([]);

  private readonly memberLoadErrors = signal<Readonly<Record<string, string>>>({});

  private readonly audienceUserIDs = signal<
    Readonly<Record<string, readonly UserID[]>>
  >({});

  private readonly loadedAudienceIDs = signal<readonly UUIDv4[]>([]);

  private readonly loadingAudienceIDs = signal<readonly UUIDv4[]>([]);

  private readonly audienceLoadErrors = signal<Readonly<Record<string, string>>>({});

  readonly managementError = signal<string | undefined>(undefined);

  readonly pendingUserID = signal<User['userID'] | undefined>(undefined);

  readonly acceptanceAction =
    signal<DirectMessageAcceptanceAction | undefined>(undefined);

  readonly acceptanceError = signal<string | undefined>(undefined);

  readonly search = signal('');

  readonly users = computed(() => {
    const channel = this.channel();
    const users = this.userService.users();

    if (!channel) {
      return [];
    }

    if (channel.kind === 'board') {
      const audienceUserIDs = new Set(
        this.audienceUserIDs()[channel.channelID] ?? []
      );
      return this.sortUsers(
        users.filter(user => audienceUserIDs.has(user.userID))
      );
    }

    if (!channel.restricted) {
      return this.sortUsers(users);
    }

    const channelMemberUserIDs = new Set(
      this.channelService.channelMembers()
        .filter(channelMember => channelMember.channelID === channel.channelID)
        .map(channelMember => channelMember.userID)
    );

    return this.sortUsers(
      users.filter(user => channelMemberUserIDs.has(user.userID))
    );
  });

  readonly members = computed(() => {
    const channelID = this.channel()?.channelID;
    return channelID
      ? this.channelService.channelMembers().filter(
        member => member.channelID === channelID
      )
      : [];
  });

  peerUserID(): User['userID'] | undefined {
    const channel = this.channel();
    const currentUserID = this.userService.myUser()?.userID;
    if (
      channel?.kind !== 'dm'
      || channel.dmType !== 'direct'
      || !currentUserID
    ) {
      return undefined;
    }

    return this.channelService.channelMembers()
      .find(member =>
        member.channelID === channel.channelID
        && member.userID !== currentUserID
      )
      ?.userID;
  }

  readonly filteredUsers = computed(() => {
    const search = this.normalizedUserSearch();
    const users = this.users();

    if (!search) {
      return users;
    }

    return users.filter(user =>
      user.displayName.toLowerCase().includes(search)
      || user.username.toLowerCase().includes(search)
    );
  });

  readonly loading = computed(() => {
    const channel = this.channel();

    if (channel?.kind === 'board') {
      return this.loadingAudienceIDs().includes(channel.channelID);
    }

    return !!channel?.restricted
      && this.loadingMemberIDs().includes(channel.channelID);
  });

  readonly error = computed(() => {
    const channel = this.channel();

    if (channel?.kind === 'board') {
      return this.audienceLoadErrors()[channel.channelID];
    }

    return channel?.restricted
      ? this.memberLoadErrors()[channel.channelID]
      : undefined;
  });

  readonly hasSearch = computed(() => this.normalizedUserSearch().length > 0);

  loadMembers(channelID: UUIDv4): void {
    if (
      this.loadedMemberIDs().includes(channelID) ||
      this.loadingMemberIDs().includes(channelID)
    ) {
      return;
    }

    this.loadingMemberIDs.update(channelIDs => [...channelIDs, channelID]);
    this.clearChannelMemberLoadError(channelID);

    void this.channelService.loadChannelMembersFromApi(channelID)
      .then(async members => {
        await this.userService.loadUserSummaries(
          members.map(member => member.userID)
        ).catch((caughtError) => {reportError(caughtError,'channel-participants');return [];});
        this.loadedMemberIDs.update(channelIDs =>
          channelIDs.includes(channelID) ? channelIDs : [...channelIDs, channelID]
        );
      })
      .catch(error => {reportError(error,'channel-participants');
        this.setChannelMemberLoadError(
          channelID,
          this.toErrorMessage(error, 'Failed to load channel members.')
        );
      })
      .finally(() => {
        this.loadingMemberIDs.update(channelIDs =>
          channelIDs.filter(loadingChannelID => loadingChannelID !== channelID)
        );
      });
  }

  loadAudience(channelID: UUIDv4): void {
    if (
      this.loadedAudienceIDs().includes(channelID)
      || this.loadingAudienceIDs().includes(channelID)
    ) {
      return;
    }

    this.loadingAudienceIDs.update(channelIDs => [...channelIDs, channelID]);
    this.clearChannelAudienceLoadError(channelID);

    void this.channelService.loadChannelAudienceFromApi(channelID)
      .then(async userIDs => {
        this.audienceUserIDs.update(userIDsByChannelID => ({
          ...userIDsByChannelID,
          [channelID]: userIDs
        }));
        await this.userService.loadUserSummaries(userIDs).catch((caughtError) => {reportError(caughtError,'channel-participants');return [];});
        this.loadedAudienceIDs.update(channelIDs =>
          channelIDs.includes(channelID) ? channelIDs : [...channelIDs, channelID]
        );
      })
      .catch(error => {reportError(error,'channel-participants');
        this.setChannelAudienceLoadError(
          channelID,
          this.toErrorMessage(error, 'Failed to load channel access.')
        );
      })
      .finally(() => {
        this.loadingAudienceIDs.update(channelIDs =>
          channelIDs.filter(loadingChannelID => loadingChannelID !== channelID)
        );
      });
  }

  private clearChannelMemberLoadError(channelID: UUIDv4): void {
    this.memberLoadErrors.update(errorsByChannelID => {
      const { [channelID]: _removedError, ...remainingErrors } = errorsByChannelID;

      return remainingErrors;
    });
  }

  private setChannelMemberLoadError(channelID: UUIDv4, errorMessage: string): void {
    this.memberLoadErrors.update(errorsByChannelID => ({
      ...errorsByChannelID,
      [channelID]: errorMessage
    }));
  }

  private clearChannelAudienceLoadError(channelID: UUIDv4): void {
    this.audienceLoadErrors.update(errorsByChannelID => {
      const { [channelID]: _removedError, ...remainingErrors } = errorsByChannelID;
      return remainingErrors;
    });
  }

  private setChannelAudienceLoadError(channelID: UUIDv4, errorMessage: string): void {
    this.audienceLoadErrors.update(errorsByChannelID => ({
      ...errorsByChannelID,
      [channelID]: errorMessage
    }));
  }

  private sortUsers(users: readonly User[]): User[] {
    return [...users].sort((firstUser, secondUser) => {
      const displayNameComparison = firstUser.displayName.localeCompare(
        secondUser.displayName,
        undefined,
        { sensitivity: 'base' }
      );

      return displayNameComparison !== 0
        ? displayNameComparison
        : firstUser.username.localeCompare(secondUser.username, undefined, {
          sensitivity: 'base'
        });
    });
  }

  async acceptDirectMessage(): Promise<void> {
    const channel = this.channel();
    if (
      !channel
      || channel.kind !== 'dm'
      || channel.currentUserAccepted !== false
      || this.acceptanceAction()
    ) {
      return;
    }

    this.acceptanceAction.set('accept');
    this.acceptanceError.set(undefined);
    try {
      await this.channelService.acceptChannelMembershipInApi(channel.channelID);
    } catch (error) {reportError(error,'channel-participants');
      this.acceptanceError.set(
        this.toErrorMessage(error, 'Failed to accept the direct message.')
      );
    } finally {
      this.acceptanceAction.set(undefined);
    }
  }

  async ignoreDirectMessage(): Promise<UUIDv4 | undefined> {
    const channel = this.channel();
    if (
      !channel
      || channel.kind !== 'dm'
      || channel.currentUserAccepted !== false
      || this.acceptanceAction()
    ) {
      return;
    }

    this.acceptanceAction.set('ignore');
    this.acceptanceError.set(undefined);
    try {
      await this.channelService.ignoreChannelMembershipInApi(channel.channelID);
      return channel.channelID;
    } catch (error) {reportError(error,'channel-participants');
      this.acceptanceError.set(
        this.toErrorMessage(error, 'Failed to ignore the direct message.')
      );
      return undefined;
    } finally {
      this.acceptanceAction.set(undefined);
    }
  }

  invalidateAudience(channelID: UUIDv4): void {
    this.loadedAudienceIDs.update(channelIDs =>
      channelIDs.filter(loadedChannelID => loadedChannelID !== channelID)
    );
    this.audienceUserIDs.update(userIDsByChannelID => {
      const { [channelID]: _removedUserIDs, ...remainingUserIDs } = userIDsByChannelID;
      return remainingUserIDs;
    });
    this.clearChannelAudienceLoadError(channelID);
  }

  setSearch(value: string): void {
    this.search.set(value);
  }

  openInviteDialog(): void {
    const channel = this.channel();
    if (!channel || !this.currentUserCanManagePrivateChannel()) {
      return;
    }

    this.managementError.set(undefined);
    this.dialogs.open<unknown, ChannelMemberInviteDialogData>(ChannelMemberInviteDialogComponent, {
      contentClass: 'w-[min(44rem,calc(100vw-2rem))] max-w-none sm:max-w-none max-h-[90dvh] overflow-y-auto',
      autoFocus: '#channel-member-invite-search',
      closeOnOutsidePointerEvents: false,
      context: {
        channelID: channel.channelID,
        excludedUserIDs: this.channelService.channelMembers()
          .filter(member => member.channelID === channel.channelID)
          .map(member => member.userID),
      },
    });
  }

  openConfirmation(
    action: ChannelMemberConfirmAction,
    user: User
  ): void {
    const channel = this.channel();
    if (
      !channel
      || !this.currentUserCanManagePrivateChannel()
      || user.userID === this.channelOwnerUserID()
      || this.pendingUserID()
    ) {
      return;
    }

    this.managementError.set(undefined);
    const ref = this.overlays.openDialog<
      ChannelMemberConfirmDialogComponent,
      ChannelMemberConfirmDialogData,
      boolean
    >(ChannelMemberConfirmDialogComponent, {
      width: 'min(30rem, calc(100vw - 2rem))',
      ariaLabel: action === 'kick'
        ? 'Confirm kicking channel member'
        : 'Confirm channel ownership transfer',
      closeOnOutsideClick: false,
      data: { action, userID: user.userID, channelID:channel.channelID },
    });

    ref.afterClosed.subscribe(confirmed => {
      if (confirmed && action==='kick') {
        void this.kickMember(user.userID);
      }
    });
  }

  private async kickMember(
    userID: User['userID']
  ): Promise<void> {
    const channel = this.channel();
    if (
      !channel
      || !this.currentUserCanManagePrivateChannel()
      || userID === this.channelOwnerUserID()
      || this.pendingUserID()
    ) {
      return;
    }

    this.pendingUserID.set(userID);
    this.managementError.set(undefined);

    try {
      await this.channelService.removeChannelMemberFromApi(channel.channelID, userID);
    } catch (error) {reportError(error,'channel-participants');
      this.managementError.set(
        this.toErrorMessage(
          error,
          'Failed to kick the channel member.'
        )
      );
    } finally {
      this.pendingUserID.set(undefined);
    }
  }

  private normalizedUserSearch(): string {
    return this.search().trim().toLowerCase();
  }
}
