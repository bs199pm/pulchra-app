import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {DatePipe} from '@angular/common';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {reportError} from '@core/services/report-error';
import {debounceTime, merge} from 'rxjs';
import {lucideArrowUp, lucideArrowDown, lucideSearch} from '@ng-icons/lucide';
import {HlmPopoverImports} from '@spartan-ng/helm/popover';
import {provideBrnPopoverDefaultOptions} from '@spartan-ng/brain/popover';
import {HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink} from '@spartan-ng/helm/pagination';
import {HlmTableImports} from '@spartan-ng/helm/table';
import {CellContext, ColumnDef, FlexRender, injectTable, rowSortingFeature, SortingState, tableFeatures} from '@tanstack/angular-table';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, TemplateRef, untracked, viewChild} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {ActivatedRoute, RouterLink} from '@angular/router';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideChevronLeft, lucideChevronRight, lucideListFilter, lucideHash, lucideFolder, lucideShield, lucideTicket, lucideGlobe, lucideSettings, lucideHistory, lucidePlus, lucidePencil, lucideTrash2, lucideUserPlus, lucideUserMinus, lucideArrowUpDown, lucideArrowRightLeft, lucideLink, lucideUnlink, lucideRotateCcw} from '@ng-icons/lucide';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import {UserService} from '@core/services/user.service';
import {UserDisplayComponent, UserDisplaySnapshot} from '@shared/components/user-display/user-display';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {CommunityManagementContext} from './community-management-context';
import {AuditCategory, AuditFilter, AuditPage, AuditRow, AuditSort, CommunityAuditClient} from '@core/services/community-audit-client';

const AUDIT_SUBJECTS: Record<string, {label: string; icon: string}> = {
  member: {label: 'Member', icon: 'lucideUserMinus'},
  bot: {label: 'Bot', icon: 'lucideShield'},
  channel: {label: 'Message board', icon: 'lucideHash'},
  category: {label: 'Channel group', icon: 'lucideFolder'},
  role: {label: 'Role', icon: 'lucideShield'},
  overwrite: {label: 'Access permissions', icon: 'lucideShield'},
  invite: {label: 'Invite policy', icon: 'lucideTicket'},
  community: {label: 'Community', icon: 'lucideGlobe'},
  policy: {label: 'Policy', icon: 'lucideSettings'},
};
const AUDIT_ACTIONS: Record<string, {label: string; icon: string; tone: string}> = {
  leave: {label: 'Left community', icon: 'lucideUserMinus', tone: 'removed'},
  install: {label: 'Approved', icon: 'lucideUserPlus', tone: 'created'},
  install_member: {label: 'Approved', icon: 'lucideUserPlus', tone: 'created'},
  revoke: {label: 'Revoked', icon: 'lucideUserMinus', tone: 'removed'},
  permissions: {label: 'Permissions updated', icon: 'lucidePencil', tone: 'modified'},
  cleanup: {label: 'Deletion requested', icon: 'lucideTrash2', tone: 'deleted'},
  create: {label: 'Created', icon: 'lucidePlus', tone: 'created'},
  update: {label: 'Updated', icon: 'lucidePencil', tone: 'modified'},
  delete: {label: 'Deleted', icon: 'lucideTrash2', tone: 'deleted'},
  remove: {label: 'Deleted', icon: 'lucideTrash2', tone: 'deleted'},
  assign: {label: 'Assigned', icon: 'lucideUserPlus', tone: 'created'},
  unassign: {label: 'Unassigned', icon: 'lucideUserMinus', tone: 'removed'},
  reorder: {label: 'Reordered', icon: 'lucideArrowUpDown', tone: 'modified'},
  move: {label: 'Moved', icon: 'lucideArrowRightLeft', tone: 'modified'},
  sync: {label: 'Synced', icon: 'lucideLink', tone: 'modified'},
  unsync: {label: 'Unsynced', icon: 'lucideUnlink', tone: 'modified'},
  set: {label: 'Updated', icon: 'lucidePencil', tone: 'modified'},
  reset: {label: 'Reset', icon: 'lucideRotateCcw', tone: 'modified'},
  convert_legacy: {label: 'Access converted', icon: 'lucidePencil', tone: 'modified'},
  discovery: {label: 'Updated', icon: 'lucidePencil', tone: 'modified'},
  policy: {label: 'Updated', icon: 'lucidePencil', tone: 'modified'},
};

