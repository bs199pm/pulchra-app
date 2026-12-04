import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {reportError} from '@core/services/report-error';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {ReportCase, reportCases} from '@core/interfaces/report-cases';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmPopoverImports} from '@spartan-ng/helm/popover';
import {provideBrnPopoverDefaultOptions} from '@spartan-ng/brain/popover';
import {HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink} from '@spartan-ng/helm/pagination';
import {HlmTableImports} from '@spartan-ng/helm/table';
import {CellContext, ColumnDef, createSortedRowModel, FlexRender, injectTable, rowSortingFeature, SortingState, sortFn_basic, sortFn_text, tableFeatures} from '@tanstack/angular-table';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideChevronLeft, lucideChevronRight, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideListFilter, lucideSearch} from '@ng-icons/lucide';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, TemplateRef, untracked, viewChild} from '@angular/core';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {DatePipe, DOCUMENT} from '@angular/common';
import {ActivatedRoute, RouterLink} from '@angular/router';
import {FormControl, FormGroup, ReactiveFormsModule} from '@angular/forms';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {CommunityManagementContext} from './community-management-context';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {CommunityModerationClient} from '@core/services/community-moderation-client';
import {REPORT_APPEAL_STATUSES, REPORT_ERRORS, REPORT_STATES, ReportAppealStatus, ReportRow, ReportState} from '@core/interfaces/community-reports-api';

const reportTableFeatures = tableFeatures({rowSortingFeature, sortedRowModel: createSortedRowModel()});
type ReportCell = TemplateRef<{$implicit: CellContext<typeof reportTableFeatures, ReportRow, unknown>}>;

