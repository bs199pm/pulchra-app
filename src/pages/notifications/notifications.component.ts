import {ChangeDetectionStrategy, Component, computed, TemplateRef, DestroyRef, ElementRef, effect, inject, signal, untracked, viewChild} from '@angular/core';
import {DatePipe} from '@angular/common';
import {CommunityAvatar} from '@shared/components/community-avatar/community-avatar.component';
import {Router} from '@angular/router';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {auditTime, merge} from 'rxjs';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideSearch, lucideBell, lucideUserPlus, lucideMessageCircle, lucideHardDrive, lucideHeart, lucideAtSign, lucideShieldAlert, lucideUsers} from '@ng-icons/lucide';
import {ApiService} from '@core/services/api.service';
import {LoginService} from '@core/services/login.service';
import {RealtimeService} from '@core/services/realtime.service';
import {UserService} from '@core/services/user.service';
import {reportError} from '@core/services/report-error';
import {UserDisplayComponent, type UserDisplaySnapshot} from '@shared/components/user-display/user-display';
import {CommunityJoinRequestsClient, type PendingCommunityJoins} from '@core/services/community-join-requests-client';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {MarkdownRendererComponent} from '@shared/components/markdown-renderer/markdown-renderer';
import {HeaderContent} from '@shared/layout/header/header-content.service';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';

interface ProfileNotification {
  id: string;
  kind: string;
  actorId: string | null;
  resourceId: string | null;
  threshold: number | null;
  occurredAt: number;
  pending: boolean;
  read: boolean;
  managementPreview?: {person: UserDisplaySnapshot | null; applicantName?: string; avatarUrl?: string | null; offenceName?: string; targetKind?: string | null} | null;
  messagePreview?: {body: string; attachmentCount: number; nsfw: boolean; authorName: string | null; author: UserDisplaySnapshot | null; userMentions: Record<string, string>} | null;
  community?: {id: string; name: string; channelId: string | null; roleName: string | null};
}
interface NotificationPage {items: ProfileNotification[]; cursor: string | null;}

