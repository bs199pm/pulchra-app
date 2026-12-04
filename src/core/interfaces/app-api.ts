/** Presentation types for the host Core API, transported through the standard library. */
import {SDK_BINDING} from './sdk-binding';
export const APP_API_MAJOR = SDK_BINDING.api_major;
export const APP_API_MINOR = SDK_BINDING.api_minor;
export const APP_API_SCHEMA_SHA256 = SDK_BINDING.schema_sha256;

export type DecimalU64 = string & {readonly __decimalU64: unique symbol};
export type SafeText = string & {readonly __safeText: unique symbol};
export type SafeLabel = string & {readonly __safeLabel: unique symbol};
export type OperationId = string & {readonly __operationId: unique symbol};
export type ConfirmationId = string & {readonly __confirmationId: unique symbol};
export type SubscriptionId = string & {readonly __subscriptionId: unique symbol};
export type PageCursor = string & {readonly __pageCursor: unique symbol};
export type CoreInstanceId = string & {readonly __coreInstanceId: unique symbol};
export type ApprovedFileHandle = string & {readonly __approvedFileHandle: unique symbol};
export type CorrelationId = string & {readonly __correlationId: unique symbol};
export type IdempotencyKey = string & {readonly __idempotencyKey: unique symbol};
export type ResourceId = string & {readonly __resourceId: unique symbol};

export type Capability =
  | 'read_status'
  | 'read_content'
  | 'create_content'
  | 'manage_membership'
  | 'manage_governance'
  | 'manage_node_policy'
  | 'unlock'
  | 'lock'
  | 'native_confirmation';
export type Feature =
  | 'deterministic_mock'
  | 'explicit_cancellation'
  | 'bounded_events'
  | 'native_confirmation'
  | 'truthful_f5_status';
export type LockPhase = 'locked' | 'unlocking' | 'unlocked' | 'locking' | 'degraded_locked';
export type OperationPhase =
  | 'queued'
  | 'running'
  | 'committing'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'cancellation_requested';
export type ValidationState =
  | 'received'
  | 'structurally_valid'
  | 'signature_valid'
  | 'pending_dependencies'
  | 'authorized'
  | 'decryptable'
  | 'opaque_authorized'
  | 'application_valid'
  | 'quarantined'
  | 'revoked_or_cut_off'
  | 'locally_hidden';
export type ViewState =
  | 'ready'
  | 'decryptable'
  | 'offline'
  | 'pending_dependency'
  | 'opaque_authorized'
  | 'quarantined'
  | 'governance_fork'
  | 'conflict';
export type DisplayCode =
  | 'api_mismatch'
  | 'schema_mismatch'
  | 'invalid_request'
  | 'request_too_large'
  | 'permission_denied'
  | 'device_locked'
  | 'confirmation_needed'
  | 'confirmation_rejected'
  | 'confirmation_expired'
  | 'core_busy'
  | 'unlock_rate_limited'
  | 'resource_unavailable'
  | 'cursor_invalid'
  | 'client_must_resync'
  | 'operation_cancelled'
  | 'operation_already_committed'
  | 'unexpected_failure'
  | 'cleanup_required';
export type ErrorCode =
  | 'incompatible_api'
  | 'schema_mismatch'
  | 'invalid_input'
  | 'oversized'
  | 'unauthorized'
  | 'locked'
  | 'confirmation_required'
  | 'confirmation_invalid'
  | 'confirmation_expired'
  | 'busy'
  | 'rate_limited'
  | 'not_found'
  | 'invalid_cursor'
  | 'resync_required'
  | 'cancelled'
  | 'too_late_to_cancel'
  | 'internal';

export interface LockStatus {
  phase: LockPhase;
  inactivity_deadline_ms: DecimalU64 | null;
  absolute_deadline_ms: DecimalU64 | null;
  degraded_reason: DisplayCode | null;
}

export interface ApiInfo {
  api_major: typeof APP_API_MAJOR;
  api_minor: typeof APP_API_MINOR;
  schema_sha256: typeof APP_API_SCHEMA_SHA256;
  core_build_id: SafeLabel;
  protocol_profile: '0.5.0';
  wire_registry_revision: 12;
  supported_features: Feature[];
  platform_capabilities: Capability[];
  core_instance_id: CoreInstanceId;
  lock_status: LockStatus;
  state_revision: DecimalU64;
}

export interface HandshakeRequest {
  api_major: number;
  api_minor: number;
  schema_sha256: typeof APP_API_SCHEMA_SHA256;
}

export interface SummaryRow {
  resource_id: ResourceId;
  title: SafeLabel;
  state: ViewState;
  validation_state: ValidationState | null;
}

export interface SummaryPage {
  rows: SummaryRow[];
  next_cursor: PageCursor | null;
  revision: DecimalU64;
}

export interface OperationStatus {
  operation_id: OperationId;
  phase: OperationPhase;
  accepted_revision: DecimalU64;
  completed_revision: DecimalU64 | null;
  terminal_message: DisplayCode | null;
  result: OperationResult | null;
}

