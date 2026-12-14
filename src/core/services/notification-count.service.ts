import {computed, DestroyRef, effect, inject, Injectable, signal, untracked} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {auditTime, merge} from 'rxjs';
import {AppNotificationService} from './app-notification.service';
import {ApiService} from './api.service';
import {LoginService} from './login.service';
import {RealtimeService} from './realtime.service';
import {centralConnectionRevision} from './standard-library-bridge';
import {reportError} from './report-error';

export interface NotificationReference {
  kinds: readonly string[];
  resourceId?: string;
  resourceIds?: readonly string[];
  actorId?: string;
  communityId?: string;
}
interface InboxItem {
  id: string; kind: string; read: boolean; resourceId?: string | null; actorId?: string | null;
  community?: {id: string};
}

@Injectable({providedIn: 'root'})
export class NotificationCountService {
  private readonly notifications = inject(AppNotificationService);
  private initialized = false;
  private readonly api = inject(ApiService);
  private readonly login = inject(LoginService);
  private readonly destroy = inject(DestroyRef);
  private readonly rows = signal<InboxItem[]>([]);
  readonly unread = computed(() => this.rows().filter(row => !row.read).length);
  readonly unreadDirectRequests = computed(() => this.rows().filter(row => row.kind === 'dm_request' && !row.read).length);
  unreadCommunityReports(communityId: string | undefined): boolean {
    return !!communityId && this.rows().some(row => !row.read && row.kind === 'community_report_sustained' && row.community?.id === communityId);
  }
  private readonly visible = new Set<NotificationReference>();
  private marking = false;
  private generation = 0;

  constructor() {
    effect(() => {
      this.api.sessionToken();
      const authenticated = this.login.authenticated() && centralConnectionRevision()>0;
      untracked(() => {
        this.generation++;
        this.initialized = false;
        this.rows.set([]);
        if (authenticated) void this.refresh();
      });
    });
    const realtime = inject(RealtimeService);
    merge(...['profile.resync', 'user.followed', 'profile.account.changed', 'profile.notifications.changed',
      'message.created', 'direct.inbox.changed', 'profile.posts.changed'].map(type => realtime.onEvent(type)))
      .pipe(auditTime(200), takeUntilDestroyed()).subscribe(() => void this.refresh());
  }

  /** A rendered target remains eligible for notifications that arrive while it is visible. */
  observe(reference: NotificationReference): () => void {
    this.visible.add(reference);
    void this.readVisible();
    return () => this.visible.delete(reference);
  }

  private async readVisible(): Promise<void> {
    if (this.marking || !this.login.authenticated() || this.destroy.destroyed) return;
    this.marking = true;
    const session = this.api.sessionToken();
    const current = () => !this.destroy.destroyed && this.login.authenticated() && session === this.api.sessionToken();
    try {
      while (current()) {
        const ids = this.rows().filter(row => !row.read && [...this.visible].some(reference =>
          reference.kinds.includes(row.kind)
          && (reference.resourceId === undefined || reference.resourceId === row.resourceId)
          && (reference.resourceIds === undefined || !!row.resourceId && reference.resourceIds.includes(row.resourceId))
          && (reference.actorId === undefined || reference.actorId === row.actorId)
          && (reference.communityId === undefined || reference.communityId === row.community?.id)))
          .slice(0, 100).map(row => row.id);
        if (!ids.length) break;
        await this.api.patch('/users/me/notifications', {read: true, ids});
        if (!current()) return;
        // An older in-flight refresh must not restore the just-acknowledged flags.
        this.generation++;
        this.rows.update(rows => rows.map(row => ids.includes(row.id) ? {...row, read: true} : row));
      }
    } catch (error) {
      if (current()) reportError(error, 'notifications.viewed');
    } finally {this.marking = false;}
  }

  async refresh(): Promise<void> {
    if (!this.login.authenticated()) return;
    const generation = ++this.generation;
    const session = this.api.sessionToken();
    const current = () => !this.destroy.destroyed && generation === this.generation && session === this.api.sessionToken();
    try {
      let cursor: string | null = null;
      const rows = new Map<string, InboxItem>();
      let pages=0;
      do {
        if(++pages>100)throw new Error('Notification page bound exceeded');
        const page: {items: InboxItem[]; cursor: string | null} =
          await this.api.get('/users/me/notifications', {query: {limit: 100, cursor}});
        if (!current()) return;
        for (const row of page.items) rows.set(row.id, {id: row.id, kind: row.kind, read: row.read,
          resourceId: row.resourceId, actorId: row.actorId, community: row.community && {id: row.community.id}});
        cursor = page.cursor;
      } while (cursor !== null);
      const previous = new Set(this.rows().map(row => row.id));
      if (this.initialized && [...rows.values()].some(row => row.kind === 'community_join_request' && !row.read && !previous.has(row.id))) {
        this.notifications.sendAppNotification({message:'A new community join request is waiting in Invite Management.'});
      }
      this.initialized = true;
      this.rows.set([...rows.values()]);
      void this.readVisible();
    } catch (error) {
      if (current()) reportError(error, 'notifications.count');
    }
  }
}