@Component({
  selector: 'app-community-reports', host: {class: 'table-page'},
  imports: [HlmInputGroupImports, SkeletonLayout, NotificationSeenDirective, UserDisplay, HlmSelectImports, HlmInputImports, HlmPopoverImports, HlmPagination, HlmPaginationContent, HlmPaginationItem, HlmPaginationLink, HlmTableImports, FlexRender, NgIcon, RouterLink, DatePipe, ReactiveFormsModule, HlmButtonImports],
  providers: [provideBrnPopoverDefaultOptions({role: undefined}), provideIcons({lucideSearch, lucideChevronLeft, lucideChevronRight, lucideArrowUp, lucideArrowDown, lucideArrowUpDown, lucideListFilter})],
  templateUrl: './community-reports.component.html', styleUrls: ['./management-section.css', './community-reports.component.css'], changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityReportsComponent {
  private readonly nativeChanges = inject(MESSAGE_BOARD_NATIVE_CHANGES);
  protected readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityReportsClient);
  private readonly moderation = inject(CommunityModerationClient);
  protected readonly reportTypes = signal<{id: string; name: string}[]>([]);
  protected readonly typeSearch = signal('');
  protected readonly typeError = signal('');
  protected readonly typeOptions = computed(() => {
    const options = new Map(this.rows().map(row => [row.offence.id, {id: row.offence.id, name: row.offence_name}]));
    for (const type of this.reportTypes()) options.set(type.id, type);
    return [...options.values()].sort((a, b) => a.name.localeCompare(b.name))
      .filter(type => type.name.toLowerCase().includes(this.typeSearch().trim().toLowerCase()));
  });
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly route = inject(ActivatedRoute);
  private readonly parameters = toSignal(this.route.queryParamMap, {initialValue: this.route.snapshot.queryParamMap});
  protected readonly queueQuery = computed(() => ({mine: this.parameters().get('mine'), subject: this.parameters().get('subject')}));
  protected readonly labels = REPORT_STATES;
  protected readonly states = Object.entries(REPORT_STATES) as [ReportState, string][];
  protected readonly reportStateLabel = (value: unknown): string => this.states.find(state => state[0] === value)?.[1] ?? 'All statuses';
  protected readonly appealLabels = REPORT_APPEAL_STATUSES;
  protected readonly appealStatuses = Object.entries(REPORT_APPEAL_STATUSES) as [ReportAppealStatus, string][];
  protected readonly appealStatusLabel = (value: unknown): string => this.appealStatuses.find(status => status[0] === value)?.[1] ?? 'All appeal statuses';
  protected readonly rows = signal<ReportRow[]>([]);
  protected readonly cases = computed(() => reportCases(this.rows()));
  protected readonly loading = signal(false);
  protected readonly loaded = signal(false);
  protected readonly tableError = signal('');
  protected readonly page = signal(0);
  protected readonly filters = new FormGroup({
    search: new FormControl('', {nonNullable: true}), state: new FormControl('', {nonNullable: true}), appeal: new FormControl('', {nonNullable: true}),
    offence: new FormControl('', {nonNullable: true}), subject: new FormControl('', {nonNullable: true}),
  });
  private readonly filterValue = toSignal(this.filters.valueChanges, {initialValue: this.filters.getRawValue()});
  protected readonly filtered = computed(() => {
    const filter = this.filterValue(), tokens = (filter.search ?? '').toLowerCase().trim().split(/\s+/).filter(Boolean);
    const includes = (text: string, value: string | undefined) => text.toLowerCase().includes((value ?? '').trim().toLowerCase());
    return this.cases().filter(row => {
      const subject = row.subject ?? 'Not disclosed or not a member';
      if (filter.state && row.state !== filter.state || filter.offence && !row.submissions.some(report => report.offence.id === filter.offence) || !includes(subject, filter.subject)) return false;
      if (filter.appeal && row.appeal_status !== filter.appeal) return false;
      const text = [...row.submissions.map(report => report.id), this.labels[row.state], this.appealLabels[row.appeal_status], row.offence_name, subject].join(' ').toLowerCase();
      return tokens.every(token => text.includes(token));
    });
  });
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.filtered().length / 25)));
  protected readonly currentPage = computed(() => Math.min(this.page(), this.pages() - 1));
  private readonly statusCell = viewChild<ReportCell>('statusCell');
  private readonly submittedCell = viewChild<ReportCell>('submittedCell');
  private readonly offenceCell = viewChild<ReportCell>('offenceCell');
  private readonly subjectCell = viewChild<ReportCell>('subjectCell');
  private readonly appealCell = viewChild<ReportCell>('appealCell');
  private readonly columns: ColumnDef<typeof reportTableFeatures, ReportCase>[] = [
    {id: 'state', header: 'Status', accessorFn: row => this.labels[row.state], sortFn: sortFn_text, cell: () => this.statusCell()},
    {id: 'appeal', header: 'Appeal status', accessorFn: row => this.appealLabels[row.appeal_status], sortFn: sortFn_text, cell: () => this.appealCell()},
    {id: 'submitted', header: 'Submitted', accessorFn: row => BigInt(row.submitted_ms), sortFn: sortFn_basic, cell: () => this.submittedCell()},
    {id: 'offence', header: 'Offence', accessorFn: row => row.offence_name, sortFn: sortFn_text, cell: () => this.offenceCell()},
    {id: 'subject', header: 'Subject', accessorFn: row => row.subject ?? '', sortFn: sortFn_text, cell: () => this.subjectCell()},
  ];
  protected readonly sorting = signal<SortingState>([{id: 'submitted', desc: true}]);
  protected readonly table = injectTable(() => ({
    features: reportTableFeatures, columns: this.columns, data: this.filtered(), getRowId: (row: ReportCase) => row.id,
    enableMultiSort: false, enableSortingRemoval: false, sortDescFirst: false, state: {sorting: this.sorting()},
    onSortingChange: update => {this.sorting.update(current => typeof update === 'function' ? update(current) : update); this.page.set(0);},
  }));
  protected readonly visible = computed(() => this.table.getRowModel().rows.slice(this.currentPage() * 25, (this.currentPage() + 1) * 25));
  protected mine = false;
  private validLink = true;
  private generation = 0;
  private tableEpoch = 0;

  constructor() {
    this.filters.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.page.set(0));
    this.context.resyncs.pipe(takeUntilDestroyed()).subscribe(() => {
      ++this.tableEpoch;
      void this.load();
    });
    const update = () => {if (this.document.visibilityState !== 'hidden') {++this.tableEpoch; void this.load();}};
    const changes = this.nativeChanges.subscribe(update);
    this.document.addEventListener('visibilitychange', update);
    this.destroy.onDestroy(() => {changes.unsubscribe(); this.document.removeEventListener('visibilitychange', update);});
    effect(() => {
      const scope = this.context.scope(), params = this.parameters();
      untracked(() => {
        ++this.generation; ++this.tableEpoch;
        this.rows.set([]); this.loaded.set(false); this.loading.set(false); this.tableError.set(''); this.page.set(0);
        this.reportTypes.set([]); this.typeSearch.set(''); this.typeError.set('');
        const subject = params.get('subject');
        this.validLink = ![subject].some(value => value !== null && !/^pid_[a-z2-7]{51}[aq]$/.test(value));
        this.mine = params.get('mine') === 'true';
        this.filters.reset({search: '', state: '', appeal: '', offence: '', subject: subject ?? ''});
        this.sorting.set([{id: 'submitted', desc: true}]);
        if (!this.validLink) {this.tableError.set('This report history link is invalid. Return to User Management to select a member.'); return;}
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
    const generation = this.generation, epoch = this.tableEpoch;
    this.loading.set(true);
    try {
      // Filter and sort the complete authorized result set, never just one native
      // page. Central case-ID cursors do not promise a catalog-wide snapshot.
      for (let attempt = 0; attempt < 2; ++attempt) {
        const rows = new Map<string, ReportRow>(), cursors = new Set<string>();
        let cursor: string | null = null, revision: string | null = null, restart = false;
        do {
          const value = await this.client.request(scope.id, {kind: 'list', mine: this.mine, state: null, subject: null, cursor, limit: 50});
          if (!this.current(scope, generation) || epoch !== this.tableEpoch) return;
          if (value.kind !== 'cases') {
            if (value.kind === 'error' && value.code === 'conflict' && attempt === 0) {restart = true; break;}
            this.rows.set([]); this.loaded.set(false);
            this.tableError.set(REPORT_ERRORS[value.kind === 'error' ? value.code : 'unavailable']);
            return;
          }
          if (revision !== null && revision !== value.catalog_revision) {restart = true; break;}
          revision = value.catalog_revision;
          for (const row of value.rows) rows.set(row.id, row);
          cursor = value.next_cursor;
          if (cursor && cursors.has(cursor)) throw new Error('Repeated report cursor');
          if (cursor) cursors.add(cursor);
        } while (cursor);
        if (restart) continue;
        this.rows.set([...rows.values()]); this.loaded.set(true); this.tableError.set('');
        this.page.set(this.currentPage());
        const types: {id: string; name: string}[] = [], typeCursors = new Set<string>();
        let typeCursor: string | null = null, typeRevision: string | null = null;
        do {
          const value = await this.moderation.request(scope.id, {kind: 'list', definition_kind: 'offence', enabled: null, cursor: typeCursor, limit: 100});
          if (!this.current(scope, generation) || epoch !== this.tableEpoch) return;
          if (value.kind !== 'page' || typeRevision !== null && typeRevision !== value.catalog_revision) {
            this.typeError.set('Report types could not be loaded.'); return;
          }
          typeRevision = value.catalog_revision;
          types.push(...value.rows);
          typeCursor = value.next_cursor;
          if (typeCursor && typeCursors.has(typeCursor)) {this.typeError.set('Report types could not be loaded.'); return;}
          if (typeCursor) typeCursors.add(typeCursor);
        } while (typeCursor);
        this.reportTypes.set(types); this.typeError.set('');
        return;
      }
      this.tableError.set('Reports are changing. Retrying automatically.');
    } catch (caughtError) {reportError(caughtError,'community-reports.component.ts:157');
      if (this.current(scope, generation) && epoch === this.tableEpoch) this.tableError.set('Reports could not be updated. Retrying automatically.');
    } finally {
      if (this.current(scope, generation)) {
        this.loading.set(false);
        if (epoch !== this.tableEpoch) void this.load();
      }
    }
  }
}
