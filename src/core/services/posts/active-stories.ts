import {computed, effect, inject, Injectable, linkedSignal, signal, untracked} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {debounceTime, merge} from 'rxjs';
import {ApiService} from '../api.service';
import {LoginService} from '../login.service';
import {RealtimeService} from '../realtime.service';
import {PostService} from './post.service';
import {centralHost} from '@core/runtime/central-host.mjs';
import {reportError} from '../report-error';
import {UserService, type User} from '../user.service';
import {StoryViews} from './story-views';

export type Story = Awaited<ReturnType<PostService['listStories']>>[number];

// One audience-filtered list per signed-in session, shared by all avatars and My Feed.
@Injectable()
export class ActiveStories {
  private readonly posts = inject(PostService);
  private readonly login = inject(LoginService);
  private readonly api = inject(ApiService);
  private readonly revision = signal(0);
  private readonly result = signal<{session:string; items:Story[]} | null>(null);
  private readonly current = computed(() => {
    const value = this.result();
    return value?.session === this.api.sessionToken() && this.login.authenticated() ? value : null;
  });
  readonly items = computed(() => this.current()?.items ?? []);
  readonly settled = computed(() => this.current() !== null);
  readonly authorIDs = computed(() => new Set(this.items().map(item => item.identityId)));
  readonly viewerRequest = linkedSignal<{item:Story; author?:User} | null>(() => {
    this.api.sessionToken();
    this.login.authenticated();
    return null;
  });

  openViewer(id: string, author?: User): void {
    const item = this.items().find(story => story.identityId === id && story.expires > Date.now());
    if (item) this.viewerRequest.set({item, author});
  }

  readonly enteringAuthors = signal<ReadonlySet<string>>(new Set());
  private readonly views = inject(StoryViews);
  private readonly account = inject(UserService).myUser;
  private readonly viewer = computed(() => this.login.authenticated() ? this.account()?.userID : undefined);
  private readonly seen = signal(new Set<string>());
  readonly viewedAuthors = computed(() => {
    const viewed = new Set(this.authorIDs());
    for (const item of this.items()) {
      if (!this.seen().has(item.operationId)) viewed.delete(item.identityId);
    }
    return viewed;
  });

  constructor() {
    // Allow time for the feed to fetch author summaries, then stop animating newly mounted avatars.
    effect(cleanup => {
      if (!this.enteringAuthors().size) return;
      const timer = setTimeout(() => this.enteringAuthors.set(new Set()), 2000);
      cleanup(() => clearTimeout(timer));
    });
    effect(cleanup => {
      const viewer = this.viewer();
      this.seen.set(new Set());
      if (!viewer) return;
      let cancelled = false;
      cleanup(() => { cancelled = true; });
      void this.views.read(viewer).then(ids => {
        if (!cancelled) this.seen.update(current => new Set([...current, ...ids]));
      }).catch(error => reportError(error, 'stories.readViews'));
    });
    effect(cleanup => {
      const session = this.api.sessionToken();
      if (!session || !this.login.authenticated()) return;
      const controller = new AbortController();
      cleanup(() => controller.abort());
      void this.watchStories(controller.signal).catch(error => {
        if (!controller.signal.aborted) reportError(error, 'stories.watch');
      });
    });

    const events = inject(RealtimeService);
    merge(events.onEvent('profile.posts.changed'), events.onEvent('feed.updated'), events.onEvent('profile.resync'))
      .pipe(debounceTime(500), takeUntilDestroyed()).subscribe(() => this.refresh());

    effect(cleanup => {
      const session = this.api.sessionToken();
      if (!this.login.authenticated()) {
        this.result.set(null);
        return;
      }
      this.revision();
      const controller = new AbortController();
      cleanup(() => controller.abort());
      const finish = (items: Story[]) => {
        if (controller.signal.aborted || session !== this.api.sessionToken()) return;
        const visible = items.filter(item => item.expires > Date.now());
        const previous = this.current()?.items;
        if (previous?.length === visible.length && previous.every((item,i) =>
          item.operationId === visible[i].operationId && item.identityId === visible[i].identityId)) return;
        const existing = this.authorIDs();
        const entering = new Set<string>();
        if (previous) {
          for (const item of visible) {
            if (!existing.has(item.identityId)) entering.add(item.identityId);
          }
        }
        if (entering.size || !previous) this.enteringAuthors.set(entering);
        this.result.set({session, items:visible});
      };
      untracked(() => this.posts.listStories(controller.signal).then(finish, () => {
        if (!this.current()) finish([]);
      }));
    });

    effect(cleanup => {
      const current = this.current();
      if (!current?.items.length) return;
      const next = current.items.reduce((min,item) => Math.min(min,item.expires), Infinity);
      const timer = setTimeout(() => {
        if (this.result() === current) {
          this.result.set({...current,items:current.items.filter(item => item.expires > Date.now())});
        }
      }, Math.max(0,next - Date.now()));
      cleanup(() => clearTimeout(timer));
    });
  }

  private async watchStories(signal: AbortSignal): Promise<void> {
    // Includes the initial connection and reconnects, closing gaps between snapshots.
    for await (const _ of centralHost().post.storyChanges({signal})) {
      if (signal.aborted) return;
      this.refresh();
    }
  }

  markViewed(story: Story): void {
    const viewer = this.viewer();
    if (!viewer || viewer === story.identityId || this.seen().has(story.operationId)
        || !this.items().some(item => item.operationId === story.operationId)) return;
    this.seen.update(ids => new Set(ids).add(story.operationId));
    void this.views.mark(viewer, story.operationId, story.expires).catch(error => reportError(error, 'stories.markViewed'));
  }

  refresh(): void {
    this.revision.update(n => n + 1);
  }
}