export type ConfirmedAction =
  | {kind: 'begin_device_enrollment'; args: {device_label: SafeLabel}}
  | {kind: 'revoke_device'; args: {device_id: ResourceId}}
  | {kind: 'approve_proposal'; args: {proposal_id: ResourceId}}
  | {kind: 'begin_recovery'}
  | {kind: 'export_backup'; args: {destination: ApprovedFileHandle}};
export type Command =
  | {kind: 'begin_unlock'; args: {method: 'operating_system' | 'authenticated_key_file'}}
  | {kind: 'lock'}
  | {kind: 'create_channel_post'; args: {channel_id: ResourceId; body: SafeText}}
  | {kind: 'update_profile'; args: {display_name: SafeLabel}}
  | {kind: 'moderate_object'; args: {object_id: ResourceId; action: 'hide_locally' | 'restore_locally' | 'propose_network_removal'}}
  | {kind: 'import_attachment'; args: {file: ApprovedFileHandle; declared_size: DecimalU64}}
  | {kind: 'create_invitation'; args: {label: SafeLabel}}
  | {kind: 'accept_invitation'; args: {invitation: ResourceId}}
  | {kind: 'create_proposal'; args: {summary: SafeText}}
  | {kind: 'update_storage_policy'; args: {maximum_bytes: DecimalU64}}
  | {kind: 'update_bandwidth_policy'; args: {maximum_bytes_per_hour: DecimalU64}}
  | {kind: 'update_discovery_policy'; args: {enabled: boolean}}
  | {kind: 'update_relay_policy'; args: {enabled: boolean}}
  | {kind: 'request_sync'}
  | {kind: 'begin_confirmation'; args: {action: ConfirmedAction}}
  | {kind: 'execute_confirmed'; args: {confirmation_id: ConfirmationId; expected_revision: DecimalU64; action: ConfirmedAction}};
export type OperationResult =
  | {kind: 'unlocked'; args: {status: LockStatus}}
  | {kind: 'locked'}
  | {kind: 'resource_accepted'; args: {resource_id: ResourceId}}
  | {kind: 'import_accepted'}
  | {kind: 'policy_updated'}
  | {kind: 'sync_requested'}
  | {kind: 'confirmed_action_accepted'};
export interface OperationReceipt { operation_id: OperationId; phase: OperationPhase; accepted_revision: DecimalU64 }
export interface ConfirmationChallenge { confirmation_id: ConfirmationId; action: ConfirmedAction; bound_revision: DecimalU64; expires_at_tick: DecimalU64 }

export interface PageRequest { cursor: PageCursor | null; limit: number }
export type AdministrationView = 'invitations' | 'devices' | 'governance' | 'recovery_status' | 'settings';
export type NetworkView = 'sync_status' | 'validation_summary' | 'peer_summary' | 'replica_status' | 'quota_status';
export type Query =
  | {kind: 'api_info'}
  | {kind: 'lock_status'}
  | {kind: 'node_status'}
  | {kind: 'ratchet_statuses'; args: {page: PageRequest}}
  | {kind: 'replica_health'; args: {page: PageRequest}}
  | {kind: 'archive_statuses'; args: {page: PageRequest}}
  | {kind: 'operation_status'; args: {operation_id: OperationId}}
  | {kind: 'profiles'; args: {page: PageRequest}}
  | {kind: 'channels'; args: {page: PageRequest}}
  | {kind: 'feed'; args: {channel_id: ResourceId; page: PageRequest}}
  | {kind: 'object_view'; args: {object_id: ResourceId}}
  | {kind: 'moderation_view'; args: {page: PageRequest}}
  | {kind: 'search'; args: {term: SafeLabel; page: PageRequest}}
  | {kind: 'administration'; args: {view: AdministrationView; page: PageRequest}}
  | {kind: 'network'; args: {view: NetworkView; page: PageRequest}};
export interface QueryRequest { correlation_id: CorrelationId; query: Query }

export type RatchetProgress =
  | {kind: 'session_established'}
  | {kind: 'classical_advance_observed'}
  | {kind: 'post_quantum_work_in_progress'}
  | {kind: 'post_quantum_output_observed'; args: {epoch: DecimalU64}}
  | {kind: 'stalled'}
  | {kind: 'reset_required'};
export interface RatchetStatusRow { resource_id: ResourceId; progress: RatchetProgress }
export interface RatchetStatusPage { rows: RatchetStatusRow[]; next_cursor: PageCursor | null; revision: DecimalU64 }

export type ObservedReplicaState =
  | 'no_complete_copy_observed'
  | 'only_one_copy_observed'
  | 'below_target_observed'
  | 'target_count_observed';
export type ReplicaHealthWarning = 'only_one_observed_copy_not_guaranteed_backup';
export interface ReplicaHealthRow {
  resource_id: ResourceId;
  state: ObservedReplicaState;
  local_complete_copy: boolean;
  distinct_remote_observations: number;
  observed_copy_count: number;
  newest_observation_age_ms: DecimalU64 | null;
  warning: ReplicaHealthWarning | null;
}
export interface ReplicaHealthPage { rows: ReplicaHealthRow[]; next_cursor: PageCursor | null; revision: DecimalU64 }

