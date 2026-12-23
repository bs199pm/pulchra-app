import {MessageBoardService} from '@core/services/message-board.service';
import {Subject} from 'rxjs';
import {computed, effect, inject, Injectable, signal} from '@angular/core';
import {CommunityAccessEvents} from '@core/services/community-access-events';
import {accountTransition} from '@core/services/standard-library-bridge';
import type {ManagementCapabilities} from '@core/services/community-capabilities-client';
import {ActivatedRoute} from '@angular/router';
import {toSignal} from '@angular/core/rxjs-interop';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';

/** Internal navigation hint: an inaccessible editor cannot retain its draft. */
export const MANAGEMENT_ACCESS_REDIRECT = Symbol('management-access-redirect');

/** Only the sidebar may use this hint while the new route checks access. */
@Injectable({providedIn: 'root'})
export class ManagementSidebarMemory {
  private readonly ui = inject(UiCoordinator);
  private readonly events = inject(CommunityAccessEvents);
  private last?: ReturnType<ManagementSidebarMemory['create']>;

  constructor() {
    effect(() => {
      if (!this.ui.unlocked() || this.ui.changingCommunity?.()) this.last = undefined;
    });
  }

  private create(key: string) {
    return {
      key, revision: this.events.revision,
      permissions: null as string | null,
      collapsed: signal<ReadonlySet<string>>(new Set()),
    };
  }

  forScope(scope: ReturnType<CommunityManagementContext['scope']>) {
    if (!scope) return this.create('');
    const key = JSON.stringify([accountTransition, scope.id, scope.profile, scope.session]);
    if (this.last?.key !== key) this.last = this.create(key);
    if (this.last.revision !== this.events.revision) this.last.permissions = null;
    return this.last;
  }
}

/** Route-local state. Native operations retain their own authorization checks. */
@Injectable()
export class CommunityManagementContext {
  private readonly resyncEvents = new Subject<void>();
  readonly resyncs = this.resyncEvents.asObservable();
  notifyResync(): void { this.resyncEvents.next(); }
  private readonly policyEvents = new Subject<void>();
  readonly policyChanges = this.policyEvents.asObservable();
  notifyPolicyChange(): void { this.policyEvents.next(); }
  readonly capabilities=signal<ManagementCapabilities|null>(null);
  readonly prototype = inject(PrototypeCoordinator);
  readonly ui = inject(UiCoordinator);
  private readonly route = inject(ActivatedRoute);
  private readonly parameters = toSignal(this.route.paramMap, {initialValue: this.route.snapshot.paramMap});
  readonly requestedId = computed(() => this.parameters().get('communityId'));
  private readonly activeId = computed(() => this.prototype.activeCommunity()?.community_id);
  private readonly profileKey = computed(() => { const p = this.prototype.profile(); return p?.state === 'ready' ? `${p.identity_id}:${p.device_id}` : null; });
  readonly scope = computed(() => {
    const id = this.requestedId();
    const profile = this.profileKey();
    const session = this.ui.unlockReceipt();
    if (!id || !this.ui.unlocked() || !profile ||
        this.activeId() !== id) return null;
    return {id, profile, session};
  });
  // Personal case notices remain accessible after community membership ends.
  private readonly accountName=inject(MessageBoardService).accountUsername;
  readonly noticeScope = computed(() => {
    const id=this.requestedId(),account=this.accountName();
    return id && /^scope_[a-z2-7]{51}[aq]$/.test(id) && account
      ? {id,profile:account,session:account} : null;
  });
  readonly scopes = computed(() => { const scope = this.scope(); return scope ? [scope] : []; });
  readonly community = computed(() => this.scope() ? this.prototype.activeCommunity() : null);
}
