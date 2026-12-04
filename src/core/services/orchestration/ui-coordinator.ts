import {centralHost} from '@core/runtime/central-host.mjs';
import {accountTransition} from '@core/services/standard-library-bridge';
import {reportError} from '@core/services/report-error';
import {computed, inject, Injectable, InjectionToken, signal} from '@angular/core';
import {
  CancelTarget,
  Capability,
  Command,
  ConfirmationChallenge,
  ConfirmedAction,
  CorrelationId,
  DisplayCode,
  IdempotencyKey,
  OperationReceipt,
  OperationStatus,
  Query,
  ResourceId,
  SafeText,
  SafeLabel,
  SubscriptionId,
  SummaryRow,
} from '@core/interfaces/app-api';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {CallRuntimeService} from '@core/services/call-runtime.service';
import {SessionService, SessionResume} from '@core/services/session.service';
import {ViewStore} from '@core/services/view-store';

export const UI_HOST = new InjectionToken<typeof centralHost>('UI_HOST', {providedIn: 'root', factory: () => centralHost});

export type BackgroundQueryOutcome = 'updated' | 'skipped' | 'failed' | 'superseded';

@Injectable({providedIn: 'root'})
export class UiCoordinator {
  private readonly client = inject(PULCHRA_APP_CLIENT);
  private readonly host = inject(UI_HOST);
  private readonly session = inject(SessionService);
  private readonly calls = inject(CallRuntimeService);
  // The host outlives renderer reloads and retains completed command receipts.
  private readonly instanceId = crypto.randomUUID();
  private sequence = 0;
  private initialLoad: Promise<void> | null = null;
  private readonly busyState = signal(false);
  private readonly shieldedState = signal(true);
  private readonly changingCommunityState = signal(false);
  private readonly retainingCreationFormState = signal(false);
  private readonly messageState = signal<string | null>(null);
  private readonly errorState = signal<DisplayCode | null>(null);
  private readonly receiptState = signal<OperationReceipt | null>(null);
  private readonly unlockReceiptState = signal<OperationReceipt | null>(null);
  private readonly operationStatusState = signal<OperationStatus | null>(null);
  private readonly confirmationState = signal<ConfirmationChallenge | null>(null);
  private readonly resultRowsState = signal<readonly SummaryRow[]>([]);
  private readonly resultTitleState = signal<string | null>(null);
  private readonly subscriptionState = signal<SubscriptionId | null>(null);
  private summaryQuerySequence = 0;
  private shieldSequence = 0;
  private readonly resumedAccountTransition = signal(accountTransition);
  readonly authenticatedTransition = this.resumedAccountTransition.asReadonly();

  readonly view = inject(ViewStore);
  readonly busy = this.busyState.asReadonly();
  readonly shielded = this.shieldedState.asReadonly();
  readonly changingCommunity = this.changingCommunityState.asReadonly();
  readonly retainingCreationForm = this.retainingCreationFormState.asReadonly();
  readonly message = this.messageState.asReadonly();
  readonly error = this.errorState.asReadonly();
  readonly latestReceipt = this.receiptState.asReadonly();
  readonly unlockReceipt = this.unlockReceiptState.asReadonly();
  readonly latestOperation = this.operationStatusState.asReadonly();
  readonly confirmation = this.confirmationState.asReadonly();
  readonly resultRows = this.resultRowsState.asReadonly();
  readonly resultTitle = this.resultTitleState.asReadonly();
  readonly subscription = this.subscriptionState.asReadonly();
  readonly unlocked = computed(() => this.view.lock().phase === 'unlocked' && !this.shieldedState());
  readonly forkPaused = computed(() => this.view.sensitiveActionsPaused());

  initialize(): Promise<void> {
    this.initialLoad ??= this.loadInitial();
    return this.initialLoad;
  }

