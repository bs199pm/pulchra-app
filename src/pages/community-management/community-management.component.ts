import {CommunityOwnershipService} from '@core/services/community-ownership.service';
import {AppNotificationService} from '@core/services/app-notification.service';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {ManagementLoadRetry} from './management-load-retry';
import {PendingJoinRequests} from './pending-join-requests';
import {communityCatalogChanges} from '@core/services/message-board-native-changes';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {CommunityListPresence} from '@core/services/community-list-presence.service';
import {CommunityRulesService} from '@core/services/community-rules.service';
import {canOpenManagementSection} from '@core/services/community-management-access';
import {CommunityRulesGateComponent} from '@shared/components/community-rules-gate.component';
import {CommunityCard} from '@shared/components/community-card/community-card.component';
import {HlmCollapsibleImports} from '@spartan-ng/helm/collapsible';
import {HlmSidebarImports, HlmSidebarService} from '@spartan-ng/helm/sidebar';
import {SidebarSwipe} from '@core/directives/sidebar-swipe.directive';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, linkedSignal, signal, untracked, viewChild, ElementRef} from '@angular/core';
import {ActivatedRoute, NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet} from '@angular/router';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {CommunityAccessEvents} from '@core/services/community-access-events';
import {MessageBoardService} from '@core/services/message-board.service';
import {filter} from 'rxjs';
import {CommunityCapabilitiesClient} from '@core/services/community-capabilities-client';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideTrash2, lucideChartNoAxesCombined, lucideSmile, lucideArrowLeft, lucideChevronRight, lucideHash, lucideFolder, lucideTicket, lucidePalette, lucideShield, lucideHistory, lucideFlag, lucideUsers, lucideSlidersHorizontal, lucideListChecks, lucideGavel} from '@ng-icons/lucide';
import {HIDE_STORY_RINGS} from '@shared/components/user-display/user-display';
import {CommunityManagementContext, ManagementSidebarMemory, MANAGEMENT_ACCESS_REDIRECT} from './community-management-context';

