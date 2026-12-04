import {reportError} from '@core/services/report-error';
import {
  APP_API_MAJOR,
  APP_API_MINOR,
  APP_API_SCHEMA_SHA256,
  ApiError,
  ApiInfo,
  ArchivePolicy,
  ArchiveStatusPage,
  ArchiveStatusRow,
  CancelRequest,
  CancellationOutcome,
  Command,
  CommandOutcome,
  CommandRequest,
  ConfirmedAction,
  ConfirmationChallenge,
  Event,
  EventBatch,
  EventEnvelope,
  HandshakeRequest,
  LockStatus,
  NodeStatus,
  OperationReceipt,
  OperationResult,
  OperationStatus,
  Query,
  QueryRequest,
  QueryResult,
  RatchetProgress,
  RatchetStatusPage,
  RatchetStatusRow,
  ReplicaHealthPage,
  ReplicaHealthRow,
  RevisionCursor,
  SubscribeRequest,
  SubscriptionReceipt,
  SummaryPage,
  SummaryRow,
} from '@core/interfaces/app-api';

export type RuntimeValidator<T> = (value: unknown) => value is T;

const encoder = new TextEncoder();
const U64_MAX = 18_446_744_073_709_551_615n;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!record(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function member<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && values.includes(value as T);
}

function nullable<T>(validator: RuntimeValidator<T>): RuntimeValidator<T | null> {
  return (value: unknown): value is T | null => value === null || validator(value);
}

function array<T>(validator: RuntimeValidator<T>, maximum: number, unique = false): RuntimeValidator<T[]> {
  return (value: unknown): value is T[] => {
    if (!Array.isArray(value) || value.length > maximum || !value.every(validator)) return false;
    return !unique || new Set(value).size === value.length;
  };
}

function integer(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum;
}

function token(prefix: string): RuntimeValidator<string> {
  const pattern = new RegExp(`^${prefix}[a-z0-9-]+$`);
  return (value: unknown): value is string =>
    typeof value === 'string' && value.length <= 96 && pattern.test(value);
}

function safeString(value: unknown, maximumBytes: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    encoder.encode(value).byteLength <= maximumBytes &&
    !/\p{Cc}/u.test(value)
  );
}

const decimal = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(value)) return false;
  try {
    return BigInt(value) <= U64_MAX;
  } catch (caughtError) {reportError(caughtError,'app-api-runtime.ts:95');
    return false;
  }
};
const safeText = (value: unknown): value is string => safeString(value, 4096);
const safeLabel = (value: unknown): value is string => safeString(value, 128);
const operationId = token('op_');
const confirmationId = token('confirmation_');
const subscriptionId = token('subscription_');
const pageCursor = token('page_');
const coreInstanceId = token('core_');
const approvedFileHandle = token('file_');
const correlationId = token('correlation_');
const idempotencyKey = token('idempotency_');
const resourceId = token('resource_');