  async changeCommunity(select?: () => Promise<unknown>, prepareView?: () => Promise<void>, retainCreationForm = false): Promise<void> {
    this.retainingCreationFormState.set(retainCreationForm);
    this.changingCommunityState.set(true);
    try {
      // Community navigation keeps the authenticated account session. Clear only
      // community-bound work; changingCommunity disables controls during handoff.
      this.shieldSequence++;
      const closingEvents = this.closeEvents();
      this.view.clearSensitiveForLocalLockRequest();
      this.resultRowsState.set([]);
      this.resultTitleState.set(null);
      this.confirmationState.set(null);
      this.operationStatusState.set(null);
      this.receiptState.set(null);
      this.unlockReceiptState.set(null);
      this.messageState.set(null);
      this.errorState.set(null);
      await Promise.all([this.calls.handleNativeLock(), closingEvents]);
      try {
        // Tear down the previous community's calls/subscriptions before routing IPC elsewhere.
        await select?.();
      } finally {
        // Selection may fail; re-read whichever community the native owner actually selected.
        const refreshed = await this.view.requery();
        if (refreshed && this.view.lock().phase === 'unlocked') {
          this.shieldedState.set(false);
        }
      }
      // Keep the routed view inactive until its selected-community metadata agrees
      // with the native snapshot. Otherwise it initializes against the old scope.
      if (prepareView) await prepareView();
    } finally {
      this.changingCommunityState.set(false);
      this.retainingCreationFormState.set(false);
    }
  }

  /** Discard the previous session; unlock() will load the authoritative snapshot. */
  async prepareForAccountUnlock(): Promise<void> {
    const closingEvents = this.closeEvents();
    this.shieldImmediately();
    await Promise.all([this.calls.handleNativeLock(), closingEvents]);
    this.receiptState.set(null);
    this.unlockReceiptState.set(null);
    this.messageState.set(null);
    this.errorState.set(null);
  }

  hasCapability(capability: Capability): boolean {
    return this.view.apiInfo()?.platform_capabilities.includes(capability) ?? false;
  }

  /** The host verifies readiness; community data is loaded by typed services. */
  async resumeSession(mode: 'authenticated' | 'focus', pin: string | null = null): Promise<SessionResume> {
    const sequence = this.shieldSequence;
    const result = await this.session.resume(mode, pin);
    if (sequence !== this.shieldSequence) return {kind:'sign_in_required'};
    if (result.kind === 'ready') {
      if(result.api_info===null&&result.node===null)this.view.acceptAccountSession();
      else this.view.acceptSession(result.api_info, result.node);
      this.unlockReceiptState.set(null);
      this.shieldedState.set(false);
      this.resumedAccountTransition.set(accountTransition);
      this.messageState.set('Welcome back.');
    }
    return result;
  }

  async unlock(): Promise<boolean> {
    try {
      return (await this.resumeSession('authenticated')).kind === 'ready';
    } catch (error) {
      reportError(error, 'ui-coordinator.ts:unlock');
      this.errorState.set(displayCodeFrom(error, 'unexpected_failure'));
      return false;
    }
  }

  /** Commits the Core lock before another local account can be selected. */
  async lock(): Promise<boolean> {
    if (this.busyState()) return false;
    this.shieldImmediately();
    this.beginWork();
    try {
      await this.calls.handleNativeLock();
      const outcome = await this.client.command({
        correlation_id: this.correlation(),
        idempotency_key: this.idempotency(),
        command: {kind: 'lock'},
      });
      if (outcome.kind !== 'accepted') {
        throw new Error('Lock unexpectedly required confirmation');
      }
      this.receiptState.set(outcome.args.receipt);
      const status = await this.waitForTerminalOperation(outcome.args.receipt);
      if (status?.phase !== 'succeeded' || status.result?.kind !== 'locked') {
        this.errorState.set(status?.terminal_message ?? 'resource_unavailable');
        return false;
      }
      await this.view.requery();
      this.messageState.set('Account locked.');
      return this.view.lock().phase !== 'unlocked';
    } catch (error: unknown) {reportError(error,'ui-coordinator.ts:162');
      this.errorState.set(displayCodeFrom(error, 'unexpected_failure'));
      return false;
    } finally {
      this.busyState.set(false);
    }
  }

