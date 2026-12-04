import golden from './app-api-runtime.fixture.json';
import {
  isApiError,
  isApiInfo,
  isArchiveStatusRow,
  isCancelRequest,
  isCancellationOutcome,
  isCommand,
  isCommandOutcome,
  isCommandRequest,
  isConfirmedAction,
  isEvent,
  isEventBatch,
  isHandshakeRequest,
  isOperationResult,
  isQuery,
  isQueryRequest,
  isQueryResult,
  isRatchetProgress,
  isReplicaHealthRow,
  isSubscribeRequest,
  isSubscriptionReceipt,
} from '@core/services/app-api-runtime';

const page = {cursor: null, limit: 100};
const action = {kind: 'begin_recovery'};

const ACTIONS = [
  {kind: 'begin_device_enrollment', args: {device_label: 'Device'}},
  {kind: 'revoke_device', args: {device_id: 'resource_mock-device'}},
  {kind: 'approve_proposal', args: {proposal_id: 'resource_mock-proposal'}},
  action,
  {kind: 'export_backup', args: {destination: 'file_mock-backup'}},
];

const COMMANDS = [
  {kind: 'begin_unlock', args: {method: 'operating_system'}},
  {kind: 'lock'},
  {kind: 'create_channel_post', args: {channel_id: 'resource_mock-channel', body: 'Body'}},
  {kind: 'update_profile', args: {display_name: 'Profile'}},
  {kind: 'moderate_object', args: {object_id: 'resource_mock-object', action: 'hide_locally'}},
  {kind: 'import_attachment', args: {file: 'file_mock-input', declared_size: '1'}},
  {kind: 'create_invitation', args: {label: 'Invite'}},
  {kind: 'accept_invitation', args: {invitation: 'resource_mock-invitation'}},
  {kind: 'create_proposal', args: {summary: 'Proposal'}},
  {kind: 'update_storage_policy', args: {maximum_bytes: '1'}},
  {kind: 'update_bandwidth_policy', args: {maximum_bytes_per_hour: '1'}},
  {kind: 'update_discovery_policy', args: {enabled: true}},
  {kind: 'update_relay_policy', args: {enabled: false}},
  {kind: 'request_sync'},
  {kind: 'begin_confirmation', args: {action}},
  {kind: 'execute_confirmed', args: {confirmation_id: 'confirmation_mock-1', expected_revision: '1', action}},
];

const QUERIES = [
  {kind: 'api_info'}, {kind: 'lock_status'}, {kind: 'node_status'},
  {kind: 'ratchet_statuses', args: {page}},
  {kind: 'replica_health', args: {page}},
  {kind: 'archive_statuses', args: {page}},
  {kind: 'operation_status', args: {operation_id: 'op_mock-1'}},
  {kind: 'profiles', args: {page}}, {kind: 'channels', args: {page}},
  {kind: 'feed', args: {channel_id: 'resource_mock-channel', page}},
  {kind: 'object_view', args: {object_id: 'resource_mock-object'}},
  {kind: 'moderation_view', args: {page}}, {kind: 'search', args: {term: 'Term', page}},
  {kind: 'administration', args: {view: 'devices', page}},
  {kind: 'network', args: {view: 'sync_status', page}},
];

const OPERATION_RESULTS = [
  {kind: 'unlocked', args: {status: golden.api_info.lock_status}}, {kind: 'locked'},
  {kind: 'resource_accepted', args: {resource_id: 'resource_mock-accepted'}},
  {kind: 'import_accepted'}, {kind: 'policy_updated'}, {kind: 'sync_requested'},
  {kind: 'confirmed_action_accepted'},
];

function clone<T>(value: T): T {
  return structuredClone(value);
}

