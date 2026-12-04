import {
  APP_API_MAJOR,
  APP_API_MINOR,
  APP_API_SCHEMA_SHA256,
  ApiInfo,
  CancelRequest,
  CancellationOutcome,
  CommandOutcome,
  CommandRequest,
  DecimalU64,
  EventBatch,
  HandshakeRequest,
  PulchraAppClient,
  QueryRequest,
  QueryResult,
  SubscribeRequest,
  SubscriptionId,
  SubscriptionReceipt,
  SummaryRow,
} from '@core/interfaces/app-api';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {synthetic} from '@core/services/synthetic';

const FIXTURE_SCENARIOS = [
  {
    name: 'offline',
    state: 'offline',
    rows: [{resource_id: 'resource_mock-offline', title: 'Offline', state: 'offline', validation_state: null}],
  },
  {
    name: 'pending-dependency',
    state: 'pending_dependency',
    rows: [{resource_id: 'resource_mock-pending', title: 'Waiting for dependency', state: 'pending_dependency', validation_state: 'pending_dependencies'}],
  },
  {
    name: 'opaque-authorized',
    state: 'opaque_authorized',
    rows: [{resource_id: 'resource_mock-opaque', title: 'Authorized encrypted item', state: 'opaque_authorized', validation_state: 'opaque_authorized'}],
  },
  {
    name: 'quarantine',
    state: 'quarantined',
    rows: [{resource_id: 'resource_mock-quarantine', title: 'Quarantined item', state: 'quarantined', validation_state: 'quarantined'}],
  },
  {
    name: 'governance-fork',
    state: 'governance_fork',
    rows: [{resource_id: 'resource_mock-fork', title: 'Governance fork', state: 'governance_fork', validation_state: 'authorized'}],
  },
  {
    name: 'conflict',
    state: 'conflict',
    rows: [{resource_id: 'resource_mock-conflict', title: 'Conflicting heads', state: 'conflict', validation_state: 'application_valid'}],
  },
  {
    name: 'decryptable',
    state: 'decryptable',
    rows: [{resource_id: 'resource_mock-decryptable', title: 'Decryptable item', state: 'decryptable', validation_state: 'decryptable'}],
  },
  {
    name: 'ready',
    state: 'ready',
    rows: [{resource_id: 'resource_mock-ready', title: 'Ready item', state: 'ready', validation_state: 'application_valid'}],
  },
] as const;

const FIXTURE_ROWS: readonly SummaryRow[] = FIXTURE_SCENARIOS.flatMap((scenario) =>
  scenario.rows.map((row) => ({
    ...row,
    resource_id: synthetic<SummaryRow['resource_id']>(row.resource_id),
    title: synthetic<SummaryRow['title']>(row.title),
  })),
);

/**
 * Conspicuously non-production presentation fixture.
 *
 * It returns only outcomes declared by frozen app-api/0.2 fixtures. It does not
 * model authorization, lock transitions, signatures, merge rules, or IPC.
 */
export class FixturePresentationClient implements PulchraAppClient {
  readonly info: ApiInfo = {
    api_major: APP_API_MAJOR,
    api_minor: APP_API_MINOR,
    schema_sha256: APP_API_SCHEMA_SHA256,
    core_build_id: synthetic('fixture-only'),
    protocol_profile: '0.5.0',
    wire_registry_revision: 12,
    supported_features: [
      'deterministic_mock',
      'explicit_cancellation',
      'bounded_events',
      'truthful_f5_status',
    ],
    platform_capabilities: ['read_status', 'read_content'],
    core_instance_id: synthetic('core_mock-ui-fixture'),
    lock_status: {
      phase: 'unlocked',
      inactivity_deadline_ms: synthetic('60000'),
      absolute_deadline_ms: synthetic('600000'),
      degraded_reason: null,
    },
    state_revision: synthetic('1'),
  };

  async handshake(request: HandshakeRequest): Promise<ApiInfo> {
    if (
      request.api_major !== APP_API_MAJOR ||
      request.api_minor !== APP_API_MINOR ||
      request.schema_sha256 !== APP_API_SCHEMA_SHA256
    ) {
      throw new Error('Fixture API contract mismatch');
    }
    return this.info;
  }

  async query(request: QueryRequest): Promise<QueryResult> {
    const revision = synthetic<DecimalU64>('1');
    switch (request.query.kind) {
      case 'api_info':
        return {kind: 'api_info', args: {value: this.info}};
      case 'lock_status':
        return {kind: 'lock_status', args: {value: this.info.lock_status}};
      case 'node_status':
        return {kind: 'node_status', args: {value: {rows: [...FIXTURE_ROWS], revision}}};
      case 'ratchet_statuses':
        return {
          kind: 'ratchet_statuses',
          args: {
            value: {
              rows: [
                {
                  resource_id: synthetic('resource_mock-ratchet'),
                  progress: {kind: 'post_quantum_output_observed', args: {epoch: synthetic('1')}},
                },
              ],
              next_cursor: null,
              revision,
            },
          },
        };
      case 'replica_health':
        return {
          kind: 'replica_health',
          args: {
            value: {
              rows: [
                {
                  resource_id: synthetic('resource_mock-replica'),
                  state: 'only_one_copy_observed',
                  local_complete_copy: true,
                  distinct_remote_observations: 0,
                  observed_copy_count: 1,
                  newest_observation_age_ms: null,
                  warning: 'only_one_observed_copy_not_guaranteed_backup',
                },
              ],
              next_cursor: null,
              revision,
            },
          },
        };
      case 'archive_statuses':
        return {
          kind: 'archive_statuses',
          args: {
            value: {
              rows: [
                {
                  resource_id: synthetic('resource_mock-archive'),
                  policy: {kind: 'no_local_history'},
                  state: 'disabled',
                },
              ],
              next_cursor: null,
              revision,
            },
          },
        };
      default:
        return {
          kind: 'summary',
          args: {value: {rows: [...FIXTURE_ROWS], next_cursor: null, revision}},
        };
    }
  }

  async command(_request: CommandRequest): Promise<CommandOutcome> {
    throw new Error('Fixture commands are unavailable');
  }

  async subscribe(_request: SubscribeRequest): Promise<SubscriptionReceipt> {
    throw new Error('Fixture subscriptions are unavailable');
  }

  async nextEventBatch(_subscriptionId: SubscriptionId): Promise<EventBatch> {
    throw new Error('Fixture events are unavailable');
  }

  async cancel(_request: CancelRequest): Promise<CancellationOutcome> {
    throw new Error('Fixture cancellation is unavailable');
  }
}

export function provideFixtureClient(): {provide: typeof PULCHRA_APP_CLIENT; useClass: typeof FixturePresentationClient} {
  return {provide: PULCHRA_APP_CLIENT, useClass: FixturePresentationClient};
}
