import {computed, effect, inject, Injectable, signal, untracked} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {debounceTime, merge} from 'rxjs';
import {ApiService} from '../api.service';
import {LoginService} from '../login.service';
import {RealtimeService} from '../realtime.service';
import {PostService} from './post.service';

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

  constructor() {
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
        this.result.set({session, items:items.filter(item => item.expires > Date.now())});
      };
      untracked(() => this.posts.listStories(controller.signal).then(finish, () => finish([])));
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

  refresh(): void {
    this.revision.update(n => n + 1);
  }
}
