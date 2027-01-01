import {communityCatalogChanges} from './message-board-native-changes';
import {centralHost} from '@core/runtime/central-host.mjs';
import {CentralHostError,newRequestId} from '@pulchra/standard-library';
import {reportError} from '@core/services/report-error';
import {computed, effect, inject, Injectable, InjectionToken, signal, untracked} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {accountTransition} from './standard-library-bridge';

import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {CommunityAccessEvents} from './community-access-events';
import {MessageBoardService} from './message-board.service';
import {CallRuntimeService} from './call-runtime.service';

export interface CommunityRules {
  kind: 'rules'; revision: string | null; enabled: boolean; markdown: string;
  accepted: boolean; can_manage: boolean; policy_revision: string;
  /** Publisher's native timestamp; absent on older hosts and null for legacy rules. */
  published_at_ms?: string | null;
}
export type RulesResult = CommunityRules | {kind: 'error'; code: string};
export const COMMUNITY_RULES_API = new InjectionToken<ReturnType<typeof centralHost>['rules']>('COMMUNITY_RULES_API', {providedIn:'root',factory:()=>({read:(...args)=>centralHost().rules.read(...args),change:(...args)=>centralHost().rules.change(...args)})});
export const MAX_RULES_BYTES = 16384;

@Injectable({providedIn: 'root'})
export class CommunityRulesService {
  private readonly api = inject(COMMUNITY_RULES_API);
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly ui = inject(UiCoordinator);
  private readonly boards = inject(MessageBoardService);
  private readonly events = inject(CommunityAccessEvents);
  private readonly calls = inject(CallRuntimeService);
  private epoch = 0;
  private readonly snapshots = signal<ReadonlyMap<string, RulesResult>>(new Map());
  private cacheAccount = accountTransition;
  readonly community = computed(() => this.prototype.activeCommunity()?.community_id ?? null);
  private readonly scope = computed(() => {
    const profile = this.prototype.profile(), community = this.community();
    return this.ui.unlocked() && profile?.state === 'ready' && community
      && profile.identity_id && profile.device_id && profile.network_id
      ? `${accountTransition}:${community}:${profile.identity_id}:${profile.device_id}:${profile.network_id}:${this.ui.unlockReceipt()}` : null;
  });
  readonly result = computed(() => this.snapshots().get(this.scope() ?? '') ?? null);
  readonly rules = computed(() => {const result = this.result(); return result?.kind === 'rules' ? result : null;});
  readonly blocked = computed(() => {
    if (!this.scope()) return false;
    const result = this.result();
    if (!result) return true;
    return result.kind === 'error' || result.enabled && !result.accepted;
  });

  constructor() {
    let retryScope:string|null=null,retryDelay=1000;
    effect(onCleanup=>{
      const scope=this.scope(),result=this.result();
      if(scope!==retryScope){retryScope=scope;retryDelay=1000;}
      if(!scope || result?.kind!=='error' || result.code!=='unavailable'){retryDelay=1000;return;}
      if(this.ui.changingCommunity?.())return;
      const timer=setTimeout(()=>{void this.refresh();},retryDelay);
      retryDelay=Math.min(retryDelay*2,30000);
      onCleanup(()=>clearTimeout(timer));
    });
    effect(() => {
      const scope = this.scope();
      const navigating = this.ui.changingCommunity?.() === true;
      if ((!scope && !navigating) || this.cacheAccount !== accountTransition) {
        this.cacheAccount = accountTransition;
        this.snapshots.set(new Map());
      }
    });
    effect(() => {
      const rules = this.rules();
      if (rules?.enabled && !rules.accepted && this.calls.inCall())
        untracked(() => {void this.calls.handleNativeLock();});
    });
    effect(onCleanup => {
      const scope = this.scope();
      if (!scope || this.ui.changingCommunity?.()) return;
      untracked(() => {
        onCleanup(this.boards.watchManagementAccess());
        void this.refresh();
      });
    });
    communityCatalogChanges(() => this.scope() ? this.community() : null).pipe(takeUntilDestroyed())
      .subscribe(() => {void this.refresh();});
    this.events.changes.pipe(takeUntilDestroyed()).subscribe(() => {void this.refresh();});
  }

  async watchEditor(community: string, signal: AbortSignal): Promise<void> {
    try {
      for await (const changed of centralHost().notification.scopeChanges({signal})) {
        // A null hint covers initial connection and reconnect.
        if (changed === null || changed.includes(community)) await this.refresh();
      }
    } catch (error) {
      if (!signal.aborted) reportError(error, 'community-rules:watch');
    }
  }

  private opening?: {community:string; account:number; read:Promise<RulesResult>};

  prepareLogin(community:string, ready:Promise<void>): void {
    const opening = this.opening = {community, account:accountTransition, read:this.read(community)};
    void ready.then(() => { if (this.opening === opening) this.opening = undefined; });
  }

