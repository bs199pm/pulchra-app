import {DatePipe} from '@angular/common';
import {ChangeDetectionStrategy, Component, computed, inject, input} from '@angular/core';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {roleIconUrl} from '@core/interfaces/role-icon';
import {channelMentionPalette} from '@shared/utils/message-mentions';
import {CommunityAvatar} from '../community-avatar/community-avatar.component';

@Component({
  selector: 'pm-mini-profile-membership',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, CommunityAvatar],
  template: `
    @if (registeredAt() || member()) {
      <dl class="member-dates">
        <dt>Member since</dt>
        <dd><span class="date-entry" title="Account created"><img src="/logo-colorized.png" alt="Account created" />
          {{ (registeredAt() | date:'mediumDate') ?? 'Unavailable' }}</span>
          @if (member(); as member) {
            <span class="date-entry" title="Joined community"><span aria-hidden="true">·</span>
              <community-avatar [communityName]="community()?.community_name ?? ''" [avatarUrl]="community()?.avatar_url ?? null" />
              <span class="sr-only">Joined community</span>{{ (member.joined_at_ms | date:'mediumDate') ?? 'Unavailable' }}
            </span>
          }
        </dd>
      </dl>
    }
    <ng-content />
    @if (member()) {
      @if (assignedRoles().length) {
        <dl><dt>Roles</dt><dd class="mini-profile-roles">
          @for (role of assignedRoles(); track role.id) {
            <span class="markdown-mention mini-profile-role"
              [style.--channel-mention-color]="role.palette?.color"
              [style.--channel-mention-background]="role.palette?.background">
              @if (role.icon; as icon) { <img [src]="icon" width="14" height="14" alt="" /> }
              <span>{{ role.name }}</span>
            </span>
          }
        </dd></dl>
      }
    }
  `,
  styles: `:host { display: contents; }
dl { margin: 0; }
.member-dates dd, .date-entry { display: flex; align-items: center; gap: .35rem; }
.member-dates dd { flex-wrap: wrap; }
.date-entry { white-space: nowrap; }
.date-entry img { width: 1rem; height: 1rem; object-fit: contain; }
.date-entry community-avatar { --community-avatar-size: 1rem; --community-avatar-font-size: .65rem; border-radius: 50%; }
dt { color: var(--member-secondary); font-size: .75rem; font-weight: 600; }
dd { margin: .25rem 0 0; font-size: .875rem; }
.mini-profile-roles { display: flex; flex-wrap: wrap; gap: .3rem; }
.mini-profile-role {
    display: inline-flex;
    align-items: center;
    gap: .25rem;
    border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
}
.mini-profile-role img { flex: none; object-fit: contain; }
`,
})
export class MiniProfileMembership {
  readonly channel = input<string>();
  readonly accountCreatedSeconds = input<number | null>();
  readonly identity = input<string | null>();
  readonly displayName = input<string>();
  private readonly boards = inject(MessageBoardService);
  readonly community = computed(() => this.boards.prototype.activeCommunity());
  private readonly profiles = inject(CommunityProfileService);
  private readonly roles = inject(CommunityRoleIconsService);

  readonly member = computed(() => {
    const identity = this.identity()?.replace(/^(?:profile05_|profile_)/u, '');
    return identity && this.channel() && this.boards.communityChannels().some(row => row.channelID === this.channel())
      ? this.profiles.member(identity) : undefined;
  });
  readonly registeredAt = computed(() => {
    const seconds = this.accountCreatedSeconds();
    return this.member()?.registered_at_ms ?? (seconds == null ? null : seconds * 1000);
  });
  readonly assignedRoles = computed(() => {
    const member = this.member();
    if (!member) return [];
    return this.roles.assignedRoles(member.identity_id).map(role => ({
      id: role.id,
      name: role.id === 'bot:' + member.identity_id ? this.displayName() || role.name : role.name,
      palette: channelMentionPalette(role.color),
      icon: roleIconUrl(role.icon_image),
    }));
  });
}
