import {reportError} from '@core/services/report-error';
import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  SimpleChanges,
  Output,
  inject,
  signal
} from '@angular/core';
import { HlmButtonImports } from '@spartan-ng/helm/button';

import {
  UserService,
  type UserID,
  type PublicUserProfile
} from '@core/services/user.service';
import { UserDisplayComponent } from '../user-display/user-display';
import { Skeleton } from '../skeleton/skeleton';

const USER_SEARCH_DEBOUNCE_MS = 250;

@Component({
  selector: 'mention-user-search',
  templateUrl: './mention-user-search.html',
  styleUrl: './mention-user-search.css',
  imports: [
    HlmButtonImports,
    UserDisplayComponent,
    Skeleton
  ]
})
export class MentionUserSearchComponent implements OnChanges, OnDestroy {
  readonly loadingPlaceholders = [0, 1];

  private readonly userService = inject(UserService);
  private nextCursor: string | undefined;
  private hasMoreUsers = false;
  private searchVersion = 0;
  private loadingVersion: number | undefined;
  private searchDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  @Input() candidates?: readonly Partial<PublicUserProfile>[];
  @Input() excludedUserIDs: readonly UserID[] = [];
  @Input() autoResolveExactMatch = false;

  readonly foundUsers = signal<Partial<PublicUserProfile>[]>([]);
  readonly loadingUsers = signal(false);

  @Input({required: true}) query = '';

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['query'] || changes['candidates']) this.startNewSearch();
  }

  @Output() readonly userSelected = new EventEmitter<Partial<PublicUserProfile>>();

  displayedUsers(): Partial<PublicUserProfile>[] {
    const excludedUserIDs = new Set(this.excludedUserIDs);
    return this.foundUsers().filter(user =>
      user.userID === undefined || !excludedUserIDs.has(user.userID)
    );
  }

  ngOnDestroy(): void {
    this.searchVersion += 1;
    this.loadingVersion = undefined;
    this.clearSearchDebounce();
  }

  async searchUsers(): Promise<void> {
    const searchVersion = this.searchVersion;

    if (
      this.searchDebounceTimer !== undefined
      || this.loadingVersion === searchVersion
      || !this.hasMoreUsers
    ) {
      return;
    }

    this.loadingVersion = searchVersion;
    this.loadingUsers.set(true);

    try {
      const page = await this.userService.searchUserProfiles(this.query, {
        limit: 2,
        cursor: this.nextCursor
      });

      if (searchVersion !== this.searchVersion) {
        return;
      }

      this.foundUsers.update(users => this.mergeUsers(users, page.items));
      this.nextCursor = page.cursor ?? undefined;
      this.hasMoreUsers = page.cursor !== null;
      this.autoResolveUniqueExactMatch(!this.hasMoreUsers);
    } catch (error) {reportError(error,'mention-user-search.ts:101');
      if (searchVersion === this.searchVersion) {
        console.error('Failed to search users.', error);
      }
    } finally {
      if (this.loadingVersion === searchVersion) {
        this.loadingVersion = undefined;
        this.loadingUsers.set(false);
      }
    }
  }

  onUserListScroll(event: Event): void {
    const userList = event.currentTarget as HTMLElement;
    const reachedBottom =
      userList.scrollHeight - userList.scrollTop <= userList.clientHeight + 1;

    if (reachedBottom) {
      void this.searchUsers();
    }
  }

  selectUser(user: Partial<PublicUserProfile>): void {
    this.userSelected.emit(user);
  }

  private startNewSearch(): void {
    this.clearSearchDebounce();
    this.searchVersion += 1;
    this.loadingVersion = undefined;
    this.loadingUsers.set(false);
    if (this.candidates) {
      const search = this.query.trim().toLowerCase();
      this.hasMoreUsers = false;
      this.foundUsers.set(this.candidates.filter(user => [user.username, user.displayName]
        .some(name => name?.toLowerCase().includes(search))));
      return;
    }
    this.foundUsers.set(this.userService.searchCachedUsers(this.query));
    this.nextCursor = undefined;
    this.hasMoreUsers = this.query.trim().length > 0;

    if (this.hasMoreUsers) {
      this.loadingUsers.set(true);
      this.searchDebounceTimer = setTimeout(() => {
        this.searchDebounceTimer = undefined;
        void this.searchUsers();
      }, USER_SEARCH_DEBOUNCE_MS);
    }
  }

  private clearSearchDebounce(): void {
    if (this.searchDebounceTimer === undefined) {
      return;
    }

    clearTimeout(this.searchDebounceTimer);
    this.searchDebounceTimer = undefined;
  }

  private mergeUsers(
    existingUsers: Partial<PublicUserProfile>[],
    incomingUsers: Partial<PublicUserProfile>[]
  ): Partial<PublicUserProfile>[] {
    const existingUserIDs = new Set(
      existingUsers
        .map(user => user.userID)
        .filter(userID => userID !== undefined)
    );

    return [
      ...existingUsers,
      ...incomingUsers.filter(user =>
        user.userID === undefined || !existingUserIDs.has(user.userID)
      )
    ];
  }

  private autoResolveUniqueExactMatch(resultsComplete: boolean): void {
    if (!this.autoResolveExactMatch) {
      return;
    }

    const normalizedQuery = this.query.trim().toLowerCase();

    if (!normalizedQuery) {
      return;
    }

    const displayedUsers = this.displayedUsers();
    const exactUsernameMatches = displayedUsers.filter(user =>
      user.userID !== undefined
      && user.username?.toLowerCase() === normalizedQuery
    );

    if (exactUsernameMatches.length === 1) {
      this.userSelected.emit(exactUsernameMatches[0]);
      return;
    }

    if (!resultsComplete) {
      return;
    }

    const exactDisplayNameMatches = displayedUsers.filter(user =>
      user.userID !== undefined
      && user.displayName?.trim().toLowerCase() === normalizedQuery
    );

    if (exactDisplayNameMatches.length === 1) {
      this.userSelected.emit(exactDisplayNameMatches[0]);
    }
  }
}
