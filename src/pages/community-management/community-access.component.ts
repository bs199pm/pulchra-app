import {AppNotificationService} from '@core/services/app-notification.service';
import {communityCatalogChanges} from '@core/services/message-board-native-changes';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {TablePaginationComponent} from '@shared/components/table-pagination.component';
import {roleIconUrl} from '@core/interfaces/role-icon';
import {injectConfirmation} from '@shared/components/confirmation/confirmation.service';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {ChannelPresentation} from '@shared/components/channel-presentation/channel-presentation.component';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import {MessageBoardService} from '@core/services/message-board.service';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmToggleGroupImports} from '@spartan-ng/helm/toggle-group';
import {HlmPopoverImports} from '@spartan-ng/helm/popover';
import {BrnCombobox, BrnComboboxAnchor, BrnComboboxContent, BrnComboboxInput, BrnComboboxItem, BrnComboboxList, BrnComboboxTrigger} from '@spartan-ng/brain/combobox';
import {NgTemplateOutlet} from '@angular/common';
import {afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, Injector, signal, TemplateRef, untracked, viewChild} from '@angular/core';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {debounceTime, distinctUntilChanged, map, merge} from 'rxjs';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {ActivatedRoute, RouterLink} from '@angular/router';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmTableImports} from '@spartan-ng/helm/table';
import {HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink} from '@spartan-ng/helm/pagination';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucidePlus, lucideTrash2, lucideListFilter, lucideArrowLeft, lucideChevronLeft, lucideChevronRight, lucideChevronDown, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideX, lucideMinus, lucideCheck, lucideHash, lucideFolder, lucideSearch} from '@ng-icons/lucide';
import {CellContext, ColumnDef, createSortedRowModel, FlexRender, injectTable, rowSortingFeature, SortingState, sortFn_text, tableFeatures} from '@tanstack/angular-table';
import {CommunityManagementContext} from './community-management-context';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {AccessScope, COMMUNITY_ADMIN_ERRORS, COMMUNITY_PERMISSIONS, CommunityAccessMutation, CommunityAccessPage, CommunityAccessResult, CommunityAdminErrorCode, CommunityMember, CommunityRole, CommunityRoleCatalog, CommunityScopePage, OverwriteRow, OverwriteSubject} from '@core/interfaces/community-admin-api';

