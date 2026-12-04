import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import {ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked} from '@angular/core';
import {DatePipe} from '@angular/common';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideChevronRight, lucideCircleCheck, lucideX} from '@ng-icons/lucide';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {REPORT_APPEAL_STATUSES, REPORT_ERRORS, ReportRow, ReportSource, CasePunishment} from '@core/interfaces/community-reports-api';
import {COMMUNITY_PERMISSIONS} from '@core/interfaces/community-admin-api';
import {ChannelService} from '@core/services/channel.service';
import {ReportCase, reportCases} from '@core/interfaces/report-cases';
import {FormControl} from '@angular/forms';
import {toSignal} from '@angular/core/rxjs-interop';
import {MessageComposer} from '@shared/components/message-composer/message-composer.component';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {CommunityAppealsClient} from '@core/services/community-appeals-client';
import {AppealWrite} from '@core/interfaces/community-appeals-api';
import {reportOperationId} from '@core/interfaces/community-reports-api';
import {injectConfirmation} from '@shared/components/confirmation/confirmation.service';
import {DiscordMessageFormat} from '@shared/components/user-message/discord-message-format/discord-message-format.component';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import {MarkdownRenderer} from '@shared/components/markdown-renderer/markdown-renderer.component';
import {reportedMessage, reportedAttachments} from '@core/utils/reported-message';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {Skeleton} from '@shared/components/skeleton/skeleton';

