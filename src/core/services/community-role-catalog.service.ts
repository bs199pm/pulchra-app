import {centralHost} from '@core/runtime/central-host.mjs';
import {accountTransition} from './standard-library-bridge';
import {reportError} from './report-error';
import {computed, effect, inject, Injectable, InjectionToken, signal, untracked} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {CommunityAccessEvents} from './community-access-events';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {MessageBoardService} from './message-board.service';
import {communityCatalogChanges} from './message-board-native-changes';
export const ROLE_CATALOG_HOST=new InjectionToken<() => Pick<ReturnType<typeof centralHost>,'roles'|'message'|'community'>>('ROLE_CATALOG_HOST',{providedIn:'root',factory:()=>centralHost});
// Presentation comes from the host-verified encrypted role metadata.
export interface RoleCatalogEntry {id:string;name:string;position:number;permissions:string;revision:string;members:readonly string[];display_separately?:boolean;color?:string|null;icon_image?:string|null;mentionable?:boolean}

/** Current community's authorized role directory, shared by drafts and messages. */
@Injectable({providedIn: 'root'})
export class CommunityRoleCatalogService {
  private readonly host=inject(ROLE_CATALOG_HOST);
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly ui = inject(UiCoordinator);
  private readonly boards = inject(MessageBoardService);
  private readonly epoch = signal(0);
  readonly refreshEpoch = this.epoch.asReadonly();
  private readonly rows = signal<readonly RoleCatalogEntry[]>([]);
  readonly roles = this.rows.asReadonly();
  private readonly communityID = computed(() => this.prototype.activeCommunity()?.community_id);
  private readonly scope = computed(() => {
    const profile = this.prototype.profile(), community = this.communityID();
    return this.ui.unlocked() && profile?.state === 'ready' && community
      ? `${community}:${profile.identity_id}:${profile.device_id}` : null;
  });

  constructor() {
    communityCatalogChanges(() => this.scope() && this.communityID()).pipe(takeUntilDestroyed()).subscribe(() => {
      this.epoch.update(value => value + 1);
    });
    inject(CommunityAccessEvents).changes.pipe(takeUntilDestroyed()).subscribe(change => {
      if (change.reason !== 'resync') this.rows.set([]);
      this.epoch.update(value => value + 1);
    });
    effect(onCleanup => {
      if (this.scope()) untracked(() => onCleanup(this.boards.watchManagementAccess()));
    });
    let previousScope: string | null = null;
    effect(onCleanup => {
      const scope = this.scope(); this.epoch();
      const community = this.communityID();
      let cancelled = false;const account=accountTransition,controller=new AbortController();
      onCleanup(() => { cancelled = true;controller.abort(); });
      // A background refresh must not make loaded names disappear. Only a
      // different authorization scope or an access denial invalidates them.
      if (scope !== previousScope) this.rows.set([]);
      previousScope = scope;
      if (scope && community) void untracked(async () => {
        const host=this.host();
        for(let page=0;page<64;page++){
          const synced=await host.message.sync(community,{signal:controller.signal});
          if(!('hasMore' in synced))throw new Error('Role history is unavailable.');
          if(!synced.hasMore)break;
          if(page===63)throw new Error('Role history is still pending.');
        }
        const result=await host.roles.list(community,{signal:controller.signal});
        const ownerRole=result.roles['protected:5'];
        if(!ownerRole)return result;
        // Owner is an implicit assignment held in the verified ownership record.
        // Preserve its uploaded appearance and only combine matching revisions.
        const ownership=await host.community.ownership(community,{signal:controller.signal});
        return {...result,roles:{...result.roles,'protected:5':{...ownerRole,
          members:ownership.ownerActive && ownership.revision===result.revision ? [ownership.owner] : []}}};
      }).then(result => {
        if(cancelled || account!==accountTransition || !result)return;
        if(result.scopeId!==community)throw new Error('Role directory has the wrong scope.');
        this.rows.set(Object.entries(result.roles).map(([id,role])=>({id,name:role.name,position:role.position,
          permissions:String(role.permissions),revision:String(role.revision),members:[...role.members],
          color:role.appearance.color,icon_image:role.appearance.iconImage,display_separately:role.appearance.displaySeparately,mentionable:role.appearance.mentionable})).sort((a,b)=>a.position-b.position||a.id.localeCompare(b.id)));
      }).catch(error=>{
        if(cancelled || account!==accountTransition)return;
        if(error?.status===403)this.rows.set([]);
        reportError(error,'community-role-catalog.read');
      });
    });
  }

  getRole(id: string): RoleCatalogEntry | undefined { return this.roles().find(role => role.id === id); }
  refresh(): void { this.epoch.update(value => value + 1); }
}
