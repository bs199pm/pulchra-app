import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {AppNotificationService} from '@core/services/app-notification.service';
import {reportError} from '@core/services/report-error';
import {CommunityCurrentJoinComponent} from './community-current-join.component';
import {CommunityInvitePolicyComponent} from './community-invite-policy.component';
import {InvitePolicy,invitePermitted} from '@core/services/community-invite-policy-client';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, inject, LOCALE_ID, signal, TemplateRef, viewChild} from '@angular/core';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {DOCUMENT, DatePipe, formatDate} from '@angular/common';
import {FormControl, FormGroup, ReactiveFormsModule} from '@angular/forms';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmPopoverImports} from '@spartan-ng/helm/popover';
import {provideBrnPopoverDefaultOptions} from '@spartan-ng/brain/popover';
import {HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink} from '@spartan-ng/helm/pagination';
import {HlmTableImports} from '@spartan-ng/helm/table';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideChevronLeft, lucideChevronRight, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideListFilter, lucidePlus, lucideCopy, lucideCheck, lucideTrash2, lucideSearch} from '@ng-icons/lucide';
import {CellContext, ColumnDef, createSortedRowModel, FlexRender, injectTable, rowSortingFeature, SortingState, sortFn_basic, sortFn_text, tableFeatures} from '@tanstack/angular-table';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {PROTOTYPE_CLIENT, CommunityInviteSummary, CommunitySummary} from '@core/interfaces/prototype-api';
import {CommunityInviteDialog} from '@shared/components/community-invite-dialog/community-invite-dialog.component';
import {CommunityManagementContext} from './community-management-context';
import {listenStandardLibrary} from '@core/services/standard-library-events';
import type {BoardUser} from '@core/interfaces/message-board';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
const inviteTableFeatures = tableFeatures({rowSortingFeature, sortedRowModel: createSortedRowModel()});
type InviteCell = TemplateRef<{$implicit: CellContext<typeof inviteTableFeatures, CommunityInviteSummary, unknown>}>;
@Component({
  selector: 'app-community-invites',
  host: {class: 'table-page'},
  imports: [HlmInputGroupImports, SkeletonLayout, HlmTooltipImports, NgIcon, ReactiveFormsModule, HlmSelectImports, HlmPopoverImports, HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink, HlmTableImports, FlexRender, UserDisplay, CommunityCurrentJoinComponent, CommunityInviteDialog, CommunityInvitePolicyComponent, DatePipe, HlmButtonImports],
  providers: [provideBrnPopoverDefaultOptions({role: undefined}), provideIcons({lucideSearch, lucideChevronLeft, lucideChevronRight, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideListFilter, lucidePlus, lucideCopy, lucideCheck, lucideTrash2})],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./management-section.css', '../../shared/styles/collapsible-tables.css'],
  styles: [`
    :host { gap:1.5rem; }
    :host > app-community-invite-policy, :host > .error { flex:none; }
    .copy-icons { display:grid; }
    .copy-icons ng-icon { grid-area:1 / 1; transition:opacity 160ms ease, transform 160ms ease; }
    .copy-check { opacity:0; transform:scale(.75); color:#fff; }
    .copied .copy-check { opacity:1; transform:scale(1); }
    .copied .copy-original { opacity:0; transform:scale(.75); }
    @media (prefers-reduced-motion:reduce) { .copy-icons ng-icon { transition:none; } }
  `],
  templateUrl: './community-invites.component.html',
})
export class CommunityInvitesComponent {
  protected readonly collapsed = signal(false);
  private readonly context = inject(CommunityManagementContext);
  private readonly client = inject(PROTOTYPE_CLIENT);
  private readonly appNotifications = inject(AppNotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly locale = inject(LOCALE_ID);
  private refreshEpoch = 0;
  private refreshRequested = false;
  protected readonly loadError = signal<string | null>(null);
  protected readonly canRemove = computed(() => {
    const access = this.context.capabilities();
    return access?.kind === 'capabilities' && (BigInt(access.effective_permissions) & (1n << 14n)) !== 0n;
  });
  protected readonly inviteCommunity = signal<CommunitySummary | null>(null);
  protected readonly canManageSlug = computed(() => {
    const access=this.context.capabilities();
    return access?.kind==='capabilities' && (BigInt(access.effective_permissions) & (1n<<15n))!==0n;
  });
  protected slug(invite:CommunityInviteSummary):string|undefined {
    return /^https:\/\/pulchra\.mors\/join\/([a-z0-9-]{3,32})$/.exec(invite.invite_uri)?.[1];
  }
  protected async switchSlugMode(invite:CommunityInviteSummary):Promise<void>{
    const slug=this.slug(invite);
    if(!slug||invite.revoked||this.busy()||!this.canManageSlug()||!this.canCreateInvite())return;
    const mode=invite.approval_mode==='automatic'?'approval_required':'automatic';
    await this.run(async id=>{
      const rows=await this.client.createCommunityInvite(id,null,null,mode,slug);
      return ()=>this.invites.set(rows);
    },'The permanent link could not be updated.');
  }
  protected readonly canCreateInvite = computed(() => {
    const policy = this.extended();
    const access = this.context.capabilities();
    return access?.kind === 'capabilities' && (BigInt(access.effective_permissions) & (1n << 13n)) !== 0n
      && !!this.context.community() && !!policy?.enabled && (policy.allow_approval_required || policy.allow_automatic);
  });
  protected readonly invites = signal<readonly CommunityInviteSummary[]>([]);
  protected readonly loading = signal(false);
  protected readonly loaded = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly copiedInvites = signal<ReadonlySet<string>>(new Set());
  private readonly copyTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly now = signal(Date.now());
  protected readonly page = signal(0);
  protected readonly filters = new FormGroup({search: new FormControl('', {nonNullable:true}), type: new FormControl('', {nonNullable:true}), status: new FormControl('', {nonNullable:true})});
  private readonly filterValue = toSignal(this.filters.valueChanges, {initialValue:this.filters.getRawValue()});
  protected readonly typeLabel = (value: unknown): string => ({automatic:'Auto-join',approval_required:'Approval required'} as Record<string,string>)[String(value)] ?? 'All types';
  protected readonly stateLabel = (value: unknown): string => ({active:'Active',revoked:'Revoked',expired:'Expired',exhausted:'Fully used',disabled:'Disabled'} as Record<string,string>)[String(value)] ?? 'All statuses';
  protected readonly filtered = computed(() => {
    const filter=this.filterValue(), tokens=(filter.search ?? '').toLowerCase().trim().split(/\s+/).filter(Boolean);
    return this.invites().filter(invite => {
      if (filter.type && invite.approval_mode !== filter.type || filter.status && this.status(invite) !== filter.status) return false;
      const text=[invite.creator_name || 'Unknown user',invite.creator_identity,invite.invite_id,this.typeLabel(invite.approval_mode),this.statusLabel(invite),
        invite.use_count,invite.use_limit ?? 'Unlimited',invite.expires_at_unix_ms === null ? 'Never' : formatDate(invite.expires_at_unix_ms,'mediumDate',this.locale)].join(' ').toLowerCase();
      return tokens.every(token => text.includes(token));
    });
  });
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.filtered().length / 25)));
  protected readonly currentPage = computed(() => Math.min(this.page(), this.pages() - 1));
  private readonly creatorCell=viewChild<InviteCell>('creatorCell');
  private readonly typeCell=viewChild<InviteCell>('typeCell');
  private readonly joinsCell=viewChild<InviteCell>('joinsCell');
  private readonly expiresCell=viewChild<InviteCell>('expiresCell');
  private readonly statusCell=viewChild<InviteCell>('statusCell');
  private readonly actionsCell=viewChild<InviteCell>('actionsCell');
  private readonly columns:ColumnDef<typeof inviteTableFeatures,CommunityInviteSummary>[]=[
    {id:'creator',header:'Created by',accessorFn:invite=>invite.creator_name || 'Unknown user',sortFn:sortFn_text,cell:()=>this.creatorCell()},
    {id:'type',header:'Type',accessorFn:invite=>this.typeLabel(invite.approval_mode),sortFn:sortFn_text,cell:()=>this.typeCell()},
    {id:'joins',header:'Joins',accessorKey:'use_count',sortFn:sortFn_basic,cell:()=>this.joinsCell()},
    {id:'expires',header:'Expires',accessorFn:invite=>invite.expires_at_unix_ms ?? Infinity,sortFn:sortFn_basic,cell:()=>this.expiresCell()},
    {id:'status',header:'Status',accessorFn:invite=>this.statusLabel(invite),sortFn:sortFn_text,cell:()=>this.statusCell()},
    {id:'actions',header:'Actions',enableSorting:false,cell:()=>this.actionsCell()},
  ];
  protected readonly sorting=signal<SortingState>([]);
  protected readonly table=injectTable(()=>({features:inviteTableFeatures,columns:this.columns,data:this.filtered(),getRowId:(invite:CommunityInviteSummary)=>invite.invite_id,
    enableMultiSort:false,enableSortingRemoval:false,sortDescFirst:false,state:{sorting:this.sorting()},
    onSortingChange:update=>{this.sorting.update(current=>typeof update==='function'?update(current):update);this.page.set(0);},
  }));
  protected readonly visible = computed(() => this.table.getRowModel().rows.slice(this.currentPage()*25,(this.currentPage()+1)*25));
  protected readonly creators = computed(() => new Map(this.invites().map(invite => [invite.invite_id, {
    userID: invite.creator_identity ?? '',
    username: '',
    displayName: invite.creator_name || 'Unknown user',
    status: 'offline',
  } satisfies BoardUser])));
  constructor() {
    this.filters.valueChanges.pipe(takeUntilDestroyed()).subscribe(()=>this.page.set(0));
    this.context.resyncs.pipe(takeUntilDestroyed()).subscribe(() => void this.load());
    const update = () => {
      if (this.document.visibilityState === 'hidden') return;
      this.now.set(Date.now());
      if (!this.loading() && !this.busy()) void this.load();
    };
    let closed=false,stop:(()=>void)|undefined;
    void listenStandardLibrary<{topics:number}>('pulchra-native-changed',event=>{
      if(event.payload.topics&2)update();
    }).then(value=>{if(closed)value();else stop=value;});
    this.document.addEventListener('visibilitychange', update);
    this.destroyRef.onDestroy(() => {
      closed=true;stop?.();
      for (const timer of this.copyTimers.values()) clearTimeout(timer);
      this.document.removeEventListener('visibilitychange', update);
    });
    void this.load();
  }
  private readonly policyEditor=viewChild(CommunityInvitePolicyComponent);
  protected readonly extended=signal<InvitePolicy|null>(null);
  hasUnsavedChanges(): boolean { return !!this.context.scope() && !!this.policyEditor()?.hasUnsavedChanges(); }
  protected createInvite(): void {
    if (!this.busy() && this.canCreateInvite()) this.inviteCommunity.set(this.context.community());
  }
  protected closeInvite(): void {
    this.inviteCommunity.set(null);
    void this.load();
  }
  protected status(invite: CommunityInviteSummary): string {
    if (invite.revoked) return 'revoked';
    if (invite.expires_at_unix_ms !== null && invite.expires_at_unix_ms <= this.now()) return 'expired';
    if (invite.use_limit !== null && invite.use_count >= invite.use_limit) return 'exhausted';
    const extended=this.extended();if(!extended)return 'disabled';if(!invitePermitted(extended,invite.approval_mode==='automatic',invite.issued_at_unix_ms,invite.expires_at_unix_ms,invite.use_limit))return 'disabled';
    return 'active';
  }
  protected statusLabel(invite: CommunityInviteSummary): string {
    return ({active: 'Active', revoked: 'Revoked', expired: 'Expired', exhausted: 'Fully used', disabled: 'Disabled'} as Record<string, string>)[this.status(invite)];
  }
  protected async load(): Promise<void> {
    const scope = this.context.scope();
    if (!scope || this.destroyRef.destroyed) return;
    if (this.document.visibilityState === 'hidden' || this.busy() || this.loading()) {
      this.refreshRequested = true;
      ++this.refreshEpoch;
      return;
    }
    const epoch = ++this.refreshEpoch;
    this.refreshRequested = false;
    this.loading.set(true);
    try {
      const invites = await this.client.listCommunityInvites(scope.id);
      if (this.destroyRef.destroyed || this.context.scope() !== scope || epoch !== this.refreshEpoch) return;
      this.invites.set(invites);
      this.loaded.set(true);
      this.loadError.set(null);
    } catch (caughtError) {reportError(caughtError,'community-invites.component.ts:160');
      if (!this.destroyRef.destroyed && this.context.scope() === scope && epoch === this.refreshEpoch) {
        this.loadError.set('Invite links could not be updated. Retrying automatically.');
      }
    } finally {
      if (!this.destroyRef.destroyed && this.context.scope() === scope) {
        this.loading.set(false);
        if (this.refreshRequested && !this.busy()) void this.load();
      }
    }
  }
  protected async remove(invite: CommunityInviteSummary): Promise<void> {
    const scope = this.context.scope();
    const current = this.invites().find(row => row.invite_id === invite.invite_id);
    const canRemove = this.canRemove();
    if (!scope || !current || this.busy() || current.revoked && !canRemove) return;
    await this.run(async id => {
      if (!current.revoked) {
        const revoked = await this.client.revokeCommunityInvite(id, current.invite_id);
        if (this.destroyRef.destroyed || this.context.scope() !== scope) return () => {};
        this.invites.set(revoked);
      }
      if (!canRemove) return () => { this.appNotifications.sendAppNotification({level: 'success', message: 'Invite link revoked.'}); };
      const invites = await this.client.removeCommunityInvite(id, current.invite_id);
      return () => { this.invites.set(invites); this.page.set(this.currentPage()); this.appNotifications.sendAppNotification({level: 'success', message: 'Invite link deleted.'}); };
    }, 'The invite could not be deleted. Its status will update automatically.');
  }
  protected async copy(invite: CommunityInviteSummary): Promise<void> {
    const scope = this.context.scope();
    if (!scope || !invite.invite_uri || this.status(invite) !== 'active') return;
    try {
      await navigator.clipboard.writeText(invite.invite_uri);
      if (this.destroyRef.destroyed || this.context.scope() !== scope) return;
      this.error.set(null);
      const id = invite.invite_id;
      clearTimeout(this.copyTimers.get(id));
      this.copiedInvites.update(ids => new Set(ids).add(id));
      this.copyTimers.set(id, setTimeout(() => {
        this.copiedInvites.update(ids => { const next = new Set(ids); next.delete(id); return next; });
        this.copyTimers.delete(id);
      }, 1500));
    }
    catch (caughtError) {reportError(caughtError,'community-invites.component.ts:199'); if (!this.destroyRef.destroyed && this.context.scope() === scope) this.error.set('The link could not be copied. Check clipboard access and try again.'); }
  }
  private async run(operation: (id: string) => Promise<() => void>, message: string): Promise<void> {
    const scope = this.context.scope();
    if (!scope || this.busy()) return;
    ++this.refreshEpoch;
    this.refreshRequested ||= this.loading();
    this.busy.set(true); this.error.set(null);
    try { const apply = await operation(scope.id); if (!this.destroyRef.destroyed && this.context.scope() === scope) apply(); }
    catch (caughtError) {reportError(caughtError,'community-invites.component.ts:208'); if (!this.destroyRef.destroyed && this.context.scope() === scope) this.error.set(message); }
    finally {
      if (!this.destroyRef.destroyed && this.context.scope() === scope) {
        this.busy.set(false);
        if (this.refreshRequested && !this.loading()) void this.load();
      }
    }
  }
}