const CAPABILITIES = [
  'read_status', 'read_content', 'create_content', 'manage_membership',
  'manage_governance', 'manage_node_policy', 'unlock', 'lock', 'native_confirmation',
] as const;
const FEATURES = [
  'deterministic_mock', 'explicit_cancellation', 'bounded_events', 'native_confirmation',
  'truthful_f5_status',
] as const;
const LOCK_PHASES = ['locked', 'unlocking', 'unlocked', 'locking', 'degraded_locked'] as const;
const OPERATION_PHASES = [
  'queued', 'running', 'committing', 'succeeded', 'failed', 'cancelled',
  'cancellation_requested',
] as const;
const DISPLAY_CODES = [
  'api_mismatch', 'schema_mismatch', 'invalid_request', 'request_too_large',
  'permission_denied', 'device_locked', 'confirmation_needed', 'confirmation_rejected',
  'confirmation_expired', 'core_busy', 'unlock_rate_limited', 'resource_unavailable',
  'cursor_invalid', 'client_must_resync', 'operation_cancelled',
  'operation_already_committed', 'unexpected_failure', 'cleanup_required',
] as const;
const ERROR_CODES = [
  'incompatible_api', 'schema_mismatch', 'invalid_input', 'oversized', 'unauthorized',
  'locked', 'confirmation_required', 'confirmation_invalid', 'confirmation_expired', 'busy',
  'rate_limited', 'not_found', 'invalid_cursor', 'resync_required', 'cancelled',
  'too_late_to_cancel', 'internal',
] as const;
const RETRIES = ['never', 'retry', 'retry_after', 'requery_operation'] as const;
const VALIDATION_STATES = [
  'received', 'structurally_valid', 'signature_valid', 'pending_dependencies', 'authorized',
  'decryptable', 'opaque_authorized', 'application_valid', 'quarantined',
  'revoked_or_cut_off', 'locally_hidden',
] as const;
const VIEW_STATES = [
  'ready', 'decryptable', 'offline', 'pending_dependency', 'opaque_authorized', 'quarantined',
  'governance_fork', 'conflict',
] as const;
const REPLICA_STATES = [
  'no_complete_copy_observed', 'only_one_copy_observed', 'below_target_observed',
  'target_count_observed',
] as const;
const ARCHIVE_STATES = [
  'disabled', 'protected_entry_observed', 'no_protected_entry_observed',
] as const;
const CANCELLATIONS = [
  'cancelled', 'cancellation_requested', 'too_late_to_cancel', 'subscription_cancelled',
  'confirmation_cancelled',
] as const;

function noArgs(value: unknown, kind: string): boolean {
  return exact(value, ['kind']) && value['kind'] === kind;
}

function args(value: unknown, kind: string, validator: RuntimeValidator<Record<string, unknown>>): boolean {
  return exact(value, ['kind', 'args']) && value['kind'] === kind && validator(value['args']);
}

export const isHandshakeRequest: RuntimeValidator<HandshakeRequest> =
  (value: unknown): value is HandshakeRequest =>
    exact(value, ['api_major', 'api_minor', 'schema_sha256']) &&
    value['api_major'] === APP_API_MAJOR && value['api_minor'] === APP_API_MINOR &&
    value['schema_sha256'] === APP_API_SCHEMA_SHA256;

export const isLockStatus: RuntimeValidator<LockStatus> = (value: unknown): value is LockStatus =>
  exact(value, ['phase', 'inactivity_deadline_ms', 'absolute_deadline_ms', 'degraded_reason']) &&
  member(LOCK_PHASES, value['phase']) && nullable(decimal)(value['inactivity_deadline_ms']) &&
  nullable(decimal)(value['absolute_deadline_ms']) && nullable((item): item is typeof DISPLAY_CODES[number] => member(DISPLAY_CODES, item))(value['degraded_reason']);

export const isApiInfo: RuntimeValidator<ApiInfo> = (value: unknown): value is ApiInfo =>
  exact(value, ['api_major', 'api_minor', 'schema_sha256', 'core_build_id', 'protocol_profile',
    'wire_registry_revision', 'supported_features', 'platform_capabilities', 'core_instance_id',
    'lock_status', 'state_revision']) &&
  value['api_major'] === APP_API_MAJOR && value['api_minor'] === APP_API_MINOR &&
  value['schema_sha256'] === APP_API_SCHEMA_SHA256 && safeLabel(value['core_build_id']) &&
  value['protocol_profile'] === '0.5.0' && value['wire_registry_revision'] === 12 &&
  array((item): item is typeof FEATURES[number] => member(FEATURES, item), 16, true)(value['supported_features']) &&
  array((item): item is typeof CAPABILITIES[number] => member(CAPABILITIES, item), 16, true)(value['platform_capabilities']) &&
  coreInstanceId(value['core_instance_id']) && isLockStatus(value['lock_status']) && decimal(value['state_revision']);

