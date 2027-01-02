import {DatePipe, DecimalPipe} from '@angular/common';
import {ChangeDetectionStrategy, Component, computed, inject, Injectable, Injector, input, linkedSignal, output, resource, signal} from '@angular/core';
import {Dialog} from '@angular/cdk/dialog';
import {cssClassesToArray} from '@spartan-ng/brain/dialog';
import {hlmDialogOverlayClass} from '@spartan-ng/helm/dialog';
import {CommunityAdminClient, type MemberRoleOptions} from '@core/services/community-admin-client';
import {accountTransition} from '@core/services/standard-library-bridge';
import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {MemberRoleDialog, type MemberRoleDialogData} from './member-role-dialog';
import {Router} from '@angular/router';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideBan, lucideClock, lucideMessageCircle, lucidePencil, lucideUserCheck, lucideUserPlus} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {BlockService} from '@core/services/block.service';
import {AppNotificationService} from '@core/services/app-notification.service';
import {toUUID} from '@core/utils/uuid.utils';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {RealtimeService} from '@core/services/realtime.service';
import {ContributionService, type ContributionSummary} from '@core/services/contribution.service';
import {FollowService} from '@core/services/follow.service';
import {UserService} from '@core/services/user.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {roleIconUrl} from '@core/interfaces/role-icon';
import {CommunityAvatar} from '../community-avatar/community-avatar.component';
import {PostService, postContentWarning} from '@core/services/posts/post.service';
import {MediaDisplayComponent} from '../media-display/media-display';

// The CDK destroys the overlay between hovers. Keep pending requests and
// successful results together, so leaving mid-request also warms the next card.
class PreviewRequests<T> {
  private context?: string | object;
  private readonly entries = new Map<string, Promise<T>>();

  read(key: string, context: string | object, load: () => Promise<T>): Promise<T> {
    if (this.context !== context) {
      this.context = context;
      this.entries.clear();
    }
    const cached = this.entries.get(key);
    if (cached) {
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached;
    }
    if (this.entries.size >= 64) this.entries.delete(this.entries.keys().next().value!);
    const request = load();
    this.entries.set(key, request);
    request.catch(() => {
      if (this.entries.get(key) === request) this.entries.delete(key);
    });
    return request;
  }

  clear() { this.entries.clear(); }
  invalidate(key: string) { this.entries.delete(key); }
}

@Injectable({providedIn: 'root'})
class MiniProfileCache {
  readonly contributions = new PreviewRequests<ContributionSummary>();
  readonly roles = new PreviewRequests<MemberRoleOptions | null>();

  constructor() {
    const realtime = inject(RealtimeService);
    realtime.onEvent('profile.resync').pipe(takeUntilDestroyed()).subscribe(() => {
      this.contributions.clear();
      this.roles.clear();
    });
    realtime.onEvent<{message?: {userID?: string}}>('message.created').pipe(takeUntilDestroyed()).subscribe(({payload}) => {
      if (payload?.message?.userID) this.contributions.invalidate(payload.message.userID);
    });
    for (const event of ['contributions.changed', 'profile.posts.changed', 'post.posted', 'user.blocked', 'user.unblocked'] as const) {
      realtime.onEvent<{userID?: string}>(event).pipe(takeUntilDestroyed()).subscribe(({payload}) => {
        if (payload?.userID) this.contributions.invalidate(payload.userID);
      });
    }
  }
}

