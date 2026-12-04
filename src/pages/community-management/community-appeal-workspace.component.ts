import {SkeletonLayout} from '@shared/components/skeleton/skeleton-layout';
import {injectConfirmation} from '@shared/components/confirmation/confirmation.service';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {HlmTextareaImports} from '@spartan-ng/helm/textarea';
import {ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal, untracked} from '@angular/core';
import {DatePipe} from '@angular/common';
import {RouterLink} from '@angular/router';
import {FormControl, ReactiveFormsModule, Validators} from '@angular/forms';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {CommunityAppealsClient} from '@core/services/community-appeals-client';
import {AppealWrite, CommunityAppeal, CommunityNotice} from '@core/interfaces/community-appeals-api';
import {REPORT_ERRORS, reportOperationId} from '@core/interfaces/community-reports-api';

@Component({
  selector: 'app-community-appeal-workspace',
  imports: [SkeletonLayout, NotificationSeenDirective, UserDisplay, HlmTextareaImports, DatePipe, RouterLink, ReactiveFormsModule, HlmButtonImports],
  templateUrl: './community-appeal-workspace.component.html',
  styleUrls: ['./management-section.css', './community-appeal-workspace.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityAppealWorkspaceComponent {
  private readonly confirm = injectConfirmation();
  readonly scope = input.required<{id: string; profile: string; session: unknown}>();
  readonly reviewMode = input(false);
  private readonly client = inject(CommunityAppealsClient);
  private readonly destroy = inject(DestroyRef);
  protected readonly notices = signal<CommunityNotice[]>([]);
  protected readonly appeals = signal<CommunityAppeal[]>([]);
  protected readonly next = signal<string | null>(null);
  private refreshEpoch = 0;
  private refreshRequested = false;
  protected readonly pendingOnly = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly pending = signal<AppealWrite | null>(null);
  protected readonly stale = signal(false);
  protected readonly selectedNotice = signal<CommunityNotice | null>(null);
  protected readonly selectedAppeal = signal<CommunityAppeal | null>(null);
  protected readonly text = new FormControl('', {nonNullable: true, validators: [Validators.required]});
  constructor() {effect(() => {this.scope(); this.reviewMode(); untracked(() => {++this.refreshEpoch; this.refreshRequested = false; this.notices.set([]); this.appeals.set([]); this.next.set(null); this.notice.set(''); this.stale.set(false); this.pending.set(null); this.busy.set(false); this.text.reset(); this.selectedNotice.set(null); this.selectedAppeal.set(null); void this.load();});});}
  invalidate(): void {
    ++this.refreshEpoch; this.refreshRequested = true; this.stale.set(true);
    this.refreshIfClean();
  }
  private refreshIfClean(): void {
    if (this.refreshRequested && !this.busy() && !this.hasUnsavedChanges()) void this.load();
  }
  hasUnsavedChanges(): boolean {return !!this.pending() || this.text.dirty && !!this.text.value;}
  private current(scope: ReturnType<CommunityAppealWorkspaceComponent['scope']>): boolean {return !this.destroy.destroyed && scope === this.scope();}
  protected async load(more = false, pendingOnly = this.pendingOnly()): Promise<void> {
    if (this.busy() || this.pending() || !more && this.hasUnsavedChanges() && !await this.confirm('Discard the unsaved appeal text?', {title: 'Discard changes?', action: 'Discard changes', destructive: true})) return;
    const scope = this.scope(), epoch = this.refreshEpoch;
    this.pendingOnly.set(pendingOnly);
    this.refreshRequested = false; this.busy.set(true); this.error.set('');
    try {
      const result = await this.client.request(scope.id, this.reviewMode() ? {kind: 'queue', pending_only: pendingOnly, cursor: more ? this.next() : null, limit: 20} : {kind: 'notices', cursor: more ? this.next() : null, limit: 10});
      if (!this.current(scope) || epoch !== this.refreshEpoch) return;
      if (result.kind === 'queue' || result.kind === 'notices') {this.stale.set(false); this.next.set(result.next_cursor); this.pendingOnly.set(pendingOnly);
        if (result.kind === 'queue') this.appeals.set(more ? [...this.appeals(), ...result.rows] : result.rows); else this.notices.set(more ? [...this.notices(), ...result.rows] : result.rows);
        if (!more) {this.text.reset(); this.selectedNotice.set(null); this.selectedAppeal.set(null);}}
      else {this.error.set(result.kind === 'error' && result.code === 'activation_required' ? 'Community notices and appeals are not available yet.' : REPORT_ERRORS[result.kind === 'error' ? result.code : 'unavailable']); this.notices.set([]); this.appeals.set([]); this.next.set(null);}
    } finally {if (this.current(scope)) {this.busy.set(false); this.refreshIfClean();}}
  }
  protected async select(item: CommunityNotice | CommunityAppeal): Promise<void> {
    if (this.busy() || this.pending() || this.hasUnsavedChanges() && !await this.confirm('Discard the unsaved appeal text?', {title: 'Discard changes?', action: 'Discard changes', destructive: true})) return;
    this.text.reset(); this.error.set(''); this.selectedNotice.set('can_appeal' in item ? item : null); this.selectedAppeal.set('can_decide' in item ? item : null);
  }
  protected async acknowledge(row: CommunityNotice): Promise<void> {if (this.hasUnsavedChanges()) return; await this.write({kind: 'acknowledge', operation_id: reportOperationId(), action_id: row.action_id, expected_revision: row.revision});}
  protected async submit(): Promise<void> {
    const row = this.selectedNotice(); if (!row || !row.can_appeal || !this.validText(4096)) return;
    await this.write({kind: 'submit', operation_id: reportOperationId(), appeal_id: reportOperationId(), action_id: row.action_id, information: this.text.value.trim()});
  }
  protected async decide(overturn: boolean): Promise<void> {
    const row = this.selectedAppeal(); if (!row || !row.can_decide || !this.validText(2048)) return;
    if (!await this.confirm(overturn ? 'Overturn this appeal and reverse its linked action? Other restrictions will remain.' : 'Uphold this action with the entered reason?', {title: 'Review appeal?', action: overturn ? 'Overturn appeal' : 'Uphold action'})) return;
    await this.write({kind: 'decide', operation_id: reportOperationId(), appeal_id: row.id, expected_head: row.head, overturn, reason: this.text.value.trim()});
  }
  private validText(max: number): boolean {if (!this.text.value.trim() || new TextEncoder().encode(this.text.value).length > max) {this.text.markAsTouched(); this.error.set(`Enter text within ${max.toLocaleString()} bytes.`); return false;} return true;}
  protected retry(): void {const op = this.pending(); if (op) void this.write(op, true);}
  private async write(op: AppealWrite, retry = false): Promise<void> {
    if (this.busy() || this.pending() && !retry || this.stale() && !retry) return;
    const scope = this.scope(); this.pending.set(op); this.busy.set(true); this.error.set(''); let saved = false;
    try {const result = await this.client.request(scope.id, op); if (!this.current(scope)) return;
      if (result.kind === 'saved') {this.pending.set(null); this.text.reset(); this.notice.set(op.kind === 'submit' ? 'Appeal submitted.' : op.kind === 'acknowledge' ? 'Notice marked as read.' : 'Appeal decision saved.'); saved = true;}
      else {const code = result.kind === 'error' ? result.code : 'unavailable'; if (code === 'conflict') this.stale.set(true); this.error.set(code === 'conflict' ? 'This notice or appeal changed. Refresh before trying again.' : REPORT_ERRORS[code]); if (code !== 'unavailable' && code !== 'commit_ambiguous') this.pending.set(null);
        if (code === 'unauthorized') {this.notices.set([]); this.appeals.set([]); this.selectedNotice.set(null); this.selectedAppeal.set(null);}}
    } finally {if (this.current(scope)) this.busy.set(false);}
    if (saved && this.current(scope)) await this.load();
  }
}