export const isConfirmedAction: RuntimeValidator<ConfirmedAction> =
  (value: unknown): value is ConfirmedAction => {
    if (noArgs(value, 'begin_recovery')) return true;
    if (args(value, 'begin_device_enrollment', (item): item is Record<string, unknown> => exact(item, ['device_label']) && safeLabel(item['device_label']))) return true;
    if (args(value, 'revoke_device', (item): item is Record<string, unknown> => exact(item, ['device_id']) && resourceId(item['device_id']))) return true;
    if (args(value, 'approve_proposal', (item): item is Record<string, unknown> => exact(item, ['proposal_id']) && resourceId(item['proposal_id']))) return true;
    return args(value, 'export_backup', (item): item is Record<string, unknown> => exact(item, ['destination']) && approvedFileHandle(item['destination']));
  };

const isPageRequest = (value: unknown): boolean =>
  exact(value, ['cursor', 'limit']) && nullable(pageCursor)(value['cursor']) && integer(value['limit'], 1, 100);

export const isCommand: RuntimeValidator<Command> = (value: unknown): value is Command => {
  if (['lock', 'request_sync'].some((kind) => noArgs(value, kind))) return true;
  const unary: ReadonlyArray<[string, string, RuntimeValidator<unknown>]> = [
    ['update_profile', 'display_name', safeLabel], ['create_invitation', 'label', safeLabel],
    ['accept_invitation', 'invitation', resourceId], ['create_proposal', 'summary', safeText],
    ['update_storage_policy', 'maximum_bytes', decimal],
    ['update_bandwidth_policy', 'maximum_bytes_per_hour', decimal],
    ['update_discovery_policy', 'enabled', (item): item is boolean => typeof item === 'boolean'],
    ['update_relay_policy', 'enabled', (item): item is boolean => typeof item === 'boolean'],
  ];
  for (const [kind, key, validate] of unary) {
    if (args(value, kind, (item): item is Record<string, unknown> => exact(item, [key]) && validate(item[key]))) return true;
  }
  if (args(value, 'begin_unlock', (item): item is Record<string, unknown> =>
    exact(item, ['method']) && member(['operating_system', 'authenticated_key_file'] as const, item['method']))) return true;
  if (args(value, 'create_channel_post', (item): item is Record<string, unknown> =>
    exact(item, ['channel_id', 'body']) && resourceId(item['channel_id']) && safeText(item['body']))) return true;
  if (args(value, 'moderate_object', (item): item is Record<string, unknown> =>
    exact(item, ['object_id', 'action']) && resourceId(item['object_id']) &&
    member(['hide_locally', 'restore_locally', 'propose_network_removal'] as const, item['action']))) return true;
  if (args(value, 'import_attachment', (item): item is Record<string, unknown> =>
    exact(item, ['file', 'declared_size']) && approvedFileHandle(item['file']) && decimal(item['declared_size']))) return true;
  if (args(value, 'begin_confirmation', (item): item is Record<string, unknown> =>
    exact(item, ['action']) && isConfirmedAction(item['action']))) return true;
  return args(value, 'execute_confirmed', (item): item is Record<string, unknown> =>
    exact(item, ['confirmation_id', 'expected_revision', 'action']) &&
    confirmationId(item['confirmation_id']) && decimal(item['expected_revision']) && isConfirmedAction(item['action']));
};

export const isCommandRequest: RuntimeValidator<CommandRequest> =
  (value: unknown): value is CommandRequest =>
    exact(value, ['correlation_id', 'idempotency_key', 'command']) &&
    correlationId(value['correlation_id']) && idempotencyKey(value['idempotency_key']) && isCommand(value['command']);

export const isOperationResult: RuntimeValidator<OperationResult> =
  (value: unknown): value is OperationResult => {
    if (['locked', 'import_accepted', 'policy_updated', 'sync_requested', 'confirmed_action_accepted'].some((kind) => noArgs(value, kind))) return true;
    if (args(value, 'unlocked', (item): item is Record<string, unknown> => exact(item, ['status']) && isLockStatus(item['status']))) return true;
    return args(value, 'resource_accepted', (item): item is Record<string, unknown> => exact(item, ['resource_id']) && resourceId(item['resource_id']));
  };