  /** Publishes to the already verified community channel and waits for commit. */
  async publishPost(channelId: ResourceId, body: SafeText): Promise<boolean> {
    if (!this.unlocked()) {
      this.errorState.set('device_locked');
      return false;
    }
    this.beginWork();
    try {
      const outcome = await this.client.command({
        correlation_id: this.correlation(),
        idempotency_key: this.idempotency(),
        command: {kind: 'create_channel_post', args: {channel_id: channelId, body}},
      });
      if (outcome.kind !== 'accepted') {
        throw new Error('A post unexpectedly required native confirmation');
      }
      this.receiptState.set(outcome.args.receipt);
      this.messageState.set('Publishing your post...');
      const status = await this.waitForTerminalOperation(outcome.args.receipt);
      if (status?.phase !== 'succeeded' || status.result?.kind !== 'resource_accepted') {
        this.errorState.set(status?.terminal_message ?? 'resource_unavailable');
        this.messageState.set(null);
        return false;
      }
      this.messageState.set('Your post was published.');
      return true;
    } catch (error: unknown) {reportError(error,'ui-coordinator.ts:196');
      this.errorState.set(displayCodeFrom(error, 'unexpected_failure'));
      this.messageState.set(null);
      return false;
    } finally {
      this.busyState.set(false);
    }
  }

  async refresh(): Promise<void> {
    this.shieldImmediately();
    this.beginWork();
    const refreshed = await this.view.requery();
    if (refreshed && this.view.lock().phase === 'unlocked') {
      this.shieldedState.set(false);
      this.messageState.set('The authoritative materialized view was refreshed.');
    } else {
      this.errorState.set(this.view.error() ?? 'device_locked');
    }
    this.busyState.set(false);
  }

  async query(query: Query, title: string, announce = true): Promise<void> {
    if (!this.unlocked()) {
      this.errorState.set('device_locked');
      return;
    }
    const sequence = ++this.summaryQuerySequence;
    this.beginWork();
    try {
      if (query.kind === 'administration' && query.args.view === 'devices') {
        const transition = accountTransition, shield = this.shieldSequence;
        const page = await this.host().device.list();
        if (sequence !== this.summaryQuerySequence || transition !== accountTransition || shield !== this.shieldSequence || !this.unlocked()) return;
        if (query.args.page.cursor !== null || page.devices.length > query.args.page.limit || page.devices.length > 100) throw new Error('Device catalog exceeds the requested page');
        this.commitSummaryRows(page.devices.map(device => ({resource_id: device.deviceId as ResourceId,
          title: `${device.label ? device.label + ' / ' : ''}${device.deviceId} (${device.active ? 'Active' : 'Revoked'})` as SafeLabel,
          state: 'ready', validation_state: null})), title);
        if (announce) this.messageState.set(`${title} refreshed from the local core.`);
        return;
      }
      const result = await this.client.query({correlation_id: this.correlation(), query});
      if (result.kind !== 'summary') {
        throw new Error('Unexpected typed result');
      }
      if (sequence !== this.summaryQuerySequence) return;
      this.commitSummaryRows(result.args.value.rows, title);
      if (announce) this.messageState.set(`${title} refreshed from the local core.`);
    } catch (caughtError) {reportError(caughtError,'ui-coordinator.ts:233');
      if (sequence === this.summaryQuerySequence) this.errorState.set('resource_unavailable');
    } finally {
      this.busyState.set(false);
    }
  }

  /** Refreshes an already visible summary without changing user-action state. */
  async queryInBackground(query: Query, title: string): Promise<BackgroundQueryOutcome> {
    if (!this.unlocked() || this.busyState()) return 'skipped';
    const sequence = ++this.summaryQuerySequence;
    try {
      const result = await this.client.query({correlation_id: this.correlation(), query});
      if (sequence !== this.summaryQuerySequence) return 'superseded';
      if (result.kind !== 'summary') return 'failed';
      this.commitSummaryRows(result.args.value.rows, title);
      return 'updated';
    } catch (caughtError) {reportError(caughtError,'ui-coordinator.ts:250');
      // A transient background read must not replace a complete visible view
      // with an error. The caller still receives an explicit failed outcome.
      return 'failed';
    }
  }

