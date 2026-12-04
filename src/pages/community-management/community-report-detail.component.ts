import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {HlmTextareaImports} from '@spartan-ng/helm/textarea';
import {CommunityAppealsClient} from '@core/services/community-appeals-client';
import {AppealWrite, CommunityAppeal} from '@core/interfaces/community-appeals-api';
import {injectConfirmation} from '@shared/components/confirmation/confirmation.service';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import {reportError} from '@core/services/report-error';
import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {ReportRow} from '@core/interfaces/community-reports-api';
import {ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked, viewChild, viewChildren} from '@angular/core';
import {DatePipe, DOCUMENT} from '@angular/common';
import {ActivatedRoute, RouterLink} from '@angular/router';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideArrowLeft, lucideChevronRight, lucideFileText, lucideMessagesSquare} from '@ng-icons/lucide';
import {HlmTabsImports} from '@spartan-ng/helm/tabs';
import {HlmTableImports} from '@spartan-ng/helm/table';
import {DiscordMessageFormat} from '@shared/components/user-message/discord-message-format/discord-message-format.component';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import {reportedMessage, reportedAttachments} from '@core/utils/reported-message';
import {CommunityReportDiscussionComponent} from './community-report-discussion.component';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {MarkdownRenderer} from '@shared/components/markdown-renderer/markdown-renderer.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityCaseActionsComponent} from './community-case-actions.component';
import {CommunitySustainDialogComponent} from './community-sustain-dialog.component';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {REPORT_APPEAL_STATUSES, REPORT_ERRORS, REPORT_STATES, ReportDetail, ReportWrite, ReviewAction, reportOperationId} from '@core/interfaces/community-reports-api';