export const isOperationStatus: RuntimeValidator<OperationStatus> =
  (value: unknown): value is OperationStatus =>
    exact(value, ['operation_id', 'phase', 'accepted_revision', 'completed_revision', 'terminal_message', 'result']) &&
    operationId(value['operation_id']) && member(OPERATION_PHASES, value['phase']) &&
    decimal(value['accepted_revision']) && nullable(decimal)(value['completed_revision']) &&
    nullable((item): item is typeof DISPLAY_CODES[number] => member(DISPLAY_CODES, item))(value['terminal_message']) &&
    nullable(isOperationResult)(value['result']);

export const isOperationReceipt: RuntimeValidator<OperationReceipt> =
  (value: unknown): value is OperationReceipt =>
    exact(value, ['operation_id', 'phase', 'accepted_revision']) && operationId(value['operation_id']) &&
    member(OPERATION_PHASES, value['phase']) && decimal(value['accepted_revision']);

export const isConfirmationChallenge: RuntimeValidator<ConfirmationChallenge> =
  (value: unknown): value is ConfirmationChallenge =>
    exact(value, ['confirmation_id', 'action', 'bound_revision', 'expires_at_tick']) &&
    confirmationId(value['confirmation_id']) && isConfirmedAction(value['action']) &&
    decimal(value['bound_revision']) && decimal(value['expires_at_tick']);

export const isCommandOutcome: RuntimeValidator<CommandOutcome> =
  (value: unknown): value is CommandOutcome =>
    args(value, 'accepted', (item): item is Record<string, unknown> => exact(item, ['receipt']) && isOperationReceipt(item['receipt'])) ||
    args(value, 'confirmation_required', (item): item is Record<string, unknown> => exact(item, ['challenge']) && isConfirmationChallenge(item['challenge']));

export const isQuery: RuntimeValidator<Query> = (value: unknown): value is Query => {
  if (['api_info', 'lock_status', 'node_status'].some((kind) => noArgs(value, kind))) return true;
  if (args(value, 'operation_status', (item): item is Record<string, unknown> => exact(item, ['operation_id']) && operationId(item['operation_id']))) return true;
  for (const kind of [
    'ratchet_statuses', 'replica_health', 'archive_statuses', 'profiles', 'channels',
    'moderation_view',
  ]) {
    if (args(value, kind, (item): item is Record<string, unknown> => exact(item, ['page']) && isPageRequest(item['page']))) return true;
  }
  if (args(value, 'feed', (item): item is Record<string, unknown> => exact(item, ['channel_id', 'page']) && resourceId(item['channel_id']) && isPageRequest(item['page']))) return true;
  if (args(value, 'object_view', (item): item is Record<string, unknown> => exact(item, ['object_id']) && resourceId(item['object_id']))) return true;
  if (args(value, 'search', (item): item is Record<string, unknown> => exact(item, ['term', 'page']) && safeLabel(item['term']) && isPageRequest(item['page']))) return true;
  if (args(value, 'administration', (item): item is Record<string, unknown> => exact(item, ['view', 'page']) && member(['invitations', 'devices', 'governance', 'recovery_status', 'settings'] as const, item['view']) && isPageRequest(item['page']))) return true;
  return args(value, 'network', (item): item is Record<string, unknown> => exact(item, ['view', 'page']) && member(['sync_status', 'validation_summary', 'peer_summary', 'replica_status', 'quota_status'] as const, item['view']) && isPageRequest(item['page']));
};

export const isQueryRequest: RuntimeValidator<QueryRequest> =
  (value: unknown): value is QueryRequest =>
    exact(value, ['correlation_id', 'query']) && correlationId(value['correlation_id']) && isQuery(value['query']);

