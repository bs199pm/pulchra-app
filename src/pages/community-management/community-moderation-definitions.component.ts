import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {injectConfirmation} from '@shared/components/confirmation/confirmation.service';
import {reportError} from '@core/services/report-error';
import {ChannelPresentation} from '@shared/components/channel-presentation/channel-presentation.component';
import {GoogleIcon} from '@shared/components/google-icon/google-icon.component';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import type {ChannelSettings} from '@core/interfaces/channel-settings';
import {communityCatalogChanges, MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {merge} from 'rxjs';
import {HlmCheckboxImports} from '@spartan-ng/helm/checkbox';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmTextareaImports} from '@spartan-ng/helm/textarea';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, TemplateRef, untracked, viewChild} from '@angular/core';
import {DOCUMENT, NgTemplateOutlet} from '@angular/common';
import {ActivatedRoute} from '@angular/router';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmPopoverImports} from '@spartan-ng/helm/popover';
import {provideBrnPopoverDefaultOptions} from '@spartan-ng/brain/popover';
import {HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink} from '@spartan-ng/helm/pagination';
import {HlmTableImports} from '@spartan-ng/helm/table';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucidePlus, lucideChevronLeft, lucideChevronRight, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideListFilter, lucideSearch} from '@ng-icons/lucide';
import {CellContext, ColumnDef, createSortedRowModel, FlexRender, injectTable, rowSortingFeature, SortingState, sortFn_text, tableFeatures} from '@tanstack/angular-table';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {AbstractControl, FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {CommunityManagementContext} from './community-management-context';
import {CommunityModerationClient} from '@core/services/community-moderation-client';
import {CommunityAdminClient} from '@core/services/community-admin-client';
import {COMMUNITY_ADMIN_ERRORS, COMMUNITY_PERMISSIONS, CommunityAdminErrorCode} from '@core/interfaces/community-admin-api';
import {DefaultAction, DefinitionKind, DefinitionPage, ModerationDefinition, SaveDefinition, TargetKind} from '@core/interfaces/community-moderation-api';
const operationId = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
const bytes = (max: number) => (control: AbstractControl) => new TextEncoder().encode(String(control.value)).length > max ? {byteLength: true} : null;
const definitionTableFeatures = tableFeatures({rowSortingFeature, sortedRowModel: createSortedRowModel()});
type DefinitionCell = TemplateRef<{$implicit: CellContext<typeof definitionTableFeatures, ModerationDefinition, unknown>}>;
type DefinitionChannel = {id: string; name: string; channelID: string; icon: ChannelSettings['icon']};
@Component({selector: 'app-community-moderation-definitions', host: {class: 'table-page'}, imports: [HlmInputGroupImports, SkeletonLayout, ChannelPresentation, GoogleIcon, MediaDisplay, NgTemplateOutlet, HlmDialogImports, HlmPopoverImports, HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink, HlmTableImports, FlexRender, NgIcon, HlmCheckboxImports, HlmSelectImports, HlmTextareaImports, ReactiveFormsModule, HlmButtonImports, HlmInputImports],
  providers: [provideBrnPopoverDefaultOptions({role: undefined}), provideIcons({lucideSearch, lucidePlus, lucideChevronLeft, lucideChevronRight, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideListFilter})],
  templateUrl: './community-moderation-definitions.component.html', styleUrls: ['./management-section.css', './community-moderation-definitions.component.css'], changeDetection: ChangeDetectionStrategy.OnPush})
export class CommunityModerationDefinitionsComponent {
  private readonly confirm = injectConfirmation();
  private readonly nativeChanges = inject(MESSAGE_BOARD_NATIVE_CHANGES);
  protected readonly reportTypes = inject(ActivatedRoute).snapshot.data['reportTypes'] === true;
  protected readonly definitionStateLabel = (value: unknown): string => { return ({"all": "All", "enabled": "Enabled", "archived": "Disabled / archived"} as Record<string, string>)[String(value)] ?? ''; };
  protected readonly offenceDefaultLabel = (value: unknown): string => { const preset = this.defaults()?.rows.find(preset => `${preset.id}:${preset.version}` === value); return preset ? preset.name : value ? 'Previously selected default' : 'No default'; };
  protected readonly defaultActionLabel = (value: unknown): string => { return this.actions.find(action => action.kind === value)?.name ?? ''; };
  protected readonly defaultChannelLabel = (value: unknown): string => { return this.channels().find(channel => channel.id === value)?.name ?? (value ? `Selected channel ? ${String(value).slice(0, 12)}` : this.form.controls.action.value === 'channel_ban' ? 'Choose a channel' : 'Entire community'); };
  protected readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityModerationClient);
  private readonly admin = inject(CommunityAdminClient);
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  protected readonly kind = computed<DefinitionKind>(() => this.reportTypes ? 'offence' : 'default');
  protected readonly page = signal<DefinitionPage | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<CommunityAdminErrorCode | null>(null);
  protected readonly stale = signal(false);
  protected readonly notice = signal('');
  protected readonly selected = signal<ModerationDefinition | null>(null);
  protected readonly editorOpen = signal(false);
  protected readonly pending = signal<SaveDefinition | null>(null);
  protected readonly search = signal('');
  protected readonly state = signal<'all' | 'enabled' | 'archived'>('all');
  protected readonly rows = computed(() => (this.page()?.rows ?? []).filter(row =>
    (!this.reportTypes || row.details.kind === 'offence' && row.details.targets.includes('post'))
    && (this.state() === 'all' || row.enabled === (this.state() === 'enabled'))
    && `${row.name} ${row.description}`.toLocaleLowerCase().includes(this.search().trim().toLocaleLowerCase())));
  protected readonly pageIndex = signal(0);
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.rows().length / 25)));
  protected readonly currentPage = computed(() => Math.min(this.pageIndex(), this.pages() - 1));
  private readonly statusCell = viewChild<DefinitionCell>('statusCell');
  private readonly editCell = viewChild<DefinitionCell>('editCell');
  private readonly columns: ColumnDef<typeof definitionTableFeatures, ModerationDefinition>[] = [
    {id: 'name', header: 'Name', accessorKey: 'name', sortFn: sortFn_text},
    {id: 'description', header: 'Description', accessorKey: 'description', sortFn: sortFn_text},
    ...(!this.reportTypes ? [{id: 'action', header: 'Action', accessorFn: (row: ModerationDefinition) => row.details.kind === 'default' ? this.defaultActionLabel(row.details.action.kind) : '', sortFn: sortFn_text}] : []),
    {id: 'status', header: 'Status', accessorFn: row => row.enabled ? 'Enabled' : 'Disabled', sortFn: sortFn_text, cell: () => this.statusCell()},
    {id: 'actions', header: 'Actions', enableSorting: false, cell: () => this.editCell()},
  ];
  protected readonly sorting = signal<SortingState>([{id: 'name', desc: false}]);
  protected readonly table = injectTable(() => ({features: definitionTableFeatures, columns: this.columns, data: this.rows(), getRowId: (row: ModerationDefinition) => row.id,
    enableMultiSort: false, enableSortingRemoval: false, state: {sorting: this.sorting()},
    onSortingChange: update => {this.sorting.update(current => typeof update === 'function' ? update(current) : update); this.pageIndex.set(0);},
  }));
  protected readonly visible = computed(() => this.table.getRowModel().rows.slice(this.currentPage() * 25, (this.currentPage() + 1) * 25));
  protected readonly defaults = signal<DefinitionPage | null>(null);
  protected readonly defaultsLoading = signal(false);
  protected readonly pickerNotice = signal('');
  protected readonly channels = signal<DefinitionChannel[]>([]);
  protected readonly denied = signal(0n);
  protected readonly permissions = COMMUNITY_PERMISSIONS;
  protected readonly deniedSummary = computed(() => this.permissions.filter(permission => this.hasPermission(permission.bit)).map(permission => permission.label).join(', ') || 'None selected');
  protected readonly targets = signal<TargetKind[]>(['post']);
  protected readonly actions: {kind: DefaultAction['kind']; name: string}[] = [
    {kind: 'warning', name: 'Warning'}, {kind: 'restriction', name: 'Capability restriction / timeout'},
    {kind: 'channel_ban', name: 'Channel ban'}, {kind: 'hide_content', name: 'Hide reported content'},
    {kind: 'request_suspension', name: 'Suspend member'}, {kind: 'request_removal', name: 'Remove member'},
  ];
  protected readonly form = new FormGroup({
    name: new FormControl('', {nonNullable: true, validators: [Validators.required, bytes(128), Validators.pattern(/^[^\u0000-\u001f\u007f]*$/)]}),
    description: new FormControl('', {nonNullable: true, validators: [bytes(2048)]}), enabled: new FormControl(true, {nonNullable: true}),
    default: new FormControl('', {nonNullable: true}), action: new FormControl<DefaultAction['kind']>('warning', {nonNullable: true}),
    duration: new FormControl('', {nonNullable: true, validators: [Validators.pattern(/^(|[1-9][0-9]*)$/), Validators.min(60), Validators.max(31536000)]}),
    channel: new FormControl('', {nonNullable: true}), publicReason: new FormControl('', {nonNullable: true, validators: [bytes(2048)]}),
    privateGuidance: new FormControl('', {nonNullable: true, validators: [bytes(4096)]}),
  });
  protected readonly errors = computed(() => {
    const error = this.error();
    if (error === 'activation_required') return 'Moderation settings are not available for this community yet.';
    if (error === 'conflict') return 'Definitions or permissions changed. Reload and review your draft before saving.';
    if (error === 'invalid_input') return 'Check the fields, duration, selected targets, and default version.';
    if (error === 'limit') return 'The community already has 256 enabled definitions of this kind. Archive an unused definition first.';
    if (error === 'unavailable') return 'Moderation settings could not be reached. Retry the pending save or reload.';
    return error ? COMMUNITY_ADMIN_ERRORS[error] : '';
  });
  private refreshEpoch = 0;
  private refreshQueued = false;
  constructor() {
    effect(() => {
      const disabled = this.busy() || !!this.pending() || this.stale();
      untracked(() => {
        if (this.form.disabled !== disabled) {
          if (disabled) this.form.disable({emitEvent: false});
          else this.form.enable({emitEvent: false});
        }
      });
    });
    const catalogChanges = merge(this.context.resyncs, communityCatalogChanges(() => this.context.scope()?.id));
    catalogChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      // The open report editor refreshes its picker without discarding the draft.
      if (this.reportTypes && this.editorOpen()) return;
      ++this.refreshEpoch; this.stale.set(true); this.refreshQueued = true;
      this.defaults.set(null); this.channels.set([]);
      this.refreshIfClean();
    });
    effect(() => { this.context.scope(); untracked(() => {
      ++this.refreshEpoch; this.refreshQueued = false;
      this.page.set(null); this.defaults.set(null); this.channels.set([]);
      this.busy.set(false); this.pending.set(null); this.editorOpen.set(false); this.selected.set(null);
      this.error.set(null); this.notice.set(''); this.pickerNotice.set(''); this.stale.set(false);
      this.search.set(''); this.state.set('all'); this.pageIndex.set(0); this.resetForm();
      void this.load();
    }); });
    effect(onCleanup => {
      const scope = this.context.scope(), open = this.editorOpen();
      if (!scope || !open || !this.reportTypes) return;
      let cancelled = false, reading = false, queued = false;
      const refresh = async () => {
        if (cancelled || this.document.visibilityState === 'hidden' || this.busy() || this.pending() || this.stale()) return;
        if (reading) { queued = true; return; }
        reading = true;
        this.defaultsLoading.set(true);
        try {
          const result = await this.readEnabledDefaults(scope);
          if (cancelled || !this.current(scope) || this.busy() || this.pending() || this.stale()) return;
          if (result.kind === 'page') {
            this.defaults.set(result);
            // The native write still checks the edited report type's exact version.
            this.page.update(page => page ? {...page, catalog_revision: result.catalog_revision, policy_revision: result.policy_revision} : page);
            this.pickerNotice.set('');
          } else {
            if (result.code === 'unauthorized') this.defaults.set(null);
            this.pickerNotice.set(result.code === 'unauthorized'
              ? 'You cannot view punishment defaults. You can still save without a default.'
              : 'Punishment defaults could not be updated. Reconnecting automatically...');
          }
        } catch (caughtError) {reportError(caughtError,'community-moderation-definitions.component.ts:158');
          if (!cancelled && this.current(scope) && !this.pending()) this.pickerNotice.set('Punishment defaults could not be updated. Reconnecting automatically...');
        } finally {
          reading = false;
          if (!cancelled) {
            this.defaultsLoading.set(false);
            if (queued) { queued = false; void refresh(); }
          }
        }
      };
      const visibleRefresh = () => { void refresh(); };
      untracked(visibleRefresh);
      const changes = this.nativeChanges.subscribe(visibleRefresh);
      const resync = catalogChanges.subscribe(visibleRefresh);
      this.document.addEventListener('visibilitychange', visibleRefresh);
      onCleanup(() => {
        cancelled = true;
        changes.unsubscribe(); resync.unsubscribe();
        this.document.removeEventListener('visibilitychange', visibleRefresh);
        this.defaultsLoading.set(false);
      });
    });
  }
  private refreshIfClean(): void {
    if (this.refreshQueued && !this.busy() && !this.hasUnsavedChanges()) void this.load();
  }
  hasUnsavedChanges(): boolean { return !!this.context.scope() && (!!this.pending() || this.editorOpen() && (this.form.dirty || this.denied() !== this.originalDenied() || this.targets().join() !== this.originalTargets().join())); }
  private originalDenied(): bigint { const d = this.selected()?.details; return d?.kind === 'default' && d.action.kind === 'restriction' ? BigInt(d.action.denied) : 0n; }
  private originalTargets(): TargetKind[] { const d = this.selected()?.details; return d?.kind === 'offence' ? d.targets : ['post']; }
  private current(scope: ReturnType<CommunityManagementContext['scope']>): boolean { return !this.destroy.destroyed && !!scope && this.context.scope() === scope; }
  protected async load(): Promise<void> {
    const scope = this.context.scope();
    if (!scope || this.busy() || this.pending() || this.hasUnsavedChanges() && !await this.confirm('Discard unsaved definition changes?', {title: 'Discard changes?', action: 'Discard changes', destructive: true})) return;
    const epoch = this.refreshEpoch; this.refreshQueued = false;
    this.busy.set(true); this.error.set(null);
    try {
      let result = await this.client.request(scope.id, {kind: 'list', definition_kind: this.kind(), enabled: null, cursor: null, limit: 50});
      if (!this.current(scope) || epoch !== this.refreshEpoch) return;
      if (result.kind === 'page') {
        const combined: DefinitionPage = {...result, rows: [...result.rows]}, cursors = new Set<string>();
        while (combined.next_cursor) {
          if (cursors.has(combined.next_cursor)) {result = {kind: 'error', code: 'unavailable'}; break;}
          cursors.add(combined.next_cursor);
          const next = await this.client.request(scope.id, {kind: 'list', definition_kind: this.kind(), enabled: null, cursor: combined.next_cursor, limit: 50});
          if (!this.current(scope) || epoch !== this.refreshEpoch) return;
          if (next.kind !== 'page') {result = next; break;}
          if (next.catalog_revision !== combined.catalog_revision || next.policy_revision !== combined.policy_revision) {result = {kind: 'error', code: 'conflict'}; break;}
          combined.rows.push(...next.rows); combined.next_cursor = next.next_cursor;
        }
        if (result.kind === 'page') result = combined;
      }
      if (result.kind === 'page') {
        this.page.set(result);
        this.editorOpen.set(false); this.selected.set(null); this.stale.set(false); this.defaults.set(null);
      } else { this.error.set(result.kind === 'error' ? result.code : 'unavailable'); this.page.set(null); }
    } finally { if (this.current(scope)) { this.busy.set(false); this.refreshIfClean(); } }
  }
  protected async open(value: ModerationDefinition | null): Promise<void> {
    if (!this.page() || this.busy() || this.pending() || this.stale() || this.hasUnsavedChanges() && !await this.confirm('Discard unsaved definition changes?', {title: 'Discard changes?', action: 'Discard changes', destructive: true})) return;
    this.selected.set(value); this.editorOpen.set(true); this.defaults.set(null); this.pickerNotice.set(''); this.resetForm();
    if (!this.reportTypes) await this.loadChannels();
  }
  protected async closeEditor(): Promise<void> {
    if (this.busy() || this.pending() || this.hasUnsavedChanges() && !await this.confirm('Discard unsaved changes?', {title: 'Discard changes?', action: 'Discard changes', destructive: true})) return;
    this.editorOpen.set(false); this.selected.set(null); this.resetForm(); this.refreshIfClean();
  }
  protected searchTypes(value: string): void {this.search.set(value); this.pageIndex.set(0);}
  protected filterTypes(value: string): void {this.state.set(value as 'all' | 'enabled' | 'archived'); this.pageIndex.set(0);}
  private resetForm(): void {
    const value = this.selected(), d = value?.details, action = d?.kind === 'default' ? d.action : null;
    this.form.reset({name: value?.name ?? '', description: value?.description ?? '', enabled: value?.enabled ?? true,
      default: d?.kind === 'offence' && d.default ? `${d.default.id}:${d.default.version}` : '', action: action?.kind ?? 'warning',
      duration: action && (action.kind === 'restriction' || action.kind === 'channel_ban') ? action.duration_seconds ?? '' : '',
      channel: action && (action.kind === 'restriction' || action.kind === 'channel_ban') ? action.channel ?? '' : '',
      publicReason: d?.kind === 'default' ? d.public_reason : '', privateGuidance: d?.kind === 'default' ? d.private_guidance : ''});
    this.denied.set(this.originalDenied()); this.targets.set([...this.originalTargets()]);
  }
  protected togglePermission(bit: bigint, checked: boolean): void { if (!this.busy() && !this.pending()) this.denied.update(mask => checked ? mask | bit : mask & ~bit); }
  protected hasPermission(bit: bigint): boolean { return !!(this.denied() & bit); }
  private async readEnabledDefaults(scope: NonNullable<ReturnType<CommunityManagementContext['scope']>>): Promise<DefinitionPage | {kind: 'error'; code: CommunityAdminErrorCode}> {
    const first = await this.client.request(scope.id, {kind: 'list', definition_kind: 'default', enabled: true, cursor: null, limit: 100});
    if (first.kind !== 'page') return {kind: 'error', code: first.kind === 'error' ? first.code : 'unavailable'};
    const combined: DefinitionPage = {...first, rows: [...first.rows]};
    const seen = new Set<string>();
    while (combined.next_cursor) {
      if (seen.has(combined.next_cursor)) return {kind: 'error', code: 'unavailable'};
      seen.add(combined.next_cursor);
      if (!this.current(scope) || !this.editorOpen()) return {kind: 'error', code: 'unavailable'};
      const result = await this.client.request(scope.id, {kind: 'list', definition_kind: 'default', enabled: true, cursor: combined.next_cursor, limit: 100});
      if (result.kind !== 'page') return {kind: 'error', code: result.kind === 'error' ? result.code : 'unavailable'};
      if (result.catalog_revision !== combined.catalog_revision || result.policy_revision !== combined.policy_revision) return {kind: 'error', code: 'conflict'};
      combined.rows.push(...result.rows); combined.next_cursor = result.next_cursor;
    }
    return combined;
  }
  protected unlistedDefault(): string {
    const value = this.form.controls.default.value;
    return value && !this.defaults()?.rows.some(row => `${row.id}:${row.version}` === value) ? value : '';
  }
  protected defaultSelectionUnavailable(): boolean {
    const value = this.unlistedDefault(), details = this.selected()?.details;
    const original = details?.kind === 'offence' && details.default ? `${details.default.id}:${details.default.version}` : '';
    return !!value && value !== original && this.defaults() !== null;
  }
  private async loadChannels(): Promise<void> {
    const scope = this.context.scope(); if (!scope || this.busy() || this.pending() || this.stale()) return;
    const epoch = this.refreshEpoch;
    this.busy.set(true); this.channels.set([]);
    try {
      const rows: DefinitionChannel[] = [], seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const result = await this.admin.access(scope.id, {kind: 'list_scopes', scope_kind: 'channel', cursor, limit: 100});
        if (!this.current(scope) || epoch !== this.refreshEpoch) return;
        if (result.kind !== 'scopes') {this.pickerNotice.set('Channels could not be loaded with your current access. Reopen this editor to retry.'); return;}
        rows.push(...result.rows.map(row => ({...row, channelID:row.id, icon:row.icon as ChannelSettings['icon'] ?? null}))); cursor = result.next_cursor;
        if (cursor && seen.has(cursor)) throw new Error('Repeated channel cursor');
        if (cursor) seen.add(cursor);
      } while (cursor);
      this.channels.set(rows);
    } catch (caughtError) {
      reportError(caughtError, 'community-moderation-definitions.loadChannels');
      if (this.current(scope) && epoch === this.refreshEpoch) this.pickerNotice.set('Channels could not be loaded. Reopen this editor to retry.');
    } finally { if (this.current(scope)) { this.busy.set(false); this.refreshIfClean(); } }
  }
  protected selectedChannel(): DefinitionChannel | undefined {return this.channels().find(channel => channel.id === this.form.controls.channel.value);}
  protected preview(): string {
    const v = this.form.getRawValue();
    if (this.kind() === 'offence') return `Reportable targets: ${this.targets().join(', ') || 'Select at least one target'}. ${v.default ? 'The selected default version is pinned to this offence.' : 'Reviewers choose an action during review.'}`;
    const duration = v.duration ? `${v.duration} seconds` : 'indefinitely';
    switch (v.action) {
      case 'warning': return 'Send the affected member a warning with the public reason.';
      case 'restriction': return `Restrict ${this.permissions.filter(p => this.hasPermission(p.bit)).map(p => p.label).join(', ') || 'selected capabilities'} ${duration}${v.channel ? ' in the selected channel' : ' across the community'}.`;
      case 'channel_ban': return `Deny access to the selected channel ${duration}.`;
      case 'hide_content': return 'Hide the reported post or attachment after an authorized review.';
      case 'request_suspension': return 'An authorized moderator suspends the member immediately.';
      case 'request_removal': return 'An authorized moderator removes the member from the community immediately.';
    }
  }
  protected async save(archive = false): Promise<void> {
    const page = this.page(), old = this.selected();
    if (!page || this.busy() || this.pending() || this.stale() || !this.editorOpen() || this.defaultSelectionUnavailable()) return;
    const v = this.form.getRawValue(), timed = v.action === 'restriction' || v.action === 'channel_ban';
    if (this.form.controls.name.invalid || this.form.controls.description.invalid || !v.name.trim() || this.kind() === 'offence' && !this.targets().length
      || this.kind() === 'default' && (this.form.controls.publicReason.invalid || this.form.controls.privateGuidance.invalid || timed && this.form.controls.duration.invalid || v.action === 'restriction' && !this.denied() || v.action === 'channel_ban' && !v.channel)) { this.form.markAllAsTouched(); this.error.set('invalid_input'); return; }
    if (archive && !await this.confirm('Disable this default punishment? Older versions remain available to existing reports.', {title: 'Disable punishment?', action: 'Disable punishment', destructive: true})) return;
    let details: ModerationDefinition['details'];
    if (this.kind() === 'offence') { const [id, version] = v.default.split(':'); details = {kind: 'offence', targets: this.targets(), default: v.default ? {id, version} : null}; }
    else {
      const action: DefaultAction = v.action === 'restriction' ? {kind: v.action, denied: this.denied().toString(), duration_seconds: v.duration || null, channel: v.channel || null}
        : v.action === 'channel_ban' ? {kind: v.action, channel: v.channel, duration_seconds: v.duration || null} : {kind: v.action};
      details = {kind: 'default', action, public_reason: v.publicReason, private_guidance: v.privateGuidance};
    }
    await this.mutate({kind: 'save', operation_id: operationId(), expected_policy_revision: page.policy_revision, expected_catalog_revision: page.catalog_revision,
      expected_version: old?.version ?? null, value: {id: old?.id ?? operationId(), version: (BigInt(old?.version ?? '0') + 1n).toString(), name: v.name.trim(), description: v.description, enabled: archive ? false : v.enabled, details}});
  }
  protected async retry(): Promise<void> { const op = this.pending(); if (op) await this.mutate(op); }
  private async mutate(operation: SaveDefinition): Promise<void> {
    const scope = this.context.scope(); if (!scope || this.busy()) return;
    this.pending.set(operation); this.busy.set(true); this.error.set(null); this.notice.set(''); let saved = false;
    try {
      const result = await this.client.request(scope.id, operation);
      if (!this.current(scope)) return;
      if (result.kind === 'saved') { this.pending.set(null); this.editorOpen.set(false); this.selected.set(null); this.notice.set(`Version ${result.version} saved.`); saved = true; }
      else {
        const code = result.kind === 'error' ? result.code : 'unavailable'; this.error.set(code);
        if (code !== 'unavailable' && code !== 'commit_ambiguous') this.pending.set(null);
        if (code === 'conflict') this.stale.set(true);
        if (code === 'unauthorized' || code === 'activation_required') { this.page.set(null); this.editorOpen.set(false); }
      }
    } finally { if (this.current(scope)) this.busy.set(false); }
    if (saved && this.current(scope)) await this.load();
  }
}
