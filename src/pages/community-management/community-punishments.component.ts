import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {reportError} from '@core/services/report-error';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmPopoverImports} from '@spartan-ng/helm/popover';
import {provideBrnPopoverDefaultOptions} from '@spartan-ng/brain/popover';
import {HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink} from '@spartan-ng/helm/pagination';
import {HlmTableImports} from '@spartan-ng/helm/table';
import {CellContext, ColumnDef, createSortedRowModel, FlexRender, injectTable, rowSortingFeature, SortingState, sortFn_basic, sortFn_text, tableFeatures} from '@tanstack/angular-table';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideChevronLeft, lucideChevronRight, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideListFilter, lucidePlus, lucideSearch} from '@ng-icons/lucide';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, TemplateRef, untracked, viewChild} from '@angular/core';
import {DatePipe, DOCUMENT} from '@angular/common';
import {ActivatedRoute, RouterLink} from '@angular/router';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {FormControl, FormGroup, ReactiveFormsModule} from '@angular/forms';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {CommunityManagementContext} from './community-management-context';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {CommunityAddPunishmentComponent} from './community-add-punishment.component';
import {CasePunishment, REPORT_ERRORS} from '@core/interfaces/community-reports-api';

const punishmentTableFeatures = tableFeatures({rowSortingFeature, sortedRowModel: createSortedRowModel()});
type PunishmentCell = TemplateRef<{$implicit: CellContext<typeof punishmentTableFeatures, CasePunishment, unknown>}>;

