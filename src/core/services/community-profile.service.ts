import {reportError} from '@core/services/report-error';
import {CentralHostError} from '@pulchra/standard-library/browser';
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
  private readonly completed = new Map<string, string>();
  private readonly running = new Set<string>();
  private queue = new Map<string, string>();
  private readonly wanted = new Map<string,string>();
  private readonly retries = new Map<string,{timer:ReturnType<typeof setTimeout>;delay:number}>();
  private generation = 0;
  private scope = '';

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.generation++;this.queue.clear();this.wanted.clear();
      for(const id of this.retries.keys())this.clearRetry(id);
    });
    effect(() => {
      const local = this.prototype.profile();
      const scope = `${this.profiles.myUser()?.userID ?? ''}:${local?.network_id ?? ''}:${local?.identity_id ?? ''}`;
      const records = this.prototype.communityRealtime();
      const visible = this.visible();
      untracked(() => {
        if (scope !== this.scope) {
          this.scope = scope;
          this.generation++;
          this.completed.clear();
          this.queue.clear();
          for(const id of this.retries.keys())this.clearRetry(id);
        }
        this.queue.clear();
        this.wanted.clear();
        for (const identity of visible.keys()) {
          const record = records.find(value => value.identity_id === identity && !value.departed);
          const id = record?.account_profile_id;
          const revision = record?.profile_revision;
          if (!id || revision == null || id === this.profiles.myUser()?.userID) continue;
          this.wanted.set(id,revision);
          if (this.completed.get(id) === revision && this.profiles.getUserByID(toUUID(id))) continue;
          this.queue.set(id, revision);
        }
        for(const id of this.retries.keys())if(!this.wanted.has(id))this.clearRetry(id);
        this.drain();
      });
    });
  }

  member(identity: string) {
    return this.prototype.communityRealtime().find(row => row.identity_id === identity && !row.departed);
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

  private clearRetry(id:string):void {
    clearTimeout(this.retries.get(id)?.timer);this.retries.delete(id);
  }

  private drain(): void {
    for (const [id, revision] of this.queue) {
      if (this.running.size >= 4) break;
      if (this.running.has(id)) continue;
      this.queue.delete(id);
      this.running.add(id);
      const generation = this.generation;
      void this.profiles.getUserProfile(id, undefined, {force: true}).then(() => {
        if (generation === this.generation) {this.completed.set(id, revision);this.clearRetry(id);}
      }).catch((caughtError) => {reportError(caughtError,'community-profile.service.ts:83');
        if(generation!==this.generation || !this.wanted.has(id) || !(caughtError instanceof CentralHostError)
          || (!['transport','unavailable'].includes(caughtError.code) && ![429,502,503,504].includes(caughtError.status ?? 0)))return;
        const delay=this.retries.get(id)?.delay??1000;
        this.clearRetry(id);
        const timer=setTimeout(()=>{
          const latest=this.wanted.get(id);
          if(generation===this.generation && latest!==undefined){this.queue.set(id,latest);this.drain();}
        },delay);
        this.retries.set(id,{timer,delay:Math.min(delay*2,30000)});
      }).finally(() => {
        this.running.delete(id);
        // A newer revision may have arrived while this request was running.
        if (this.queue.get(id) === revision && this.completed.get(id) === revision) this.queue.delete(id);
        this.drain();
      });
    }
  }
}