@Component({
  selector: 'app-community-report-detail',
  host: {'[class.discussion-active]': "activeTab() !== 'details'"},
  imports: [SkeletonLayout, HlmTextareaImports, NgIcon, NotificationSeenDirective, DatePipe, RouterLink, HlmButtonImports, HlmTabsImports, HlmTableImports, DiscordMessageFormat, MediaDisplay, UserDisplay, MarkdownRenderer, CommunityCaseActionsComponent, CommunityReportDiscussionComponent, CommunitySustainDialogComponent],
  providers: [provideIcons({lucideArrowLeft, lucideChevronRight, lucideFileText, lucideMessagesSquare})],
  templateUrl: './community-report-detail.component.html',
  styleUrls: ['./management-section.css', './community-report-detail.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityReportDetailComponent {
  private readonly confirm = injectConfirmation();
  private readonly nativeChanges = inject(MESSAGE_BOARD_NATIVE_CHANGES);
  protected readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityReportsClient);
  private readonly appeals = inject(CommunityAppealsClient);
  protected readonly appeal = signal<CommunityAppeal | null>(null);
  protected readonly appealError = signal('');
  protected readonly appealReason = signal('');
  protected readonly appealPending = signal<AppealWrite | null>(null);
  protected readonly appealBusy = signal(false);
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly route = inject(ActivatedRoute);
  private readonly parameters = toSignal(this.route.paramMap, {initialValue: this.route.snapshot.paramMap});
  private readonly query = toSignal(this.route.queryParamMap, {initialValue: this.route.snapshot.queryParamMap});
  private readonly caseActions = viewChild(CommunityCaseActionsComponent);
  private readonly conversations = viewChildren(CommunityReportDiscussionComponent);
  protected readonly activeTab = signal('details');
  protected readonly sustainDialog = signal<ReportDetail | null>(null);
  protected readonly reportId = computed(() => this.parameters().get('reportId'));
  protected readonly returnQuery = computed(() => ({mine: this.query().get('mine'), subject: this.query().get('subject')}));
  protected readonly labels = REPORT_STATES;
  protected readonly appealLabels = REPORT_APPEAL_STATUSES;
  protected readonly detail = signal<ReportDetail | null>(null);
  private readonly sources = computed(() => this.detail()?.sources ?? [], {equal: (a, b) => JSON.stringify(a) === JSON.stringify(b)});
  protected readonly evidence = computed(() => this.sources().map(source => {
    const message = reportedMessage(source);
    return {source, message, attachments: message ? reportedAttachments(message) : []};
  }));
  protected readonly submissions = signal<ReportRow[]>([]);
  protected readonly submissionError = signal('');
  protected readonly caseDetail = computed(() => {
    const d = this.detail();
    return d ? {...d, row: {...d.row, id: d.case_report_id, head: d.case_head}} : null;
  });
  protected readonly imageUrls = signal<Record<number, string>>({});
  protected readonly imageError = signal('');
  protected readonly busy = signal(false);
  protected readonly actionBusy = signal(false);
  protected readonly pending = signal<ReportWrite | null>(null);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly stale = signal(false);
  protected readonly terminal = computed(() => ['sustained', 'dismissed'].includes(this.detail()?.row.state ?? ''));
  private generation = 0;
  private readEpoch = 0;
  private reading = false;
  private refreshRequested = false;

  constructor() {
    const imageScope = computed(() => ({scope: this.context.scope(), report: this.detail()?.row.id,
      images: this.detail()?.can_review ? this.detail()?.images ?? [] : []}),
      {equal: (a, b) => a.scope === b.scope && a.report === b.report && JSON.stringify(a.images) === JSON.stringify(b.images)});
    effect(onCleanup => {
      const {scope, report, images} = imageScope();
      const urls: string[] = []; let cancelled = false;
      this.imageUrls.set({}); this.imageError.set('');
      onCleanup(() => {cancelled = true; urls.forEach(url => URL.revokeObjectURL(url));});
      if (!scope || !report) return;
      void (async () => {
        for (const image of images) {
          const parts: Uint8Array<ArrayBuffer>[] = []; let offset = 0;
          while (offset < image.byte_length && !cancelled) {
            const result = await this.client.request(scope.id, {kind: 'image', report_id: report, index: image.index, offset});
            if (cancelled) return;
            if (result.kind !== 'image' || result.total !== image.byte_length) {this.imageError.set('This image could not be loaded. Reopen the report to try again.'); return;}
            parts.push(new Uint8Array(result.bytes)); offset += result.bytes.length;
          }
          if (cancelled) return;
          const url = URL.createObjectURL(new Blob(parts, {type: image.media_type})); urls.push(url);
          this.imageUrls.update(current => ({...current, [image.index]: url}));
        }
      })();
    });
    this.context.resyncs.pipe(takeUntilDestroyed()).subscribe(() => this.requestRefresh());
    const update = () => {if (this.document.visibilityState !== 'hidden') this.requestRefresh();};
    const changes = this.nativeChanges.subscribe(update);
    this.document.addEventListener('visibilitychange', update);
    this.destroy.onDestroy(() => {changes.unsubscribe(); this.document.removeEventListener('visibilitychange', update);});
    let previousScope: ReturnType<CommunityManagementContext['scope']> = null;
    effect(() => {
      const scope = this.context.scope(), id = this.reportId();
      untracked(() => {
        const sameCase = !!scope && scope === previousScope && !!this.detail() && this.submissions().some(row => row.id === id);
        previousScope = scope;
        ++this.generation; ++this.readEpoch;
        this.reading = false; this.refreshRequested = false;
        if (!sameCase) {this.detail.set(null); this.submissions.set([]); this.appeal.set(null); this.appealError.set(''); this.appealReason.set(''); this.appealPending.set(null); this.appealBusy.set(false);}
        this.submissionError.set(''); this.pending.set(null); this.sustainDialog.set(null);
        this.activeTab.set('details');
        this.busy.set(false); this.actionBusy.set(false); this.stale.set(false); this.error.set(''); this.notice.set('');
        if (scope && id) {
          if (!/^report_[a-z2-7]{51}[aq]$/.test(id)) this.error.set('This report link is invalid. Return to the report queue.');
          else void this.load(true);
        }
      });
    });
  }
  private hasUnsavedDetails(): boolean {return !!this.appealPending() || !!this.appealReason().trim() || !!this.pending() || !!this.caseActions()?.hasUnsavedChanges();}
  protected chatPending(): boolean {return this.conversations().some(chat => chat.isPending());}
  protected readonly hasAppeal = computed(() => this.detail()?.row.state === 'sustained' && ['pending', 'upheld', 'overturned'].includes(this.detail()?.row.appeal_status ?? ''));
  hasUnsavedChanges(): boolean {return !!this.context.scope() && (this.hasUnsavedDetails() || this.conversations().some(chat => chat.hasUnsavedChanges()));}
  isPending(): boolean {return !!this.context.scope() && (this.appealBusy() || !!this.appealPending() || this.busy() || !!this.pending() || !!this.sustainDialog() || this.actionBusy() || this.chatPending());}
  async canLeave(): Promise<boolean> {return !this.isPending() && (!this.hasUnsavedChanges() || await this.confirm('Discard the unsaved report changes?', {title: 'Discard changes?', action: 'Discard changes', destructive: true}));}
  private current(scope: ReturnType<CommunityManagementContext['scope']>, generation: number): boolean {
    return !this.destroy.destroyed && !!scope && this.context.scope() === scope && this.generation === generation;
  }
  private requestRefresh(): void {
    ++this.readEpoch; this.refreshRequested = true;
    if (!this.isPending() && !this.reading) void this.load();
  }
  protected actionsChanged(blocked: boolean): void {
    this.actionBusy.set(blocked);
    if (!blocked && this.refreshRequested) void this.load();
  }
  protected async reload(): Promise<void> {
    if (!await this.canLeave()) return;
    await this.load(true);
  }
  private async load(replace = false): Promise<void> {
    const scope = this.context.scope(), id = this.reportId();
    if (!scope || !id || !/^report_[a-z2-7]{51}[aq]$/.test(id) || this.destroy.destroyed || this.reading || this.isPending()) return;
    const generation = this.generation, epoch = this.readEpoch;
    this.reading = true; this.refreshRequested = false;
    if (replace) {this.busy.set(true); this.error.set('');}
    try {
      const value = await this.client.request(scope.id, {kind: 'detail', report_id: id});
      if (!this.current(scope, generation) || epoch !== this.readEpoch) return;
      if (value.kind !== 'detail') {
        this.error.set(REPORT_ERRORS[value.kind === 'error' ? value.code : 'unavailable']);
        this.stale.set(true);
        if (value.kind === 'error' && ['unauthorized', 'activation_required'].includes(value.code)) {
          this.detail.set(null);
        }
        return;
      }
      const previous = this.detail();
      // Background checks must not reset a punishment draft when the
      // report is unchanged. A changed head requires an explicit reload.
      const accessChanged = previous && (previous.can_review !== value.can_review || previous.reporter !== value.reporter);
      if (!replace && this.hasUnsavedDetails() && previous && !accessChanged) {
        if (previous.case_head !== value.case_head) this.stale.set(true);
        return;
      }
      if (replace || JSON.stringify(previous) !== JSON.stringify(value)) {
        this.detail.set(value);
        if (!value.can_review) this.activeTab.set('details');
      }
      this.stale.set(false); this.error.set('');
      await this.loadSubmissions(scope, generation, epoch, value);
      await this.loadAppeal(scope, generation, epoch, value);
    } catch (caughtError) {reportError(caughtError,'community-report-detail.component.ts:163');
      if (this.current(scope, generation)) {this.error.set(REPORT_ERRORS.unavailable); this.stale.set(true);}
    } finally {
      if (this.current(scope, generation)) {
        this.reading = false;
        if (replace) this.busy.set(false);
        if (this.refreshRequested && !this.isPending()) void this.load(replace);
      }
    }
  }
  protected async decideAppeal(overturn: boolean): Promise<void> {
    const appeal = this.appeal();
    if (!appeal?.can_decide || appeal.state !== 'pending' || this.isPending() || this.stale()) return;
    const reason = this.appealReason().trim();
    if (!reason || new TextEncoder().encode(reason).length > 2048) {this.appealError.set('Enter a decision reason within 2,048 bytes.'); return;}
    if (!await this.confirm(overturn ? 'Grant this appeal and reverse its linked action? Other restrictions will remain.' : 'Deny this appeal and keep the decision in place?',
      {title: overturn ? 'Grant appeal?' : 'Deny appeal?', action: overturn ? 'Grant appeal' : 'Deny appeal'})) return;
    if (this.appeal() !== appeal || this.isPending() || this.stale()) return;
    await this.writeAppeal({kind:'decide', operation_id:reportOperationId(), appeal_id:appeal.id, expected_head:appeal.head, overturn, reason});
  }
  protected async retryAppeal(): Promise<void> {const op = this.appealPending(); if (op && !this.appealBusy()) await this.writeAppeal(op);}
  private async writeAppeal(op: AppealWrite): Promise<void> {
    const scope = this.context.scope(), generation = this.generation;
    if (!scope) return;
    ++this.readEpoch; this.appealPending.set(op); this.appealBusy.set(true); this.appealError.set('');
    let saved = false;
    try {
      const result = await this.appeals.request(scope.id, op);
      if (!this.current(scope, generation)) return;
      if (result.kind === 'saved') {
        this.appealPending.set(null); this.appealReason.set(''); this.notice.set('Appeal decision saved.'); saved = true;
      } else {
        const code = result.kind === 'error' ? result.code : 'unavailable';
        this.appealError.set(REPORT_ERRORS[code]);
        if (code !== 'unavailable' && code !== 'commit_ambiguous') this.appealPending.set(null);
        if (code === 'conflict') this.stale.set(true);
        if (code === 'unauthorized') this.appeal.set(null);
      }
    } finally {if (this.current(scope, generation)) this.appealBusy.set(false);}
    if (saved && this.current(scope, generation)) this.requestRefresh();
  }
  private async loadAppeal(scope: NonNullable<ReturnType<CommunityManagementContext['scope']>>, generation: number, epoch: number, detail: ReportDetail): Promise<void> {
    if (!detail.can_review || !this.hasAppeal()) {this.appeal.set(null); this.appealError.set(''); return;}
    let cursor: string | null = null;
    const seen = new Set<string>();
    do {
      const result = await this.appeals.request(scope.id, {kind: 'queue', pending_only: false, cursor, limit: 20});
      if (!this.current(scope, generation) || epoch !== this.readEpoch) return;
      if (result.kind !== 'queue') {this.appeal.set(null); this.appealError.set('The appeal could not be loaded. Reload the report to try again.'); return;}
      const appeal = result.rows.find(row => row.report_id === detail.case_report_id);
      if (appeal) {this.appeal.set(appeal); this.appealError.set(''); return;}
      cursor = result.next_cursor;
      if (cursor && seen.has(cursor)) break;
      if (cursor) seen.add(cursor);
    } while (cursor);
    this.appeal.set(null); this.appealError.set('The appeal is unavailable with your current access.');
  }
  private async loadSubmissions(scope: NonNullable<ReturnType<CommunityManagementContext['scope']>>, generation: number, epoch: number, detail: ReportDetail): Promise<void> {
    if (!detail.can_review) {this.submissions.set([detail.row]); return;}
    const rows: ReportRow[] = [], seen = new Set<string>();
    let cursor: string | null = null, revision: string | null = null;
    do {
      const result = await this.client.request(scope.id, {kind: 'list', related_to: detail.row.id, mine: false, state: null, subject: null, cursor, limit: 50});
      if (!this.current(scope, generation) || epoch !== this.readEpoch) return;
      if (result.kind !== 'cases' || (revision !== null && result.catalog_revision !== revision)) {
        this.submissionError.set('Reports could not be updated. Retrying automatically.'); return;
      }
      revision = result.catalog_revision;
      rows.push(...result.rows); cursor = result.next_cursor;
      if (cursor && seen.has(cursor)) {this.submissionError.set('Reports could not be updated.'); return;}
      if (cursor) seen.add(cursor);
    } while (cursor);
    rows.sort((a,b) => Number(BigInt(a.submitted_ms)-BigInt(b.submitted_ms)) || a.id.localeCompare(b.id));
    this.submissions.set(rows); this.submissionError.set('');
  }
  protected async review(kind: 'sustain' | 'dismiss'): Promise<void> {
    const d = this.caseDetail(); if (!d || !d.can_review || this.isPending() || this.stale()) return;
    if (kind === 'sustain') {this.sustainDialog.set(d); return;}
    const action: ReviewAction = {kind: 'resolve', sustained: false, reason: ''};
    if (!await this.confirm('Dismiss all reports for this content? This decision will also apply to future reports.', {title: 'Dismiss reports?', action: 'Dismiss reports', destructive: true})) return;
    await this.write({kind: 'review', operation_id: reportOperationId(), report_id: d.row.id, expected_head: d.row.head, action});
  }
  protected closeSustain(): void {this.sustainDialog.set(null); this.requestRefresh();}
  protected async retry(): Promise<void> {const op = this.pending(); if (op) await this.write(op);}
  private async write(op: ReportWrite): Promise<void> {
    const scope = this.context.scope(); if (!scope || this.busy()) return;
    const generation = this.generation;
    ++this.readEpoch;
    this.pending.set(op); this.busy.set(true); this.error.set(''); this.notice.set(''); let saved = false;
    try {
      const value = await this.client.request(scope.id, op); if (!this.current(scope, generation)) return;
      if (value.kind === 'saved') {this.pending.set(null); this.notice.set('Case updated.'); saved = true;}
      else {const code = value.kind === 'error' ? value.code : 'unavailable'; this.error.set(REPORT_ERRORS[code]);
        if (code !== 'commit_ambiguous' && code !== 'unavailable') this.pending.set(null);
        if (code === 'conflict') this.stale.set(true);
        if (code === 'unauthorized' || code === 'activation_required') {this.detail.set(null);}}
    } catch (caughtError) {reportError(caughtError,'community-report-detail.component.ts:212');if (this.current(scope, generation)) this.error.set(REPORT_ERRORS.unavailable);}
    finally {if (this.current(scope, generation)) this.busy.set(false);}
    if (this.current(scope, generation) && (saved || this.refreshRequested)) this.requestRefresh();
  }
}
