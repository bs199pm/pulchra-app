import {Injectable, computed, effect, inject, signal, untracked} from '@angular/core';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';
import {AccountPresenceService} from './account-presence.service';
import {LoginService} from './login.service';
import {ApiService} from './api.service';
import {NATIVE_CATALOG_CHANGES} from './message-board-native-changes';
import {reportError} from './report-error';

/** Observe members of the displayed community list without selecting a community. */
@Injectable({providedIn:'root'})
export class CommunityListPresence {
  private readonly client = inject(PROTOTYPE_CLIENT);
  private readonly accounts = inject(AccountPresenceService);
  private readonly login = inject(LoginService);
  private readonly api = inject(ApiService);
  private readonly changes = inject(NATIVE_CATALOG_CHANGES);
  private readonly scopes = signal<readonly string[]>([], {equal: (a,b) => a.join(',') === b.join(',')});
  private readonly members = signal<ReadonlyMap<string, readonly string[]>>(new Map());
  readonly counts = computed(() => {
    const result = new Map<string, {status: 'online'|'away'|'busy'|'offline'; count: number}[]>();
    for (const [scope, identities] of this.members()) {
      const statuses = identities.map(id => this.accounts.status(id));
      if (statuses.includes('unknown')) continue;
      result.set(scope, (['online','away','busy','offline'] as const)
        .map(status => ({status,count: statuses.filter(value => value === status).length}))
        .filter(row => row.count > 0));
    }
    return result;
  });
  show(scopes: readonly string[]): void { this.scopes.set(scopes); }
  constructor() {
    effect(onCleanup => {
      const scopes = this.scopes();
      // Navigation shields the view, but does not end the account session.
      const authenticated = this.login.sessionActive();
      this.api.sessionToken();
      this.members.set(new Map());
      if (!authenticated || !scopes.length) return;
      let stopped = false, running = false;
      const pending = new Set<string>();
      const readers = new Map<string, () => void>();
      const refresh = async (changed: readonly string[] | null) => {
        for (const scope of scopes) if (changed === null || changed.includes(scope)) pending.add(scope);
        if (running) return;
        running = true;
        try {
          while (pending.size && !stopped) {
            const scope = pending.values().next().value!;
            pending.delete(scope);
            try {
              const rows = await this.client.communityRealtimeSnapshot(scope);
              if (stopped) return;
              this.members.update(values => new Map(values).set(scope, [...new Set(rows.filter(row => !row.departed).map(row => row.identity_id))]));
            } catch (error) {
              if (stopped) return;
              reportError(error, 'community-list.presence');
              this.members.update(values => {const next=new Map(values);next.delete(scope);return next;});
            }
            const identities = new Set([...this.members().values()].flat());
            for (const [id, release] of readers) if (!identities.has(id)) {release();readers.delete(id);}
            for (const id of identities) if (!readers.has(id)) readers.set(id,this.accounts.retain(id));
          }
        } finally { running = false; }
      };
      const subscription = this.changes.subscribe(scopes => void refresh(scopes));
      onCleanup(() => {stopped=true;subscription.unsubscribe();for(const release of readers.values())release();});
      untracked(() => void refresh(null));
    });
  }
}
