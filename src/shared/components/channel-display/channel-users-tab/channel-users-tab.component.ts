import {ChangeDetectionStrategy, Component, computed, inject, signal} from '@angular/core';
import {HlmEmptyImports} from '@spartan-ng/helm/empty';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {HlmItemImports} from '@spartan-ng/helm/item';
import {MessageBoardService} from '@core/services/message-board.service';
import {ChannelMembersService} from '@core/services/channel-members.service';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideSearch, lucideX} from '@ng-icons/lucide';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
@Component({
  selector: 'channel-users-tab',
  providers: [ChannelMembersService, provideIcons({lucideSearch, lucideX})],
  imports: [
    HlmEmptyImports,
    HlmInputGroupImports,
    HlmItemImports,
    NgIcon,
    UserDisplay,
  ],
  template: `
    <section class="users-tab">
      <label class="visually-hidden" for="channel-user-search">Search channel users</label>
      <div hlmInputGroup class="channel-user-search">
        <span hlmInputGroupAddon>
          <ng-icon name="lucideSearch" size="18" aria-hidden="true" />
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
            <ng-icon name="lucideX" size="16" aria-hidden="true" />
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
              <p hlmEmptyTitle role="status">{{ members.failed() ? 'Reconnecting…' : members.loading() ? 'Loading users' : search() ? 'No matches' : 'No users' }}</p>
              <p hlmEmptyDescription>
                {{ members.failed() ? 'The channel member list will reload automatically.' : members.loading() ? 'Loading channel members…' : search()
                  ? 'No accessible users match your search.'
                  : 'No one currently has access to this channel.' }}
              </p>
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
