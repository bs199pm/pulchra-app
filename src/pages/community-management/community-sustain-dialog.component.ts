import {injectConfirmation} from '@shared/components/confirmation/confirmation.service';
import {punishmentBlockMessage} from './punishment-eligibility';
import {reportError} from '@core/services/report-error';
import {ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal, viewChild} from '@angular/core';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideArrowLeft} from '@ng-icons/lucide';
import {DOCUMENT} from '@angular/common';
import {COMMUNITY_PERMISSIONS} from '@core/interfaces/community-admin-api';
import {CommunityCaseActionsComponent} from './community-case-actions.component';
import {CommunityManagementContext} from './community-management-context';
import {CommunityReportsClient} from '@core/services/community-reports-client';
import {PunishmentWrite, ReportDetail, ReportResult, ReportWrite, REPORT_ERRORS, reportOperationId} from '@core/interfaces/community-reports-api';

type ApplyPunishment = Extract<PunishmentWrite, {kind: 'apply_punishment'}>;

@Component({
  selector: 'app-community-sustain-dialog',
  imports: [HlmDialogImports, HlmButtonImports, NgIcon, CommunityCaseActionsComponent],
  providers: [provideIcons({lucideArrowLeft})],
  template: `
    <hlm-dialog state="open" [disableClose]="true" autoFocus=".sustain-title">
      <hlm-dialog-content *hlmDialogPortal [showCloseButton]="false" class="sm:max-w-2xl max-h-[calc(100dvh-4rem)] flex flex-col gap-0 overflow-hidden p-0">
        <hlm-dialog-header class="shrink-0 p-4">
          <h2 hlmDialogTitle class="sustain-title" tabindex="-1">Sustain report</h2>
          <p hlmDialogDescription>Confirm that the reported content breaks the community rules.</p>
        </hlm-dialog-header>
        <div class="sustain-body" role="region" aria-label="Report decision and punishment settings" tabindex="0">
          <p class="step-progress">Step {{stepNumber()}} of {{includePunishment() ? 3 : 2}}</p>
          <h3 id="sustain-step-title" tabindex="-1">{{step() === 'choice' ? 'Choose an outcome' : step() === 'settings' ? (outcome() === 'saved' ? 'Choose a saved punishment' : 'Create a custom punishment') : 'Review decision'}}</h3>
          @if (sustainedHead()) {<p role="status">The report is sustained. The punishment has not been confirmed yet.</p>}
          @if (error()) {<p class="error" role="alert">{{error()}}</p>}
          @if (busy()) {<p role="status">Saving...</p>}
          @if (step() === 'choice') {
            <div class="decision-choices" role="radiogroup" aria-label="Report outcome">
              <label><input type="radio" name="sustain-punishment" [checked]="!includePunishment()" (change)="outcome.set('none')" />
                <span><strong>Sustain without punishment</strong><small>Mark the report as valid without taking action against the member.</small></span></label>
              @if (report().row.subject && !punishmentBlock()) {
                <label><input type="radio" name="sustain-punishment" [checked]="outcome() === 'saved'" (change)="outcome.set('saved')" />
                  <span><strong>Use a saved punishment</strong><small>Choose from the community?s configured punishments.</small></span></label>
                <label><input type="radio" name="sustain-punishment" [checked]="outcome() === 'custom'" (change)="outcome.set('custom')" />
                  <span><strong>Create a custom punishment</strong><small>Set the action, scope, duration, and reason for this case.</small></span></label>
              }
            </div>
            @if (punishmentBlock(); as reason) {<p role="status">{{reason}} You can still sustain this report without punishment.</p>}
          }
          @if (settingsOpened()) {
            <div [hidden]="step() !== 'settings'">
              <app-community-case-actions [report]="report()" [prepareOnly]="true" [accessStale]="blocked()"
                externalFormId="sustain-punishment-form" [configurationMode]="outcome() === 'saved' ? 'saved' : 'custom'"
                (blockedChanged)="childBusy.set($event)" (prepared)="prepare($event)" />
            </div>
          }
          @if (step() === 'review') {
            <p>{{sustainedHead() ? 'The report is sustained.' : 'The report will be sustained.'}} This decision applies to all reports for this content, including future reports.</p>
            @if (includePunishment() && draft(); as action) {
              <dl class="decision-summary">
                <dt>Punishment</dt><dd>{{actionLabel(action)}}</dd>
                @if (action.action.kind !== 'warning') {
                  <dt>Duration</dt><dd>{{durationLabel(action)}}</dd>
                  <dt>Scope</dt><dd>{{summaryScope()}}</dd>
                }
                @if (action.action.kind === 'restriction') {<dt>Restricted capabilities</dt><dd>{{capabilityLabel(action)}}</dd>}
                <dt>Reason shown to the member</dt><dd class="reason">{{action.reason}}</dd>
                @if (action.private_note) {<dt>Private note</dt><dd class="reason">{{action.private_note}}</dd>}
              </dl>
            } @else {<p>No punishment will be applied.</p>}
          }
          @if (hasPending() && !busy()) {<p>The last action is unconfirmed. Retry to check its result.</p>}
        </div>
        <hlm-dialog-footer class="m-0 shrink-0 flex-row flex-wrap items-center">
          @if (step() !== 'choice' && !sustainedHead()) {
            <button hlmBtn variant="outline" size="icon" class="mr-auto" type="button" aria-label="Back" title="Back" [disabled]="blocked() || childBusy()" (click)="back()"><ng-icon name="lucideArrowLeft" aria-hidden="true" /></button>
          }
          <button hlmBtn variant="outline" type="button" [disabled]="blocked() || childBusy()" (click)="close()">{{sustainedHead() ? 'Finish without punishment' : 'Cancel'}}</button>
          @if (hasPending() && !busy()) {<button hlmBtn type="button" (click)="run()">Retry action</button>}
          @if (step() === 'choice') {
            <button hlmBtn type="button" (click)="next()">Continue</button>
          } @else if (step() === 'settings') {
            <button hlmBtn type="submit" form="sustain-punishment-form" [disabled]="blocked() || childBusy() || !punishmentReady()">Review decision</button>
          } @else if (includePunishment()) {
            <button hlmBtn type="submit" form="sustain-punishment-form" [disabled]="blocked() || childBusy() || !punishmentReady()">{{sustainedHead() ? 'Apply punishment' : 'Sustain and apply punishment'}}</button>
          } @else {
            <button hlmBtn type="button" [disabled]="blocked()" (click)="submit(null)">Confirm sustain</button>
          }
        </hlm-dialog-footer>
      </hlm-dialog-content>
    </hlm-dialog>
  `,
  styles: [':host {display:contents;} .sustain-body {flex:1 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:0 1rem 1rem;} .error {color:var(--destructive);} label {display:flex; align-items:center; gap:.6rem;} .step-progress {color:var(--muted-foreground); font-size:.875rem;} h3 {font-weight:600; margin:.5rem 0 1rem;} .decision-choices {display:grid; gap:.75rem;} .decision-choices label {align-items:flex-start; padding:1rem; border:1px solid var(--border); border-radius:var(--radius); cursor:pointer;} .decision-choices label:has(input:checked) {border-color:var(--primary); background:var(--accent);} .decision-choices input {appearance:none; display:grid; place-items:center; flex:0 0 1rem; width:1rem; height:1rem; margin:.25rem 0 0; border:1.5px solid var(--muted-foreground); border-radius:50%; background:transparent; cursor:pointer;} .decision-choices input::after {content:""; width:.5rem; height:.5rem; border-radius:50%; background:var(--primary); opacity:0;} .decision-choices input:checked {border-color:var(--primary);} .decision-choices input:checked::after {opacity:1;} .decision-choices input:focus-visible {outline: 1px solid var(--ring); outline-offset: -1px; box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent);} .decision-choices small {display:block; color:var(--muted-foreground); margin-top:.25rem;} .decision-summary {margin-top:1rem;} dt {color:var(--muted-foreground); margin-top:.75rem;} dd {margin:0;} .reason {white-space:pre-wrap; overflow-wrap:anywhere;}'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunitySustainDialogComponent {
  private readonly confirm = injectConfirmation();
  private readonly document = inject(DOCUMENT);
  protected readonly step = signal<'choice' | 'settings' | 'review'>('choice');
  protected readonly settingsOpened = signal(false);
  protected readonly draft = signal<ApplyPunishment | null>(null);
  protected readonly summaryScope = signal('Entire community');
  protected readonly stepNumber = computed(() => this.step() === 'choice' ? 1 : this.step() === 'settings' ? 2 : this.includePunishment() ? 3 : 2);
  readonly report = input.required<ReportDetail>();
  readonly finished = output<void>();
  readonly cancelled = output<void>();
  private readonly client = inject(CommunityReportsClient);
  private readonly context = inject(CommunityManagementContext);
  private readonly destroy = inject(DestroyRef);
  private readonly form = viewChild(CommunityCaseActionsComponent);
  protected readonly punishmentReady = computed(() => this.form()?.canSubmit() ?? false);
  protected readonly outcome = signal<'none' | 'saved' | 'custom'>('none');
  protected readonly punishmentBlock = computed(() => punishmentBlockMessage(this.report()));
  protected readonly includePunishment = computed(() => !this.punishmentBlock() && this.outcome() !== 'none');
  protected readonly busy = signal(false);
  protected readonly childBusy = signal(false);
  protected readonly error = signal('');
  protected readonly sustainedHead = signal<string | null>(null);
  private readonly review = signal<Extract<ReportWrite, {kind: 'review'}> | null>(null);
  private readonly punishment = signal<ApplyPunishment | null>(null);
  protected readonly hasPending = computed(() => !!this.review() || !!this.punishment());
  protected readonly blocked = computed(() => this.busy() || this.hasPending());

  private goTo(step: 'choice' | 'settings' | 'review'): void {
    this.step.set(step);
    queueMicrotask(() => this.document.getElementById('sustain-step-title')?.focus());
  }
  protected next(): void {
    if (this.includePunishment()) {this.settingsOpened.set(true); this.goTo('settings');}
    else this.goTo('review');
  }
  protected back(): void {
    if (this.blocked() || this.childBusy() || this.sustainedHead()) return;
    this.goTo(this.step() === 'review' && this.includePunishment() ? 'settings' : 'choice');
  }
  protected prepare(action: ApplyPunishment): void {
    if (this.punishmentBlock()) return;
    if (this.step() === 'review') {void this.submit(action); return;}
    this.draft.set(action);
    this.summaryScope.set(this.form()?.preparedScopeLabel() ?? 'Entire community');
    this.goTo('review');
  }
  protected actionLabel(action: ApplyPunishment): string {
    return ({warning: 'Warning', restriction: 'Capability restriction / timeout', channel_ban: 'Channel ban'} as Record<string, string>)[action.action.kind] ?? action.action.kind;
  }
  protected durationLabel(action: ApplyPunishment): string {
    return 'duration_seconds' in action.action && action.action.duration_seconds ? `${action.action.duration_seconds} seconds` : 'No expiry';
  }
  protected capabilityLabel(action: ApplyPunishment): string {
    if (action.action.kind !== 'restriction') return '';
    const denied = BigInt(action.action.denied);
    return COMMUNITY_PERMISSIONS.filter(permission => (denied & permission.bit) !== 0n).map(permission => permission.label).join(', ');
  }

  protected async close(): Promise<void> {
    if (this.blocked() || this.childBusy()) return;
    if (this.sustainedHead()) {this.finished.emit(); return;}
    if (this.form()?.hasUnsavedChanges() && !await this.confirm('Discard the punishment changes?', {title: 'Discard changes?', action: 'Discard changes', destructive: true})) return;
    this.cancelled.emit();
  }

  protected async submit(punishment: ApplyPunishment | null): Promise<void> {
    if (punishment && this.punishmentBlock()) return;
    if (this.blocked() || this.childBusy()) return;
    const report = this.report();
    if (!report.can_review) return;
    const head = this.sustainedHead();
    if (!head) this.review.set({kind: 'review', operation_id: reportOperationId(), report_id: report.row.id,
      expected_head: report.row.head, action: {kind: 'resolve', sustained: true, reason: ''}});
    this.punishment.set(punishment ? {...punishment, expected_head: head ?? report.row.head} : null);
    await this.run();
  }

  protected async run(): Promise<void> {
    const scope = this.context.scope(), report = this.report();
    if (!scope || this.busy() || !this.hasPending()) return;
    const current = () => !this.destroy.destroyed && scope === this.context.scope() && report === this.report();
    this.busy.set(true); this.error.set('');
    try {
      const review = this.review();
      if (review) {
        const result = await this.client.request(scope.id, review);
        if (!current()) return;
        if (result.kind !== 'saved') {this.failed(result, false); return;}
        this.sustainedHead.set(result.head); this.review.set(null);
        this.punishment.update(op => op ? {...op, expected_head: result.head} : null);
      }
      const punishment = this.punishment();
      if (punishment) {
        const result = await this.client.request(scope.id, punishment);
        if (!current()) return;
        if (result.kind !== 'action_saved') {this.failed(result, true); return;}
        this.punishment.set(null);
      }
      this.finished.emit();
    } catch (caughtError) {reportError(caughtError,'community-sustain-dialog.component.ts:112');if (current()) this.error.set(REPORT_ERRORS.unavailable);}
    finally {if (current()) this.busy.set(false);}
  }

  private failed(result: ReportResult, applying: boolean): void {
    const code = result.kind === 'error' ? result.code : 'unavailable';
    this.error.set(REPORT_ERRORS[code]);
    if (code === 'unavailable' || code === 'commit_ambiguous') return;
    if (!applying) this.review.set(null);
    this.punishment.set(null);
  }
}