const auditTableFeatures = tableFeatures({rowSortingFeature});
type AuditCellTemplate = TemplateRef<{$implicit: CellContext<typeof auditTableFeatures, AuditRow, unknown>}>;

@Component({
  selector: 'app-community-audit',
  imports: [DatePipe, HlmInputGroupImports, SkeletonLayout, HlmPopoverImports, HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink, HlmTableImports, FlexRender, HlmSelectImports, ReactiveFormsModule, RouterLink, HlmButtonImports, UserDisplayComponent, NgIcon, MediaDisplay],
  providers: [provideBrnPopoverDefaultOptions({role: undefined}), provideIcons({lucideSearch, lucideArrowUp, lucideArrowDown, lucideChevronLeft, lucideChevronRight, lucideListFilter, lucideHash, lucideFolder, lucideShield, lucideTicket, lucideGlobe, lucideSettings, lucideHistory, lucidePlus, lucidePencil, lucideTrash2, lucideUserPlus, lucideUserMinus, lucideArrowUpDown, lucideArrowRightLeft, lucideLink, lucideUnlink, lucideRotateCcw})],
  templateUrl: './community-audit.component.html',
  styleUrls: ['./management-section.css', './community-audit.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityAuditComponent {
  private readonly roles = inject(CommunityRoleCatalogService);
  protected readonly roleIcons = inject(CommunityRoleIconsService);
  protected readonly auditCategoryLabel = (value: unknown): string => { return ({"all": "All policy changes", "roles": "Roles", "channels": "Channels & categories", "invites": "Invite policy", "community": "Community policy"} as Record<string, string>)[String(value)] ?? ''; };
  protected readonly context = inject(CommunityManagementContext);
  private readonly route = inject(ActivatedRoute);
  private readonly parameters = toSignal(this.route.queryParamMap, {initialValue: this.route.snapshot.queryParamMap});
  private readonly client = inject(CommunityAuditClient);
  protected readonly communityProfiles = inject(CommunityProfileService);
  private readonly profiles = inject(UserService);
  private readonly boards = inject(MessageBoardService);
  private readonly destroy = inject(DestroyRef);
  protected readonly page = signal<AuditPage | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly history = signal<(string | null)[]>([]);
  private cursor: string | null = null;
  private readonly typeCell = viewChild<AuditCellTemplate>('typeCell');
  private readonly actionCell = viewChild<AuditCellTemplate>('actionCell');
  private readonly userCell = viewChild<AuditCellTemplate>('userCell');
  private readonly targetCell = viewChild<AuditCellTemplate>('targetCell');
  private readonly columns: ColumnDef<typeof auditTableFeatures, AuditRow>[] = [
    {id: 'type', accessorKey: 'action', header: 'Type', cell: () => this.typeCell()},
    {id: 'action', accessorKey: 'action', header: 'Action', cell: () => this.actionCell()},
    {id: 'user', accessorKey: 'actor_id', header: 'User', cell: () => this.userCell()},
    {id: 'target', accessorKey: 'target_label', header: 'Target', cell: () => this.targetCell()},
  ];
  protected readonly sorting = signal<SortingState>([]);
  protected readonly table = injectTable(() => ({
    features: auditTableFeatures, columns: this.columns,
    data: this.page()?.rows ?? [], getRowId: (row: AuditRow) => row.operation_id,
    manualSorting: true, enableMultiSort: false, enableSortingRemoval: false, sortDescFirst: false,
    state: {sorting: this.sorting()},
    onSortingChange: update => {
      this.sorting.update(current => typeof update === 'function' ? update(current) : update);
      this.apply();
    },
  }));
  protected readonly form = new FormGroup({search: new FormControl('', {nonNullable: true}), actor: new FormControl('', {nonNullable: true, validators: [Validators.pattern(/^pid_[a-z2-7]{52}$/)]}), category: new FormControl<AuditCategory>('all', {nonNullable: true})});
  private readonly selectedActor = signal('');
  private readonly actorIds = signal<string[]>([]);
  protected readonly users = computed(() => {
    if (!this.context.scope()) return [];
    const realtime = this.context.prototype.communityRealtime();
    const ownIdentity = this.context.prototype.profile()?.identity_id;
    const identities = new Set([...realtime.map(user => user.identity_id), ...this.actorIds()]);
    if (ownIdentity) identities.add(ownIdentity);
    if (this.selectedActor()) identities.add(this.selectedActor());
    return [...identities].map(identity => {
      const account = this.communityProfiles.accountID(identity);
      const known = identity === ownIdentity ? this.profiles.myUser() : account ? this.profiles.getUserByID(account) : undefined;
      const name = realtime.find(user => user.identity_id === identity)?.username?.trim();
      const profile: UserDisplaySnapshot = known ?? (name && name !== identity
        ? {displayName: name}
        : {displayName: 'Unknown Account', unknownAccount: true});
      return {identity, profile};
    }).sort((a, b) => (a.profile.displayName || a.profile.username || '').localeCompare(b.profile.displayName || b.profile.username || '') || a.identity.localeCompare(b.identity));
  });
  protected readonly presentations = computed(() => new Map(this.users().map(user => [user.identity, user.profile])));
  private readonly actorLabels = computed(() => this.users().map(user => ({member_id: user.identity,
    text: [user.profile.displayName, user.profile.username].filter(Boolean).join(' '),
  })).sort((a, b) => a.member_id.localeCompare(b.member_id)));
  protected readonly userLabel = (value: unknown): string => {
    if (!value || value === 'all') return 'All users';
    const profile = this.presentations().get(String(value));
    return profile?.displayName || profile?.username || 'Unknown Account';
  };
  private filter: AuditFilter = {actor_id: null, category: 'all'};
  private refreshEpoch = 0;
  private readId = 0;
  constructor() {
    effect(() => {
      if (this.context.scope()) untracked(() => {void this.boards.ensureChannelCatalog().catch((caughtError) => {reportError(caughtError,'community-audit.component.ts:139');return undefined;});});
    });
    effect(onCleanup => {
      this.context.scope();
      const identities = new Set(this.actorIds());
      if (this.selectedActor()) identities.add(this.selectedActor());
      const releases = untracked(() => [...identities].map(identity => this.communityProfiles.retain(identity)));
      onCleanup(() => releases.forEach(release => release()));
    });
    merge(this.form.controls.search.valueChanges.pipe(debounceTime(250)), this.form.controls.category.valueChanges,
      this.form.controls.actor.valueChanges).pipe(takeUntilDestroyed()).subscribe(() => this.apply());
    effect(() => {
      const labels = this.actorLabels();
      untracked(() => {
        if ((this.filter.query?.search || this.filter.query?.sort_by === 'user')
          && JSON.stringify(labels) !== JSON.stringify(this.filter.query.actor_labels)) this.apply();
      });
    });
    merge(this.context.policyChanges, this.context.resyncs).pipe(takeUntilDestroyed()).subscribe(() => {
      ++this.refreshEpoch;
      if (!this.busy()) void this.load();
    });
    effect(() => {this.context.scope(); const parameters = this.parameters(); untracked(() => {
      ++this.readId; ++this.refreshEpoch;
      this.page.set(null); this.busy.set(false); this.error.set(''); this.history.set([]); this.cursor = null;
      this.actorIds.set([]); this.sorting.set([]);
      const actor = parameters.get('actor') ?? '', category = parameters.get('category') ?? 'all';
      this.form.reset({search: '', actor, category: category as AuditCategory}, {emitEvent: false});
      this.selectedActor.set(actor);
      this.filter = {actor_id: actor || null, category: category as AuditCategory};
      void this.load();
    });});
  }
  protected apply(): void {
    if (this.form.invalid) {this.form.markAllAsTouched(); return;}
    const value = this.form.getRawValue(); this.filter = {actor_id: value.actor || null, category: value.category};
    this.selectedActor.set(value.actor);
    const sort = this.sorting()[0];
    this.filter.query = {search: value.search.trim(), sort_by: (sort?.id ?? 'newest') as AuditSort,
      sort_descending: sort?.desc ?? false, actor_labels: this.actorLabels()};
    ++this.refreshEpoch;
    this.page.set(null);
    if (!this.busy()) void this.load();
  }
  protected next(): void {
    const next = this.page()?.next_cursor;
    if (next) void this.load(next, [...this.history(), this.cursor]);
  }
  protected previous(): void {
    const history = this.history();
    if (history.length) void this.load(history[history.length - 1], history.slice(0, -1));
  }
  protected async load(next: string | null = null, history: (string | null)[] = []): Promise<void> {
    const scope = this.context.scope(); if (!scope || this.busy()) return;
    if (this.filter.actor_id !== null && !/^pid_[a-z2-7]{52}$/.test(this.filter.actor_id) || !['all', 'roles', 'channels', 'invites', 'community'].includes(this.filter.category)) {
      this.error.set('Choose a valid category and user before loading history.'); return;
    }
    const epoch = this.refreshEpoch, readId = ++this.readId;
    // Retain keyed rows while refreshing so live changes do not replace the
    // table with its initial loading state.
    this.busy.set(true); this.error.set('');
    const result = await this.client.read(scope.id, this.filter, next);
    if (this.destroy.destroyed || scope !== this.context.scope() || readId !== this.readId) return;
    this.busy.set(false);
    if (epoch !== this.refreshEpoch) {void this.load(); return;}
    if (result.kind === 'audit') {
      this.page.set(result); this.cursor = next; this.history.set(history);
      this.actorIds.update(current => [...new Set([...current, ...result.actor_ids])]);
    } else if (result.code === 'conflict' && next !== null) {
      void this.load();
    } else {
      this.page.set(null);
      this.error.set(result.code === 'activation_required' ? 'Community history is not available for this community yet.' : result.code === 'unauthorized' ? 'Your current membership or device does not allow viewing community history.' : result.code === 'conflict' ? 'Community history changed while loading. Try loading it again.' : 'Community history could not be loaded. Try loading it again.');
    }
  }
  protected targetName(label: string): string {
    if (label.startsWith('cg_')) return this.boards.channelGroups().find(group=>group.channelGroupID===label)?.name ?? label;
    if (label.startsWith('role_')) {
      const [role,member]=label.split(' / ');
      const name=this.roles.getRole(role)?.name ?? role;
      return member ? name+' / '+this.userLabel(member) : name;
    }
    if (label.startsWith('pid_')) return this.userLabel(label);
    return label.replace(/^(?:Role|Message board|Channel group): /, '');}
  protected targetChannel(row: AuditRow) {
    if (!this.context.scope() || !row.target_id) return null;
    return this.boards.boardChannels().find(channel => channel.channelID === row.target_id) ?? null;
  }
  protected action(value: string) {
    const [kind, operation] = value.split('.');
    const subject = value === 'community.discovery'
      ? {label: 'Discoverability', icon: 'lucideGlobe'}
      : value === 'community.cleanup' ? {label: 'Storage cleanup', icon: 'lucideTrash2'} : AUDIT_SUBJECTS[kind] ?? {label: kind.replaceAll('_', ' '), icon: 'lucideHistory'};
    const change = AUDIT_ACTIONS[operation] ?? {label: (operation || 'Changed').replaceAll('_', ' '), icon: 'lucideHistory', tone: 'neutral'};
    return {subject, change};
  }
}