function eachVariantRejectsStructuralMutation(
  values: readonly unknown[],
  validate: (value: unknown) => boolean,
): void {
  for (const original of values) {
    expect(validate(original)).toBe(true);
    const extra = {...(clone(original) as Record<string, unknown>), extra: true};
    expect(validate(extra)).toBe(false);
    const missing = clone(original) as Record<string, unknown>;
    delete missing['kind'];
    expect(validate(missing)).toBe(false);
    const unknown = {...(clone(original) as Record<string, unknown>), kind: 'unknown_variant'};
    expect(validate(unknown)).toBe(false);
    const wrongKind = {...(clone(original) as Record<string, unknown>), kind: 7};
    expect(validate(wrongKind)).toBe(false);
    const nested = clone(original) as {args?: Record<string, unknown>};
    if (nested.args) {
      nested.args['extra'] = true;
      expect(validate(nested)).toBe(false);
      const missingNested = clone(original) as {args: Record<string, unknown>};
      delete missingNested.args[Object.keys(missingNested.args)[0]];
      expect(validate(missingNested)).toBe(false);
      const wrongNested = clone(original) as {args: Record<string, unknown>};
      wrongNested.args[Object.keys(wrongNested.args)[0]] = null;
      expect(validate(wrongNested)).toBe(false);
      const wrongArgs = {...(clone(original) as Record<string, unknown>), args: []};
      expect(validate(wrongArgs)).toBe(false);
    }
  }
}