@Component({
  selector: 'app-community-standing',
  imports: [Skeleton, NotificationSeenDirective, DiscordMessageFormat, MediaDisplay, MarkdownRenderer, DatePipe, HlmButtonImports, NgIcon, MessageComposer, HlmDialogImports],
  providers: [provideIcons({lucideChevronRight, lucideCircleCheck, lucideX})],
  template: `
    <header>
      <h2>Community standing</h2>
      <p>Sustained reports affecting your account in this community.</p>
    </header>
    @if (loading()) {
      <div class="standing-reports" role="status" aria-label="Loading community standing" aria-busy="true">
        <div class="standing-columns" aria-hidden="true"><span>Report</span><span>Status</span><span>Reported</span><span>Appeal status</span></div>
        @for (row of [0, 1, 2, 3]; track row) {
          <div class="standing-skeleton-row" aria-hidden="true">
            <div class="report-copy"><app-skeleton class="skeleton-title" shape="text" /></div>
            <div class="report-statuses">
              <span class="report-state skeleton-status"><span class="status-dot"></span>Sustained<app-skeleton /></span>
            </div>
            <p class="report-date skeleton-date">{{ skeletonDate | date:'mediumDate' }}<app-skeleton shape="text" /></p>
            <div class="appeal-status">
              <span class="report-state skeleton-status"><span class="status-dot"></span>{{ appealLabels.not_appealed }}<app-skeleton /></span>
            </div>
          </div>
        }
      </div>
    } @else if (error()) {
      <div role="alert"><p>{{ error() }}</p><button hlmBtn variant="outline" (click)="load()">Try again</button></div>
    } @else {
      <div class="standing-reports" role="list" aria-label="Sustained reports">
        @if (cases().length) {
          <div class="standing-columns" aria-hidden="true"><span>Report</span><span>Status</span><span>Reported</span><span>Appeal status</span></div>
        }
        @for (report of cases(); track report.case_key) {
          <article role="listitem" [notificationSeen]="{kinds: ['community_report_sustained'], resourceIds: reportNotificationIds(report), communityId: scope()!.id}">
            <div class="report-copy">
              <h3><button type="button" class="report-link" aria-haspopup="dialog" (click)="openEvidence(report)">{{ report.offence_name }}</button></h3>
            </div>
            <div class="report-statuses">
              <span class="report-state" data-tone="danger"><span class="status-dot" aria-hidden="true"></span>Sustained</span>
            </div>
            <p class="report-date"><span class="sr-only">Reported </span>{{ report.submitted_ms | date:'mediumDate' }}</p>
            <div class="appeal-status">
              <span class="report-state" [attr.data-tone]="report.appeal_status === 'pending' ? 'warning' : 'muted'"><span class="status-dot" aria-hidden="true"></span>{{ appealLabels[report.appeal_status] }}</span>
            </div>
          </article>
        } @empty {
          <div class="standing-empty" role="status">
            <ng-icon name="lucideCircleCheck" size="32" aria-hidden="true" />
            <p>No sustained reports</p>
          </div>
        }
      </div>
    }
    @if (evidenceReport(); as report) {
      <hlm-dialog state="open" [disableClose]="busy() || !!pending() || text.dirty" (stateChanged)="$event === 'closed' ? closeEvidence() : null">
        <hlm-dialog-content *hlmDialogPortal [showCloseButton]="false" class="w-[calc(100vw-2rem)] max-w-3xl sm:max-w-3xl max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <button hlmBtn variant="ghost" size="icon" type="button" class="absolute right-2 top-2" aria-label="Close" [disabled]="busy() || !!pending()" (click)="closeEvidence()"><ng-icon name="lucideX" size="20" aria-hidden="true" /></button>
          <hlm-dialog-header>
            <h3 hlmDialogTitle>Reported content</h3>
            <p hlmDialogDescription>{{ report.offence_name }}: content captured when this report was submitted.</p>
          </hlm-dialog-header>
          <div class="reported-content">
            @if (evidenceLoading()) {<p role="status">Loading reported content...</p>}
            @else if (evidenceError()) {
              <p role="alert">{{ evidenceError() }}</p>
              <button hlmBtn variant="outline" (click)="openEvidence(report)">Try again</button>
            } @else if (evidence(); as item) {
              @if (item.message; as message) {
                <discord-message-format [message]="message">
                  @if (item.attachments.length) {
                    <div class="evidence-attachments" role="group" aria-label="Reported attachments">
                      @for (attachment of item.attachments; track attachment) {
                        <media-display [channelID]="message.channelID" [mediaID]="attachment"
                          [galleryMediaIDs]="item.attachments" [gallerySpoilerIDs]="message.spoilerAttachmentIDs ?? []"
                          [spoilered]="message.spoilerAttachmentIDs?.includes(attachment) === true" fallbackLabel="Reported attachment unavailable" />
                      }
                    </div>
                  }
                </discord-message-format>
              } @else if (item.source.text) {
                <markdown-renderer [markdown]="item.source.text" />
              } @else if (item.source.target.kind === 'member') {
                <p>This report concerns your account rather than a specific message.</p>
              } @else {<p>The original reported content is unavailable.</p>}
            } @else {<p>The original reported content is unavailable.</p>}
            @if (!evidenceLoading()) {
              @if (punishmentsError()) {
                <div class="punishment-section"><p role="alert">{{ punishmentsError() }}</p><button hlmBtn variant="outline" size="sm" (click)="openEvidence(report)">Try again</button></div>
              } @else if (punishments().length) {
                <section class="punishment-section" aria-label="Punishments">
                  <h4>Punishments</h4>
                  @for (punishment of punishments(); track punishment.id) {
                    <div class="punishment-record">
                      <div class="punishment-heading"><strong>{{ punishmentLabels[punishment.action.kind] }}</strong><span class="report-state" [attr.data-tone]="punishment.state === 'active' ? 'warning' : 'muted'"><span class="status-dot" aria-hidden="true"></span>{{ punishmentStates[punishment.state] }}</span></div>
                      <p class="punishment-reason">{{ punishment.reason }}</p>
                      @if (punishment.action.kind === 'restriction') {<p>Restricted: {{ restrictedCapabilities(punishment.action.denied) }}</p>}
                      @if (punishment.action.kind === 'restriction' || punishment.action.kind === 'channel_ban') {<p>Scope: {{ punishmentScope(punishment.action.channel) }}</p>}
                      <p class="punishment-dates">Applied {{ punishment.starts_ms | date:'medium' }}
                        @if (punishment.expires_ms) {<br>{{ punishment.state === 'expired' ? 'Expired' : 'Expires' }} {{ punishment.expires_ms | date:'medium' }}}
                        @else if (punishment.action.kind !== 'warning') {<br>No expiry}
                      </p>
                      @if (punishment.reversal_reason) {<p>Revocation reason: {{ punishment.reversal_reason }}</p>}
                    </div>
                  }
                </section>
              }
            }
          </div>
          <div class="appeal-section">
            @if (report.appeal_status === 'not_appealed') {
              <form class="appeal-form w-full" (submit)="$event.preventDefault(); submitAppeal()">
                <span>Appeal explanation</span>
                <message-composer [embedded]="true" ariaLabel="Appeal explanation"
                  [communityEmojisEnabled]="true"
                  [value]="appealText()" (valueChange)="updateAppealText($event)"
                  [disabled]="busy() || !!pending()" [canAddAttachments]="false" />
                @if (appealError()) {<p role="alert">{{ appealError() }}</p>}
                <div class="appeal-actions">
                  <button hlmBtn type="submit" [disabled]="busy() || evidenceLoading() || !!evidenceError() || (!pending() && !text.value.trim())">{{ busy() ? 'Submitting...' : pending() ? 'Retry submission' : 'Submit appeal' }}</button>
                </div>
              </form>
            } @else {
              <details class="submitted-appeal" open aria-label="Your appeal">
                <summary>
                  <ng-icon class="appeal-chevron" name="lucideChevronRight" size="18px" aria-hidden="true" />
                  <span class="appeal-heading">Your appeal</span>
                  <span class="report-state" [attr.data-tone]="report.appeal_status === 'pending' ? 'warning' : 'muted'"><span class="status-dot" aria-hidden="true"></span>{{ appealLabels[report.appeal_status] }}</span>
                  @if (report.appealed_ms) {<span class="appeal-date">Appealed {{ report.appealed_ms | date:'mediumDate' }}</span>}
                </summary>
                @if (submittedAppeal(); as information) {
                  <markdown-renderer [markdown]="information" />
                }
              </details>
            }
          </div>
        </hlm-dialog-content>
      </hlm-dialog>
    }
  `,
  styles: `
    :host {display:block; width:100%; max-width:64rem; margin-inline:auto; padding:clamp(1.5rem,4vw,3rem); padding-top:1.5rem;}
    header {margin-bottom:2rem; text-align:center;}
    h2 {font-size:1.75rem; font-weight:650; line-height:1.3; margin:0 0 .5rem;}
    p {color:var(--muted-foreground); margin:.5rem 0 0;}
    .standing-reports {display:grid; grid-template-columns:minmax(0,1fr) auto auto minmax(9rem,auto); column-gap:1.5rem;}
    article, .standing-skeleton-row, .standing-columns {display:grid; grid-template-columns:subgrid; grid-column:1 / -1; align-items:center; column-gap:1.5rem;}
    article, .standing-skeleton-row { padding:1rem 0; border-bottom:1px solid var(--border);}
    .standing-skeleton-row .report-copy {display:flex; align-items:center; min-height:1.5rem;}
    .skeleton-title {width:70%; max-width:18rem; height:1rem;}
    .skeleton-status, .skeleton-date {position:relative; color:transparent;}
    .skeleton-status {border-color:transparent; background:transparent;}
    .skeleton-status .status-dot {visibility:hidden;}
    .skeleton-status app-skeleton {position:absolute; inset:0; border-radius:inherit;}
    .skeleton-date {width:max-content;}
    .skeleton-date app-skeleton {position:absolute; inset-inline:0; top:50%; transform:translateY(-50%); height:1em;}
    .standing-columns {padding-bottom:.5rem; color:var(--muted-foreground); font-size:.75rem;}
    .appeal-status {display:flex; flex-direction:column; align-items:flex-start; gap:.4rem;}
    .appeal-date {margin:0; font-size:.875rem;}
    .appeal-form {display:grid; gap:.75rem;}
    .appeal-section {border-top:1px solid var(--border); padding-top:1rem;}
    .submitted-appeal {min-width:0; overflow-wrap:anywhere;}
    .submitted-appeal summary {display:flex; align-items:center; flex-wrap:wrap; gap:.5rem; list-style:none; cursor:pointer;}
    .submitted-appeal summary::-webkit-details-marker {display:none;}
    .submitted-appeal summary:focus-visible {outline: 1px solid var(--ring); outline-offset: -1px; box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent); border-radius:2px;}
    .appeal-heading {font-size:1rem; font-weight:600;}
    .appeal-chevron {flex-shrink:0;}
    .submitted-appeal[open] .appeal-chevron {transform:rotate(90deg);}
    .submitted-appeal .appeal-date {margin-left:auto; color:var(--muted-foreground); text-align:right;}
    .submitted-appeal markdown-renderer {display:block; margin-top:.75rem;}
    .appeal-form message-composer {min-width:0;}
    .appeal-form p {font-size:.875rem; margin:0;}
    .appeal-actions {display:flex; justify-content:flex-end; gap:.5rem; margin-top:.5rem;}
    .report-copy {min-width:0;}
    .report-link {color:var(--primary); text-align:left; cursor:pointer; text-decoration:underline; text-underline-offset:.2em;}
    .report-link:hover {color:var(--foreground);}
    .report-link:focus-visible {outline: 1px solid var(--ring); outline-offset: -1px; box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent); border-radius:2px;}
    .reported-content {min-width:0; }
    .punishment-section {border-top:1px solid var(--border); margin-top:1rem; padding-top:1rem;}
    .punishment-section h4 {font-size:1rem; font-weight:600; margin:0 0 .75rem;}
    .punishment-record + .punishment-record {margin-top:1rem; padding-top:1rem; border-top:1px solid var(--border);}
    .punishment-heading {display:flex; align-items:center; flex-wrap:wrap; gap:.5rem;}
    .punishment-record p {font-size:.875rem; overflow-wrap:anywhere;}
    .punishment-record .punishment-reason {color:var(--foreground); white-space:pre-wrap;}
    .evidence-attachments {display:flex; flex-wrap:wrap; gap:.5rem;}
    .report-date {font-size:.875rem; margin:0; white-space:nowrap; text-align:left;}
    .report-statuses {display:flex; flex-wrap:wrap; gap:.5rem;}
    @media (max-width:760px) {.standing-reports {grid-template-columns:minmax(0,1fr);} .standing-columns {display:none;} article, .standing-skeleton-row {grid-template-columns:minmax(0,1fr); gap:.75rem;} .report-date {text-align:left;}}
    h3 {font-size:1rem; font-weight:600; margin:0; overflow-wrap:anywhere;}
    .report-state {--status-color:var(--muted-foreground); display:inline-flex; align-items:center; gap:.4rem; white-space:nowrap; font-size:.75rem; padding:.2rem .6rem; border:1px solid color-mix(in oklch,var(--status-color) 40%,transparent); background:color-mix(in oklch,var(--status-color) 10%,transparent); border-radius:999px;}
    .report-state[data-tone="danger"] {--status-color:var(--destructive);}
    .report-state[data-tone="warning"] {--status-color:var(--warning);}
    .status-dot {width:.5rem; height:.5rem; border-radius:50%; background:var(--status-color);}
    .standing-empty {grid-column:1 / -1; display:flex; flex-direction:column; align-items:center; gap:.75rem; padding-block:2rem; text-align:center; color:var(--muted-foreground);}
    .standing-empty p {margin:0;}
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityStandingComponent {
  private readonly appealsClient = inject(CommunityAppealsClient);
  private readonly destroy = inject(DestroyRef);
  private readonly confirm = injectConfirmation();
  protected readonly text = new FormControl('', {nonNullable:true});
  protected readonly appealText = toSignal(this.text.valueChanges, {initialValue:''});
  protected updateAppealText(value:string):void {
    if (this.busy() || this.pending()) return;
    this.text.setValue(value); this.text.markAsDirty();
  }
  protected readonly busy = signal(false);
  protected readonly pending = signal<Extract<AppealWrite, {kind:'submit_report'}> | null>(null);
  protected readonly appealError = signal('');
  private readonly client = inject(CommunityReportsClient);
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly ui = inject(UiCoordinator);
  protected reportNotificationIds(report: ReportCase): string[] {return report.submissions.map(row => row.id);}
  protected readonly scope = computed(() => {
    const profile = this.prototype.profile(), community = this.prototype.activeCommunity();
    const session = this.ui.unlockReceipt();
    return profile?.state === 'ready' && profile.identity_id && community && this.ui.unlocked()
      ? {id: community.community_id, subject: profile.identity_id, session} : null;
  }, {equal:(a,b) => a?.id === b?.id && a?.subject === b?.subject && a?.session === b?.session});
  protected readonly loading = signal(true);
  protected readonly skeletonDate = Date.now();
  protected readonly error = signal('');
  private readonly rows = signal<ReportRow[]>([]);
  protected readonly cases = computed(() => reportCases(this.rows()).sort((a,b) => Number(BigInt(b.submitted_ms) - BigInt(a.submitted_ms))));
  protected readonly appealLabels = REPORT_APPEAL_STATUSES;
  private generation = 0;
  private evidenceGeneration = 0;
  private readonly channels = inject(ChannelService);
  protected readonly punishments = signal<CasePunishment[]>([]);
  protected readonly punishmentsError = signal('');
  protected readonly punishmentLabels = {warning:'Warning', restriction:'Restriction', channel_ban:'Channel ban', hide_content:'Content hidden', request_suspension:'Suspension request', request_removal:'Removal request'};
  protected readonly punishmentStates = {active:'Active', revoked:'Revoked', expired:'Expired', pending:'Pending'};
  protected restrictedCapabilities(denied:string):string {
    return COMMUNITY_PERMISSIONS.filter(permission => (BigInt(denied) & permission.bit) !== 0n).map(permission => permission.label).join(', ');
  }
  protected punishmentScope(channel:string|null):string {
    if (!channel) return 'Entire community';
    const name=this.channels.boardChannels().find(value => value.channelID === 'channel05_' + channel)?.name;
    return name ? '#' + name : 'Restricted channel';
  }
  protected readonly evidenceReport = signal<ReportRow | null>(null);
  protected readonly evidenceLoading = signal(false);
  protected readonly evidenceError = signal('');
  protected readonly submittedAppeal = signal<string | null>(null);
  private readonly evidenceSource = signal<ReportSource | null>(null);
  protected readonly evidence = computed(() => {
    const source=this.evidenceSource();
    if (!source) return null;
    const message=reportedMessage(source);
    return {source,message,attachments:message ? reportedAttachments(message) : []};
  });

  protected async closeEvidence():Promise<void> {
    if (this.busy() || this.pending()) return;
    if (this.text.dirty && this.text.value && !await this.confirm('Discard your appeal explanation?', {title:'Discard appeal?',action:'Discard changes',destructive:true})) return;
    this.resetEvidence();
  }
  private resetEvidence():void {
    this.text.reset(); this.appealError.set('');
    ++this.evidenceGeneration;
    this.submittedAppeal.set(null);
    this.punishments.set([]); this.punishmentsError.set('');
    this.evidenceReport.set(null); this.evidenceSource.set(null); this.evidenceError.set(''); this.evidenceLoading.set(false);
  }
  protected async openEvidence(report:ReportRow):Promise<void> {
    if (this.busy() || this.pending()) return;
    if (this.evidenceReport()?.id !== report.id) {this.text.reset(); this.appealError.set('');}
    const scope=this.scope(), generation=++this.evidenceGeneration;
    if (!scope) return;
    this.submittedAppeal.set(null);
    this.punishments.set([]); this.punishmentsError.set('');
    this.evidenceReport.set(report); this.evidenceSource.set(null); this.evidenceError.set(''); this.evidenceLoading.set(true);
    try {
      const [result, punishments]=await Promise.all([
        this.client.request(scope.id,{kind:'detail',report_id:report.id}),
        this.client.request(scope.id,{kind:'punishments',report_id:report.id}),
      ]);
      if (this.destroy.destroyed || scope !== this.scope() || generation !== this.evidenceGeneration) return;
      if (punishments.kind === 'punishments') this.punishments.set(punishments.rows.filter(row => row.subject === scope.subject));
      else this.punishmentsError.set('Could not load punishments. Please try again.');
      if (result.kind !== 'detail') {
        this.evidenceError.set(REPORT_ERRORS[result.kind === 'error' ? result.code : 'unavailable']); return;
      }
      this.evidenceReport.set({...result.row,id:result.case_report_id,head:result.case_head});
      this.submittedAppeal.set(result.own_appeal_information ?? null);
      const source=result.sources[0];
      this.evidenceSource.set(source?.subject === scope.subject ? source : null);
    } finally {
      if (!this.destroy.destroyed && scope === this.scope() && generation === this.evidenceGeneration) this.evidenceLoading.set(false);
    }
  }

  constructor() {
    effect(onCleanup => {
      this.scope();
      untracked(() => {
        this.resetEvidence(); this.text.reset(); this.pending.set(null); this.busy.set(false); this.appealError.set('');
        void this.load();
      });
      onCleanup(() => { ++this.generation; });
    });
  }

  protected async submitAppeal():Promise<void> {
    const scope=this.scope(), report=this.evidenceReport();
    if (!scope || !report || this.busy() || report.appeal_status !== 'not_appealed') return;
    const information=this.text.value.trim();
    if (!information || new TextEncoder().encode(information).length>4096 || information.includes('\0')) {
      this.appealError.set('Enter an explanation of up to 4,096 bytes.'); return;
    }
    const operation=this.pending() ?? {kind:'submit_report' as const,operation_id:reportOperationId(),appeal_id:reportOperationId(),report_id:report.id,expected_head:report.head,information};
    this.pending.set(operation); this.busy.set(true); this.appealError.set('');
    try {
      const result=await this.appealsClient.request(scope.id,operation);
      if (this.destroy.destroyed || scope !== this.scope()) return;
      if (result.kind === 'saved') {
        this.pending.set(null); this.resetEvidence();
        await this.load();
      } else {
        const code=result.kind === 'error' ? result.code : 'unavailable';
        this.appealError.set(REPORT_ERRORS[code]);
        if (code !== 'unavailable' && code !== 'commit_ambiguous') this.pending.set(null);
      }
    } finally {if (!this.destroy.destroyed && scope === this.scope()) this.busy.set(false);}
  }

  protected async load(): Promise<void> {
    const scope = this.scope(), generation = ++this.generation;
    this.rows.set([]); this.error.set(''); this.loading.set(true);
    if (!scope) {this.error.set('Unlock your account and select a community to view your standing.'); this.loading.set(false); return;}
    const rows: ReportRow[] = [], cursors = new Set<string>();
    let cursor: string | null = null;
    try {
      do {
        const result = await this.client.request(scope.id, {kind:'list', mine:false, state:'sustained', subject:scope.subject, cursor, limit:50});
        if (generation !== this.generation || scope !== this.scope()) return;
        if (result.kind !== 'cases') {this.error.set(REPORT_ERRORS[result.kind === 'error' ? result.code : 'unavailable']); return;}
        rows.push(...result.rows);
        cursor = result.next_cursor;
        if (cursor && cursors.has(cursor)) {this.error.set('Could not load all reports. Please try again.'); return;}
        if (cursor) cursors.add(cursor);
      } while (cursor);
      this.rows.set(rows);
    } finally {
      if (generation === this.generation && scope === this.scope()) this.loading.set(false);
    }
  }
}
