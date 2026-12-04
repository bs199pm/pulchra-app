import {reportError} from '@core/services/report-error';
import {DestroyRef, Injectable, effect, inject, signal, untracked} from '@angular/core';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UserService} from './user.service';
import {toUUID} from '../utils/uuid.utils';

/** Resolve visible members through host-verified central public profiles. */
@Injectable({providedIn: 'root'})
export class CommunityProfileService {
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly profiles = inject(UserService);
  private readonly visible = signal<ReadonlyMap<string, number>>(new Map());
  private readonly retry = signal(0);
  private readonly completed = new Map<string, string>();
  private readonly running = new Set<string>();
  private readonly retryAt = new Map<string, number>();
  private queue = new Map<string, string>();
  private generation = 0;
  private scope = '';

  constructor() {
    const timer = setInterval(() => {
      if (this.visible().size) this.retry.update(value => value + 1);
    }, 15_000);
    inject(DestroyRef).onDestroy(() => { clearInterval(timer); this.generation++; this.queue.clear(); });
    effect(() => {
      this.retry();
      const local = this.prototype.profile();
      const scope = `${this.profiles.myUser()?.userID ?? ''}:${local?.network_id ?? ''}:${local?.identity_id ?? ''}`;
      const records = this.prototype.communityRealtime();
      const visible = this.visible();
      untracked(() => {
        if (scope !== this.scope) {
          this.scope = scope;
          this.generation++;
          this.completed.clear();
          this.retryAt.clear();
          this.queue.clear();
        }
        this.queue.clear();
        for (const identity of visible.keys()) {
          const record = records.find(value => value.identity_id === identity && !value.departed);
          const id = record?.account_profile_id;
          const revision = record?.profile_revision;
          if (!id || revision == null || id === this.profiles.myUser()?.userID) continue;
          if ((this.retryAt.get(id) ?? 0) > Date.now()) continue;
          if (this.completed.get(id) === revision && this.profiles.getUserByID(toUUID(id))) continue;
          this.queue.set(id, revision);
        }
        this.drain();
      });
    });
  }

  isBot(identity: string): boolean {
    return this.prototype.communityRealtime().some(value => value.identity_id === identity && value.is_bot === true);
  }

  accountID(identity: string) {
    const record = this.prototype.communityRealtime().find(value => value.identity_id === identity && !value.departed);
    return record?.account_profile_id ? toUUID(record.account_profile_id) : undefined;
  }

  retain(identity: string): () => void {
    this.visible.update(current => new Map(current).set(identity, (current.get(identity) ?? 0) + 1));
    return () => this.visible.update(current => {
      const next = new Map(current);
      const count = (next.get(identity) ?? 1) - 1;
      if (count) next.set(identity, count); else next.delete(identity);
      return next;
    });
  }

  private drain(): void {
    for (const [id, revision] of this.queue) {
      if (this.running.size >= 4) break;
      if (this.running.has(id)) continue;
      this.queue.delete(id);
      if ((this.retryAt.get(id) ?? 0) > Date.now()) continue;
      this.running.add(id);
      const generation = this.generation;
      void this.profiles.getUserProfile(id, undefined, {force: true}).then(() => {
        if (generation === this.generation) this.completed.set(id, revision);
      }).catch((caughtError) => {reportError(caughtError,'community-profile.service.ts:83');
        if (generation !== this.generation) return;
        this.retryAt.set(id, Date.now() + 15_000);
      }).finally(() => {
        this.running.delete(id);
        // A newer revision may have arrived while this request was running.
        if (this.queue.get(id) === revision && this.completed.get(id) === revision) this.queue.delete(id);
        this.drain();
      });
    }
  }
}