describe('closed Core runtime validation', () => {
  it('accepts every confirmed action, command, query, operation result, and event variant', () => {
    eachVariantRejectsStructuralMutation(ACTIONS, isConfirmedAction);
    eachVariantRejectsStructuralMutation(COMMANDS, isCommand);
    eachVariantRejectsStructuralMutation(QUERIES, isQuery);
    eachVariantRejectsStructuralMutation(OPERATION_RESULTS, isOperationResult);
    const events = golden.event_batch.events.map((envelope) => envelope.event);
    expect(events).toHaveLength(14);
    eachVariantRejectsStructuralMutation(events, isEvent);
  });

  it('accepts the frontend Core contract fixtures', () => {
    expect(isApiInfo(golden.api_info)).toBe(true);
    expect(golden.command_outcomes).toHaveLength(2);
    expect(golden.command_outcomes.every(isCommandOutcome)).toBe(true);
    expect(golden.query_results).toHaveLength(8);
    expect(golden.query_results.every(isQueryResult)).toBe(true);
    expect(isSubscriptionReceipt(golden.subscription_receipt)).toBe(true);
    expect(isEventBatch(golden.event_batch)).toBe(true);
    expect(golden.cancellation_outcomes.every(isCancellationOutcome)).toBe(true);
  });

  it('rejects missing, extra, wrong-type, and wrong nested discriminants in every result family', () => {
    const resultFamilies: ReadonlyArray<readonly [unknown, (value: unknown) => boolean]> = [
      [golden.api_info, isApiInfo],
      [golden.command_outcomes[0], isCommandOutcome],
      [golden.command_outcomes[1], isCommandOutcome],
      ...golden.query_results.map((value) => [value, isQueryResult] as const),
      [golden.subscription_receipt, isSubscriptionReceipt],
      [golden.event_batch, isEventBatch],
    ];
    for (const [original, validate] of resultFamilies) {
      expect(validate(original)).toBe(true);
      const extra = {...clone(original) as Record<string, unknown>, extra: true};
      expect(validate(extra)).toBe(false);
      const missing = clone(original) as Record<string, unknown>;
      delete missing[Object.keys(missing)[0]];
      expect(validate(missing)).toBe(false);
    }
    const receipt = clone(golden.command_outcomes[0]) as unknown as {args: {receipt: {accepted_revision: unknown}}};
    receipt.args.receipt.accepted_revision = 1 as unknown as string;
    expect(isCommandOutcome(receipt)).toBe(false);
    const challenge = clone(golden.command_outcomes[1]) as unknown as {args: {challenge: {action: {kind: string}}}};
    challenge.args.challenge.action.kind = 'approve_everything';
    expect(isCommandOutcome(challenge)).toBe(false);
    const lock = clone(golden.query_results[1]) as unknown as {args: {value: {phase: string}}};
    lock.args.value.phase = 'secretly_unlocked' as 'locked';
    expect(isQueryResult(lock)).toBe(false);
    const operation = clone(golden.query_results[2]) as unknown as {args: {value: {result: unknown}}};
    operation.args.value.result = {kind: 'raw_decrypt'};
    expect(isQueryResult(operation)).toBe(false);
    const summary = clone(golden.query_results[3]) as unknown as {args: {value: {rows: Array<{validation_state: unknown}>}}};
    summary.args.value.rows[0].validation_state = 'trusted_by_ui';
    expect(isQueryResult(summary)).toBe(false);
  });

  it('enforces exact branded strings, safe strings, u64 range, uniqueness and array caps', () => {
    const api = clone(golden.api_info);
    api.core_instance_id = 'caller_wrong-prefix';
    expect(isApiInfo(api)).toBe(false);
    api.core_instance_id = 'core_mock-golden';
    api.state_revision = '18446744073709551616';
    expect(isApiInfo(api)).toBe(false);
    api.state_revision = '01';
    expect(isApiInfo(api)).toBe(false);
    api.state_revision = '0';
    api.supported_features = ['deterministic_mock', 'deterministic_mock'];
    expect(isApiInfo(api)).toBe(false);
    api.supported_features = ['deterministic_mock'];
    api.core_build_id = 'x'.repeat(129);
    expect(isApiInfo(api)).toBe(false);
    api.core_build_id = 'unsafe\nlabel';
    expect(isApiInfo(api)).toBe(false);

    const summary = clone(golden.query_results[3]) as unknown as {args: {value: {rows: unknown[]}}};
    summary.args.value.rows = Array.from({length: 101}, () => clone(summary.args.value.rows[0]));
    expect(isQueryResult(summary)).toBe(false);
    const batch = clone(golden.event_batch);
    batch.events = Array.from({length: 65}, () => clone(batch.events[0]));
    expect(isEventBatch(batch)).toBe(false);
    const invalidated = clone(golden.event_batch.events[4].event) as unknown as {args: {resource_ids: string[]}};
    invalidated.args.resource_ids = Array.from({length: 65}, (_, index) => `resource_mock-${index}`);
    expect(isEvent(invalidated)).toBe(false);
  });

  it('validates every complete outgoing request and rejects mutations before IPC', () => {
    const handshake = {api_major: 0, api_minor: 5, schema_sha256: golden.api_info.schema_sha256};
    expect(isHandshakeRequest(handshake)).toBe(true);
    expect(isHandshakeRequest({...handshake, caller_id: 'caller_mock-spoof'})).toBe(false);
    for (const command of COMMANDS) {
      const request = {correlation_id: 'correlation_mock-command', idempotency_key: 'idempotency_mock-command', command};
      expect(isCommandRequest(request)).toBe(true);
      expect(isCommandRequest({...request, extra: true})).toBe(false);
    }
    for (const query of QUERIES) {
      const request = {correlation_id: 'correlation_mock-query', query};
      expect(isQueryRequest(request)).toBe(true);
      expect(isQueryRequest({...request, correlation_id: 'caller_wrong'})).toBe(false);
    }
    const subscriptions = [
      {correlation_id: 'correlation_mock-subscribe', after_revision: null, max_batch: 1},
      {correlation_id: 'correlation_mock-subscribe', after_revision: {core_instance_id: 'core_mock-1', revision: '0'}, max_batch: 64},
    ];
    expect(subscriptions.every(isSubscribeRequest)).toBe(true);
    expect(isSubscribeRequest({...subscriptions[0], max_batch: 65})).toBe(false);
    const targets = [
      {kind: 'operation', args: {operation_id: 'op_mock-1'}},
      {kind: 'subscription', args: {subscription_id: 'subscription_mock-1'}},
      {kind: 'confirmation', args: {confirmation_id: 'confirmation_mock-1'}},
    ];
    for (const target of targets) {
      expect(isCancelRequest({correlation_id: 'correlation_mock-cancel', target})).toBe(true);
      expect(isCancelRequest({correlation_id: 'correlation_mock-cancel', target: {...target, extra: true}})).toBe(false);
    }
  });

  it('accepts only an exact safe error object', () => {
    const error = {
      code: 'locked', retry: 'retry', display_code: 'device_locked', field_path: null,
      correlation_id: 'correlation_mock-error', retry_after_ms: null,
    };
    expect(isApiError(error)).toBe(true);
    expect(isApiError({...error, detail: 'C:\\secret'})).toBe(false);
    expect(isApiError({...error, field_path: 'x'.repeat(129)})).toBe(false);
    expect(isApiError({...error, retry_after_ms: '18446744073709551616'})).toBe(false);
  });

  it('enforces every ratchet, replica, and archive semantic bound recursively', () => {
    const ratchets = [
      {kind: 'session_established'},
      {kind: 'classical_advance_observed'},
      {kind: 'post_quantum_work_in_progress'},
      {kind: 'post_quantum_output_observed', args: {epoch: '0'}},
      {kind: 'stalled'},
      {kind: 'reset_required'},
    ];
    expect(ratchets.every(isRatchetProgress)).toBe(true);
    expect(isRatchetProgress({kind: 'post_quantum_output_observed', args: {epoch: 1}})).toBe(false);
    expect(isRatchetProgress({kind: 'post_quantum_output_observed', args: {epoch: '01'}})).toBe(false);
    expect(isRatchetProgress({kind: 'stalled', args: {epoch: '1'}})).toBe(false);

    const one = {
      resource_id: 'resource_mock-replica',
      state: 'only_one_copy_observed',
      local_complete_copy: true,
      distinct_remote_observations: 0,
      observed_copy_count: 1,
      newest_observation_age_ms: null,
      warning: 'only_one_observed_copy_not_guaranteed_backup',
    };
    expect(isReplicaHealthRow(one)).toBe(true);
    expect(isReplicaHealthRow({...one, distinct_remote_observations: 129})).toBe(false);
    expect(isReplicaHealthRow({...one, observed_copy_count: 2})).toBe(false);
    expect(isReplicaHealthRow({...one, state: 'target_count_observed'})).toBe(false);
    expect(isReplicaHealthRow({...one, newest_observation_age_ms: '1'})).toBe(false);
    expect(isReplicaHealthRow({...one, warning: null})).toBe(false);
    expect(isReplicaHealthRow({...one, raw_receipt: 'forbidden'})).toBe(false);

    const disabled = {
      resource_id: 'resource_mock-archive',
      policy: {kind: 'no_local_history'},
      state: 'disabled',
    };
    expect(isArchiveStatusRow(disabled)).toBe(true);
    expect(isArchiveStatusRow({...disabled, state: 'protected_entry_observed'})).toBe(false);
    expect(isArchiveStatusRow({...disabled, policy: {kind: 'bounded', args: {maximum_entries: 0}}})).toBe(false);
    expect(isArchiveStatusRow({...disabled, policy: {kind: 'bounded', args: {maximum_entries: 1}}, state: 'disabled'})).toBe(false);
    expect(isArchiveStatusRow({...disabled, policy: {kind: 'persistent_encrypted_archive'}, state: 'no_protected_entry_observed'})).toBe(true);
  });

  it('rejects nested F5 mutations and row 101 before typed ingestion', () => {
    for (const result of golden.query_results.slice(4)) {
      expect(isQueryResult(result)).toBe(true);
      const nested = clone(result) as {args: {value: Record<string, unknown>}};
      nested.args.value['extra'] = true;
      expect(isQueryResult(nested)).toBe(false);
    }
    for (const result of golden.query_results.slice(5)) {
      const over = clone(result) as {args: {value: {rows: unknown[]}}};
      over.args.value.rows = Array.from({length: 101}, () => clone(over.args.value.rows[0]));
      expect(isQueryResult(over)).toBe(false);
    }
  });
});