const operationId = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
const identity = /^pid_[a-z2-7]{51}[aq]$/;
const channelIdentity = /^scope_[a-z2-7]{51}[aq]$/;
const scopeTableFeatures = tableFeatures({rowSortingFeature, sortedRowModel: createSortedRowModel()});
type ScopeRow = CommunityScopePage['rows'][number];
type ScopeCell = TemplateRef<{$implicit: CellContext<typeof scopeTableFeatures, ScopeRow, unknown>}>;
@Component({
  selector: 'app-community-access', imports: [HlmInputGroupImports, SkeletonLayout, TablePaginationComponent, HlmTooltipImports, HlmSelectImports, HlmDialogImports, HlmPopoverImports, BrnCombobox, BrnComboboxAnchor, BrnComboboxContent, BrnComboboxInput, BrnComboboxItem, BrnComboboxList, BrnComboboxTrigger, NgTemplateOutlet, RouterLink, ChannelPresentation, MediaDisplay, NgIcon, HlmTableImports, HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink, FlexRender, UserDisplay, HlmToggleGroupImports, ReactiveFormsModule, HlmButtonImports, HlmInputImports],
  host: {'[class.access-editor-page]': 'accessEditor()', '[class.table-page]': '!accessEditor()'},
  providers: [provideIcons({lucideSearch, lucidePlus, lucideTrash2, lucideListFilter, lucideArrowLeft, lucideChevronLeft, lucideChevronRight, lucideChevronDown, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideX, lucideMinus, lucideCheck, lucideHash, lucideFolder})],
  templateUrl: './community-access.component.html', styleUrls: ['./management-section.css', './community-access.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityAccessComponent {
  private readonly confirm = injectConfirmation();
  protected readonly accessRoleLabel = (value: unknown): string => { return this.roles()?.rows.find(role => role.id === value)?.name ?? 'Choose a role'; };
  protected readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityAdminClient);
  private readonly boards = inject(MessageBoardService);
  protected readonly channelMetadata = computed(() => new Map(this.boards.boardChannels().map(channel => [channel.channelID, channel])));
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly parameters = toSignal(this.route.queryParamMap, {initialValue: this.route.snapshot.queryParamMap});
  private readonly routeParameters = toSignal(this.route.paramMap, {initialValue: this.route.snapshot.paramMap});
  protected readonly accessEditor = signal(this.route.snapshot.data['accessEditor'] === true).asReadonly();
  protected readonly accessListLink = computed(() => ['/a/c', this.context.scope()?.id ?? '', 'community-management', 'roles', this.scopePlural()]);
  private readonly injector = inject(Injector);
  private readonly permissionEditor = viewChild<ElementRef<HTMLElement>>('permissionEditor');
  private readonly scopeHeading = viewChild<ElementRef<HTMLElement>>('scopeHeading');
  protected readonly stale = signal(false);
  protected readonly permissions = COMMUNITY_PERMISSIONS.filter(permission => permission.index < 9 || permission.index === 41 || permission.index === 42 || permission.index === 43 || (permission.index >= 45 && permission.index <= 48));
  protected readonly kind = signal<AccessScope['kind']>(this.route.snapshot.data['accessKind'] === 'category' ? 'category' : 'channel').asReadonly();
  protected readonly scopeLabel = computed(() => this.kind() === 'channel' ? 'Channel' : 'Category');
  protected readonly scopePlural = computed(() => this.kind() === 'channel' ? 'channels' : 'categories');
  protected readonly scopes = signal<CommunityScopePage | null>(null);
  protected readonly scopeSearch = signal('');
  protected readonly scopePage = signal(0);
  protected readonly scopeRows = computed(() => (this.scopes()?.rows ?? []).filter(row => row.name.toLocaleLowerCase().includes(this.scopeSearch().trim().toLocaleLowerCase())));
  protected readonly scopePages = computed(() => Math.max(1, Math.ceil(this.scopeRows().length / 25)));
  protected readonly currentScopePage = computed(() => Math.min(this.scopePage(), this.scopePages() - 1));
  private readonly scopeNameCell = viewChild<ScopeCell>('scopeNameCell');
  private readonly scopeActionsCell = viewChild<ScopeCell>('scopeActionsCell');
  private readonly scopeColumns: ColumnDef<typeof scopeTableFeatures, ScopeRow>[] = [
    {id: 'name', header: this.scopeLabel(), accessorKey: 'name', sortFn: sortFn_text, cell: () => this.scopeNameCell()},
    {id: 'actions', header: 'Actions', enableSorting: false, cell: () => this.scopeActionsCell()},
  ];
  protected readonly scopeSorting = signal<SortingState>([{id: 'name', desc: false}]);
  protected readonly scopeTable = injectTable(() => ({features: scopeTableFeatures, columns: this.scopeColumns, data: this.scopeRows(), getRowId: (row: ScopeRow) => row.id,
    enableMultiSort: false, enableSortingRemoval: false, state: {sorting: this.scopeSorting()},
    onSortingChange: update => {this.scopeSorting.update(current => typeof update === 'function' ? update(current) : update); this.scopePage.set(0);},
  }));
  protected readonly visibleScopes = computed(() => this.scopeTable.getRowModel().rows.slice(this.currentScopePage() * 25, (this.currentScopePage() + 1) * 25));
  protected readonly selectedScopeName = computed(() => this.scopes()?.rows.find(row => row.id === this.selected()?.id)?.name ?? this.scopeLabel());
  protected readonly selected = signal<AccessScope | null>(null);
  protected readonly page = signal<CommunityAccessPage | null>(null);
  protected readonly adding = signal(false);
  protected readonly pickerKind = signal<'role' | 'member'>('role');
  protected readonly roleSearch = signal('');
  protected readonly filteredRoles = computed(() => (this.roles()?.rows ?? []).filter(role => role.kind !== 'owner' && role.name.toLocaleLowerCase().includes(this.roleSearch().trim().toLocaleLowerCase())));
  protected readonly roles = signal<CommunityRoleCatalog | null>(null);
  protected readonly roleIcons = computed(() => new Map((this.roles()?.rows ?? [])
    .map(role => [role.id, roleIconUrl(role.icon_image)])));
  protected readonly expandedRules = signal(new Set<string>());
  protected readonly accessRows = computed(() => {
    const rows = (this.page()?.rows ?? [])
      .filter(row => BigInt(row.value.allow) !== 0n || BigInt(row.value.deny) !== 0n)
      .map(row => ({...row, inheritedRole: null as CommunityRole | null}));
    const selected = this.target();
    if (selected && !rows.some(row => row.target.kind === selected.kind && row.target.id === selected.id)) {
      rows.push({target: selected, revision: '', value: {allow: '0', deny: '0'}, inheritedRole: null});
    }
    return rows;
  });
  protected readonly ruleType = signal('all');
  protected readonly ruleTypeLabel = (value: unknown) => value === 'role' ? 'Role' : value === 'member' ? 'Person' : 'All types';
  protected readonly ruleSearch = signal('');
  protected readonly visibleAccessRows = computed(() => this.accessRows().filter(row =>
    (this.ruleType() === 'all' || row.target.kind === this.ruleType()) &&
    this.name(row.target).toLocaleLowerCase().includes(this.ruleSearch().trim().toLocaleLowerCase())));
  protected readonly members = signal<CommunityMember[]>([]);
  protected readonly memberCursor = signal<string | null>(null);
  protected readonly memberSearch = new FormControl('', {nonNullable: true});
  private readonly memberQuery = toSignal(this.memberSearch.valueChanges.pipe(map(value => value.trim()), debounceTime(200), distinctUntilChanged()), {initialValue: ''});
  protected readonly membersLoading = signal(false);
  protected readonly membersError = signal(false);
  private memberRequest = 0;
  protected readonly target = signal<OverwriteSubject | null>(null);
  private readonly memberSnapshot = signal<CommunityMember | null>(null);
  protected readonly selectedMember = computed(() => {
    const target = this.target();
    return target?.kind === 'member' ? {id: target.id, display_name: this.name(target)} : null;
  });
  protected readonly memberPicker = viewChild('memberCombobox', {read: BrnCombobox<string>});
  protected readonly rolePicker = viewChild('roleCombobox', {read: BrnCombobox<string>});
  protected readonly memberFilter = () => true; // The community directory filters names and identities.
  protected readonly memberLabel = (value: unknown) => this.members().find(member => member.id === value)?.display_name
    || (this.selectedMember()?.id === value ? this.selectedMember()?.display_name : null) || 'Select a user';
  protected readonly original = signal<OverwriteRow | null>(null);
  protected readonly allow = signal(0n);
  protected readonly deny = signal(0n);
  protected readonly busy = signal(false);
  protected readonly error = signal<CommunityAdminErrorCode | null>(null);
  private readonly notifications = inject(AppNotificationService);
  protected readonly pending = signal<CommunityAccessMutation | null>(null);
  protected readonly editable = computed(() => {
    const target = this.target(), page = this.page();
    if (!page?.can_manage || !target || this.busy() || this.pending() || this.stale()) return false;
    if (target.kind === 'role') return (this.roles()?.rows.find(r => r.id === target.id)?.position ?? Infinity) < page.highest_position;
    return true; // Native mutation checks the member's current hierarchy and device authority.
  });
  protected readonly errorText = computed(() => {
    const code = this.error();
    if (code === 'activation_required') return 'Access management is not available for this community yet.';
    if (code === 'conflict') return 'Access settings changed while you were editing. Your draft has been preserved.';
    if (code === 'invalid_input') return 'Check the selected role or member and permissions.';
    if (code === 'unavailable') return 'Access management could not be reached. Please try again.';
    return code ? COMMUNITY_ADMIN_ERRORS[code] : '';
  });
  private lifecycle = 0;
  private refreshEpoch = 0;
  private refreshQueued = false;
  constructor() {
    merge(this.context.policyChanges, this.context.resyncs, communityCatalogChanges(() => this.context.scope()?.id)).pipe(takeUntilDestroyed()).subscribe(() => {
      ++this.refreshEpoch; this.refreshQueued = true; this.stale.set(true);
      this.members.set([]); this.memberCursor.set(null);
      this.refreshIfQueued();
    });
    effect(() => {this.context.scope(); this.parameters(); this.routeParameters(); untracked(() => {
      ++this.lifecycle; ++this.refreshEpoch; this.refreshQueued = false;
      this.busy.set(false); this.pending.set(null); this.scopes.set(null); this.selected.set(null);
      this.page.set(null); this.roles.set(null); this.members.set([]); this.memberCursor.set(null);
      this.ruleType.set('all'); this.ruleSearch.set(''); this.expandedRules.set(new Set()); this.memberSearch.reset(); this.memberSnapshot.set(null); this.clearEditor();
      this.error.set(null); this.stale.set(false);
      if (this.kind() === 'channel' && this.context.scope()) void this.boards.ensureChannelCatalog();
      void this.initialize();
    });});
    effect(() => {
      const page = this.page(); this.memberQuery();
      untracked(() => {
        ++this.memberRequest; this.members.set([]); this.memberCursor.set(null); this.membersError.set(false); this.membersLoading.set(false);
        if (page) void this.searchMembers();
      });
    });

  }
  isPending(): boolean { return !!this.pending(); }
  hasUnsavedChanges(): boolean { return !!this.context.scope() && (!!this.pending() || !!this.target() &&
    (this.allow().toString() !== (this.original()?.value.allow ?? '0') || this.deny().toString() !== (this.original()?.value.deny ?? '0'))); }
  private capture() { const context = this.context.scope(); return context ? {id: context.id, context, lifecycle: this.lifecycle} : null; }
  private current(scope: ReturnType<CommunityAccessComponent['capture']>): boolean {
    return !this.destroyRef.destroyed && !!scope && this.context.scope() === scope.context && scope.lifecycle === this.lifecycle;
  }
  private finishRead(scope: ReturnType<CommunityAccessComponent['capture']>): void {
    if (this.current(scope)) { this.busy.set(false); this.refreshIfQueued(); }
  }
  private refreshIfQueued(): void { if (this.refreshQueued && !this.busy()) void this.revalidate(); }
  private async revalidate(): Promise<void> {
    const scope = this.capture(); if (!scope || this.busy()) return;
    // A change can invalidate the first read before the route's channel is selected.
    if (this.accessEditor() && !this.selected()) {
      this.refreshQueued = false;
      await this.initialize();
      return;
    }
    const epoch = this.refreshEpoch, selected = this.selected(), target = this.target(), preserveDraft = this.hasUnsavedChanges();
    const saveConflict = preserveDraft && this.error() === 'conflict';
    this.refreshQueued = false; this.busy.set(true); this.error.set(saveConflict ? 'conflict' : null);
    try {
      const [scopes, page, roles] = await Promise.all([
        this.readScopes(scope, epoch),
        selected ? this.readOverrides(scope, epoch, selected) : Promise.resolve(null),
        selected ? this.client.roles(scope.id, {kind: 'list_roles'}) : Promise.resolve(null),
      ]);
      if (!this.current(scope) || epoch !== this.refreshEpoch) return;
      if (scopes.kind === 'scopes') this.scopes.set(scopes);
      else { this.scopes.set(null); this.error.set(scopes.kind === 'error' ? scopes.code : 'unavailable'); }
      this.roles.set(roles?.kind === 'roles' ? roles : null);
      if (page?.kind === 'overwrites') {
        let updatedTarget = target;
        if (target?.kind === 'role') {
          const role = roles?.kind === 'roles' ? roles.rows.find(role => role.id === target.id) : null;
          updatedTarget = role ? {kind: 'role', id: role.id, revision: role.revision} : null;
        }
        const targetPage = !preserveDraft && updatedTarget ? await this.client.access(scope.id, {kind: 'read_overwrites', scope: page.scope, target: updatedTarget, cursor: null, limit: 1}) : null;
        if (!this.current(scope) || epoch !== this.refreshEpoch) return;
        const previous = this.page(), original = this.original();
        const fresh = page.rows.find(row => row.target.kind === target?.kind && row.target.id === target.id);
        const sameTarget = updatedTarget && (updatedTarget.kind !== 'role' || target?.kind === 'role' && updatedTarget.revision === target.revision)
          && fresh?.value.allow === original?.value.allow && fresh?.value.deny === original?.value.deny
          && previous?.synced === page.synced && previous.category?.id === page.category?.id
          && (!page.synced || previous.category?.revision === page.category?.revision);
        this.page.set(page);
        if (!preserveDraft) {
          this.clearEditor();
          if (updatedTarget && targetPage?.kind === 'overwrites' && targetPage.policy_revision === page.policy_revision && targetPage.governance_revision === page.governance_revision)
            this.applyTarget(updatedTarget, targetPage.rows[0] ?? null);
          else if (targetPage) this.error.set(targetPage.kind === 'error' ? targetPage.code : 'conflict');
        }
        this.stale.set(saveConflict || preserveDraft && !sameTarget);
      } else if (page) {
        this.page.set(null);
        const code = page.kind === 'error' ? page.code : 'unavailable'; this.error.set(code);
        if (code === 'unauthorized' || code === 'activation_required') this.clearEditor();
      } else this.stale.set(false);
    } finally { this.finishRead(scope); }
  }
  private async initialize(): Promise<void> {
    const scope = this.capture();
    const epoch = this.refreshEpoch;
    await this.loadScopes();
    // A queued refresh may already be loading a replacement list.
    if (!this.current(scope) || epoch !== this.refreshEpoch || this.error() || !this.scopes()) return;
    const selected = this.accessEditor() ? this.routeParameters().get(this.kind() === 'channel' ? 'channelId' : 'categoryId') : null;
    if (selected && (this.kind()==='category'?/^cg_[0-9a-f]{32}$/.test(selected):channelIdentity.test(selected)) && this.scopes()?.rows.some(row => row.id === selected)) await this.select({kind: this.kind(), id: selected});
    else if (this.accessEditor()) this.error.set('invalid_input');
    if (!this.current(scope) || epoch !== this.refreshEpoch) return;
    const member = this.parameters().get('member');
    if (member && identity.test(member) && this.page()) await this.openTarget({kind: 'member', id: member});
  }
  protected async loadScopes(): Promise<void> {
    const scope = this.capture();
    if (!scope || this.busy() || this.pending() || this.hasUnsavedChanges() && !await this.confirm('Discard unsaved access changes?', {title: 'Discard changes?', action: 'Discard changes', destructive: true})) return;
    const epoch = this.refreshEpoch;
    this.busy.set(true); this.error.set(null);
    try {
      const result = await this.readScopes(scope, epoch);
      if (!this.current(scope) || epoch !== this.refreshEpoch) return;
      if (result.kind === 'scopes') {
        this.scopes.set(result);
        this.selected.set(null); this.page.set(null); this.stale.set(false); this.clearEditor();
      } else this.error.set(result.kind === 'error' ? result.code : 'unavailable');
    } finally { this.finishRead(scope); }
  }
  private async readScopes(scope: NonNullable<ReturnType<CommunityAccessComponent['capture']>>, epoch: number, cursor: string | null = null): Promise<CommunityAccessResult> {
    const rows: ScopeRow[] = [], cursors = new Set<string>();
    do {
      const result = await this.client.access(scope.id, {kind: 'list_scopes', scope_kind: this.kind(), cursor, limit: 100});
      if (!this.current(scope) || epoch !== this.refreshEpoch) return {kind: 'error', code: 'unavailable'};
      if (result.kind !== 'scopes') return result;
      rows.push(...result.rows);
      cursor = result.next_cursor;
      if (!cursor) return {...result, rows};
      if (cursors.has(cursor)) return {kind: 'error', code: 'unavailable'};
      cursors.add(cursor);
    } while (cursor);
    return {kind: 'error', code: 'unavailable'};
  }
  private async readOverrides(scope: NonNullable<ReturnType<CommunityAccessComponent['capture']>>, epoch: number, selected: AccessScope): Promise<CommunityAccessResult> {
    const rows: OverwriteRow[] = [], cursors = new Set<string>();
    let cursor: string | null = null, first: CommunityAccessPage | null = null;
    do {
      const result = await this.client.access(scope.id, {kind: 'read_overwrites', scope: selected, target: null, cursor, limit: 100});
      if (!this.current(scope) || epoch !== this.refreshEpoch) return {kind: 'error', code: 'unavailable'};
      if (result.kind !== 'overwrites') return result;
      if (first && (result.policy_revision !== first.policy_revision || result.governance_revision !== first.governance_revision || result.scope_revision !== first.scope_revision))
        return {kind: 'error', code: 'conflict'};
      first ??= result;
      rows.push(...result.rows);
      cursor = result.next_cursor;
      if (!cursor) return {...result, rows};
      if (cursors.has(cursor)) return {kind: 'error', code: 'unavailable'};
      cursors.add(cursor);
    } while (cursor);
    return {kind: 'error', code: 'unavailable'};
  }
  protected async select(selected: AccessScope): Promise<void> {
    const scope = this.capture();
    if (!scope || this.busy() || this.pending() || this.hasUnsavedChanges() && !await this.confirm('Discard unsaved access changes?', {title: 'Discard changes?', action: 'Discard changes', destructive: true})) return;
    const epoch = this.refreshEpoch;
    this.busy.set(true); this.error.set(null);
    this.selected.set(selected); this.page.set(null); this.clearEditor();
    try {
      const [result, roles] = await Promise.all([
        this.readOverrides(scope, epoch, selected),
        this.client.roles(scope.id, {kind: 'list_roles'}),
      ]);
      if (!this.current(scope) || epoch !== this.refreshEpoch) return;
      if (roles?.kind === 'roles') this.roles.set(roles);
      if (result.kind === 'overwrites') {
        this.page.set(result); this.stale.set(false);
        afterNextRender(() => this.scopeHeading()?.nativeElement.focus(), {injector: this.injector});
      }
      else this.error.set(result.kind === 'error' ? result.code : 'unavailable');
    } finally { this.finishRead(scope); }
  }
  protected async searchMembers(more = false): Promise<void> {
    const scope = this.capture(), page = this.page(); if (!scope || !page || more && this.membersLoading()) return;
    const epoch = this.refreshEpoch, request = ++this.memberRequest, query = this.memberSearch.value.trim();
    this.membersLoading.set(true); this.membersError.set(false);
    try {
      const result = await this.client.members(scope.id, {kind: 'list_members', filter: {search: query, role_id: null, state: 'active'}, cursor: more ? this.memberCursor() : null, limit: 50});
      if (!this.current(scope) || epoch !== this.refreshEpoch || request !== this.memberRequest || page !== this.page() || query !== this.memberSearch.value.trim()) return;
      if (result.kind === 'members') { this.members.set(more ? [...this.members(), ...result.rows] : result.rows); this.memberCursor.set(result.next_cursor); }
      else this.membersError.set(true);
    } finally { if (this.current(scope) && request === this.memberRequest) this.membersLoading.set(false); }
  }
  protected async openTarget(target: OverwriteSubject): Promise<void> {
    const scope = this.capture(), selected = this.selected();
    if (!scope || !selected || this.busy() || this.pending() || this.stale() || this.hasUnsavedChanges() && !await this.confirm('Discard unsaved access changes?', {title: 'Discard changes?', action: 'Discard changes', destructive: true})) return;
    if (target.kind === 'role' && this.roles()?.rows.find(role => role.id === target.id)?.kind === 'owner') {
      this.clearEditor(); this.expandedRules.set(new Set([target.kind + target.id])); return;
    }
    const epoch = this.refreshEpoch;
    this.busy.set(true); this.error.set(null); this.clearEditor();
    try {
      const result = await this.client.access(scope.id, {kind: 'read_overwrites', scope: selected, target, cursor: null, limit: 1});
      if (!this.current(scope) || epoch !== this.refreshEpoch) return;
      if (result.kind === 'overwrites') {
        const page = this.page();
        if (!page || result.policy_revision !== page.policy_revision || result.governance_revision !== page.governance_revision) { this.error.set('conflict'); this.stale.set(true); return; }
        this.applyTarget(target, result.rows[0] ?? null);
        afterNextRender(() => this.permissionEditor()?.nativeElement.focus(), {injector: this.injector});
      } else this.error.set(result.kind === 'error' ? result.code : 'unavailable');
    } finally { this.finishRead(scope); }
  }
  private applyTarget(target: OverwriteSubject, row: OverwriteRow | null): void {
    if (this.ruleType() !== 'all' && this.ruleType() !== target.kind) this.ruleType.set(target.kind);
    this.expandedRules.update(current => new Set([...current, target.kind + target.id]));
    this.adding.set(false);
    this.target.set(row?.target ?? target); this.original.set(row);
    if (target.kind === 'member') this.memberSnapshot.set(this.members().find(member => member.id === target.id) ?? this.memberSnapshot());
    this.allow.set(BigInt(row?.value.allow ?? '0')); this.deny.set(BigInt(row?.value.deny ?? '0'));
  }
  protected async toggleRule(target: OverwriteSubject): Promise<void> {
    if (this.busy() || this.pending() || this.stale()) return;
    const key = target.kind + target.id;
    if (this.expandedRules().has(key)) {
      this.expandedRules.update(current => { const next = new Set(current); next.delete(key); return next; });
    } else if (this.isSelected(target) || target.kind === 'role' && this.roles()?.rows.find(role => role.id === target.id)?.kind === 'owner') {
      this.expandedRules.update(current => new Set([...current, key]));
    } else {
      await this.openTarget(target);
    }
  }
  protected isSelected(target: OverwriteSubject): boolean { return this.target()?.kind === target.kind && this.target()?.id === target.id; }
  protected startAdding(): void { this.roleSearch.set(''); this.adding.set(true); }
  protected closeEditor(): void { this.discard(); if (!this.stale() && !this.busy() && !this.pending()) this.clearEditor(); }
  protected chooseRole(id: string): void { const role = this.roles()?.rows.find(r => r.id === id); if (role) { this.rolePicker()?.close(); void this.openTarget({kind: 'role', id, revision: role.revision}); } }
  protected async selectMember(id: string): Promise<void> {
    const scope = this.capture(), member = this.members().find(member => member.id === id);
    this.memberPicker()?.close();
    if (member) {
      await this.openTarget({kind: 'member', id});
      if (this.current(scope) && this.target()?.kind === 'member' && this.target()?.id === id) this.memberSnapshot.set(member);
    }
    if (!this.destroyRef.destroyed) this.memberPicker()?.value.set(this.selectedMember()?.id);
  }
  protected finishMemberSelection(): void {
    queueMicrotask(() => { if (!this.destroyRef.destroyed) this.memberPicker()?.close(); });
  }
  protected name(target: OverwriteSubject): string { return target.kind === 'role' ? this.roles()?.rows.find(r => r.id === target.id)?.name ?? `Role ${target.id.slice(0, 12)}` : this.members().find(m => m.id === target.id)?.display_name || (this.memberSnapshot()?.id === target.id ? this.memberSnapshot()?.display_name : null) || 'Unknown user'; }
  protected state(bit: bigint): string { return this.allow() & bit ? 'allow' : this.deny() & bit ? 'deny' : 'inherit'; }
  protected canAllow(bit: bigint): boolean { return !!(BigInt(this.page()?.delegable_permissions ?? '0') & bit); }
  protected setPermission(bit: bigint, state: unknown): void {
    if (!this.editable() || typeof state !== 'string' || !['allow', 'deny', 'inherit'].includes(state) || state === 'allow' && !this.canAllow(bit)) return;
    this.allow.update(value => state === 'allow' ? value | bit : value & ~bit);
    this.deny.update(value => state === 'deny' ? value | bit : value & ~bit);
  }
  protected discard(): void {
    if (this.busy() || this.pending()) return;
    this.allow.set(BigInt(this.original()?.value.allow ?? '0')); this.deny.set(BigInt(this.original()?.value.deny ?? '0'));
    if (this.stale()) void this.revalidate();
  }
  protected async save(reset = false): Promise<void> {
    const page = this.page(), target = this.target();
    if (!page || !target || !this.editable() || reset && !this.original()) return;
    if (reset && !await this.confirm('Reset this target to Inherit for all channel permissions?', {title: 'Reset permissions?', action: 'Reset permissions', destructive: true})) return;
    if (page.synced && !await this.confirm('Editing this channel will copy category overrides and stop syncing. Continue?', {title: 'Change channel syncing?', action: 'Apply changes'})) return;
    await this.mutate({kind: 'set_overwrite', operation_id: operationId(), expected_policy_revision: page.policy_revision,
      scope_id: page.scope.id, expected_scope_revision: page.scope_revision, expected_category_revision: page.synced ? page.category?.revision ?? null : null,
      target, expected_overwrite_revision: this.original()?.revision ?? null, expected_value: this.original()?.value ?? null,
      value: reset || this.allow() === 0n && this.deny() === 0n ? null : {allow: this.allow().toString(), deny: this.deny().toString()}});
  }
  protected canRemove(row: OverwriteRow): boolean {
    const page = this.page();
    return !!page?.can_manage && row.revision !== '' && !this.busy() && !this.pending() && !this.stale() && !this.hasUnsavedChanges()
      && (row.target.kind !== 'role' || (this.roles()?.rows.find(role => role.id === row.target.id)?.position ?? Infinity) < page.highest_position);
  }
  protected async removeOverride(row: OverwriteRow): Promise<void> {
    const page = this.page(), scope = this.capture();
    if (!page || !this.canRemove(row)) return;
    const message = `Remove the override for ${this.name(row.target)}? Their permissions will return to Inherit.`
      + (page.synced ? ' This channel will stop syncing with its category.' : '');
    if (!await this.confirm(message, {title: 'Remove override?', action: 'Remove override', destructive: true})) return;
    if (!this.current(scope) || this.page() !== page || !this.canRemove(row)) return;
    await this.mutate({kind: 'set_overwrite', operation_id: operationId(), expected_policy_revision: page.policy_revision,
      scope_id: page.scope.id, expected_scope_revision: page.scope_revision,
      expected_category_revision: page.synced ? page.category?.revision ?? null : null,
      target: row.target, expected_overwrite_revision: row.revision, expected_value: row.value, value: null});
  }
  protected async sync(): Promise<void> {
    const page = this.page();
    if (!page?.can_manage || !page.category || this.busy() || this.pending() || this.hasUnsavedChanges() || this.stale()) return;
    if (!await this.confirm(page.synced ? 'Stop syncing and copy the category overrides into this channel?' : 'Replace all local channel overrides with the category overrides?', {title: 'Change channel syncing?', action: 'Apply changes'})) return;
    await this.mutate({kind: 'sync_channel', operation_id: operationId(), expected_policy_revision: page.policy_revision,
      channel_id: page.scope.id, expected_scope_revision: page.scope_revision, expected_category_revision: page.category.revision, synced: !page.synced});
  }
  protected async retry(): Promise<void> { const pending = this.pending(); if (pending) await this.mutate(pending); }
  private clearEditor(): void { this.expandedRules.set(new Set()); this.adding.set(false); this.target.set(null); this.original.set(null); this.allow.set(0n); this.deny.set(0n); }
  private async mutate(operation: CommunityAccessMutation): Promise<void> {
    const scope = this.capture(), selected = this.selected(); if (!scope || !selected || this.busy()) return;
    this.pending.set(operation); this.busy.set(true); this.error.set(null);
    try {
      const result = await this.client.access(scope.id, operation);
      if (!this.current(scope)) return;
      if (result.kind === 'saved') {
        this.pending.set(null);
        if (operation.kind === 'set_overwrite' && operation.value && this.isSelected(operation.target)) {
          this.original.set({target: operation.target, value: operation.value, revision: this.original()?.revision ?? ''});
        } else {
          this.clearEditor();
        }
        this.refreshQueued = true;
        this.notifications.sendAppNotification({level: 'success', message: 'Access settings saved.'});
      }
      else {
        const code = result.kind === 'error' ? result.code : 'unavailable'; this.error.set(code); if (code === 'conflict') { this.stale.set(true); this.refreshQueued = true; }
        if (code !== 'commit_ambiguous' && code !== 'unavailable') this.pending.set(null);
        if (code === 'unauthorized' || code === 'activation_required') { this.page.set(null); this.clearEditor(); }
      }
    } finally { this.finishRead(scope); }
  }
}
