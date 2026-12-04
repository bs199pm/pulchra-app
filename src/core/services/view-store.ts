import {reportError} from '@core/services/report-error';
import {computed, inject, Injectable, PendingTasks, signal} from '@angular/core';
import {
  APP_API_MAJOR,
  APP_API_MINOR,
  APP_API_SCHEMA_SHA256,
  ApiInfo,
  NodeStatus,
  ArchiveStatusRow,
  DisplayCode,
  EventBatch,
  LockStatus,
  OperationStatus,
  RatchetStatusRow,
  ReplicaHealthRow,
  RevisionCursor,
  SummaryRow,
} from '@core/interfaces/app-api';
import {isEventBatch} from '@core/services/app-api-runtime';
import {synthetic} from '@core/services/synthetic';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';

@Injectable({
  providedIn: 'root',
})
export class ViewStore {
  private readonly client = inject(PULCHRA_APP_CLIENT);
  private readonly pendingTasks = inject(PendingTasks);
  private readonly rowsState = signal<readonly SummaryRow[]>([]);
  private readonly ratchetState = signal<readonly RatchetStatusRow[]>([]);
  private readonly replicaState = signal<readonly ReplicaHealthRow[]>([]);
  private readonly archiveState = signal<readonly ArchiveStatusRow[]>([]);
  private readonly apiInfoState = signal<ApiInfo | null>(null);
  private readonly lockState = signal<LockStatus>({phase: 'locked', inactivity_deadline_ms: null, absolute_deadline_ms: null, degraded_reason: null});
  private readonly operationState = signal<OperationStatus | null>(null);
  private readonly loadingState = signal(false);
  private readonly errorState = signal<DisplayCode | null>(null);
  private readonly resyncState = signal(false);
  private readonly eventCursorState = signal<RevisionCursor | null>(null);
  private diagnosticObservers = 0;
  private localLockRevision = 0;

  readonly rows = this.rowsState.asReadonly();
  readonly apiInfo = this.apiInfoState.asReadonly();
  readonly ratchets = this.ratchetState.asReadonly();
  readonly replicas = this.replicaState.asReadonly();
  readonly archives = this.archiveState.asReadonly();
  readonly lock = this.lockState.asReadonly();
  readonly operation = this.operationState.asReadonly();
  readonly loading = this.loadingState.asReadonly();
  readonly error = this.errorState.asReadonly();
  readonly resyncRequired = this.resyncState.asReadonly();
  readonly eventCursor = this.eventCursorState.asReadonly();
  readonly sensitiveActionsPaused = computed(() =>
    this.rowsState().some((row) => row.state === 'governance_fork'),
  );

  /** Include the full atomic diagnostic snapshot while its dashboard is open. */
  watchDiagnostics(): () => void {
    this.diagnosticObservers++;
    let active = true;
    return () => {if (active) {active = false; this.diagnosticObservers--;}};
  }

  load(): Promise<boolean> {
    const task = this.loadTracked();
    this.pendingTasks.run(() => task);
    return task;
  }

  private async loadTracked(): Promise<boolean> {
    this.loadingState.set(true);
    this.errorState.set(null);
    try {
      return await this.loadAuthoritativeSnapshot();
    } catch (caughtError) {reportError(caughtError,'view-store.ts:65');
      this.clearSensitiveStatus();
      this.errorState.set('unexpected_failure');
      return false;
    } finally {
      this.loadingState.set(false);
    }
  }

  async requery(): Promise<boolean> {
    this.errorState.set(null);
    try {
      return await this.loadAuthoritativeSnapshot();
    } catch (caughtError) {reportError(caughtError,'view-store.ts:78');
      this.clearSensitiveStatus();
      this.errorState.set('resource_unavailable');
      return false;
    }
  }

