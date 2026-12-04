import {SessionResume, SessionService} from '@core/services/session.service';
import {TestBed} from '@angular/core/testing';
import {
  CancelRequest,
  CancellationOutcome,
  Command,
  CommandOutcome,
  CommandRequest,
  ConfirmedAction,
  EventBatch,
  LockStatus,
  OperationStatus,
  QueryRequest,
  QueryResult,
  SubscribeRequest,
  SubscriptionId,
  SubscriptionReceipt,
} from '@core/interfaces/app-api';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {FixturePresentationClient} from '@core/services/fixture-client';
import {synthetic} from '@core/services/synthetic';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';

class RecordingClient extends FixturePresentationClient {
  readonly commands: CommandRequest[] = [];
  readonly cancellations: CancelRequest[] = [];
  mismatchedQuery = false;
  eventBatch: EventBatch | null = null;
  operationPhase: OperationStatus['phase'] = 'running';
  terminalMessage: OperationStatus['terminal_message'] = null;
  failSnapshot = false;
  forked = false;
  unlockCompletesAfter: number | null = null;
  unlockQueries = 0;

  override async query(request: QueryRequest): Promise<QueryResult> {
    if (request.query.kind === 'operation_status') {
      const locking = this.commands.at(-1)?.command.kind === 'lock';
      if (
        this.commands.at(-1)?.command.kind === 'begin_unlock' &&
        this.unlockCompletesAfter !== null
      ) {
        this.unlockQueries += 1;
        if (this.unlockQueries >= this.unlockCompletesAfter) {
          this.operationPhase = 'succeeded';
          this.info.lock_status = unlockedStatus();
        }
      }
      if (locking && this.operationPhase === 'succeeded') {
        this.info.lock_status = lockedStatus();
      }
      return {kind: 'operation_status', args: {value: {
        operation_id: request.query.args.operation_id,
        phase: this.operationPhase,
        accepted_revision: synthetic('9'),
        completed_revision: this.operationPhase === 'succeeded' ? synthetic('10') : null,
        terminal_message: this.terminalMessage,
        result: this.operationPhase === 'succeeded'
          ? locking
            ? {kind: 'locked'}
            : {kind: 'unlocked', args: {status: unlockedStatus()}}
          : null,
      }}};
    }
    if (this.failSnapshot && request.query.kind === 'node_status') throw new Error('hostile snapshot failure');
    if (this.mismatchedQuery && request.query.kind === 'profiles') {
      return {kind: 'node_status', args: {value: {rows: [], revision: synthetic('2')}}};
    }
    const result = await super.query(request);
    if (!this.forked && result.kind === 'node_status') {
      return {kind: 'node_status', args: {value: {
        ...result.args.value,
        rows: result.args.value.rows.filter((row) => row.state !== 'governance_fork'),
      }}};
    }
    return result;
  }

  override async command(request: CommandRequest): Promise<CommandOutcome> {
    this.commands.push(request);
    if (request.command.kind === 'begin_confirmation') {
      return {
        kind: 'confirmation_required',
        args: {challenge: {
          confirmation_id: synthetic('confirmation_ui-test'),
          action: request.command.args.action,
          bound_revision: synthetic('9'),
          expires_at_tick: synthetic('20'),
        }},
      };
    }
    return {kind: 'accepted', args: {receipt: {
      operation_id: synthetic(`op_ui-${this.commands.length}`),
      phase: 'queued',
      accepted_revision: synthetic('9'),
    }}};
  }

  override async cancel(request: CancelRequest): Promise<CancellationOutcome> {
    this.cancellations.push(request);
    if (request.target.kind === 'confirmation') return 'confirmation_cancelled';
    if (request.target.kind === 'subscription') return 'subscription_cancelled';
    return 'cancellation_requested';
  }

  override async subscribe(_request: SubscribeRequest): Promise<SubscriptionReceipt> {
    return {
      subscription_id: synthetic('subscription_ui-test'),
      core_instance_id: this.info.core_instance_id,
      next_cursor: {core_instance_id: this.info.core_instance_id, revision: synthetic('1')},
    };
  }

