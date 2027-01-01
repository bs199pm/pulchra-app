import {IMAGE_INPUT_ACCEPT, prepareImageInput} from '@core/utils/image-input';
import {ManagementLoadRetry} from './management-load-retry';
import {communityCatalogChanges} from '@core/services/message-board-native-changes';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {CommunityImageCropService} from '@core/services/community-image-crop';
import {accountTransition} from '@core/services/standard-library-bridge';
import {fileBase64} from '@core/services/browser-files';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {NativeFileDialogDirective} from '@shared/directives/native-file-dialog.directive';
import {reportError} from '@core/services/report-error';
import {injectConfirmation} from '@shared/components/confirmation/confirmation.service';
import {isRoleIcon, roleIconUrl} from '@core/interfaces/role-icon';
import {channelMentionPalette} from '@shared/utils/message-mentions';
import {AppNotificationService} from '@core/services/app-notification.service';
import {HlmSwitchImports} from '@spartan-ng/helm/switch';
import {HlmCheckboxImports} from '@spartan-ng/helm/checkbox';
import {HlmTextareaImports} from '@spartan-ng/helm/textarea';
import {afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, Injector, signal, TemplateRef, viewChild, effect, untracked} from '@angular/core';
import {merge} from 'rxjs';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {AbstractControl, FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {ActivatedRoute, Router, RouterLink} from '@angular/router';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmTableImports} from '@spartan-ng/helm/table';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {HlmPopoverImports} from '@spartan-ng/helm/popover';
import {provideBrnPopoverDefaultOptions} from '@spartan-ng/brain/popover';
import {HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink} from '@spartan-ng/helm/pagination';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideArrowLeft, lucidePlus, lucideChevronLeft, lucideChevronRight, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideListFilter, lucideTrash2, lucideUpload, lucideSearch} from '@ng-icons/lucide';
import {CellContext, ColumnDef, createSortedRowModel, FlexRender, injectTable, rowSortingFeature, SortingState, sortFn_basic, sortFn_text, tableFeatures} from '@tanstack/angular-table';
import {CommunityManagementContext} from './community-management-context';
import {ColorInputComponent} from '../../shared/components/color-input/color-input.component';
import {UserDisplay} from '../../shared/components/user-display/user-display.component';
import {CommunityAdminClient, newCentralRoleId} from '@core/services/community-admin-client';
import {COMMUNITY_ADMIN_ERRORS, COMMUNITY_PERMISSIONS, CommunityAdminErrorCode, CommunityMember, CommunityRole, CommunityRoleCatalog, CommunityRoleOperation} from '@core/interfaces/community-admin-api';

const bytesAtMost = (limit: number) => (control: AbstractControl) =>
  new TextEncoder().encode(String(control.value)).length > limit ? {byteLength: true} : null;
const operationId = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
const roleTableFeatures = tableFeatures({rowSortingFeature, sortedRowModel: createSortedRowModel()});
type RoleRow = CommunityRole & {users: number | null; iconUrl: string | null};
type RoleCell = TemplateRef<{$implicit: CellContext<typeof roleTableFeatures, RoleRow, unknown>}>;