export const isSummaryRow: RuntimeValidator<SummaryRow> = (value: unknown): value is SummaryRow =>
  exact(value, ['resource_id', 'title', 'state', 'validation_state']) && resourceId(value['resource_id']) &&
  safeLabel(value['title']) && member(VIEW_STATES, value['state']) &&
  nullable((item): item is typeof VALIDATION_STATES[number] => member(VALIDATION_STATES, item))(value['validation_state']);

export const isSummaryPage: RuntimeValidator<SummaryPage> = (value: unknown): value is SummaryPage =>
  exact(value, ['rows', 'next_cursor', 'revision']) && array(isSummaryRow, 100)(value['rows']) &&
  nullable(pageCursor)(value['next_cursor']) && decimal(value['revision']);

export const isRatchetProgress: RuntimeValidator<RatchetProgress> =
  (value: unknown): value is RatchetProgress =>
    ['session_established', 'classical_advance_observed', 'post_quantum_work_in_progress',
      'stalled', 'reset_required'].some((kind) => noArgs(value, kind)) ||
    args(value, 'post_quantum_output_observed', (item): item is Record<string, unknown> =>
      exact(item, ['epoch']) && decimal(item['epoch']));

export const isRatchetStatusRow: RuntimeValidator<RatchetStatusRow> =
  (value: unknown): value is RatchetStatusRow =>
    exact(value, ['resource_id', 'progress']) && resourceId(value['resource_id']) &&
    isRatchetProgress(value['progress']);

export const isRatchetStatusPage: RuntimeValidator<RatchetStatusPage> =
  (value: unknown): value is RatchetStatusPage =>
    exact(value, ['rows', 'next_cursor', 'revision']) &&
    array(isRatchetStatusRow, 100)(value['rows']) && nullable(pageCursor)(value['next_cursor']) &&
    decimal(value['revision']);

export const isReplicaHealthRow: RuntimeValidator<ReplicaHealthRow> =
  (value: unknown): value is ReplicaHealthRow => {
    if (!exact(value, [
      'resource_id', 'state', 'local_complete_copy', 'distinct_remote_observations',
      'observed_copy_count', 'newest_observation_age_ms', 'warning',
    ]) || !resourceId(value['resource_id']) || !member(REPLICA_STATES, value['state']) ||
      typeof value['local_complete_copy'] !== 'boolean' ||
      !integer(value['distinct_remote_observations'], 0, 128) ||
      !integer(value['observed_copy_count'], 0, 129) ||
      !nullable(decimal)(value['newest_observation_age_ms']) ||
      !nullable((item): item is 'only_one_observed_copy_not_guaranteed_backup' =>
        item === 'only_one_observed_copy_not_guaranteed_backup')(value['warning'])) {
      return false;
    }
    const remote = value['distinct_remote_observations'];
    const total = value['observed_copy_count'];
    const expectedTotal = remote + (value['local_complete_copy'] ? 1 : 0);
    const expectedState = total === 0
      ? 'no_complete_copy_observed'
      : total === 1
        ? 'only_one_copy_observed'
        : total === 2
          ? 'below_target_observed'
          : 'target_count_observed';
    return total === expectedTotal && value['state'] === expectedState &&
      (value['newest_observation_age_ms'] !== null) === (remote > 0) &&
      (value['warning'] !== null) === (total === 1);
  };

export const isReplicaHealthPage: RuntimeValidator<ReplicaHealthPage> =
  (value: unknown): value is ReplicaHealthPage =>
    exact(value, ['rows', 'next_cursor', 'revision']) &&
    array(isReplicaHealthRow, 100)(value['rows']) && nullable(pageCursor)(value['next_cursor']) &&
    decimal(value['revision']);

export const isArchivePolicy: RuntimeValidator<ArchivePolicy> =
  (value: unknown): value is ArchivePolicy =>
    ['no_local_history', 'persistent_encrypted_archive'].some((kind) => noArgs(value, kind)) ||
    args(value, 'bounded', (item): item is Record<string, unknown> =>
      exact(item, ['maximum_entries']) && integer(item['maximum_entries'], 1, 4_294_967_295));

