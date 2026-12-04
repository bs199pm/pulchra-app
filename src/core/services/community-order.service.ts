import {reportError} from '@core/services/report-error';
import {inject, Injectable, InjectionToken, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ApiService} from './api.service';
import type {CommunitySummary} from '@core/interfaces/prototype-api';

import {centralHost} from '@core/runtime/central-host.mjs';
export const COMMUNITY_ORDER_HOST=new InjectionToken<()=>ReturnType<typeof centralHost>['preferences']>('COMMUNITY_ORDER_HOST',{providedIn:'root',factory:()=>()=>centralHost().preferences});

@Injectable({providedIn: 'root'})
export class CommunityOrderService {
  private readonly api = inject(ApiService);
  private readonly host = inject(COMMUNITY_ORDER_HOST);
  private readonly ids = signal<readonly string[]>([]);
  private session: string | null = null;
  private read: Promise<void> | null = null;
  readonly ready = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  constructor() {
    this.api.sessionChanged.pipe(takeUntilDestroyed()).subscribe(() => this.reset());
  }

  ordered(communities: readonly CommunitySummary[]): readonly CommunitySummary[] {
    const ranks = new Map(this.ids().map((id, index) => [id, index]));
    return [...communities].sort((a, b) =>
      (ranks.get(a.community_id) ?? Infinity) - (ranks.get(b.community_id) ?? Infinity));
  }

  load(): Promise<void> {
    const session = this.api.sessionToken();
    if (this.session !== session) this.reset();
    this.session = session;
    if (this.ready()) return Promise.resolve();
    if (this.read) return this.read;
    this.error.set(null);
    this.read = this.host().communityOrder().then(value => {
      if (this.session !== session || this.api.sessionToken() !== session) return;
      if (!Array.isArray(value.communityIDs) || value.communityIDs.length > 1024 ||
          value.communityIDs.some(id => typeof id !== 'string' || !/^scope_[a-z2-7]{52}$/.test(id)) ||
          new Set(value.communityIDs).size !== value.communityIDs.length) throw new Error('Invalid community order');
      this.ids.set(value.communityIDs);
      this.ready.set(true);
    }).catch((caughtError) => {reportError(caughtError,'community-order.service.ts:35');
      if (this.session === session) this.error.set('Could not load your community order. Close and reopen this menu to retry.');
    }).finally(() => { if (this.session === session) this.read = null; });
    return this.read;
  }

  async save(communityIDs: readonly string[]): Promise<boolean> {
    const session = this.session;
    if (!session || session !== this.api.sessionToken() || !this.ready() || this.saving()) return false;
    const previous = this.ids();
    this.ids.set([...communityIDs]);
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.host().setCommunityOrder({communityIDs:[...communityIDs]});
      return this.session === session && this.api.sessionToken() === session;
    } catch (caughtError) {reportError(caughtError,'community-order.service.ts:58');
      if (this.session === session) {
        this.ids.set(previous);
        this.error.set('Could not save your community order. Please try dragging again.');
      }
      return false;
    } finally {
      if (this.session === session) this.saving.set(false);
    }
  }

  private reset(): void {
    this.session = null;
    this.read = null;
    this.ids.set([]);
    this.ready.set(false);
    this.saving.set(false);
    this.error.set(null);
  }
}