export type ArchivePolicy =
  | {kind: 'no_local_history'}
  | {kind: 'bounded'; args: {maximum_entries: number}}
  | {kind: 'persistent_encrypted_archive'};
export type ArchiveState =
  | 'disabled'
  | 'protected_entry_observed'
  | 'no_protected_entry_observed';
export interface ArchiveStatusRow { resource_id: ResourceId; policy: ArchivePolicy; state: ArchiveState }
export interface ArchiveStatusPage { rows: ArchiveStatusRow[]; next_cursor: PageCursor | null; revision: DecimalU64 }
export interface NodeStatus { rows: SummaryRow[]; revision: DecimalU64 }

export type QueryResult =
  | {kind: 'api_info'; args: {value: ApiInfo}}
  | {kind: 'lock_status'; args: {value: LockStatus}}
  | {kind: 'node_status'; args: {value: NodeStatus}}
  | {kind: 'operation_status'; args: {value: OperationStatus}}
  | {kind: 'summary'; args: {value: SummaryPage}}
  | {kind: 'ratchet_statuses'; args: {value: RatchetStatusPage}}
  | {kind: 'replica_health'; args: {value: ReplicaHealthPage}}
  | {kind: 'archive_statuses'; args: {value: ArchiveStatusPage}};

export interface CommandRequest {
  correlation_id: CorrelationId;
  idempotency_key: IdempotencyKey;
  command: Command;
}
export type CommandOutcome =
  | {kind: 'accepted'; args: {receipt: OperationReceipt}}
  | {kind: 'confirmation_required'; args: {challenge: ConfirmationChallenge}};
export interface RevisionCursor { core_instance_id: CoreInstanceId; revision: DecimalU64 }
export interface SubscribeRequest { correlation_id: CorrelationId; after_revision: RevisionCursor | null; max_batch: number }
export interface SubscriptionReceipt { subscription_id: SubscriptionId; core_instance_id: CoreInstanceId; next_cursor: RevisionCursor }
export type Event =
  | {kind: 'lock_state_changed'; args: {status: LockStatus}}
  | {kind: 'confirmation_required'; args: {challenge: ConfirmationChallenge}}
  | {kind: 'operation_completed'; args: {status: OperationStatus}}
  | {kind: 'state_revision_advanced'}
  | {kind: 'view_invalidated'; args: {resource_ids: ResourceId[]}}
  | {kind: 'conflict_state_changed'; args: {resource_id: ResourceId; state: ViewState}}
  | {kind: 'connectivity_changed'; args: {online: boolean}}
  | {kind: 'sync_progress_changed'; args: {completed: DecimalU64; total: DecimalU64}}
  | {kind: 'ratchet_progress_changed'; args: {resource_id: ResourceId; progress: RatchetProgress}}
  | {kind: 'replica_health_changed'; args: {health: ReplicaHealthRow}}
  | {kind: 'archive_status_changed'; args: {status: ArchiveStatusRow}}
  | {kind: 'quota_warning'; args: {used: DecimalU64; maximum: DecimalU64}}
  | {kind: 'resync_required'; args: {earliest_available: DecimalU64}}
  | {kind: 'subscription_closed'; args: {reason: 'cancelled' | 'locked' | 'core_restarted'}};
export interface EventEnvelope { core_instance_id: CoreInstanceId; revision: DecimalU64; event: Event }
export interface EventBatch { subscription_id: SubscriptionId; events: EventEnvelope[]; next_cursor: RevisionCursor }
export type CancelTarget =
  | {kind: 'operation'; args: {operation_id: OperationId}}
  | {kind: 'subscription'; args: {subscription_id: SubscriptionId}}
  | {kind: 'confirmation'; args: {confirmation_id: ConfirmationId}};
export interface CancelRequest { correlation_id: CorrelationId; target: CancelTarget }
export type CancellationOutcome =
  | 'cancelled'
  | 'cancellation_requested'
  | 'too_late_to_cancel'
  | 'subscription_cancelled'
  | 'confirmation_cancelled';
export interface ApiError {
  code: ErrorCode;
  retry: 'never' | 'retry' | 'retry_after' | 'requery_operation';
  display_code: DisplayCode;
  field_path: SafeLabel | null;
  correlation_id: CorrelationId;
  retry_after_ms: DecimalU64 | null;
}

export interface PulchraAppClient {
  localAccountState?(): Promise<{generation:string;phase:'locked'|'focus_required'|'authenticated'}>;
  handshake(request: HandshakeRequest): Promise<ApiInfo>;
  command(request: CommandRequest): Promise<CommandOutcome>;
  query(request: QueryRequest): Promise<QueryResult>;
  subscribe(request: SubscribeRequest): Promise<SubscriptionReceipt>;
  nextEventBatch(subscriptionId: SubscriptionId): Promise<EventBatch>;
  cancel(request: CancelRequest): Promise<CancellationOutcome>;
}