@Component({
  selector: 'app-community-punishments', host: {class: 'table-page'},
  imports: [HlmInputGroupImports, SkeletonLayout, UserDisplay, CommunityAddPunishmentComponent, HlmSelectImports, HlmPopoverImports, HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink, HlmTableImports, FlexRender, NgIcon, DatePipe, RouterLink, ReactiveFormsModule, HlmButtonImports, HlmInputImports],
  providers: [provideBrnPopoverDefaultOptions({role: undefined}), provideIcons({lucideSearch, lucideChevronLeft, lucideChevronRight, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideListFilter, lucidePlus})],
  templateUrl: './community-punishments.component.html',
  styleUrls: ['./management-section.css', './community-punishments.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityPunishmentsComponent {
  protected readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityReportsClient);
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly route = inject(ActivatedRoute);
  private readonly parameters = toSignal(this.route.queryParamMap, {initialValue: this.route.snapshot.queryParamMap});
  protected readonly states: {value: CasePunishment['state']; label: string}[] = [
    {value: 'active', label: 'Active'}, {value: 'revoked', label: 'Revoked'}, {value: 'expired', label: 'Expired'}, {value: 'pending', label: 'Pending'},
  ];
  protected readonly actions: {value: CasePunishment['action']['kind']; label: string}[] = [
    {value: 'warning', label: 'Warning'}, {value: 'restriction', label: 'Capability restriction / timeout'},
    {value: 'channel_ban', label: 'Channel ban'}, {value: 'hide_content', label: 'Hide reported content'},
    {value: 'request_suspension', label: 'Suspend member'}, {value: 'request_removal', label: 'Remove member'},
  ];
  protected readonly punishmentStateLabel = (value: unknown): string => this.states.find(state => state.value === value)?.label ?? 'All statuses';
  protected readonly actionLabel = (value: unknown): string => this.actions.find(action => action.value === value)?.label ?? 'All actions';
  private readonly snapshotRows = signal<CasePunishment[]>([]);
  private readonly clock = signal(Date.now());
  protected readonly rows = computed(() => {
    const now=Math.max(this.clock(),Date.now());
    return this.snapshotRows().map(row => row.state==='active' && row.expires_ms!==null && Number(row.expires_ms)<=now
      ? {...row,state:'expired' as const} : row);
  });
  protected readonly loading = signal(false);
  protected readonly loaded = signal(false);
  protected readonly error = signal('');
  protected readonly page = signal(0);
  protected readonly addOpen = signal(false);
  protected readonly notice = signal('');
  private readonly addDialog = viewChild(CommunityAddPunishmentComponent);
  protected readonly canAdd = computed(() => {
    const value = this.context.capabilities();
    return value?.kind === 'capabilities' && (BigInt(value.effective_permissions) & ((1n << 29n) | (1n << 30n) | (1n << 31n))) !== 0n;
  });
  hasUnsavedChanges(): boolean {return this.addDialog()?.hasUnsavedChanges() ?? false;}
  isPending(): boolean {return this.addDialog()?.isPending() ?? false;}
  protected punishmentApplied(): void {
    this.addOpen.set(false); this.notice.set('Punishment applied.'); ++this.epoch; void this.load();
  }
  protected readonly filters = new FormGroup({
    search: new FormControl('', {nonNullable: true}), state: new FormControl('', {nonNullable: true}),
    subject: new FormControl('', {nonNullable: true}), action: new FormControl('', {nonNullable: true}),
  });
  private readonly filterValue = toSignal(this.filters.valueChanges, {initialValue: this.filters.getRawValue()});
  protected readonly filtered = computed(() => {
    const filter = this.filterValue(), tokens = (filter.search ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    return this.rows().filter(row => {
      if (filter.state && row.state !== filter.state || filter.action && row.action.kind !== filter.action
        || !row.subject.includes((filter.subject ?? '').trim().toLowerCase())) return false;
      const text = [row.id, row.report_id, row.subject, this.actionLabel(row.action.kind), this.punishmentStateLabel(row.state), row.reason].join(' ').toLowerCase();
      return tokens.every(token => text.includes(token));
    });
  });
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.filtered().length / 25)));
  protected readonly currentPage = computed(() => Math.min(this.page(), this.pages() - 1));
  private readonly memberCell = viewChild<PunishmentCell>('memberCell');
  private readonly statusCell = viewChild<PunishmentCell>('statusCell');
  private readonly startedCell = viewChild<PunishmentCell>('startedCell');
  private readonly expiresCell = viewChild<PunishmentCell>('expiresCell');
  private readonly reportCell = viewChild<PunishmentCell>('reportCell');
  private readonly columns: ColumnDef<typeof punishmentTableFeatures, CasePunishment>[] = [
    {id: 'subject', header: 'Member', accessorKey: 'subject', sortFn: sortFn_text, cell: () => this.memberCell()},
    {id: 'action', header: 'Action', accessorFn: row => this.actionLabel(row.action.kind), sortFn: sortFn_text},
    {id: 'state', header: 'Status', accessorFn: row => this.punishmentStateLabel(row.state), sortFn: sortFn_text, cell: () => this.statusCell()},
    {id: 'started', header: 'Started', accessorFn: row => BigInt(row.starts_ms), sortFn: sortFn_basic, cell: () => this.startedCell()},
    {id: 'expires', header: 'Expires', accessorFn: row => row.expires_ms === null ? -1n : BigInt(row.expires_ms), sortFn: sortFn_basic, cell: () => this.expiresCell()},
    {id: 'reason', header: 'Reason', accessorKey: 'reason', sortFn: sortFn_text},
    {id: 'report', header: 'Report ID', accessorKey: 'report_id', sortFn: sortFn_text, cell: () => this.reportCell()},
  ];
  protected readonly sorting = signal<SortingState>([{id: 'started', desc: true}]);
  protected readonly table = injectTable(() => ({
    features: punishmentTableFeatures, columns: this.columns, data: this.filtered(), getRowId: (row: CasePunishment) => row.id,
    enableMultiSort: false, enableSortingRemoval: false, state: {sorting: this.sorting()},
    onSortingChange: update => {this.sorting.update(current => typeof update === 'function' ? update(current) : update); this.page.set(0);},
  }));
  protected readonly visible = computed(() => this.table.getRowModel().rows.slice(this.currentPage() * 25, (this.currentPage() + 1) * 25));
  private validLink = true;
  private generation = 0;
  private epoch = 0;

  constructor() {
    this.filters.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.page.set(0));
    this.context.resyncs.pipe(takeUntilDestroyed()).subscribe(() => {++this.epoch; void this.load();});
    // Expiry changes presentation only; permission checks remain server-owned.
    effect(onCleanup => {
      this.clock();
      const now=Date.now(),deadlines=this.snapshotRows()
        .filter(row=>row.state==='active'&&row.expires_ms!==null)
        .map(row=>Number(row.expires_ms)).filter(deadline=>Number.isFinite(deadline)&&deadline>now);
      if(!deadlines.length)return;
      const timer=setTimeout(()=>this.clock.set(Date.now()),Math.min(2147483647,Math.min(...deadlines)-now));
      onCleanup(()=>clearTimeout(timer));
    });
    const update = () => {if (this.document.visibilityState !== 'hidden' && !this.loading()) void this.load();};
    this.document.addEventListener('visibilitychange', update);
    this.destroy.onDestroy(() => this.document.removeEventListener('visibilitychange', update));
    effect(() => {
      this.context.scope();
      const params = this.parameters();
      untracked(() => {
        ++this.generation; ++this.epoch; this.addOpen.set(false); this.notice.set('');
        this.snapshotRows.set([]); this.loaded.set(false); this.loading.set(false); this.error.set(''); this.page.set(0);
        const subject = params.get('subject');
        this.validLink = subject === null || /^pid_[a-z2-7]{51}[aq]$/.test(subject);
        this.filters.reset({search: '', state: '', subject: subject ?? '', action: ''});
        this.sorting.set([{id: 'started', desc: true}]);
        if (!this.validLink) {this.error.set('This member link is invalid. Select a member from User Management.'); return;}
        void this.load();
      });
    });
  }
  private current(scope: ReturnType<CommunityManagementContext['scope']>, generation: number): boolean {
    return !this.destroy.destroyed && !!scope && this.context.scope() === scope && this.generation === generation;
  }
  protected async load(): Promise<void> {
    const scope = this.context.scope();
    if (!scope || !this.validLink || this.destroy.destroyed || this.loading() || this.document.visibilityState === 'hidden') return;
    const generation = this.generation, epoch = this.epoch;
    this.loading.set(true);
    try {
      // Sort/filter the complete authorized history and publish only a consistent
      // revision. Retry once if a write invalidates pagination during the read.
      for (let attempt = 0; attempt < 2; ++attempt) {
        const rows = new Map<string, CasePunishment>(), cursors = new Set<string>();
        let cursor: string | null = null, revision: string | null = null, restart = false;
        do {
          const value = await this.client.request(scope.id, {kind: 'punishment_page', state: null, subject: null, cursor, limit: 25});
          if (!this.current(scope, generation) || epoch !== this.epoch) return;
          if (value.kind !== 'punishment_page') {
            if (value.kind === 'error' && value.code === 'conflict' && attempt === 0) {restart = true; break;}
            this.snapshotRows.set([]); this.loaded.set(false);
            this.error.set(REPORT_ERRORS[value.kind === 'error' ? value.code : 'unavailable']);
            return;
          }
          if (revision !== null && revision !== value.revision) {restart = true; break;}
          revision = value.revision;
          for (const row of value.rows) rows.set(row.id, row);
          cursor = value.next_cursor;
          if (cursor && cursors.has(cursor)) throw new Error('Repeated punishment cursor');
          if (cursor) cursors.add(cursor);
        } while (cursor);
        if (restart) continue;
        this.snapshotRows.set([...rows.values()]); this.loaded.set(true); this.error.set('');
        this.page.set(this.currentPage());
        return;
      }
      this.error.set('Punishments are changing. Waiting for an update.');
    } catch (caughtError) {reportError(caughtError,'community-punishments.component.ts:168');
      if (this.current(scope, generation) && epoch === this.epoch) this.error.set('Punishments could not be updated. Waiting for an update.');
    } finally {
      if (this.current(scope, generation)) {
        this.loading.set(false);
        if (epoch !== this.epoch) void this.load();
      }
    }
  }
  protected date(value: string): number | null {const number = Number(value); return Number.isSafeInteger(number) && number <= 8640000000000000 ? number : null;}
}