export const isArchiveStatusRow: RuntimeValidator<ArchiveStatusRow> =
  (value: unknown): value is ArchiveStatusRow => {
    if (!exact(value, ['resource_id', 'policy', 'state']) ||
      !resourceId(value['resource_id']) || !isArchivePolicy(value['policy']) ||
      !member(ARCHIVE_STATES, value['state'])) {
      return false;
    }
    return value['policy'].kind === 'no_local_history'
      ? value['state'] === 'disabled'
      : value['state'] !== 'disabled';
  };

export const isArchiveStatusPage: RuntimeValidator<ArchiveStatusPage> =
  (value: unknown): value is ArchiveStatusPage =>
    exact(value, ['rows', 'next_cursor', 'revision']) &&
    array(isArchiveStatusRow, 100)(value['rows']) && nullable(pageCursor)(value['next_cursor']) &&
    decimal(value['revision']);

export const isNodeStatus: RuntimeValidator<NodeStatus> = (value: unknown): value is NodeStatus =>
  exact(value, ['rows', 'revision']) && array(isSummaryRow, 100)(value['rows']) &&
  decimal(value['revision']);

export const isQueryResult: RuntimeValidator<QueryResult> = (value: unknown): value is QueryResult =>
  args(value, 'api_info', (item): item is Record<string, unknown> => exact(item, ['value']) && isApiInfo(item['value'])) ||
  args(value, 'lock_status', (item): item is Record<string, unknown> => exact(item, ['value']) && isLockStatus(item['value'])) ||
  args(value, 'node_status', (item): item is Record<string, unknown> => exact(item, ['value']) && isNodeStatus(item['value'])) ||
  args(value, 'operation_status', (item): item is Record<string, unknown> => exact(item, ['value']) && isOperationStatus(item['value'])) ||
  args(value, 'summary', (item): item is Record<string, unknown> => exact(item, ['value']) && isSummaryPage(item['value'])) ||
  args(value, 'ratchet_statuses', (item): item is Record<string, unknown> => exact(item, ['value']) && isRatchetStatusPage(item['value'])) ||
  args(value, 'replica_health', (item): item is Record<string, unknown> => exact(item, ['value']) && isReplicaHealthPage(item['value'])) ||
  args(value, 'archive_statuses', (item): item is Record<string, unknown> => exact(item, ['value']) && isArchiveStatusPage(item['value']));

export const isRevisionCursor: RuntimeValidator<RevisionCursor> =
  (value: unknown): value is RevisionCursor => exact(value, ['core_instance_id', 'revision']) &&
    coreInstanceId(value['core_instance_id']) && decimal(value['revision']);

export const isSubscribeRequest: RuntimeValidator<SubscribeRequest> =
  (value: unknown): value is SubscribeRequest =>
    exact(value, ['correlation_id', 'after_revision', 'max_batch']) && correlationId(value['correlation_id']) &&
    nullable(isRevisionCursor)(value['after_revision']) && integer(value['max_batch'], 1, 64);

export const isSubscriptionReceipt: RuntimeValidator<SubscriptionReceipt> =
  (value: unknown): value is SubscriptionReceipt =>
    exact(value, ['subscription_id', 'core_instance_id', 'next_cursor']) &&
    subscriptionId(value['subscription_id']) && coreInstanceId(value['core_instance_id']) &&
    isRevisionCursor(value['next_cursor']);