  async refresh(): Promise<void> {
    const scope = this.scope(), community = this.community(), epoch = ++this.epoch;
    if (!scope || !community || this.ui.changingCommunity?.()) return;
    // Consume once. A later policy change always starts a new read and
    // supersedes this one through the existing epoch check.
    const opening = this.opening;
    this.opening = undefined;
    if (!await this.boards.ensureManagementAccess() || scope !== this.scope() || epoch !== this.epoch || this.ui.changingCommunity?.()) return;
    const result = await (opening?.community === community && opening.account === accountTransition
      ? opening.read : this.read(community));
    if (scope === this.scope() && epoch === this.epoch && !this.ui.changingCommunity?.()) {
      const wasBlocked = this.blocked();
      // Keep the last confirmed policy for warm navigation, then replace it
      // with this authoritative read (including new acceptance requirements).
      this.snapshots.update(previous => {
        const next = new Map(previous);
        next.delete(scope); next.set(scope, result);
        while (next.size > 5) next.delete(next.keys().next().value!);
        return next;
      });
      // Image reads during reconnect can fail before the host grants a session.
      // Retry missing branding once native access becomes available.
      if (wasBlocked && !this.blocked()) void this.prototype.refreshCommunityUnreadCounts();
    }
  }

  async accept(revision: string): Promise<RulesResult> {
    const community = this.community(), scope = this.scope();
    if (!community || !scope) return {kind: 'error', code: 'unauthorized'};
    const current=this.rules();
    if(!current||current.revision!==revision)return {kind:'error',code:'conflict'};
    let result:RulesResult;
    try {
      await this.api.change({requestId:newRequestId(),scopeId:community,revision:this.policyRevision(current.policy_revision),change:{kind:'accept',publicationRevision:revision}});
      result=await this.read(community);
    }catch(error){reportError(error,'community-rules:accept');result={kind:'error',code:'unavailable'};}
    if (scope !== this.scope()) return {kind: 'error', code: 'unauthorized'};
    if (result.kind === 'rules') {
      // A newer publication may already have arrived while this write's
      // response was in flight. Never replace it with the older receipt state.
      await this.refresh();
      this.events.publish(this.prototype.profile(), 'resync');
    } else if (result.code === 'conflict') await this.refresh();
    return result;
  }

  async publish(community: string, rules: CommunityRules, enabled: boolean, markdown: string): Promise<string | null> {
    const scope=this.scope();
    if(!scope || community!==this.community())return 'unauthorized';
    try {
      const current=await this.read(community);
      if(scope!==this.scope())return 'unauthorized';
      if(current.kind==='error')return current.code;
      if(!current.can_manage)return 'unauthorized';
      // Role and channel updates can advance the community revision while the
      // editor is open. Only a new rules publication invalidates the draft.
      if(current.revision!==rules.revision){
        await this.refresh();
        return 'conflict';
      }
      await this.api.change({requestId:newRequestId(),scopeId:community,revision:this.policyRevision(current.policy_revision),change:{kind:'publish',enabled,markdown}});
      if(scope!==this.scope())return 'unauthorized';
      await this.refresh();
      this.events.publish(this.prototype.profile(), 'resync');
      return null;
    }catch(error){reportError(error,'community-rules:publish');return 'unavailable';}
  }

  private policyRevision(value:string):number {
    const revision=Number(value);
    if(!Number.isSafeInteger(revision)||revision<1||String(revision)!==value)throw new Error('Invalid community revision');
    return revision;
  }
  private async read(community:string):Promise<RulesResult> {
    try {
      const value=await this.api.read(community);
      if(value.scopeId!==community||value.revision===undefined||value.publishedAtUnixMs===undefined||new TextEncoder().encode(value.markdown).length>MAX_RULES_BYTES||value.enabled&&!value.revision||value.publishedAtUnixMs!==null&&(!Number.isSafeInteger(value.publishedAtUnixMs)||value.publishedAtUnixMs<0||value.publishedAtUnixMs>8_640_000_000_000_000))throw new Error('Invalid rules state');
      return {kind:'rules',revision:value.revision,enabled:value.enabled,markdown:value.markdown,accepted:value.accepted,can_manage:value.canManage,policy_revision:value.communityRevision,published_at_ms:value.publishedAtUnixMs===null?null:String(value.publishedAtUnixMs)};
    }catch(error){
      reportError(error,'community-rules:read');
      const transient=error instanceof CentralHostError && (['transport','unavailable'].includes(error.code)
        || [429,502,503,504].includes(error.status ?? 0));
      return {kind:'error',code:transient?'unavailable':error instanceof CentralHostError&&[401,403].includes(error.status ?? 0)?'unauthorized':'invalid_response'};
    }
  }
}