@Component({
  selector: 'app-community-roles',
  host: {'[class.role-editor-page]': 'editorPage', '[class.table-page]': '!editorPage'},
  imports: [HlmInputGroupImports, SkeletonLayout, NativeFileDialogDirective, HlmSwitchImports, HlmTooltipImports, UserDisplay, ColorInputComponent, HlmCheckboxImports, HlmTextareaImports, ReactiveFormsModule, RouterLink, HlmButtonImports, HlmInputImports, HlmTableImports, HlmSelectImports, HlmPopoverImports, HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink, NgIcon, FlexRender],
  providers: [provideBrnPopoverDefaultOptions({role: undefined}), provideIcons({lucideSearch, lucideArrowLeft, lucidePlus, lucideChevronLeft, lucideChevronRight, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideListFilter, lucideTrash2, lucideUpload})],
  templateUrl: './community-roles.component.html',
  styleUrls: ['./management-section.css', './community-roles.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityRolesComponent {
  readonly imageAccept = IMAGE_INPUT_ACCEPT;
  private readonly loadRetry = new ManagementLoadRetry();
  private readonly crop = inject(CommunityImageCropService);
  private readonly confirm = injectConfirmation();
  protected readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityAdminClient);
  private readonly appNotifications = inject(AppNotificationService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly editorPage = this.route.snapshot.data['roleEditor'] === true;
  protected get roleId(): string | null { return this.route.snapshot.paramMap.get('roleId'); }
  protected readonly rolesLink = computed(() => ['/a/c', this.context.scope()?.id, 'community-management', 'roles']);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly editorHeading = viewChild<ElementRef<HTMLElement>>('editorHeading');
  protected readonly administratorBit = 1n << 39n;
  protected readonly catalog = signal<CommunityRoleCatalog | null>(null);
  protected readonly roleMembers = signal<CommunityMember[] | null>(null);
  private readonly userCounts = computed(() => {
    const members = this.roleMembers();
    if (!members) return null;
    const counts = new Map((this.catalog()?.rows ?? []).map(role => [role.id, 0]));
    for (const member of members) for (const assignment of member.assignments) {
      if (counts.has(assignment.role_id)) counts.set(assignment.role_id, counts.get(assignment.role_id)! + 1);
    }
    for (const role of this.catalog()?.rows ?? []) if (role.kind === 'everyone') counts.set(role.id, members.length);
    return counts;
  });
  protected readonly busy = signal(false);
  protected readonly iconBusy = signal(false);
  protected readonly iconError = signal<string | null>(null);
  protected readonly iconPreview = signal<string | null>(null);
  private iconEpoch = 0;
  protected async selectIcon(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    let file = input.files?.[0]; input.value = '';
    if (!file || !this.editable() || this.busy() || this.pending()) return;
    const epoch = ++this.iconEpoch, account = accountTransition, scope = this.context.scope();
    this.iconBusy.set(true); this.iconError.set(null);
    try {
      file = await prepareImageInput(file);
      if (!file.size || file.size > 2 * 1024 * 1024) throw new Error('Choose an image smaller than 2 MB.');
      const selected = await this.crop.role(file);
      if (!selected || this.destroyRef.destroyed || epoch !== this.iconEpoch || account !== accountTransition || scope !== this.context.scope()) return;
      const result = await this.client.roleIcon({
        contentBase64: await fileBase64(file, 2 * 1024 * 1024), crop: selected.crop,
      });
      if(result.status==='too_large')throw new Error('This animation is too large after compression. Choose a shorter or simpler animation.');
      const pixels = result.iconImage;
      if (!isRoleIcon(pixels)) throw new Error('The role icon could not be processed.');
      if (this.destroyRef.destroyed || epoch !== this.iconEpoch || account !== accountTransition || scope !== this.context.scope()) return;
      this.form.controls.icon_image.setValue(pixels); this.form.controls.icon_image.markAsDirty();
      this.iconPreview.set(roleIconUrl(pixels, true));
    } catch (error) {reportError(error,'community-roles.component.ts:81');
      if (epoch === this.iconEpoch && account === accountTransition && scope === this.context.scope()) this.iconError.set(error instanceof Error && 'status' in error && error.status === 413
        ? 'This animation is too large after compression. Choose a shorter or simpler animation.'
        : error instanceof Error ? error.message : 'This image could not be read.');
    } finally { if (epoch === this.iconEpoch) this.iconBusy.set(false); }
  }
  protected removeIcon(): void {
    if (!this.editable() || this.busy() || this.pending()) return;
    ++this.iconEpoch; this.iconBusy.set(false); this.iconError.set(null);
    this.form.controls.icon_image.setValue(null); this.form.controls.icon_image.markAsDirty(); this.iconPreview.set(null);
  }
  protected readonly stale = signal(false);
  private changeEpoch = 0;
  private refreshRequested = false;
  protected readonly error = signal<CommunityAdminErrorCode | null>(null);
  protected readonly errors = COMMUNITY_ADMIN_ERRORS;
  protected readonly roleSearch = signal('');
  protected readonly roleType = signal('all');
  protected readonly roleTypeLabel = (value: unknown): string => (({all: 'All types', custom: 'Custom role', bot: 'Managed bot role', builtin: 'Built-in role'} as Record<string, string>)[String(value)] ?? 'All types');
  protected readonly permissionSearch = signal('');
  protected readonly selected = signal<CommunityRole | null>(null);
  protected readonly editorOpen = signal(false);
  protected readonly mask = signal(0n);
  protected readonly pending = signal<CommunityRoleOperation | null>(null);
  protected readonly rows = computed(() => (this.catalog()?.rows ?? []).filter(role =>
    (this.roleType() === 'all' || (role.kind === 'bot' ? 'bot' : role.kind === 'custom' ? 'custom' : 'builtin') === this.roleType()) &&
    `${role.name} ${role.description}`.toLocaleLowerCase().includes(this.roleSearch().trim().toLocaleLowerCase()))
    .map(role => ({...role, users: this.userCounts()?.get(role.id) ?? null, iconUrl: roleIconUrl(role.icon_image)})));
  protected readonly pageIndex = signal(0);
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.rows().length / 25)));
  protected readonly currentPage = computed(() => Math.min(this.pageIndex(), this.pages() - 1));
  private readonly roleCell = viewChild<RoleCell>('roleCell');
  private readonly typeCell = viewChild<RoleCell>('typeCell');
  private readonly priorityCell = viewChild<RoleCell>('priorityCell');
  private readonly usersCell = viewChild<RoleCell>('usersCell');
  private readonly actionsCell = viewChild<RoleCell>('actionsCell');
  private readonly columns: ColumnDef<typeof roleTableFeatures, RoleRow>[] = [
    {id: 'name', header: 'Role', accessorKey: 'name', sortFn: sortFn_text, cell: () => this.roleCell()},
    {id: 'type', header: 'Type', accessorFn: role => role.kind === 'bot' ? 'Managed bot role' : role.kind === 'custom' ? 'Custom role' : 'Built-in role', sortFn: sortFn_text, cell: () => this.typeCell()},
    {id: 'users', header: 'Users', accessorKey: 'users', sortFn: sortFn_basic, cell: () => this.usersCell()},
    {id: 'priority', header: 'Priority', accessorFn: role => this.priority(role), sortFn: sortFn_basic, cell: () => this.priorityCell()},
    {id: 'actions', header: 'Actions', enableSorting: false, cell: () => this.actionsCell()},
  ];
  protected readonly sorting = signal<SortingState>([{id: 'priority', desc: false}]);
  protected readonly table = injectTable(() => ({features: roleTableFeatures, columns: this.columns, data: this.rows(), getRowId: (role: RoleRow) => role.id,
    enableMultiSort: false, enableSortingRemoval: false, state: {sorting: this.sorting()},
    onSortingChange: update => {this.sorting.update(current => typeof update === 'function' ? update(current) : update); this.pageIndex.set(0);},
  }));
  protected readonly visible = computed(() => this.table.getRowModel().rows.slice(this.currentPage() * 25, (this.currentPage() + 1) * 25));
  protected priority(role: CommunityRole): number { const ranked=this.catalog()?.rows??[];return ranked.length-ranked.findIndex(row=>row.id===role.id); }
  protected readonly editable = computed(() => !this.stale() && !!this.catalog()?.can_manage &&
    (!this.selected() || this.canEditAppearance(this.selected()!)));
  protected readonly groups = computed(() => {
    const search = this.permissionSearch().trim().toLocaleLowerCase();
    const permissions = COMMUNITY_PERMISSIONS.filter(p => `${p.group} ${p.label}`.toLocaleLowerCase().includes(search));
    return [...new Set(permissions.map(p => p.group))].map(name => ({name, permissions: permissions.filter(p => p.group === name)}));
  });
  protected readonly form = new FormGroup({
    name: new FormControl('', {nonNullable: true, validators: [Validators.required, bytesAtMost(128), Validators.pattern(/^[^\u0000-\u001f\u007f]*$/)]}),
    description: new FormControl('', {nonNullable: true, validators: [bytesAtMost(2048)]}),
    icon_image: new FormControl<string | null>(null),
    color: new FormControl('', {nonNullable: true, validators: [Validators.pattern(/^(#[0-9a-fA-F]{6})?$/)]}),
    mentionable: new FormControl(false, {nonNullable: true}),
    display_separately: new FormControl(false, {nonNullable: true}),
  });

  protected mentionPalette() { return channelMentionPalette(this.form.controls.color.value); }

  protected resetRoleColor(): void {
    this.form.controls.color.setValue('');
    this.form.controls.color.markAsDirty();
  }

  constructor() {
    effect(() => {
      const builtIn = this.selected()?.kind === 'owner' || this.selected()?.kind === 'everyone';
      const managed = this.selected()?.kind === 'bot' || builtIn;
      const disabled = !this.editable() || this.busy() || !!this.pending();
      untracked(() => {
        if (this.form.disabled !== disabled) {
          if (disabled) this.form.disable();
          else this.form.enable();
        }
        for (const control of [this.form.controls.mentionable, this.form.controls.display_separately]) {
          if (disabled || builtIn && (control === this.form.controls.mentionable || this.selected()?.kind === 'everyone')) control.disable(); else control.enable();
        }
        if (managed) this.form.controls.name.disable();
        else if (!disabled) this.form.controls.name.enable();
      });
    });
    merge(this.context.policyChanges, this.context.resyncs, communityCatalogChanges(() => this.context.scope()?.id)).pipe(takeUntilDestroyed()).subscribe(() => {
      ++this.changeEpoch;
      this.stale.set(true);
      if (this.busy() || this.pending()) this.refreshRequested = true;
      else void this.load();
    });
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe(() => {
      ++this.changeEpoch;
      this.selected.set(null); this.editorOpen.set(false); this.resetForm();
      if (this.busy() || this.pending()) this.refreshRequested = true;
      else void this.load();
    });
  }
  isPending(): boolean { return this.busy() || this.iconBusy() || !!this.pending(); }
  hasUnsavedChanges(): boolean {
    return !!this.context.scope() && (!!this.pending() || this.editorOpen() &&
      (this.form.dirty || this.mask() !== BigInt(this.selected()?.permissions ?? '0')));
  }
  protected canEdit(role: CommunityRole): boolean {
    const catalog = this.catalog();
    return !this.stale() && !!catalog?.can_manage && (role.kind === 'custom' || role.kind === 'everyone') && role.position < catalog.highest_position;
  }
  protected canEditAppearance(role: CommunityRole): boolean {
    return this.canEdit(role) || !this.stale() && !!this.catalog()?.can_manage
      && (role.kind === 'owner') && this.catalog()?.highest_position === 0xffffffff;
  }
  protected explanation(role: CommunityRole): string {
    if (role.id.startsWith('bot:')) return 'The bot installation manages this role.';
    if (role.kind === 'bot') return 'Managed bot role. Permissions are editable; its name, assignment and deletion are managed by the bot installation.';
    if (role.kind === 'owner') return 'The Owner role is protected.';
    if (!this.catalog()?.can_manage) return 'Your current membership or device can view roles but cannot manage them.';
    return 'You can only manage roles below your highest role.';
  }
  protected hasPermission(bit: bigint): boolean { return (this.mask() & bit) !== 0n; }
  protected canGrant(bit: bigint): boolean { return (BigInt(this.catalog()?.delegable_permissions ?? '0') & bit) !== 0n; }
  protected togglePermission(bit: bigint, checked: boolean): void {
    if (this.selected()?.kind === 'owner' || !this.editable() || this.busy() || this.pending() || checked && !this.canGrant(bit)) return;
    this.mask.update(mask => checked ? mask | bit : mask & ~bit);
  }
  protected open(role: CommunityRole | null): void {
    if (this.busy() || this.pending() || !role && !this.catalog()?.can_manage) return;
    void this.router.navigate([...this.rolesLink(), role?.id ?? 'new']);
  }
  private resetForm(): void {
    const role = this.selected();
    ++this.iconEpoch; this.iconBusy.set(false); this.iconError.set(null); this.iconPreview.set(roleIconUrl(role?.icon_image, true));
    this.form.reset({name: role?.name ?? '', description: role?.description ?? '', color: role?.color ?? '', icon_image: role?.icon_image ?? null,
      mentionable: role?.mentionable ?? false, display_separately: role?.display_separately ?? false});
    this.mask.set(BigInt(role?.permissions ?? '0'));
  }
  protected discard(): void {
    if (this.busy() || this.pending()) return;
    const selected = this.selected();
    if (selected) {
      this.selected.set(this.catalog()?.rows.find(role => role.id === selected.id) ?? null);
      if (!this.selected()) this.editorOpen.set(false);
    }
    this.stale.set(false);
    this.resetForm(); this.error.set(null);
  }
  private async load(): Promise<void> {
    const scope = this.context.scope();
    if (!scope || this.busy() || this.pending()) return;
    this.loadRetry.cancel();
    const epoch = this.changeEpoch;
    this.refreshRequested = false;
    this.busy.set(true); this.error.set(null); this.roleMembers.set(null);
    try {
      const result = await this.client.roles(scope.id, {kind: 'list_roles'});
      if (this.destroyRef.destroyed || this.context.scope() !== scope) return;
      if (epoch !== this.changeEpoch) return;
      if (result.kind === 'roles') {
        this.loadRetry.reset();
        const role = this.editorPage ? result.rows.find(role => role.id === this.roleId) : undefined;
        const botId=this.roleId?.startsWith('bot:')?this.roleId.slice(4):null;
        // The directory adds member counts and bot display names. Show verified
        // roles while it loads, keeping edits locked until the scan finishes.
        const previous = this.catalog();
        if (!this.editorPage) this.catalog.set({...result, rows: result.rows.map(row =>
          row.kind === 'bot' ? {...row, name: previous?.rows.find(old => old.id === row.id)?.name ?? 'Managed bot'} : row
        )});
        const members = !this.editorPage || role || botId ? await this.loadMembers(scope.id, result, epoch, role) : null;
        if (this.destroyRef.destroyed || this.context.scope() !== scope || epoch !== this.changeEpoch) return;
        const preserveDraft = this.hasUnsavedChanges();
        const changed = previous?.policy_revision !== result.policy_revision || previous?.governance_revision !== result.governance_revision;
        const catalog = {...result, rows: result.rows.map(row => {
          if (row.kind !== 'bot') return row;
          const id = row.id.slice(4);
          const displayName = members?.find(member => member.id === id)?.display_name;
          const name = displayName && displayName !== id ? displayName : row.name;
          return {...row, name: name && name !== id ? name : 'Managed bot'};
        })};
        this.roleMembers.set(botId?members?.filter(member=>member.id===botId)??null:members); this.catalog.set(catalog); this.stale.set(preserveDraft && (this.stale() || changed));
        if (this.editorPage && !preserveDraft) {
          this.selected.set(catalog.rows.find(role => role.id === this.roleId) ?? null);
          this.editorOpen.set(this.roleId ? !!this.selected() : result.can_manage);
          this.resetForm();
          if (!previous) afterNextRender(() => this.editorHeading()?.nativeElement.focus(), {injector: this.injector});
        }
      }
      else {
        const code = result.kind === 'error' ? result.code : 'unavailable';
        this.catalog.set(null);
        this.error.set(code);
        if (code === 'unavailable' || code === 'conflict') {
          this.loadRetry.schedule(() => { if (this.context.scope() === scope) void this.load(); });
        }
      }
    } finally {
      if (!this.destroyRef.destroyed && this.context.scope() === scope) {
        this.busy.set(false);
        if (this.refreshRequested) void this.load();
      }
    }
  }
  private async loadMembers(communityId: string, catalog: CommunityRoleCatalog, epoch: number, role: CommunityRole|undefined): Promise<CommunityMember[] | null> {
    const members = new Map<string, CommunityMember>();
    let cursor: string | null = null;
    // The current host directory returns four verified members per page, bounded to 1,024 members.
    for (let page = 0; page < 256; page++) {
      const result = await this.client.members(communityId, {kind: 'list_members',
        filter: {search: '', role_id: role && role.kind !== 'everyone' ? role.id : null, state: 'active'}, cursor, limit: 100});
      if (this.destroyRef.destroyed || this.context.scope()?.id !== communityId || epoch !== this.changeEpoch) return null;
      if (result.kind !== 'members' || result.policy_revision !== catalog.policy_revision || result.governance_revision !== catalog.governance_revision) return null;
      for (let member of result.rows) {
        if (member.state !== 'active' || members.has(member.id)) continue;
        members.set(member.id, member);
      }
      cursor = result.next_cursor;
      if (cursor === null) {
        if (members.size !== result.total_matches) return null;
        return [...members.values()];
      }
    }
    return null;
  }
  protected async save(): Promise<void> {
    const catalog = this.catalog();
    if (!catalog || !this.editable() || this.busy() || this.pending() || this.iconBusy() || this.form.invalid || !this.form.controls.name.value.trim()) return;
    const previous = this.selected();
    if (catalog.rows.filter(row=>!row.id.startsWith('bot:')).length >= 256 && !previous) { this.error.set('limit'); return; }
    const values = this.form.getRawValue();
    const role: CommunityRole = {id: previous?.id ?? newCentralRoleId(), kind: previous?.kind ?? 'custom', ...values,
      name: values.name.trim(), color: values.color || null, position: previous?.position ?? 0,
      revision: previous ? (BigInt(previous.revision) + 1n).toString() : '1', permissions: this.mask().toString()};
    const common = {operation_id: operationId(), expected_policy_revision: catalog.policy_revision, role};
    const {position: _position, ...creation} = role;
    await this.mutate(previous ? {kind: 'update_role', ...common, expected_role_revision: previous.revision}
      : {kind: 'create_role', ...common, role: creation});
  }
  protected async remove(role: CommunityRole): Promise<void> {
    const catalog = this.catalog();
    if (!catalog || role.kind !== 'custom' || !this.canEdit(role) || this.busy() || this.pending() || this.hasUnsavedChanges()) return;
    if (!await this.confirm(`Delete role "${role.name}"? Roles assigned to members or used in channel overrides must be cleared first.`, {title: 'Delete role?', action: 'Delete role', destructive: true})) return;
    await this.mutate({kind: 'delete_role', role_id: role.id, expected_role_revision: role.revision,
      operation_id: operationId(), expected_policy_revision: catalog.policy_revision});
  }
  protected canReorder(role:CommunityRole):boolean {return this.canEdit(role)||!this.stale()&&!!this.catalog()?.can_manage&&role.kind==='bot'&&this.catalog()?.highest_position===0xffffffff;}
  protected canMove(role: CommunityRole, direction: -1 | 1): boolean {
    const rows = this.catalog()?.rows.filter(candidate => this.canReorder(candidate)) ?? [];
    const index = rows.findIndex(candidate => candidate.id === role.id);
    return index >= 0 && index + direction >= 0 && index + direction < rows.length;
  }
  protected async move(role: CommunityRole, direction: -1 | 1): Promise<void> {
    const catalog = this.catalog();
    if (!catalog || this.busy() || this.pending() || this.hasUnsavedChanges() || !this.canMove(role, direction)) return;
    const roles = catalog.rows.filter(candidate => this.canReorder(candidate));
    const index = roles.findIndex(candidate => candidate.id === role.id);
    [roles[index], roles[index + direction]] = [roles[index + direction], roles[index]];
    await this.mutate({kind: 'reorder_roles', operation_id: operationId(), expected_policy_revision: catalog.policy_revision,
      roles: roles.slice(Math.min(index,index+direction),Math.max(index,index+direction)+1).map(role => ({id: role.id, expected_revision: role.revision}))});
  }
  protected async retry(): Promise<void> { const operation = this.pending(); if (operation) await this.mutate(operation); }
  private async mutate(operation: CommunityRoleOperation): Promise<void> {
    const scope = this.context.scope();
    if (!scope || this.busy()) return;
    this.pending.set(operation); this.busy.set(true); this.error.set(null);
    let saved = false;
    try {
      const result = await this.client.roles(scope.id, operation);
      if (this.destroyRef.destroyed || this.context.scope() !== scope) return;
      if (result.kind === 'saved') {
        this.pending.set(null); this.editorOpen.set(false); this.selected.set(null);
        this.form.reset(); saved = true;
        this.appNotifications.sendAppNotification({level: 'success', message: 'Role changes saved.'});
      } else {
        const code = result.kind === 'error' ? result.code : 'unavailable';
        this.error.set(code);
        if (code !== 'commit_ambiguous' && code !== 'unavailable') this.pending.set(null);
        if (code === 'unauthorized' || code === 'activation_required') this.catalog.set(null);
      }
    } finally { if (!this.destroyRef.destroyed) this.busy.set(false); }
    if (saved && this.editorPage) {
      await this.router.navigate(this.rolesLink());
    } else if (saved || this.refreshRequested && !this.pending()) await this.load();
  }
}