  override async nextEventBatch(_subscriptionId: SubscriptionId): Promise<EventBatch> {
    if (this.eventBatch === null) throw new Error('No test event batch');
    return this.eventBatch;
  }
}

describe('UiCoordinator production presentation boundary', () => {
  let client: RecordingClient;
  let ui: UiCoordinator;

  beforeEach(async () => {
    TestBed.configureTestingModule({providers: [
      RecordingClient,
      {provide: SessionService, useFactory: () => ({
        invalidate: vi.fn(),
        resume: vi.fn(async () => {
          const client = TestBed.inject(RecordingClient);
          client.info.lock_status = unlockedStatus();
          const node = await client.query({correlation_id:synthetic('correlation_resume'), query:{kind:'node_status'}});
          return {kind:'ready', api_info:client.info, node:node.kind === 'node_status' ? node.args.value : null};
        }),
      })},
      {provide: PULCHRA_APP_CLIENT, useExisting: RecordingClient},
    ]});
    client = TestBed.inject(RecordingClient);
    ui = TestBed.inject(UiCoordinator);
    await ui.initialize();
  });

  for (const signInAgain of [false, true]) {
    it(`ignores a pre-logout focus snapshot${signInAgain ? ' after a new sign-in' : ''}`, async () => {
      let release!: () => void;
      let captured!: () => void;
      const gate = new Promise<void>(resolve => release = resolve);
      const started = new Promise<void>(resolve => captured = resolve);
      const query = client.query.bind(client);
      let held = false;
      vi.spyOn(client, 'query').mockImplementation(async request => {
        const response = await query(request);
        if (!held && request.query.kind === 'node_status') {
          held = true; captured(); await gate;
        }
        return response;
      });
      const restoring = ui.restoreAfterWindowFocus();
      await started;
      ui.shieldImmediately();
      if (signInAgain) await ui.changeCommunity();
      release();
      await restoring;
      expect(ui.unlocked()).toBe(signInAgain);
      expect(ui.shielded()).toBe(!signInAgain);
      if (!signInAgain) expect(ui.view.rows()).toEqual([]);
    });
  }

  it('keeps authentication while replacing community data and reloads the selected snapshot', async () => {
    const session = TestBed.inject(SessionService);
    const selected = vi.fn(async () => {
      expect(ui.shielded()).toBe(false);
      expect(ui.unlocked()).toBe(true);
      expect(ui.changingCommunity()).toBe(true);
      expect(ui.view.rows()).toEqual([]);
    });
    await ui.changeCommunity(selected);
    expect(selected).toHaveBeenCalledOnce();
    expect(session.invalidate).not.toHaveBeenCalled();
    expect(session.resume).not.toHaveBeenCalled();
    expect(client.commands).toEqual([]);
    expect(ui.unlocked()).toBe(true);
  });

  it('clears the old session without reading a snapshot before account unlock', async () => {
    const requery = vi.spyOn(ui.view, 'requery');
    await ui.prepareForAccountUnlock();
    expect(ui.shielded()).toBe(true);
    expect(ui.unlocked()).toBe(false);
    expect(requery).not.toHaveBeenCalled();
    client.unlockCompletesAfter = 1;
    expect(await ui.unlock()).toBe(true);
    expect(requery).not.toHaveBeenCalled();
  });

  it('ignores a session resume completed after community navigation', async () => {
    const session = TestBed.inject(SessionService);
    let finish!: (value: SessionResume) => void;
    vi.mocked(session.resume).mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const resuming = ui.resumeSession('authenticated');
    await ui.changeCommunity();
    finish({kind: 'ready', api_info: null, node: null});
    expect(await resuming).toEqual({kind: 'sign_in_required'});
    expect(ui.unlocked()).toBe(true);
  });

  it('asks the host to resume when the coordinator is recreated', async () => {
    client.unlockCompletesAfter = 1;
    expect(await ui.unlock()).toBe(true);
    const restarted = TestBed.runInInjectionContext(() => new UiCoordinator());
    expect(await restarted.unlock()).toBe(true);
    expect(TestBed.inject(SessionService).resume).toHaveBeenCalledTimes(2);
    expect(client.commands).toEqual([]);
  });

  it('recovers the authoritative snapshot if native selection rejects', async () => {
    await expect(ui.changeCommunity(async () => { throw new Error('selection rejected'); }))
      .rejects.toThrow('selection rejected');
    expect(ui.unlocked()).toBe(true);
  });

  it('submits every ordinary command family without creating protocol authority', async () => {
    await ui.issue({kind: 'begin_unlock', args: {method: 'operating_system'}});
    await ui.issue({kind: 'update_profile', args: {display_name: synthetic('Aster')}});
    await ui.issue({kind: 'create_channel_post', args: {channel_id: synthetic('resource_channel'), body: synthetic('hello')}});
    await ui.issue({kind: 'moderate_object', args: {object_id: synthetic('resource_object'), action: 'hide_locally'}});
    await ui.issue({kind: 'import_attachment', args: {file: synthetic('file_approved'), declared_size: synthetic('12')}});
    await ui.issue({kind: 'create_invitation', args: {label: synthetic('Friend')}});
    await ui.issue({kind: 'accept_invitation', args: {invitation: synthetic('resource_invitation')}});
    await ui.issue({kind: 'create_proposal', args: {summary: synthetic('Change the policy')}});
    await ui.issue({kind: 'update_storage_policy', args: {maximum_bytes: synthetic('1024')}});
    await ui.issue({kind: 'update_bandwidth_policy', args: {maximum_bytes_per_hour: synthetic('2048')}});
    await ui.issue({kind: 'update_discovery_policy', args: {enabled: false}});
    await ui.issue({kind: 'update_relay_policy', args: {enabled: true}});
    await ui.issue({kind: 'request_sync'});

    expect(client.commands.map((request) => request.command.kind)).toEqual([
      'begin_unlock', 'update_profile', 'create_channel_post', 'moderate_object',
      'import_attachment', 'create_invitation', 'accept_invitation', 'create_proposal',
      'update_storage_policy', 'update_bandwidth_policy', 'update_discovery_policy',
      'update_relay_policy', 'request_sync',
    ]);
    expect(client.commands.every((request) => request.correlation_id.startsWith('correlation_ui-'))).toBe(true);
    expect(client.commands.every((request) => request.idempotency_key.startsWith('idempotency_ui-'))).toBe(true);
  });

  it('uses each revision-bound confirmation exactly once and rejection consumes it', async () => {
    const actions: ConfirmedAction[] = [
      {kind: 'begin_device_enrollment', args: {device_label: synthetic('Tablet')}},
      {kind: 'revoke_device', args: {device_id: synthetic('resource_device')}},
      {kind: 'approve_proposal', args: {proposal_id: synthetic('resource_proposal')}},
      {kind: 'begin_recovery'},
      {kind: 'export_backup', args: {destination: synthetic('file_export')}},
    ];
    for (const action of actions) {
      await ui.beginConfirmed(action);
      expect(ui.confirmation()?.action).toEqual(action);
      await ui.executeConfirmation();
      const count = client.commands.length;
      await ui.executeConfirmation();
      expect(client.commands).toHaveLength(count);
    }

    await ui.beginConfirmed(actions[0]);
    await ui.rejectConfirmation();
    expect(ui.confirmation()).toBeNull();
    expect(client.cancellations.at(-1)?.target.kind).toBe('confirmation');
    expect(ui.message()).toContain('one-use confirmation was cancelled');
  });

  it('shields cached presentation synchronously on lock and explains cancellation is not rollback', async () => {
    await ui.query({kind: 'profiles', args: {page: {cursor: null, limit: 100}}}, 'Profiles');
    expect(ui.resultRows().length).toBeGreaterThan(0);
    await ui.beginConfirmed({kind: 'begin_recovery'});

    const locking = ui.issue({kind: 'lock'});
    expect(ui.shielded()).toBe(true);
    expect(ui.view.rows()).toEqual([]);
    expect(ui.view.ratchets()).toEqual([]);
    expect(ui.view.replicas()).toEqual([]);
    expect(ui.view.archives()).toEqual([]);
    expect(ui.resultRows()).toEqual([]);
    expect(ui.confirmation()).toBeNull();
    await locking;

    await ui.issue({kind: 'request_sync'});
    await ui.cancelLatest();
    expect(ui.message()).toContain('may still commit');
    expect(ui.message()).toContain('not rollback');
  });

  it('keeps a locked-safe exact unlock receipt pending, then unshields only after a full authoritative snapshot', async () => {
    client.info.lock_status = lockedStatus();
    await ui.refresh();
    expect(ui.shielded()).toBe(true);
    await ui.issue({kind: 'begin_unlock', args: {method: 'operating_system'}});
    const receipt = ui.unlockReceipt();
    expect(receipt).not.toBeNull();

    client.operationPhase = 'running';
    await ui.checkUnlockStatus();
    expect(ui.latestOperation()?.operation_id).toBe(receipt?.operation_id);
    expect(ui.shielded()).toBe(true);

    client.info.lock_status = unlockedStatus();
    client.operationPhase = 'succeeded';
    await ui.checkUnlockStatus();
    expect(ui.unlockReceipt()).toBeNull();
    expect(ui.shielded()).toBe(false);
    expect(ui.view.rows().length).toBeGreaterThan(0);
  });

  it('opens from the host resume snapshot without commands, polling or requery', async () => {
    client.info.lock_status = lockedStatus();
    client.unlockCompletesAfter = 2;
    await ui.refresh();

    expect(await ui.unlock()).toBe(true);
    expect(client.unlockQueries).toBe(0);
    expect(client.commands).toEqual([]);
    expect(ui.unlockReceipt()).toBeNull();
    expect(ui.shielded()).toBe(false);
    expect(ui.view.rows().length).toBeGreaterThan(0);
    expect(ui.message()).toBe('Welcome back.');
  });

  it('commits a lock before allowing an account transition', async () => {
    client.operationPhase = 'succeeded';

    expect(await ui.lock()).toBe(true);
    expect(client.commands.at(-1)?.command.kind).toBe('lock');
    expect(ui.shielded()).toBe(true);
    expect(ui.view.lock().phase).toBe('locked');
    expect(ui.view.rows()).toEqual([]);
    expect(ui.message()).toBe('Account locked.');
  });

  it('never unshields or reports refresh success after an incomplete authoritative requery', async () => {
    expect(ui.shielded()).toBe(false);
    client.failSnapshot = true;
    await ui.refresh();
    expect(ui.shielded()).toBe(true);
    expect(ui.view.rows()).toEqual([]);
    expect(ui.message()).toBeNull();
    expect(ui.error()).toBe('resource_unavailable');
  });

  it('keeps failed unlock work shielded and reports only the core terminal display code', async () => {
    client.info.lock_status = lockedStatus();
    await ui.refresh();
    await ui.issue({kind: 'begin_unlock', args: {method: 'operating_system'}});
    client.operationPhase = 'failed';
    client.terminalMessage = 'unlock_rate_limited';
    await ui.checkUnlockStatus();
    expect(ui.shielded()).toBe(true);
    expect(ui.view.rows()).toEqual([]);
    expect(ui.error()).toBe('unlock_rate_limited');
    expect(ui.unlockReceipt()).not.toBeNull();
  });

  it('guards every membership and governance mutation during a fork before client transport', async () => {
    client.forked = true;
    await ui.refresh();
    const forbidden: Command[] = [
      {kind: 'create_invitation', args: {label: synthetic('Friend')}},
      {kind: 'accept_invitation', args: {invitation: synthetic('resource_invitation')}},
      {kind: 'create_proposal', args: {summary: synthetic('Proposal')}},
      ...confirmedActions().map((action): Command => ({kind: 'begin_confirmation', args: {action}})),
      ...confirmedActions().map((action): Command => ({
        kind: 'execute_confirmed',
        args: {confirmation_id: synthetic('confirmation_fork'), expected_revision: synthetic('9'), action},
      })),
    ];
    const before = client.commands.length;
    for (const command of forbidden) await ui.issue(command);
    expect(client.commands).toHaveLength(before);
    expect(ui.error()).toBe('permission_denied');

    await ui.query({kind: 'profiles', args: {page: {cursor: null, limit: 100}}}, 'Last-common profiles');
    expect(ui.resultTitle()).toBe('Last-common profiles');
    await ui.issue({kind: 'update_profile', args: {display_name: synthetic('Allowed locally')}});
    expect(client.commands.at(-1)?.command.kind).toBe('update_profile');
  });

  it('retains the last complete view when a typed result is mismatched', async () => {
    await ui.query({kind: 'profiles', args: {page: {cursor: null, limit: 100}}}, 'Profiles');
    const before = ui.resultRows();
    client.mismatchedQuery = true;
    await ui.query({kind: 'profiles', args: {page: {cursor: null, limit: 100}}}, 'Profiles');
    expect(ui.resultRows()).toBe(before);
    expect(ui.error()).toBe('resource_unavailable');
  });

  it('refreshes unchanged summaries in the background without visible busy churn', async () => {
    const query = {kind: 'profiles', args: {page: {cursor: null, limit: 100}}} as const;
    await ui.query(query, 'Profiles');
    const rows = ui.resultRows();
    const message = ui.message();

    const refresh = ui.queryInBackground(query, 'Profiles');
    expect(ui.busy()).toBe(false);
    expect(ui.resultRows()).toBe(rows);
    expect(ui.message()).toBe(message);
    expect(await refresh).toBe('updated');

    expect(ui.resultRows()).toBe(rows);
    expect(ui.message()).toBe(message);
    expect(ui.error()).toBeNull();
  });

  it('reports failed and busy-skipped background summary refreshes without accepting stale state', async () => {
    const query = {kind: 'profiles', args: {page: {cursor: null, limit: 100}}} as const;
    await ui.query(query, 'Profiles');
    const rows = ui.resultRows();

    client.mismatchedQuery = true;
    expect(await ui.queryInBackground(query, 'Profiles')).toBe('failed');
    expect(ui.resultRows()).toBe(rows);
    client.mismatchedQuery = false;

    const foreground = ui.query(query, 'Profiles');
    expect(ui.busy()).toBe(true);
    expect(await ui.queryInBackground(query, 'Profiles')).toBe('skipped');
    await foreground;
  });

  it('requeries operation status and applies resync then lock events without retaining sensitive rows', async () => {
    await ui.issue({kind: 'request_sync'});
    await ui.refreshLatestOperation();
    expect(ui.latestOperation()?.phase).toBe('running');

    client.eventBatch = batch({kind: 'resync_required', args: {earliest_available: synthetic('2')}});
    await ui.pollEvents();
    expect(ui.view.resyncRequired()).toBe(true);
    expect(ui.view.eventCursor()).toBeNull();

    await ui.refresh();
    expect(ui.view.rows().length).toBeGreaterThan(0);
    client.eventBatch = batch({kind: 'lock_state_changed', args: {status: {
      phase: 'locked', inactivity_deadline_ms: null, absolute_deadline_ms: null, degraded_reason: null,
    }}});
    await ui.pollEvents();
    expect(ui.shielded()).toBe(true);
    expect(ui.view.rows()).toEqual([]);
    expect(ui.latestOperation()).toBeNull();
  });
});

