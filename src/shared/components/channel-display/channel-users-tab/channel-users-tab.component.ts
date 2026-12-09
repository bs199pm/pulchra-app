import {ChangeDetectionStrategy, Component, computed, inject, signal} from '@angular/core';
import {HlmEmptyImports} from '@spartan-ng/helm/empty';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {HlmItemImports} from '@spartan-ng/helm/item';
import {MessageBoardService} from '@core/services/message-board.service';
import {ChannelMembersService} from '@core/services/channel-members.service';
import {GoogleIcon} from '@shared/components/google-icon/google-icon.component';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
@Component({
  selector: 'channel-users-tab',
  providers: [ChannelMembersService],
  imports: [
    HlmEmptyImports,
    HlmInputGroupImports,
    HlmItemImports,
    GoogleIcon,
    UserDisplay,
  ],
  template: `
    <section class="users-tab">
      <label class="visually-hidden" for="channel-user-search">Search channel users</label>
      <div hlmInputGroup class="channel-user-search">
        <span hlmInputGroupAddon>
          <google-icon aria-hidden="true" [size]="18">search</google-icon>
        </span>
        <input
          hlmInputGroupInput
          #channelUserSearchInput
          id="channel-user-search"
          type="text"
          role="searchbox"
          autocomplete="off"
          placeholder="Search users"
          [value]="search()"
          (input)="search.set(channelUserSearchInput.value)"
        />
        @if (search()) {
          <button
            hlmInputGroupButton
            type="button"
            size="icon-xs"
            aria-label="Clear user search"
            (click)="search.set('')"
          >
            <google-icon>close</google-icon>
          </button>
        }
      </div>
      <div class="user-list" role="list">
        @for (user of filteredUsers(); track user.userID) {
          <div class="user-list-item" role="listitem">
            <div hlmItem class="user-row">
              <div hlmItemContent>
                <user-display [userID]="user.userID" [userSnapshot]="user" [showUsername]="false" />
              </div>
            </div>
          </div>
        } @empty {
          <div hlmEmpty>
            <div hlmEmptyHeader>
              <p hlmEmptyTitle>{{ members.loading() ? 'Loading users' : members.failed() ? 'Users unavailable' : search() ? 'No matches' : 'No users' }}</p>
              <p hlmEmptyDescription>
                {{ members.loading() ? 'Loading channel members…' : members.failed() ? 'The channel member list could not be loaded.' : search()
                  ? 'No accessible users match your search.'
                  : 'No one currently has access to this channel.' }}
              </p>
              @if (members.failed()) { <button type="button" (click)="members.retry()">Retry</button> }
            </div>
          </div>
        }
      </div>
    </section>
  `,
  styleUrl: './channel-users-tab.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelUsersTab {
  readonly boards = inject(MessageBoardService);
  readonly members = inject(ChannelMembersService);
  readonly search = signal('');
  readonly filteredUsers = computed(() => {
    const query = this.search().trim().toLocaleLowerCase();
    if (query.length === 0) return this.members.users();
    return this.members.users().filter((user) =>
      `${user.displayName || user.username || 'Unknown user'} ${user.username}`.toLocaleLowerCase().includes(query),
    );
  });
}