  /** Commit the snapshot returned by the host's atomic resume transaction. */
  acceptSession(info: ApiInfo | null, node: NodeStatus | null): void {
    this.localLockRevision++;
    this.clearSensitiveStatus();
    this.apiInfoState.set(info);
    this.lockState.set(info?.lock_status ?? {phase:'locked', inactivity_deadline_ms:null, absolute_deadline_ms:null, degraded_reason:null});
    if (info && node) {
      this.lockState.set(info.lock_status);
      this.rowsState.set(node.rows);
    }
    this.errorState.set(null);
  }

  /** Account readiness is separate from selected-community data and permissions. */
  acceptAccountSession(): void {
    this.localLockRevision++;
    this.clearSensitiveStatus();
    this.apiInfoState.set(null);
    this.lockState.set({phase:'unlocked',inactivity_deadline_ms:null,absolute_deadline_ms:null,degraded_reason:null});
    this.errorState.set(null);
  }

  /** Clears presentation caches synchronously before a local lock request crosses IPC. */
  clearSensitiveForLocalLockRequest(): void {
    this.localLockRevision++;
    this.clearSensitiveStatus();
  }

  ingestEventBatch(value: unknown): boolean {
    if (!isEventBatch(value)) {
      return false;
    }
    const batch: EventBatch = value;
    let rows = [...this.rowsState()];
    let ratchets = [...this.ratchetState()];
    let replicas = [...this.replicaState()];
    let archives = [...this.archiveState()];
    let lock = this.lockState();
    let operation = this.operationState();
    let resync = this.resyncState();
    let cursor: RevisionCursor | null = batch.next_cursor;

    for (const envelope of batch.events) {
      const event = envelope.event;
      switch (event.kind) {
        case 'lock_state_changed':
          lock = event.args.status;
          if (lock.phase !== 'unlocked') {
            rows = [];
            ratchets = [];
            replicas = [];
            archives = [];
            operation = null;
          }
          break;
        case 'operation_completed':
          operation = event.args.status;
          break;
        case 'ratchet_progress_changed':
          ratchets = upsert(ratchets, {
            resource_id: event.args.resource_id,
            progress: event.args.progress,
          });
          break;
        case 'replica_health_changed':
          replicas = upsert(replicas, event.args.health);
          break;
        case 'archive_status_changed':
          archives = upsert(archives, event.args.status);
          break;
        case 'resync_required':
          resync = true;
          cursor = null;
          break;
        case 'subscription_closed':
          cursor = null;
          if (event.args.reason === 'locked') {
            rows = [];
            ratchets = [];
            replicas = [];
            archives = [];
            operation = null;
          }
          break;
        default:
          break;
      }
    }

    if (lock.phase !== 'unlocked') {
      rows = [];
      ratchets = [];
      replicas = [];
      archives = [];
      operation = null;
      cursor = null;
    }

    this.rowsState.set(rows);
    this.ratchetState.set(ratchets);
    this.replicaState.set(replicas);
    this.archiveState.set(archives);
    this.lockState.set(lock);
    this.operationState.set(operation);
    this.resyncState.set(resync);
    this.eventCursorState.set(cursor);
    return true;
  }

  requireResync(): void {
    this.resyncState.set(true);
    this.eventCursorState.set(null);
  }

  setLockForFixture(status: LockStatus): void {
    this.lockState.set(status);
    if (status.phase !== 'unlocked') {
      this.clearSensitiveStatus();
    }
  }

  setOperationForFixture(status: OperationStatus | null): void {
    this.operationState.set(status);
  }