  async issue(command: Command): Promise<void> {
    if (this.forkPaused() && isForkPausedCommand(command)) {
      this.errorState.set('permission_denied');
      this.messageState.set('Membership and governance mutations are paused while the core reports a fork.');
      return;
    }
    if (command.kind === 'lock') {
      this.shieldImmediately();
    }
    this.beginWork();
    try {
      const outcome = await this.client.command({
        correlation_id: this.correlation(),
        idempotency_key: this.idempotency(),
        command,
      });
      if (outcome.kind === 'confirmation_required') {
        this.confirmationState.set(outcome.args.challenge);
        this.messageState.set('One-use native confirmation is required.');
      } else {
        this.receiptState.set(outcome.args.receipt);
        if (command.kind === 'begin_unlock') {
          this.unlockReceiptState.set(outcome.args.receipt);
          this.shieldedState.set(true);
        }
        this.operationStatusState.set(null);
        this.messageState.set(
          command.kind === 'lock'
            ? 'Lock requested. Sensitive status stays hidden while the core commits.'
            : 'The core accepted the operation.',
        );
      }
    } catch (caughtError) {reportError(caughtError,'ui-coordinator.ts:289');
      this.errorState.set('unexpected_failure');
    } finally {
      this.busyState.set(false);
    }
  }

  async refreshLatestOperation(): Promise<void> {
    const receipt = this.receiptState();
    if (receipt === null) return;
    if (receipt.operation_id === this.unlockReceiptState()?.operation_id) {
      await this.checkUnlockStatus();
      return;
    }
    if (!this.unlocked()) return;
    this.beginWork();
    try {
      const result = await this.client.query({
        correlation_id: this.correlation(),
        query: {kind: 'operation_status', args: {operation_id: receipt.operation_id}},
      });
      if (result.kind !== 'operation_status') throw new Error('Unexpected typed result');
      this.operationStatusState.set(result.args.value);
      this.messageState.set('Operation status refreshed from the local core.');
    } catch (caughtError) {reportError(caughtError,'ui-coordinator.ts:313');
      this.errorState.set('resource_unavailable');
    } finally {
      this.busyState.set(false);
    }
  }

  /** Performs one bounded status check for the exact retained unlock receipt. */
  async checkUnlockStatus(): Promise<void> {
    const receipt = this.unlockReceiptState();
    if (receipt === null) return;
    this.beginWork();
    try {
      const result = await this.client.query({
        correlation_id: this.correlation(),
        query: {kind: 'operation_status', args: {operation_id: receipt.operation_id}},
      });
      if (result.kind !== 'operation_status' || result.args.value.operation_id !== receipt.operation_id) {
        throw new Error('Unexpected unlock operation status');
      }
      const status = result.args.value;
      this.operationStatusState.set(status);
      if (status.phase === 'succeeded') {
        if (status.result?.kind !== 'unlocked' || status.result.args.status.phase !== 'unlocked') {
          throw new Error('Unlock operation did not return an unlocked result');
        }
        const refreshed = await this.view.requery();
        if (!refreshed || this.view.lock().phase !== 'unlocked') {
          throw new Error('Authoritative unlocked snapshot unavailable');
        }
        this.unlockReceiptState.set(null);
        this.shieldedState.set(false);
        this.messageState.set('Unlock completed and the authoritative local view was refreshed.');
      } else if (status.phase === 'failed' || status.phase === 'cancelled') {
        this.shieldedState.set(true);
        this.errorState.set(status.terminal_message ?? 'unexpected_failure');
      } else {
        this.shieldedState.set(true);
        this.messageState.set('Unlock is still pending. Check again to request one fresh core status.');
      }
    } catch (caughtError) {reportError(caughtError,'ui-coordinator.ts:353');
      this.shieldedState.set(true);
      this.errorState.set(this.view.error() ?? 'resource_unavailable');
    } finally {
      this.busyState.set(false);
    }
  }