@Component({
  selector: 'app-community-management',
  imports: [HlmDialogImports, HlmInputImports, SkeletonLayout, CommunityRulesGateComponent, CommunityCard, HlmCollapsibleImports, HlmSidebarImports, SidebarSwipe, RouterLink, RouterLinkActive, RouterOutlet, HlmButtonImports, NgIcon],
  providers: [CommunityManagementContext, PendingJoinRequests, {provide:HIDE_STORY_RINGS, useValue:true}],
  viewProviders: [provideIcons({lucideTrash2, lucideChartNoAxesCombined, lucideSmile, lucideArrowLeft, lucideChevronRight, lucideHash, lucideFolder, lucideTicket, lucidePalette, lucideShield, lucideHistory, lucideFlag, lucideUsers, lucideSlidersHorizontal, lucideListChecks, lucideGavel})],
  templateUrl: './community-management.component.html',
  styleUrls: ['../../shared/styles/sidebar-category.scss', './community-management.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityManagementComponent {
  private readonly accessRetry = new ManagementLoadRetry();
  readonly rulesContentVisible = linkedSignal<{community: string | undefined; blocked: boolean}, boolean>({
    source: () => ({community: this.context.community()?.community_id, blocked: this.rulesGate.blocked()}),
    computation: (current, previous) => !current.blocked || (!!current.community && current.community === previous?.source.community && previous.value),
  });
  protected readonly pendingJoins = inject(PendingJoinRequests);
  readonly rulesGate = inject(CommunityRulesService);
  protected readonly context = inject(CommunityManagementContext);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly client = inject(CommunityCapabilitiesClient);
  protected readonly boards = inject(MessageBoardService);
  protected readonly communityPresence = inject(CommunityListPresence);
  private readonly destroy = inject(DestroyRef);
  private readonly navigation = toSignal(this.router.events.pipe(filter(event => event instanceof NavigationEnd)));
  protected readonly capabilities = this.context.capabilities;
  protected readonly accessBusy = signal(false);
  private readonly accessEvents = inject(CommunityAccessEvents);
  private readonly memory = inject(ManagementSidebarMemory);
  private readonly sidebarState = computed(() => this.memory.forScope(this.context.scope()));
  private readonly sidebarPermissions = computed(() => {
    const access = this.capabilities();
    return access === null ? this.sidebarState().permissions :
      access.kind === 'capabilities' ? access.effective_permissions : null;
  });
  protected expanded(key: string): boolean {
    return !this.sidebarState().collapsed().has(key);
  }
  protected setExpanded(key: string, open: boolean): void {
    const collapsed = this.sidebarState().collapsed;
    if (collapsed().has(key) === !open) return;
    const next = new Set(collapsed());
    if (open) next.delete(key);
    else next.add(key);
    collapsed.set(next);
  }
  protected readonly roleSubmenu = computed(() => {
    const permissions = this.sidebarPermissions();
    return permissions !== null && (BigInt(permissions) & (1n << 21n)) !== 0n ? [
      {path: 'channels', label: 'Channel access', icon: 'lucideHash'},
      {path: 'categories', label: 'Category access', icon: 'lucideFolder'},
    ] : [];
  });
  protected readonly roleSettingsActive = computed(() => {
    this.navigation();
    const path = this.route.snapshot.firstChild?.url.map(segment => segment.path).join('/') ?? '';
    return path === 'roles/channels' || path.startsWith('roles/channels/') || path === 'roles/categories' || path.startsWith('roles/categories/');
  });
  protected readonly reportSubmenu = computed(() => {
    const permissions = this.sidebarPermissions();
    if (permissions === null) return [];
    const bits = BigInt(permissions), has = (bit: number) => (bits & (1n << BigInt(bit))) !== 0n;
    return [
      {path: 'definitions', label: 'Punishment configurations', icon: 'lucideSlidersHorizontal', allowed: has(33)},
      {path: 'types', label: 'Report Types', icon: 'lucideListChecks', allowed: has(27)},
      {path: 'punishments', label: 'Punishments', icon: 'lucideGavel', allowed: has(25) && has(28)},
    ].filter(item => item.allowed);
  });
  protected readonly reportSettingsActive = computed(() => {
    this.navigation();
    const path = this.route.snapshot.firstChild?.url.map(segment => segment.path).join('/') ?? '';
    return ['reports/definitions', 'reports/types', 'reports/punishments', 'reports/appeals'].includes(path);
  });
  private activeScope: ReturnType<CommunityManagementContext['scope']> = null;
  private generation = 0;
  private accessEpoch = 0;
  private sectionEpoch = 0;
  private refreshRequested = false;
  protected readonly sidebar = inject(HlmSidebarService);
  protected readonly content = viewChild<ElementRef<HTMLElement>>('content');
  private readonly allSections = [
    {path: 'invites', label: 'Invite Management', icon: 'lucideTicket'},
    {path: 'rules', label: 'Rules & Terms', icon: 'lucideListChecks'},
    {path: 'display', label: 'Display & Accessibility', icon: 'lucidePalette'},
    {path: 'emojis', label: 'Emojis & soundbites', icon: 'lucideSmile'},
    {path: 'roles', label: 'Roles & Access', icon: 'lucideShield'},
    {path: 'audit', label: 'Community History', icon: 'lucideHistory'},
    {path: 'reports', label: 'Reports & Punishments', icon: 'lucideFlag'},
    {path: 'members', label: 'User Management', icon: 'lucideUsers'},
    {path: 'insights', label: 'Community Insights', icon: 'lucideChartNoAxesCombined'},
  ];
  protected readonly sections = computed(() => {
    const permissions = this.sidebarPermissions();
    if (permissions === null) return [];
    const bits = BigInt(permissions);
    const has=(position:number)=>(bits&(1n<<BigInt(position)))!==0n;
    return this.allSections.filter(section => canOpenManagementSection(section.path, has)).map(section => {
      let destination=section.path;
      if(section.path==='reports'&&!has(25)){
        if(has(34))destination='reports/appeals';
        else if(has(27))destination='reports/types';
        else if(has(33))destination='reports/definitions';
      }
      return {...section,destination,commands:['/a/c', this.context.scope()?.id, 'community-management',...destination.split('/')]};
    });
  });
  protected readonly categories = computed(() => {
    // Keep the existing route fallback order independent of sidebar grouping.
    const visible = new Map(this.sections().map(section => [section.path, section]));
    return [
      {label: 'Community', paths: ['invites', 'rules', 'display', 'emojis']},
      {label: 'Administration', paths: ['members', 'roles', 'reports']},
      {label: 'Activity', paths: ['audit', 'insights']},
    ].map(({label, paths}) => ({
      label, sections: paths.flatMap(path => visible.get(path) ?? []),
    })).filter(category => category.sections.length > 0);
  });
  protected readonly contentAllowed = computed(() => {
    this.navigation();
    const value=this.capabilities();if(!value)return false;
    const path=this.route.snapshot.firstChild?.url.map(segment=>segment.path).join('/')??'';
    if(!this.sections().some(section=>section.path===path.split('/')[0]))return false;
    if(value.kind!=='capabilities')return true;
    const has=(position:number)=>(BigInt(value.effective_permissions)&(1n<<BigInt(position)))!==0n;
    if(path==='roles/channels'||path.startsWith('roles/channels/')||path==='roles/categories'||path.startsWith('roles/categories/'))return has(18)&&has(21);
    if(path==='reports/punishments')return has(28)&&has(25);
    if(path==='reports/appeals')return has(34);
    if(path==='reports/definitions')return has(33);
    if(path==='reports/types')return has(27);
    if(path==='reports'||path.startsWith('reports/'))return has(25);
    return true;
  });
  private readonly ownership = inject(CommunityOwnershipService);
  private readonly notifications = inject(AppNotificationService);
  private readonly ownershipRevision = computed(()=>{
    const access=this.capabilities();
    return access?.kind==='capabilities' ? access.policy_revision : null;
  });
  protected readonly ownerScope = signal<ReturnType<CommunityManagementContext['scope']>>(null);
  protected readonly confirming = signal(false);
  protected readonly confirmation = signal('');
  protected readonly deleting = signal(false);
  protected readonly deletionError = signal<string | null>(null);

  protected cancelDeletion(): void {
    this.confirming.set(false);
    this.deletionError.set(null);
    this.confirmation.set('');
  }

  protected async deleteCommunity(): Promise<void> {
    const scope=this.context.scope();
    if(!scope || scope!==this.ownerScope() || !this.confirming() || this.confirmation()!=='DELETE' ||
       this.deleting() || this.context.prototype.busy())return;
    this.deleting.set(true);
    this.deletionError.set(null);
    try {
      const deleted=await this.context.prototype.deleteCommunity(scope.id);
      if(deleted){
        this.cancelDeletion();
        await this.router.navigate(['/community-hub'],{replaceUrl:true});
        this.notifications.sendAppNotification({level:'success',message:'Community deleted.'});
      }else{
        const message=this.context.prototype.error() ?? 'Could not confirm community deletion.';
        if(this.confirming() && scope===this.ownerScope()){
          this.confirmation.set('');
          this.deletionError.set(message);
        }else{
          this.notifications.sendAppNotification({level:'error',message});
        }
      }
    }finally{
      this.deleting.set(false);
    }
  }

  constructor() {
    effect(onCleanup=>{
      const scope=this.context.scope(),revision=this.ownershipRevision();
      this.ownerScope.set(null);
      this.cancelDeletion();
      if(!scope || !revision)return;
      let active=true;
      onCleanup(()=>{active=false;});
      void this.ownership.status(scope.id).then(status=>{
        if(active && scope===this.context.scope() && status.can_transfer)this.ownerScope.set(scope);
      }).catch(()=>{/* Ownership must be verified before offering deletion. */});
    });
    effect(() => {
      if (this.reportSettingsActive()) untracked(() => this.setExpanded('reports', true));
      if (this.roleSettingsActive()) untracked(() => this.setExpanded('roles', true));
    });
    effect(onCleanup => {
      if (this.context.scope()) untracked(() => onCleanup(this.boards.watchManagementAccess()));
    });
    communityCatalogChanges(() => this.context.scope()?.id).pipe(takeUntilDestroyed()).subscribe(() => {
      ++this.accessEpoch;
      void this.refreshAccess();
    });
    this.accessEvents.changes.pipe(takeUntilDestroyed()).subscribe(change => {
      const scope = this.context.scope();
      const profile = this.context.prototype.profile();
      if (!scope || !profile || profile.identity_id !== change.identity ||
          profile.device_id !== change.device || profile.network_id !== change.network) return;
      ++this.accessEpoch;
      if (change.reason !== 'resync') {
        ++this.generation;
        this.refreshRequested = false;
        this.accessBusy.set(false);
        this.capabilities.set({kind: 'error', code: 'unauthorized'});
        this.redirectToAllowedSection(scope.id);
      } else void this.refreshAccess();
    });
    effect(() => {
      const community = this.context.prototype.activeCommunity();
      if (!this.context.requestedId() && community && this.context.ui.unlocked()) {
        void this.router.navigate(['/a/c', community.community_id, 'community-management',
          community.can_edit_branding ? 'display' : 'invites'], {replaceUrl: true});
      }
    });
    effect(() => {
      const scope=this.context.scope();this.navigation();
      untracked(() => {
        if(scope!==this.activeScope){this.activeScope=scope;this.sectionEpoch=this.accessEpoch;++this.generation;this.refreshRequested=false;this.capabilities.set(null);this.accessBusy.set(false);}
        if(scope)void this.refreshAccess();
      });
    });
  }
  protected async refreshAccess():Promise<void>{
    const scope=this.context.scope();if(!scope)return;
    if(this.accessBusy()){this.refreshRequested=true;return;}
    const generation=this.generation;
    const epoch=this.accessEpoch;
    this.refreshRequested=false;
    this.accessRetry.cancel();
    this.accessBusy.set(true);
    const value=await this.client.read(scope.id);
    if(this.destroy.destroyed||scope!==this.context.scope()||generation!==this.generation)return;
    this.accessBusy.set(false);
    // A hint received during this read may represent newer native state.
    if(epoch===this.accessEpoch){
      const previous = this.capabilities();
      const sidebar = this.sidebarState();
      sidebar.permissions = value.kind === 'capabilities' ? value.effective_permissions : null;
      sidebar.revision = this.accessEvents.revision;
      this.capabilities.set(value);
      if (value.kind === 'error' && value.code === 'unavailable') {
        this.accessRetry.schedule(() => {
          if (this.context.scope() === scope) void this.refreshAccess();
        });
      } else {
        this.accessRetry.reset();
      }
      this.redirectToAllowedSection(scope.id);
      if (this.contentAllowed() && previous?.kind === 'capabilities' && value.kind === 'capabilities' &&
          (previous.policy_revision !== value.policy_revision)) {
        this.context.notifyPolicyChange();
      }
      if (this.contentAllowed() && value.kind === 'capabilities' && this.sectionEpoch !== epoch) {
        this.sectionEpoch = epoch;
        this.context.notifyResync();
      }
    }
    if(this.refreshRequested)void this.refreshAccess();
  }
  private redirectToAllowedSection(communityId:string):void {
    // A late access read must not replace an in-flight user navigation.
    // NavigationEnd already refreshes authority for the destination.
    if(this.destroy.destroyed||this.router.currentNavigation())return;
    const path=this.route.snapshot.firstChild?.url.map(segment=>segment.path).join('/')??'';
    const selected=this.sections().find(section=>section.path===path.split('/')[0]);
    const target=selected??this.sections()[0];
    if(!target){
      if(this.capabilities()?.kind==='capabilities')void this.router.navigate(['/message-boards'],{replaceUrl:true,info:MANAGEMENT_ACCESS_REDIRECT});
      return;
    }
    const query=this.router.parseUrl(this.router.url).queryParams;
    if(!this.contentAllowed()||!selected||path===selected.path&&selected.destination!==path){
      void this.router.navigate(['/a/c', communityId, 'community-management',...target.destination.split('/')],{replaceUrl:true,info:!this.contentAllowed()?MANAGEMENT_ACCESS_REDIRECT:undefined,queryParams:query});
    }
  }
  protected sectionOpened(): void {
    this.sidebar.setOpenMobile(false);
    this.content()?.nativeElement.focus();
  }
  protected skipToContent(event: Event): void {
    event.preventDefault();
    this.content()?.nativeElement.focus();
  }
}