export const isEvent: RuntimeValidator<Event> = (value: unknown): value is Event => {
  if (noArgs(value, 'state_revision_advanced')) return true;
  if (args(value, 'lock_state_changed', (item): item is Record<string, unknown> => exact(item, ['status']) && isLockStatus(item['status']))) return true;
  if (args(value, 'confirmation_required', (item): item is Record<string, unknown> => exact(item, ['challenge']) && isConfirmationChallenge(item['challenge']))) return true;
  if (args(value, 'operation_completed', (item): item is Record<string, unknown> => exact(item, ['status']) && isOperationStatus(item['status']))) return true;
  if (args(value, 'view_invalidated', (item): item is Record<string, unknown> => exact(item, ['resource_ids']) && array(resourceId, 64)(item['resource_ids']))) return true;
  if (args(value, 'conflict_state_changed', (item): item is Record<string, unknown> => exact(item, ['resource_id', 'state']) && resourceId(item['resource_id']) && member(VIEW_STATES, item['state']))) return true;
  if (args(value, 'connectivity_changed', (item): item is Record<string, unknown> => exact(item, ['online']) && typeof item['online'] === 'boolean')) return true;
  if (args(value, 'sync_progress_changed', (item): item is Record<string, unknown> => exact(item, ['completed', 'total']) && decimal(item['completed']) && decimal(item['total']))) return true;
  if (args(value, 'ratchet_progress_changed', (item): item is Record<string, unknown> =>
    exact(item, ['resource_id', 'progress']) && resourceId(item['resource_id']) &&
    isRatchetProgress(item['progress']))) return true;
  if (args(value, 'replica_health_changed', (item): item is Record<string, unknown> =>
    exact(item, ['health']) && isReplicaHealthRow(item['health']))) return true;
  if (args(value, 'archive_status_changed', (item): item is Record<string, unknown> =>
    exact(item, ['status']) && isArchiveStatusRow(item['status']))) return true;
  if (args(value, 'quota_warning', (item): item is Record<string, unknown> => exact(item, ['used', 'maximum']) && decimal(item['used']) && decimal(item['maximum']))) return true;
  if (args(value, 'resync_required', (item): item is Record<string, unknown> => exact(item, ['earliest_available']) && decimal(item['earliest_available']))) return true;
  return args(value, 'subscription_closed', (item): item is Record<string, unknown> => exact(item, ['reason']) && member(['cancelled', 'locked', 'core_restarted'] as const, item['reason']));
};

export const isEventEnvelope: RuntimeValidator<EventEnvelope> =
  (value: unknown): value is EventEnvelope =>
    exact(value, ['core_instance_id', 'revision', 'event']) && coreInstanceId(value['core_instance_id']) &&
    decimal(value['revision']) && isEvent(value['event']);

export const isEventBatch: RuntimeValidator<EventBatch> = (value: unknown): value is EventBatch =>
  exact(value, ['subscription_id', 'events', 'next_cursor']) && subscriptionId(value['subscription_id']) &&
  array(isEventEnvelope, 64)(value['events']) && isRevisionCursor(value['next_cursor']);

export const isCancelRequest: RuntimeValidator<CancelRequest> =
  (value: unknown): value is CancelRequest => {
    if (!exact(value, ['correlation_id', 'target']) || !correlationId(value['correlation_id'])) return false;
    const target = value['target'];
    return args(target, 'operation', (item): item is Record<string, unknown> => exact(item, ['operation_id']) && operationId(item['operation_id'])) ||
      args(target, 'subscription', (item): item is Record<string, unknown> => exact(item, ['subscription_id']) && subscriptionId(item['subscription_id'])) ||
      args(target, 'confirmation', (item): item is Record<string, unknown> => exact(item, ['confirmation_id']) && confirmationId(item['confirmation_id']));
  };

export const isCancellationOutcome: RuntimeValidator<CancellationOutcome> =
  (value: unknown): value is CancellationOutcome => member(CANCELLATIONS, value);

export const isApiError: RuntimeValidator<ApiError> = (value: unknown): value is ApiError =>
  exact(value, ['code', 'retry', 'display_code', 'field_path', 'correlation_id', 'retry_after_ms']) &&
  member(ERROR_CODES, value['code']) && member(RETRIES, value['retry']) &&
  member(DISPLAY_CODES, value['display_code']) && nullable(safeLabel)(value['field_path']) &&
  correlationId(value['correlation_id']) && nullable(decimal)(value['retry_after_ms']);

export const isSubscriptionId = subscriptionId;