  private async waitForTerminalOperation(
    receipt: OperationReceipt,
  ): Promise<OperationStatus | null> {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const result = await this.client.query({
        correlation_id: this.correlation(),
        query: {kind: 'operation_status', args: {operation_id: receipt.operation_id}},
      });
      if (
        result.kind !== 'operation_status' ||
        result.args.value.operation_id !== receipt.operation_id
      ) {
        throw new Error('Unexpected operation status');
      }
      const status = result.args.value;
      this.operationStatusState.set(status);
      if (
        status.phase === 'succeeded' ||
        status.phase === 'failed' ||
        status.phase === 'cancelled'
      ) {
        return status;
      }
      await wait(100);
    }
    return null;
  }

  async pollEvents(): Promise<void> {
    if (!this.unlocked()) return;
    this.beginWork();
    try {
      let subscription = this.subscriptionState();
      if (subscription === null) {
        const receipt = await this.client.subscribe({
          correlation_id: this.correlation(),
          after_revision: this.view.eventCursor(),
          max_batch: 64,
        });
        subscription = receipt.subscription_id;
        this.subscriptionState.set(subscription);
      }
      const batch = await this.client.nextEventBatch(subscription);
      if (!this.view.ingestEventBatch(batch)) throw new Error('Malformed event batch');
      if (this.view.lock().phase !== 'unlocked') this.shieldImmediately();
      if (this.view.resyncRequired()) {
        this.messageState.set('The event cursor is no longer authoritative. Re-query before relying on this view.');
      } else {
        this.messageState.set('Bounded local events applied.');
      }
    } catch (caughtError) {reportError(caughtError,'ui-coordinator.ts:411');
      this.errorState.set('resource_unavailable');
      this.subscriptionState.set(null);
    } finally {
      this.busyState.set(false);
    }
  }

  async closeEvents(): Promise<void> {
    const subscription = this.subscriptionState();
    if (subscription === null) return;
    this.subscriptionState.set(null);
    await this.cancelTarget({kind: 'subscription', args: {subscription_id: subscription}});
  }

  beginConfirmed(action: ConfirmedAction): Promise<void> {
    return this.issue({kind: 'begin_confirmation', args: {action}});
  }

  async executeConfirmation(): Promise<void> {
    const challenge = this.confirmationState();
    if (challenge === null) return;
    this.confirmationState.set(null);
    await this.issue({
      kind: 'execute_confirmed',
      args: {
        confirmation_id: challenge.confirmation_id,
        expected_revision: challenge.bound_revision,
        action: challenge.action,
      },
    });
  }

  async rejectConfirmation(): Promise<void> {
    const challenge = this.confirmationState();
    if (challenge === null) return;
    this.confirmationState.set(null);
    await this.cancelTarget({kind: 'confirmation', args: {confirmation_id: challenge.confirmation_id}});
  }

  async cancelLatest(): Promise<void> {
    const receipt = this.receiptState();
    if (receipt === null) return;
    await this.cancelTarget({kind: 'operation', args: {operation_id: receipt.operation_id}});
  }

  shieldImmediately(): void {
    this.session.invalidate();
    this.shieldSequence++;
    this.shieldedState.set(true);
    this.view.clearSensitiveForLocalLockRequest();
    this.resultRowsState.set([]);
    this.resultTitleState.set(null);
    this.confirmationState.set(null);
    this.operationStatusState.set(null);
    this.subscriptionState.set(null);
  }

  async restoreAfterWindowFocus(): Promise<void> {
    if (this.busyState()) return;
    // A response started before logout must not lift its shield or clear a
    // newer authenticated session that has already replaced it.
    const sequence = this.shieldSequence;
    const refreshed = await this.view.requery();
    if (sequence !== this.shieldSequence) return;
    if (refreshed && this.view.lock().phase === 'unlocked') {
      this.shieldedState.set(false);
    } else {
      this.shieldImmediately();
    }
  }

  private async loadInitial(): Promise<void> {
    const loaded = await this.view.load();
    this.shieldedState.set(!loaded || this.view.lock().phase !== 'unlocked');
  }

  private async cancelTarget(target: CancelTarget): Promise<void> {
    this.beginWork();
    try {
      const outcome = await this.client.cancel({correlation_id: this.correlation(), target});
      this.messageState.set(cancellationCopy(outcome));
    } catch (caughtError) {reportError(caughtError,'ui-coordinator.ts:488');
      this.errorState.set('unexpected_failure');
    } finally {
      this.busyState.set(false);
    }
  }

  private beginWork(): void {
    this.busyState.set(true);
    this.errorState.set(null);
    this.messageState.set(null);
  }

  private commitSummaryRows(rows: readonly SummaryRow[], title: string): void {
    if (!sameSummaryRows(this.resultRowsState(), rows)) this.resultRowsState.set(rows);
    if (this.resultTitleState() !== title) this.resultTitleState.set(title);
  }

  private correlation(): CorrelationId {
    this.sequence += 1;
    return `correlation_ui-${this.instanceId}-${this.sequence}` as CorrelationId;
  }

  private idempotency(): IdempotencyKey {
    return `idempotency_ui-${this.instanceId}-${this.sequence}` as IdempotencyKey;
  }
}