@Component({
  selector: 'pm-mini-profile-membership',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, DecimalPipe, CommunityAvatar, MediaDisplayComponent, NgIcon, HlmButtonImports, HlmTooltipImports],
  providers: [provideIcons({lucideBan, lucideClock, lucideMessageCircle, lucidePencil, lucideUserCheck, lucideUserPlus})],
  template: `
    <div class="mini-profile-header">
      <ng-content select=".mini-profile-identity" />
      @if (actionTarget()) {
        @let summary = follows.hasValue() ? follows.value() : undefined;
        @let followLabel = summary?.requestPending ? 'Cancel follow request' : summary?.isFollowing ? 'Unfollow' : 'Follow';
        <div class="mini-profile-actions" role="group" aria-label="Profile actions">
          <button hlmBtn type="button" size="icon-sm" variant="ghost" class="neutral-action"
            [attr.aria-label]="followLabel" [hlmTooltip]="followLabel" position="top" [disabled]="!summary || busy()" (click)="toggleFollow()">
            <ng-icon aria-hidden="true" [name]="summary?.requestPending ? 'lucideClock' : summary?.isFollowing ? 'lucideUserCheck' : 'lucideUserPlus'" />
          </button>
          <button hlmBtn type="button" size="icon-sm" variant="ghost" class="neutral-action" aria-label="Send a direct message"
            hlmTooltip="Send a direct message" position="top" [disabled]="busy()" (click)="openDm()"><ng-icon aria-hidden="true" name="lucideMessageCircle" /></button>
          <button hlmBtn type="button" size="icon-sm" variant="destructive" aria-label="Block user"
            hlmTooltip="Block user" position="top" [disabled]="busy()" [attr.aria-expanded]="confirmingBlock() === actionTarget()"
            (click)="confirmingBlock.set(actionTarget())"><ng-icon aria-hidden="true" name="lucideBan" /></button>
        </div>
      }
    </div>
    @if (actionTarget() && confirmingBlock() === actionTarget()) {
      <div role="group" aria-label="Confirm blocking">
        <p>Block {{ displayName() || 'this user' }}?</p>
        <button hlmBtn type="button" size="sm" variant="secondary" [disabled]="busy()" (click)="confirmingBlock.set(undefined)">Cancel</button>
        <button hlmBtn type="button" size="sm" variant="destructive" aria-label="Confirm block" [disabled]="busy()" (click)="block()">Block</button>
      </div>
    }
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
    @if (accountID()) {
      @let follow = follows.hasValue() ? follows.value() : undefined;
      @let total = contributions.hasValue() ? contributions.value().total : undefined;
      <section>
        <h3>Profile statistics</h3>
        <ul class="profile-stats">
          <li><strong>{{ (follow?.followingCount | number) ?? '—' }}</strong> Following</li>
          <li><span aria-hidden="true">·</span> <strong>{{ (follow?.followerCount | number) ?? '—' }}</strong> Followers</li>
          <li><span aria-hidden="true">·</span> <strong>{{ (total | number) ?? '—' }}</strong> Contributions</li>
        </ul>
      </section>
    }
    <ng-content />
    @if (member()) {
      @if (assignedRoles().length || editableRoles()?.options?.length) {
        <dl><dt>Roles</dt><dd class="mini-profile-roles">
          @for (role of assignedRoles(); track role.id) {
            <span class="mini-profile-role rounded-[min(var(--radius-md),10px)]">
              @if (role.icon; as icon) { <img [src]="icon" width="14" height="14" alt="" /> }
              <span>{{ role.name }}</span>
            </span>
          }
          @if (editableRoles()?.options?.length) {
            <button hlmBtn variant="ghost" size="icon-xs" class="neutral-action" type="button" hlmTooltip="Edit member roles" position="top"
              aria-label="Edit member roles" aria-haspopup="dialog" (click)="editRoles()"><ng-icon name="lucidePencil" aria-hidden="true" /></button>
          }
        </dd></dl>
      }
    }
    @if (recentPosts.hasValue() && recentPosts.value().length) {
      <section aria-label="Recent posts">
        <h3>Recent posts</h3>
        <div class="recent-posts">
          @for (post of recentPosts.value(); track post.postID; let index = $index) {
            @let warning = postContentWarning(post);
            <button type="button" [attr.aria-label]="'Open post ' + (index + 1) + (warning ? ' (' + warning + ')' : '')"
              (click)="openPost(post.postID)">
              @if (warning) { <span>{{ warning }}</span> }
              @else if (post.posters?.[0]; as poster) { <img [src]="poster" [alt]="post.description || 'Post cover'" /> }
              @else if (post.media[0]; as cover) {
                <media-display inert [mediaID]="cover.mediaID" [alt]="post.description || 'Post cover'" [showVideoControls]="false" [playbackActive]="false" />
              }
            </button>
          }
        </div>
      </section>
    }
  `,
  styles: `:host { display: contents; }
dl { margin: 0; }
.recent-posts { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: .35rem; margin-top: .3rem; }
.recent-posts button { aspect-ratio: 1; overflow: hidden; border-radius: var(--radius-md); background: color-mix(in srgb,currentColor 8%,transparent); color: var(--member-accent); font-size: .75rem; }
.recent-posts :is(media-display, img) { display: block; width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
.mini-profile-header { display: flex; flex-wrap: wrap; align-items: flex-start; gap: .85rem; }
.mini-profile-actions { display: flex; flex: none; gap: .375rem; }
.neutral-action {
    color: var(--member-accent);
    background-color: color-mix(in srgb, currentColor 8%, transparent);
}
.neutral-action:hover { background-color: color-mix(in srgb, currentColor 16%, transparent); }
.member-dates dd, .date-entry { display: flex; align-items: center; gap: .35rem; }
.member-dates dd { flex-wrap: wrap; }
.date-entry { white-space: nowrap; }
.date-entry img { width: 1rem; height: 1rem; object-fit: contain; }
.date-entry community-avatar { --community-avatar-size: 1rem; --community-avatar-font-size: .65rem; border-radius: .25rem; }
dt, h3 { color: var(--member-secondary); font-size: .75rem; font-weight: 600; }
dd { margin: .25rem 0 0; }
dd, .profile-stats strong { font-size: .875rem; }
.profile-stats {
    display: flex;
    flex-wrap: wrap;
    gap: .25rem .35rem;
    margin: .25rem 0 0;
    padding: 0;
    list-style: none;
    color: var(--member-secondary);
    font-size: .75rem;
}
.profile-stats strong { color: var(--member-accent); font-variant-numeric: tabular-nums; }
.profile-stats li > span { margin-inline-end: .35rem; }
.mini-profile-roles { display: flex; flex-wrap: wrap; gap: .3rem; }
.mini-profile-role {
    display: inline-flex;
    align-items: center;
    gap: .25rem;
    padding: .0625em .25em;
    font-weight: 500;
    color: var(--member-accent);
    background-color: color-mix(in srgb, currentColor 8%, transparent);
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
  readonly isBot = input(false);
  readonly username = input<string>();
  readonly displayName = input<string>();
  readonly dismissed = output<void>();
  private readonly blocks = inject(BlockService);
  private readonly notifications = inject(AppNotificationService);
  private readonly router = inject(Router);
  readonly busy = signal(false);
  readonly confirmingBlock = signal<string | undefined>(undefined);
  private readonly boards = inject(MessageBoardService);
  readonly community = computed(() => this.boards.prototype.activeCommunity());
  private readonly profiles = inject(CommunityProfileService);
  private readonly roles = inject(CommunityRoleIconsService);
  private readonly injector = inject(Injector);
  private readonly dialogs = inject(Dialog);
  private readonly roleCatalog = inject(CommunityRoleCatalogService);
  private readonly editorTarget = computed(() => {
    const member = this.member()?.identity_id, scope = this.community()?.community_id;
    if (!member || !scope || !this.boards.hasCommunityPermission(20)) return undefined;
    return {scope, member, viewer: this.users.myUser()?.userID, session: accountTransition};
  }, {equal: (a, b) => a?.scope === b?.scope && a?.member === b?.member && a?.viewer === b?.viewer && a?.session === b?.session});
  private readonly cache = inject(MiniProfileCache);
  private readonly roleOptions = resource({
    params: () => {
      const target = this.editorTarget();
      return target && {target, catalog: this.roleCatalog.roles()};
    },
    loader: ({params: {target, catalog}}) => this.cache.roles.read(
      JSON.stringify([target.session, target.viewer, target.scope, target.member]), catalog,
      () => this.injector.get(CommunityAdminClient).memberRoleOptions(target.scope, target.member),
    ),
  });
  readonly editableRoles = linkedSignal<ReturnType<typeof this.editorTarget>, MemberRoleOptions | null>({
    source: this.editorTarget,
    computation: (target, previous) => {
      if (!target) return null;
      if (this.roleOptions.status() === 'loading' && previous?.source === target) return previous.value;
      return this.roleOptions.hasValue() ? this.roleOptions.value() : null;
    },
  });
  editRoles() {
    const target = this.editorTarget(), initial = this.editableRoles();
    if (!target || !initial?.options.length) return;
    const data: MemberRoleDialogData = {...target, initial, name: this.displayName() || 'member'};
    this.dialogs.open(MemberRoleDialog, {data, ariaLabel: 'Edit roles for ' + data.name,
      backdropClass: cssClassesToArray(hlmDialogOverlayClass),
      width: 'min(24rem, calc(100vw - 2rem))'});
    this.dismissed.emit();
  }
  private readonly users = inject(UserService);
  private readonly followService = inject(FollowService);
  private readonly contributionService = inject(ContributionService);
  readonly accountID = computed(() => {
    const identity = this.identity()?.replace(/^(?:profile05_|profile_)/u, '');
    if (!identity) return undefined;
    return this.profiles.accountID(identity) ?? (/^pid_[a-z2-7]{51}[aq]$/.test(identity) ? identity : undefined);
  });
  readonly follows = resource({
    params: this.accountID,
    loader: ({params}) => this.followService.getFollowSummary(params),
  });
  readonly postContentWarning = postContentWarning;
  readonly recentPosts = resource({
    params: () => {
      const id = this.accountID();
      return id && !this.isBot() && this.username() && !this.blocks.isInteractionBlocked(id) ? id : undefined;
    },
    loader: async ({params}) => (await this.injector.get(PostService).list(params, {
      sort: 'age', direction: 'desc', limit: 3, cacheUntilChanged: true,
    })).items,
  });
  openPost(postID: string) {
    const username = this.username();
    this.dismissed.emit();
    return this.router.navigate(['/a/u', username], {queryParams: {tab: 'posts', postID}});
  }
  readonly actionTarget = computed(() => {
    if (this.isBot()) return undefined;
    const id = this.accountID();
    const own = this.users.myUser()?.userID;
    return id && own && id !== own && !this.blocks.isInteractionBlocked(id) ? id : undefined;
  });

  async toggleFollow() {
    const id = this.actionTarget();
    if (!id || this.busy() || !this.follows.hasValue()) return;
    const summary = this.follows.value();
    const posts = this.injector.get(PostService);
    this.busy.set(true);
    try {
      const updated = summary.isFollowing || summary.requestPending
        ? await this.followService.unfollowUser(id)
        : await this.followService.followUser(id);
      posts.invalidateProfilePosts(id);
      if (this.accountID() === id) {
        this.follows.set(updated);
        this.recentPosts.reload();
      }
    } catch {
      this.notifications.sendAppNotification({level: 'error', message: 'Unable to update this follow. Please try again.'});
    } finally {
      this.busy.set(false);
    }
  }

  async openDm() {
    const id = this.actionTarget();
    if (id && await this.router.navigate(['/a/dm'], {queryParams: {recipient: id}})) this.dismissed.emit();
  }

  async block() {
    const id = this.actionTarget();
    if (!id || this.confirmingBlock() !== id || this.busy()) return;
    this.busy.set(true);
    try {
      await this.blocks.blockUser(id);
      this.users.removeUser(toUUID(id));
      this.notifications.sendAppNotification({level: 'success', message: 'User blocked.'});
      this.dismissed.emit();
    } catch {
      this.notifications.sendAppNotification({level: 'error', message: 'Unable to block this user. Please try again.'});
    } finally {
      this.busy.set(false);
    }
  }
  readonly contributions = resource({
    params: () => {
      const id = this.accountID();
      const viewer = this.users.myUser()?.userID;
      return id ? {id, viewer, session: accountTransition} : undefined;
    },
    loader: ({params: {id, viewer, session}}) => this.cache.contributions.read(
      id, `${session}:${viewer}`, () => this.contributionService.getSummary(id, id === viewer),
    ),
  });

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
      icon: roleIconUrl(role.icon_image),
    }));
  });
}
