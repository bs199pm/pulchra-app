import {Injectable} from '@angular/core';
import {Subject} from 'rxjs';
import type {PrototypeProfileState} from '@core/interfaces/prototype-api';

type AccessChange = {
  identity: string | null;
  device: string | null;
  network: string | null;
  reason: 'resync' | 'unauthorized' | 'locked';
};

/** Invalidation hints from the existing native subscription; never grants access. */
@Injectable({providedIn: 'root'})
export class CommunityAccessEvents {
  private generation = 0;
  get revision(): number {return this.generation;}
  invalidateSnapshot(): void {this.generation++;}
  private readonly events = new Subject<AccessChange>();
  readonly changes = this.events.asObservable();

  publish(profile: PrototypeProfileState | null, reason: AccessChange['reason']): void {
    this.invalidateSnapshot();
    if (profile) this.events.next({identity: profile.identity_id, device: profile.device_id,
      network: profile.network_id, reason});
  }
}