function sameSummaryRows(left: readonly SummaryRow[], right: readonly SummaryRow[]): boolean {
  return left.length === right.length && left.every((row, index) => {
    const candidate = right[index];
    return candidate !== undefined &&
      row.resource_id === candidate.resource_id &&
      row.title === candidate.title &&
      row.state === candidate.state &&
      row.validation_state === candidate.validation_state;
  });
}

export function isForkPausedCommand(command: Command): boolean {
  switch (command.kind) {
    case 'create_invitation':
    case 'accept_invitation':
    case 'create_proposal':
      return true;
    case 'begin_confirmation':
    case 'execute_confirmed':
      return isForkPausedAction(command.args.action);
    default:
      return false;
  }
}

function isForkPausedAction(action: ConfirmedAction): boolean {
  switch (action.kind) {
    case 'begin_device_enrollment':
    case 'revoke_device':
    case 'approve_proposal':
    case 'begin_recovery':
    case 'export_backup':
      return true;
  }
}

function cancellationCopy(outcome: string): string {
  switch (outcome) {
    case 'cancelled':
      return 'Cancellation accepted before commit. Cancellation is not rollback.';
    case 'cancellation_requested':
      return 'Cancellation requested. The operation may still commit; cancellation is not rollback.';
    case 'too_late_to_cancel':
      return 'Too late to cancel. Re-query the operation because it may already be committed.';
    case 'subscription_cancelled':
      return 'The event subscription was cancelled.';
    case 'confirmation_cancelled':
      return 'The one-use confirmation was cancelled.';
    default:
      return 'The cancellation outcome was not recognized.';
  }
}

const DISPLAY_CODES: readonly DisplayCode[] = [
  'api_mismatch',
  'schema_mismatch',
  'invalid_request',
  'request_too_large',
  'permission_denied',
  'device_locked',
  'confirmation_needed',
  'confirmation_rejected',
  'confirmation_expired',
  'core_busy',
  'unlock_rate_limited',
  'resource_unavailable',
  'cursor_invalid',
  'client_must_resync',
  'operation_cancelled',
  'operation_already_committed',
  'unexpected_failure',
  'cleanup_required',
];

function displayCodeFrom(error: unknown, fallback: DisplayCode): DisplayCode {
  if (typeof error !== 'object' || error === null || !('display_code' in error)) return fallback;
  const candidate = error.display_code;
  return typeof candidate === 'string' && DISPLAY_CODES.includes(candidate as DisplayCode)
    ? (candidate as DisplayCode)
    : fallback;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}