@Component({
  selector: 'app-notifications',
  imports: [DatePipe, CommunityAvatar, UserDisplayComponent, HlmButtonImports, NgIcon, MarkdownRendererComponent, SkeletonLayout, HlmInputGroupImports],
  providers: [provideIcons({lucideSearch, lucideBell, lucideUserPlus, lucideMessageCircle, lucideHardDrive, lucideHeart, lucideAtSign, lucideShieldAlert, lucideUsers})],
  template: `
    <ng-template #notificationSearch>
      <div hlmInputGroup role="search">
        <span hlmInputGroupAddon><ng-icon name="lucideSearch" aria-hidden="true" size="20" /></span>
        <input hlmInputGroupInput type="search" autocomplete="off" aria-label="Search notifications"
          placeholder="Search notifications" [value]="searchQuery()"
          (input)="searchQuery.set($any($event.target).value)" />
      </div>
    </ng-template>
    <header>
      <div class="heading">
        <h1 id="notifications-title"><ng-icon name="lucideBell" aria-hidden="true" /> Notifications</h1>
        <p class="subtitle">View notifications about your profile and the communities you're part of.</p>
      </div>
      <div class="toolbar">
        <button hlmBtn variant="outline" [disabled]="!rows().length || loading() || clearing() || markingRead() || reviewing() !== null"
          (click)="clear()">{{clearing() ? 'Clearing...' : 'Clear'}}</button>
        <button hlmBtn variant="outline" [disabled]="!rows().length || loading() || clearing() || markingRead() || reviewing() !== null"
          (click)="markAllRead()">{{markingRead() ? 'Marking...' : 'Mark all as read'}}</button>
      </div>
    </header>
    <section #notificationList tabindex="0" aria-labelledby="notifications-title" [attr.aria-busy]="loading() || clearing() || markingRead()">
      @if (error()) {
        <p role="alert">{{error()}} <button hlmBtn variant="outline" (click)="load()">Retry</button></p>
      }
      @if (!rows().length && !error() && !loading()) {
        <p class="empty" role="status">You currently don’t have any notifications.</p>
      }
      @if (searchQuery().trim() && rows().length && !filteredRows().length && !loading() && !cursor() && !error()) {
        <p class="empty" role="status">No notifications match your search.</p>
      }
      <ul>
        @for (row of filteredRows(); track row.id) {
          <li [class.unread]="!row.read" [class.read]="row.read">
            @if (row.messagePreview; as message) {
              <div class="notification mention-notification">
                <span class="sr-only">{{row.read ? 'Read: ' : 'Unread: '}}</span>
                @if (row.community; as community) {
                  <community-avatar [communityName]="community.name" [avatarUrl]="communityAvatar(community.id)" (imageLoadError)="markAvatarFailed(communityAvatar(community.id)!)" />
                }
                <div class="mention-content">
                  <div class="mention-heading">
                    <a class="mention-context" [attr.href]="notificationUrl(row)" (click)="openNotification($event, row)">
                      <user-display [userID]="message.author?.userID" [userSnapshot]="message.author"
                        [profilePictureSize]="28" [clickable]="false" [showUsername]="false" [showActivityStatus]="false" [animateDisplayName]="true" />
                      <span>{{row.kind === 'community_role_mention' ? 'mentioned your ' + (row.community?.roleName ?? 'role') + ' role' : 'mentioned you'}} in {{row.community?.name}}.</span>
                    </a>
                    <time [attr.datetime]="row.occurredAt * 1000 | date:'yyyy-MM-ddTHH:mm:ssZZZZZ'">{{row.occurredAt * 1000 | date:'MMM d, h:mm a'}}</time>
                  </div>
                  @if (message.nsfw) {
                    <span class="message-unavailable">Message in an NSFW channel</span>
                  } @else if (message.body.trim()) {
                    <markdown-renderer class="message-preview" [markdown]="message.body" [userMentionNames]="message.userMentions" [enlargeEmojiOnly]="true" />
                  } @else {
                    <span class="message-unavailable">{{message.attachmentCount ? 'Sent an attachment' : 'Sent a message'}}</span>
                  }
                </div>
              </div>
            } @else if (row.managementPreview; as details) {
              <a class="notification management-notification" [attr.href]="notificationUrl(row)" (click)="openNotification($event, row)">
                <span class="sr-only">{{row.read ? 'Read: ' : 'Unread: '}}</span>
                @if (row.community; as community) {
                  <community-avatar [communityName]="community.name" [avatarUrl]="communityAvatar(community.id)" (imageLoadError)="markAvatarFailed(communityAvatar(community.id)!)" />
                }
                <div class="management-content">
                  <div class="management-context">
                    @if (row.kind === 'community_report') {<span>{{details.offenceName || reportTargetLabel(details.targetKind)}} report{{details.person ? ' against' : ''}}</span>}
                    @if (details.person; as person) {
                      <user-display [userID]="person.userID" [userSnapshot]="person" [profilePicturePreviewUrl]="details.avatarUrl ?? null"
                        [profilePictureSize]="24" [clickable]="false" [showUsername]="false" [showActivityStatus]="false" [animateDisplayName]="true" />
                    }
                    @if (row.kind === 'community_join_request') {
                      @if (!details.person) {<span>{{details.applicantName || 'Someone'}}</span>}
                      <span>requested to join.</span>
                    }
                  </div>
                  <span class="message-unavailable">{{row.community?.name}}</span>
                </div>
                <time [attr.datetime]="row.occurredAt * 1000 | date:'yyyy-MM-ddTHH:mm:ssZZZZZ'">{{row.occurredAt * 1000 | date:'MMM d, h:mm a'}}</time>
              </a>
            } @else {
            <a class="notification" [attr.href]="notificationUrl(row)" (click)="openNotification($event, row)">
              @if (isRemoval(row)) {
                <ng-icon name="lucideShieldAlert" aria-hidden="true" />
              } @else if (row.community; as community) {
                <community-avatar [communityName]="communityName(row) || 'Community'" [avatarUrl]="communityAvatar(community.id)" (imageLoadError)="markAvatarFailed(communityAvatar(community.id)!)" />
              } @else {
                <ng-icon [name]="icon(row)" aria-hidden="true" />
              }
              <span class="content">
                @if (row.actorId && !isRemoval(row) && row.kind !== 'community_accepted') {
                  <user-display [userID]="row.actorId" [clickable]="false" [showUsername]="false"
                    [showActivityStatus]="false" />
                }
                <span class="notification-text">
                  <span class="sr-only">{{row.read ? 'Read: ' : 'Unread: '}}</span>
                  <span class="description">{{description(row)}}</span>
                  @if (row.kind === 'community_mention' || row.kind === 'community_role_mention') {<span class="message-unavailable">Message unavailable</span>}
                </span>
              </span>
              <time [attr.datetime]="row.occurredAt * 1000 | date:'yyyy-MM-ddTHH:mm:ssZZZZZ'">{{row.occurredAt * 1000 | date:'MMM d, h:mm a'}}</time>
            </a>
            }
            @if (row.kind === 'follow_request' && row.pending) {
              <div class="actions">
                <button hlmBtn size="sm" [disabled]="reviewing() !== null" (click)="review(row, true)">Approve</button>
                <button hlmBtn size="sm" variant="outline" [disabled]="reviewing() !== null" (click)="review(row, false)">Decline</button>
              </div>
            }
          </li>
        }
      </ul>
      @if (loading()) {
        <app-skeleton-layout layout="list" [rows]="rows().length ? 2 : 5" label="Loading notifications" />
      }
      @if (cursor() && !loading() && !error() && !clearing() && !markingRead()) {
        <div #loadMoreTrigger class="load-more-trigger" aria-hidden="true"></div>
      }
    </section>`,
  styles: `
    :host {display:flex; flex-direction:column; width:100%; min-width:0; height:100%; min-height:0; overflow:hidden; box-sizing:border-box; padding:1rem 2rem;}
    h1 {display:flex; align-items:center; gap:.5rem; margin:0; font-size:1.6rem; font-weight:600;}
    h1 ng-icon {flex-shrink:0; font-size:1.4rem;}
    section {flex:1; min-height:0; overflow-y:auto; overflow-x:hidden; overscroll-behavior:contain; scrollbar-gutter:stable; padding-top:.75rem;}
    .subtitle {color:var(--muted-foreground); margin:.375rem 0 0;}
    header {display:flex; flex-shrink:0; align-items:center; justify-content:space-between; gap:.75rem; flex-wrap:wrap; padding-bottom:.75rem; border-bottom:1px solid var(--border);}
    .heading {flex:1 1 25rem; min-width:0;}
    .toolbar {display:flex; align-self:flex-end; gap:.5rem; flex-wrap:wrap;}
    .read .notification-text, .read .message-preview {color:color-mix(in srgb, var(--foreground) 80%, var(--muted-foreground));}
    .notification-text {display:flex; flex-direction:column; gap:.35rem; min-width:0;}
    .message-preview {min-width:0;}
    .message-unavailable {color:var(--muted-foreground); font-size:.9rem;}
    .notification.mention-notification {align-items:flex-start; flex-wrap:nowrap;}
    .mention-content {flex:1; min-width:0;}
    .mention-heading {display:flex; align-items:center; gap:1rem; margin-bottom:.5rem;}
    .mention-context {display:flex; align-items:center; gap:.5rem; min-width:0; flex-wrap:wrap; overflow-wrap:anywhere; color:inherit; text-decoration:none;}
    .mention-context:hover {text-decoration:underline;}
    ul {list-style:none; margin:0 0 1rem; padding:0;}
    li {border-bottom:1px solid var(--border);}
    .notification {display:flex; align-items:center; gap:1rem; padding:1rem .5rem; color:inherit; text-decoration:none;}
    .notification > ng-icon {flex-shrink:0; font-size:1.25rem; color:var(--muted-foreground);}
    .content {display:flex; align-items:center; gap:.5rem; min-width:0; overflow-wrap:anywhere; flex:1;}
    .management-content {display:flex; flex-direction:column; gap:.4rem; flex:1; min-width:0;}
    .management-context {display:flex; align-items:center; gap:.5rem; flex-wrap:wrap; overflow-wrap:anywhere;}
    .actions {display:flex; gap:.5rem; padding:0 .5rem 1rem 2.75rem;}
    .notification:hover {background:var(--muted);}
    .notification:focus-visible {outline: 1px solid var(--ring); outline-offset: -1px; box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent);}
    time {margin-left:auto; color:var(--muted-foreground); font-size:.8rem; white-space:nowrap;}
    .empty {color:var(--muted-foreground); padding:1rem 0;}
    .load-more-trigger {height:1px;}
    @media(max-width:40rem) {:host {padding:1rem;} .notification {flex-wrap:wrap;} time {margin-left:2.25rem; flex-basis:100%;}}
    @media(max-width:40rem) {.mention-heading {flex-wrap:wrap; gap:.35rem;} .mention-heading time {margin-left:auto; flex-basis:auto;}}
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotificationsComponent {
  private readonly router = inject(Router);
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly api = inject(ApiService);
  private readonly login = inject(LoginService);
  private readonly users = inject(UserService);
  private readonly joinRequests = inject(CommunityJoinRequestsClient);
  private readonly destroy = inject(DestroyRef);
  private readonly header = inject(HeaderContent);
  private readonly searchTemplate = viewChild.required<TemplateRef<unknown>>('notificationSearch');
  readonly searchQuery = signal('');
  readonly rows = signal<ProfileNotification[]>([]);
  readonly filteredRows = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    if (!query) return this.rows();
    const people = new Set(this.users.searchCachedUsers(query).map(user => String(user.userID)));
    return this.rows().filter(row => {
      const author = row.messagePreview?.author;
      const person = row.managementPreview?.person;
      const text = [this.description(row), row.community?.name, row.community?.roleName,
        row.messagePreview?.nsfw ? '' : row.messagePreview?.body,
        row.messagePreview?.authorName, author?.displayName, author?.username,
        person?.displayName, person?.username, row.managementPreview?.applicantName, row.managementPreview?.offenceName].join(' ').toLowerCase();
      return text.includes(query) || (row.actorId !== null && people.has(row.actorId));
    });
  });
  readonly cursor = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly clearing = signal(false);
  readonly markingRead = signal(false);
  readonly reviewing = signal<string | null>(null);
  private generation = 0;
  private refreshing = false;
  private refreshPending = false;
  private readonly notificationList = viewChild<ElementRef<HTMLElement>>('notificationList');
  private readonly loadMoreTrigger = viewChild<ElementRef<HTMLElement>>('loadMoreTrigger');
  readonly failedAvatars = signal<ReadonlySet<string>>(new Set());

  communityAvatar(communityId: string): string | null {
    const source = this.prototype.communities().find(community => community.community_id === communityId)?.avatar_url;
    return source && !this.failedAvatars().has(source) ? source : null;
  }

  markAvatarFailed(source: string): void {
    this.failedAvatars.update(current => new Set([...current, source]));
  }

  constructor() {
    effect(onCleanup => {
      const template = this.searchTemplate();
      this.header.search.set(template);
      onCleanup(() => { if (this.header.search() === template) this.header.search.set(null); });
    });
    // Search older pages too, including when the current page has no matches.
    effect(() => {
      if (this.searchQuery().trim() && this.cursor() && !this.loading() && !this.error()
          && !this.clearing() && !this.markingRead()) {
        untracked(() => void this.load(true));
      }
    });
    effect(onCleanup => {
      const trigger = this.loadMoreTrigger()?.nativeElement;
      if (!trigger) return;
      const observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) void this.load(true);
      }, {root:this.notificationList()?.nativeElement, rootMargin: '0px 0px 200px 0px'});
      observer.observe(trigger);
      onCleanup(() => observer.disconnect());
    });
    effect(() => {
      const authenticated = this.login.authenticated();
      this.api.sessionToken();
      untracked(() => {
        this.generation++;
        this.searchQuery.set(''); this.rows.set([]); this.cursor.set(null); this.loading.set(false); this.error.set(''); this.reviewing.set(null); this.clearing.set(false); this.markingRead.set(false);
        if (authenticated) void this.load();
      });
    });
    const realtime = inject(RealtimeService);
    merge(...['profile.resync', 'user.followed', 'profile.account.changed', 'profile.notifications.changed', 'message.created', 'direct.inbox.changed', 'profile.posts.changed']
      .map(type => realtime.onEvent(type)))
      .pipe(auditTime(200), takeUntilDestroyed()).subscribe(() => { if (this.login.authenticated()) void this.load(false, true); });
  }

  reportTargetLabel(kind: string | null | undefined): string {
    return ({member:'Member', post:'Message', attachment:'Attachment', channel:'Channel'} as Record<string, string>)[kind ?? ''] ?? 'Community';
  }

  communityName(row: ProfileNotification): string | undefined {
    return this.prototype.communities().find(c => c.community_id === row.community?.id)?.community_name || row.community?.name;
  }

  description(row: ProfileNotification): string {
    switch (row.kind) {
      case 'community_join_request': return `A new join request is waiting in ${row.community?.name ?? 'your community'}.`;
      case 'community_report_sustained': return `You broke the rules in ${row.community?.name} and have been issued a warning. No restrictions were applied to your account.`;
      case 'community_appeal_granted': return `Your appeal was granted in ${row.community?.name}.`;
      case 'community_appeal_denied': return `Your appeal was denied in ${row.community?.name}.`;
      case 'community_report': return `A new report was submitted in ${row.community?.name}.`;
      case 'community_appeal_submitted': return `An appeal was submitted in ${row.community?.name}.`;
      case 'community_storage': return `${row.community?.name}'s storage is ${row.threshold}% full.`;
      case 'community_accepted': {
        const name = this.communityName(row);
        return name ? `Your request to join ${name} was approved.` : 'Your community join request was approved.';
      }
      case 'community_removed': return `You were kicked from ${row.community?.name || 'a community'}.`;
      case 'community_banned': return `You were banned from ${row.community?.name || 'a community'}.`;
      case 'community_mention': return `${row.messagePreview?.authorName ?? 'Someone'} mentioned you in ${row.community?.name}.`;
      case 'community_role_mention': return `${row.messagePreview?.authorName ?? 'Someone'} mentioned your ${row.community?.roleName ?? 'role'} role in ${row.community?.name}.`;
      case 'community_punishment': return `You broke the rules in ${row.community?.name}, and action has been taken against your account.`;
      case 'follow': return 'started following you.';
      case 'follow_request': return 'requested to follow you.';
      case 'dm_request': return 'sent you a DM request.';
      case 'profile_comment': return row.actorId ? 'commented on your profile chat.' : 'New anonymous comment on your profile chat.';
      case 'reaction_milestone': return `Your post reached ${row.threshold?.toLocaleString()} reactions.`;
      default: return 'New profile update.';
    }
  }

  isRemoval(row: ProfileNotification): boolean {
    return row.kind === 'community_removed' || row.kind === 'community_banned';
  }

  icon(row: ProfileNotification): string {
    if (row.kind.includes('mention')) return 'lucideAtSign';
    if (row.kind === 'community_punishment' || this.isRemoval(row)) return 'lucideShieldAlert';
    if (row.kind === 'community_accepted') return 'lucideUsers';
    if (row.kind === 'community_storage') return 'lucideHardDrive';
    if (row.kind === 'reaction_milestone') return 'lucideHeart';
    if (row.kind === 'dm_request' || row.kind === 'profile_comment') return 'lucideMessageCircle';
    return 'lucideUserPlus';
  }

  destination(row: ProfileNotification): string[] {
    if (row.community) {
      const management = ['/a/c', row.community.id, 'community-management'];
      if (row.kind === 'community_join_request') return [...management, 'invites'];
      if (row.kind === 'community_punishment') return ['/community-notices',row.community.id];
      if (row.kind === 'community_report') return [...management, 'reports'];
      if (row.kind === 'community_appeal_submitted') return [...management, 'reports', row.resourceId!];
    }
    if (this.isRemoval(row)) return ['/community-hub'];
    if (row.community) return ['/message-boards'];
    if (row.kind === 'dm_request') return ['/a/dm'];
    if (row.kind === 'profile_comment' || row.kind === 'reaction_milestone') return ['/a/u', this.users.myUser()!.username];
    const actor = this.users.users().find(user => user.userID === row.actorId);
    return actor ? ['/a/u', actor.username] : ['/notifications'];
  }

  parameters(row: ProfileNotification): Record<string, string | null> {
    if (['community_report_sustained','community_appeal_granted','community_appeal_denied'].includes(row.kind)) return {view:'community-standing'};
    if (row.community) return row.community.channelId ? {selectedChannelID: row.community.channelId, selectedMessageID: row.resourceId} : {};
    if (row.kind === 'dm_request') return {selectedChannelID: row.resourceId};
    if (row.kind === 'profile_comment') return {tab: 'chat', selectedMessageID: row.resourceId};
    if (row.kind === 'reaction_milestone') return {tab: 'posts', postID: row.resourceId};
    return {};
  }

  notificationUrl(row: ProfileNotification): string {
    return this.router.serializeUrl(this.router.createUrlTree(this.destination(row), {queryParams: this.parameters(row)}));
  }

  async openNotification(event: MouseEvent, row: ProfileNotification): Promise<void> {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    try {
      if (row.community && !this.isRemoval(row) && row.kind !== 'community_punishment'
          && this.prototype.activeCommunity()?.community_id !== row.community.id
          && !await this.prototype.selectCommunity(row.community.id)) {
        this.error.set('This community is unavailable.');
        return;
      }
      await this.router.navigate(this.destination(row), {queryParams: this.parameters(row)});
    } catch (error) {
      reportError(error, 'notifications.open');
      this.error.set('Could not open this notification. Please try again.');
    }
  }

  async review(row: ProfileNotification, approve: boolean): Promise<void> {
    if (!row.actorId || this.reviewing() !== null) return;
    const session = this.api.sessionToken();
    this.reviewing.set(row.id); this.error.set('');
    try {
      await this.api.post(`/users/me/follow-requests/${row.actorId}`, {approve});
      if (!this.destroy.destroyed && session === this.api.sessionToken()) await this.load();
    } catch (error) {
      reportError(error, 'notifications.review');
      if (!this.destroy.destroyed && session === this.api.sessionToken()) this.error.set('Could not update this follow request. Please try again.');
    } finally { if (!this.destroy.destroyed && session === this.api.sessionToken()) {this.reviewing.set(null);this.flushRefresh();} }
  }

  async markAllRead(): Promise<void> {
    if (this.clearing() || this.markingRead() || this.reviewing() !== null) return;
    const session = this.api.sessionToken();
    this.generation++;
    this.markingRead.set(true); this.error.set('');
    try {
      await this.api.patch('/users/me/notifications', {read: true});
      if (!this.destroy.destroyed && session === this.api.sessionToken()) {
        this.rows.update(rows => rows.map(row => ({...row, read: true})));
      }
    } catch (error) {
      reportError(error, 'notifications.markRead');
      if (!this.destroy.destroyed && session === this.api.sessionToken()) this.error.set('Could not mark notifications as read. Please try again.');
    } finally {
      if (!this.destroy.destroyed && session === this.api.sessionToken()) {
        this.markingRead.set(false);
        if (!this.error()) await this.load(); else this.flushRefresh();
      }
    }
  }

  async clear(): Promise<void> {
    if (this.clearing() || this.markingRead() || this.reviewing() !== null) return;
    const session = this.api.sessionToken();
    this.generation++;
    this.clearing.set(true); this.error.set('');
    try {
      await this.api.delete('/users/me/notifications');
      if (!this.destroy.destroyed && session === this.api.sessionToken()) {
        this.rows.set([]); this.cursor.set(null);
      }
    } catch (error) {
      reportError(error, 'notifications.clear');
      if (!this.destroy.destroyed && session === this.api.sessionToken()) this.error.set('Could not clear notifications. Please try again.');
    } finally {
      if (!this.destroy.destroyed && session === this.api.sessionToken()) {
        this.clearing.set(false);
        if (!this.error()) await this.load(); else this.flushRefresh();
      }
    }
  }

  async load(more = false, background = false): Promise<void> {
    if (background && (this.loading() || this.refreshing || this.reviewing() !== null || this.clearing() || this.markingRead())) {
      this.refreshPending = true;
      return;
    }
    if (this.clearing() || this.markingRead()) return;
    if (more && (this.loading() || !this.cursor() || this.error() || this.destroy.destroyed)) return;
    if (!more) this.refreshPending = false;
    const generation = ++this.generation;
    const session = this.api.sessionToken();
    const current = () => !this.destroy.destroyed && generation === this.generation && session === this.api.sessionToken();
    if (background) this.refreshing = true;
    else {this.loading.set(true); this.error.set('');}
    // Refresh all currently displayed batches, then commit them together.
    // Keeping the old rows visible avoids collapsing the list between pages.
    const batches = more ? 1 : Math.max(1, Math.ceil(this.rows().length / 5));
    try {
      if (!await this.users.loadMyUser()) throw new Error('Your profile is unavailable');
      if (!current()) return;
      let cursor = more ? this.cursor() : undefined;
      const items: ProfileNotification[] = [];
      for (let batch = 0; batch < batches; batch++) {
        const page = await this.api.get<NotificationPage>('/users/me/notifications', {
          // Full message bodies can be 64 KiB; keep responses within the bridge's byte limit.
          query: {limit: 5, cursor},
        });
        if (!Array.isArray(page.items) || page.items.some(row => typeof row.id !== 'string'
            || !Number.isSafeInteger(row.occurredAt) || row.occurredAt < 0)) throw new Error('Invalid notification page');
        if (!current()) return;
        items.push(...page.items);
        cursor = page.cursor;
        if (!cursor) break;
      }
      await this.users.loadUserSummaries([...new Set(items.flatMap(row => !this.isRemoval(row) && row.kind !== 'community_join_request' && row.kind !== 'community_accepted' && row.actorId ? [row.actorId] : []))]);
      const pendingByCommunity = new Map<string, PendingCommunityJoins | null>();
      for (const row of items) {
        if (row.kind !== 'community_join_request' || !row.community) continue;
        const community = this.prototype.communities().find(c => c.community_id === row.community?.id);
        row.community = {...row.community, name:community?.community_name ?? row.community.name ?? 'Your community'};
        if (!row.managementPreview?.person && !row.managementPreview?.applicantName) {
          const person = row.actorId ? await this.users.getUserProfile(row.actorId).catch(() => null) : null;
          if (!current()) return;
          row.managementPreview = {...row.managementPreview, person};
          if (!person && row.actorId && row.resourceId) {
            const scope = row.community.id;
            if (!pendingByCommunity.has(scope)) pendingByCommunity.set(scope, await this.joinRequests.list(scope));
            const applicant = pendingByCommunity.get(scope)?.rows.find(request =>
              request.request_id === row.resourceId && request.identity_id === row.actorId);
            if (applicant && applicant.username !== applicant.identity_id) {
              row.managementPreview.applicantName = applicant.profile?.display_name || applicant.username;
            }
          }
        }
        if (!current()) return;
      }
      if (!current()) return;
      this.rows.set([...new Map([...(more ? this.rows() : []), ...items].map(row => [row.id, row])).values()]);
      this.cursor.set(cursor ?? null);
    } catch (error) {
      reportError(error, 'notifications.load');
      if (current() && !background) this.error.set('Could not load notifications. Please try again.');
    } finally {
      if (background) this.refreshing = false;
      else if (current()) this.loading.set(false);
      if (current()) this.flushRefresh();
    }
  }

  private flushRefresh(): void {
    if (this.refreshPending && !this.destroy.destroyed && this.login.authenticated()
        && !this.loading() && !this.refreshing && this.reviewing() === null && !this.clearing() && !this.markingRead())
      void this.load(false, true);
  }
}