function batch(event: EventBatch['events'][number]['event']): EventBatch {
  const core = synthetic<EventBatch['next_cursor']['core_instance_id']>('core_mock-ui-fixture');
  return {
    subscription_id: synthetic('subscription_ui-test'),
    events: [{core_instance_id: core, revision: synthetic('2'), event}],
    next_cursor: {core_instance_id: core, revision: synthetic('2')},
  };
}

function confirmedActions(): ConfirmedAction[] {
  return [
    {kind: 'begin_device_enrollment', args: {device_label: synthetic('Tablet')}},
    {kind: 'revoke_device', args: {device_id: synthetic('resource_device')}},
    {kind: 'approve_proposal', args: {proposal_id: synthetic('resource_proposal')}},
    {kind: 'begin_recovery'},
    {kind: 'export_backup', args: {destination: synthetic('file_export')}},
  ];
}

function lockedStatus(): LockStatus {
  return {phase: 'locked', inactivity_deadline_ms: null, absolute_deadline_ms: null, degraded_reason: null} as const;
}

function unlockedStatus(): LockStatus {
  return {
    phase: 'unlocked',
    inactivity_deadline_ms: synthetic('60000'),
    absolute_deadline_ms: synthetic('600000'),
    degraded_reason: null,
  } as const;
}