  private async loadAuthoritativeSnapshot(): Promise<boolean> {
    const revision = this.localLockRevision;
    try {
      if (this.client.localAccountState) {
        const state = await this.client.localAccountState();
        if (revision !== this.localLockRevision) return false;
        this.clearSensitiveStatus();this.apiInfoState.set(null);
        this.lockState.set({phase:state.phase==='authenticated'?'unlocked':'locked',inactivity_deadline_ms:null,absolute_deadline_ms:null,degraded_reason:null});
        // Typed feature services load their own authorized data. V2 has no
        // legacy Core handshake, peer snapshot or UI session lease to invent.
        return state.phase==='authenticated';
      }
      const info = await this.client.handshake({
        api_major: APP_API_MAJOR,
        api_minor: APP_API_MINOR,
        schema_sha256: APP_API_SCHEMA_SHA256,
      });
      if (revision !== this.localLockRevision) return false;
      this.apiInfoState.set(info);
      this.lockState.set(info.lock_status);
      if (info.lock_status.phase !== 'unlocked') {
        this.clearSensitiveStatus();
        return false;
      }
      const snapshot = await this.fetchSnapshot();
      if (revision !== this.localLockRevision) return false;
      this.commitSnapshot(snapshot);
      return true;
    } catch (error) {
      // Superseded failures must not clear the replacement account's view.
      if (revision !== this.localLockRevision) return false;
      throw error;
    }
  }

  private async fetchSnapshot(): Promise<{
    rows: SummaryRow[];
    ratchets: RatchetStatusRow[];
    replicas: ReplicaHealthRow[];
    archives: ArchiveStatusRow[];
  }> {
    const page = {cursor: null, limit: 100} as const;
    const diagnostics = this.diagnosticObservers > 0;
    const [node, ratchets, replicas, archives] = await Promise.all([
      this.client.query({
        correlation_id: synthetic('correlation_mock-ui-node'),
        query: {kind: 'node_status'},
      }),
      diagnostics ? this.client.query({
        correlation_id: synthetic('correlation_mock-ui-ratchet'),
        query: {kind: 'ratchet_statuses', args: {page}},
      }) : null,
      diagnostics ? this.client.query({
        correlation_id: synthetic('correlation_mock-ui-replica'),
        query: {kind: 'replica_health', args: {page}},
      }) : null,
      diagnostics ? this.client.query({
        correlation_id: synthetic('correlation_mock-ui-archive'),
        query: {kind: 'archive_statuses', args: {page}},
      }) : null,
    ]);
    if (node.kind !== 'node_status') throw new Error('The production provider returned a mismatched node status');
    if (!diagnostics) return {rows: node.args.value.rows, ratchets: [], replicas: [], archives: []};
    if (ratchets?.kind !== 'ratchet_statuses' ||
      replicas?.kind !== 'replica_health' || archives?.kind !== 'archive_statuses') {
      throw new Error('The production provider returned a mismatched query result');
    }
    const revision = node.args.value.revision;
    if (ratchets.args.value.revision !== revision || replicas.args.value.revision !== revision ||
      archives.args.value.revision !== revision) {
      throw new Error('The production provider returned a non-atomic snapshot');
    }
    return {
      rows: node.args.value.rows,
      ratchets: ratchets.args.value.rows,
      replicas: replicas.args.value.rows,
      archives: archives.args.value.rows,
    };
  }

  private commitSnapshot(snapshot: {
    rows: SummaryRow[];
    ratchets: RatchetStatusRow[];
    replicas: ReplicaHealthRow[];
    archives: ArchiveStatusRow[];
  }): void {
    this.rowsState.set(snapshot.rows);
    this.ratchetState.set(snapshot.ratchets);
    this.replicaState.set(snapshot.replicas);
    this.archiveState.set(snapshot.archives);
    this.resyncState.set(false);
    this.eventCursorState.set(null);
  }

  private clearSensitiveStatus(): void {
    this.rowsState.set([]);
    this.ratchetState.set([]);
    this.replicaState.set([]);
    this.archiveState.set([]);
    this.operationState.set(null);
    this.eventCursorState.set(null);
    this.resyncState.set(false);
  }
}

function upsert<T extends {resource_id: string}>(rows: readonly T[], value: T): T[] {
  const retained = rows.filter((row) => row.resource_id !== value.resource_id);
  return [...retained, value];
}
