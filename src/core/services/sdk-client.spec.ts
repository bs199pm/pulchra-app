import {TestBed} from '@angular/core/testing';
import {SDK_BINDING} from '@core/interfaces/sdk-binding';
import {
  APP_API_MAJOR,
  APP_API_MINOR,
  APP_API_SCHEMA_SHA256,
  ApiInfo,
  CommandRequest,
  CorrelationId,
  PulchraAppClient,
  QueryRequest,
  SubscribeRequest,
  SubscriptionId,
} from '@core/interfaces/app-api';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {synthetic} from '@core/services/synthetic';
import {SDK_REQUEST, SdkRequest} from '@core/services/standard-library-bridge';
import {MAX_SDK_EVENT_BATCH_BYTES, MAX_SDK_REQUEST_BYTES, SdkTransportError, provideSdkClient} from '@core/testing/sdk-client';

const API_INFO: ApiInfo = {
  api_major: APP_API_MAJOR,
  api_minor: APP_API_MINOR,
  schema_sha256: APP_API_SCHEMA_SHA256,
  core_build_id: synthetic('mock-core-0.1'),
  protocol_profile: '0.5.0',
  wire_registry_revision: 12,
  supported_features: [
    'deterministic_mock',
    'explicit_cancellation',
    'bounded_events',
    'truthful_f5_status',
  ],
  platform_capabilities: ['read_status', 'read_content', 'lock'],
  core_instance_id: synthetic('core_mock-tauri'),
  lock_status: {
    phase: 'locked',
    inactivity_deadline_ms: null,
    absolute_deadline_ms: null,
    degraded_reason: null,
  },
  state_revision: synthetic('0'),
};

function makeClient(invoke: SdkRequest): PulchraAppClient {
  TestBed.configureTestingModule({
    providers: [...provideSdkClient(), {provide: SDK_REQUEST, useValue: invoke}],
  });
  return TestBed.inject(PULCHRA_APP_CLIENT);
}

function responseInvoke(responses: readonly unknown[], calls: Array<[string, unknown]>): SdkRequest {
  let index = 0;
  return async <T>(command: string, body: unknown): Promise<T> => {
    calls.push([command, body]);
    const response = responses[index];
    index += 1;
    return (response) as T;
  };
}

describe('SdkPulchraClient', () => {
  it('is DI-replaceable and maps every app-api method to one closed command', async () => {
    const calls: Array<[string, unknown]> = [];
    const operation = {
      kind: 'accepted',
      args: {
        receipt: {
          operation_id: 'op_mock-1',
          phase: 'succeeded',
          accepted_revision: '1',
        },
      },
    };
    const queryResult = {
      kind: 'lock_status',
      args: {value: API_INFO.lock_status},
    };
    const subscription = {
      subscription_id: 'subscription_mock-1',
      core_instance_id: 'core_mock-tauri',
      next_cursor: {core_instance_id: 'core_mock-tauri', revision: '0'},
    };
    const batch = {
      subscription_id: 'subscription_mock-1',
      events: [],
      next_cursor: {core_instance_id: 'core_mock-tauri', revision: '0'},
    };
    const client = makeClient(
      responseInvoke(
        [API_INFO, operation, queryResult, subscription, batch, 'subscription_cancelled'],
        calls,
      ),
    );
    const handshake = {
      api_major: APP_API_MAJOR,
      api_minor: APP_API_MINOR,
      schema_sha256: APP_API_SCHEMA_SHA256,
    } as const;
    const command: CommandRequest = {
      correlation_id: synthetic('correlation_mock-command'),
      idempotency_key: synthetic('idempotency_mock-command'),
      command: {kind: 'lock'},
    };
    const query: QueryRequest = {
      correlation_id: synthetic('correlation_mock-query'),
      query: {kind: 'lock_status'},
    };
    const subscribe: SubscribeRequest = {
      correlation_id: synthetic('correlation_mock-subscribe'),
      after_revision: null,
      max_batch: 64,
    };
    const subscriptionId = synthetic<SubscriptionId>('subscription_mock-1');
    const cancel = {
      correlation_id: synthetic<CorrelationId>('correlation_mock-cancel'),
      target: {kind: 'subscription', args: {subscription_id: subscriptionId}},
    } as const;

    await expect(client.handshake(handshake)).resolves.toEqual(API_INFO);
    await expect(client.command(command)).resolves.toEqual(operation);
    await expect(client.query(query)).resolves.toEqual(queryResult);
    await expect(client.subscribe(subscribe)).resolves.toEqual(subscription);
    await expect(client.nextEventBatch(subscriptionId)).resolves.toEqual(batch);
    await expect(client.cancel(cancel)).resolves.toBe('subscription_cancelled');

    expect(calls.map(([name]) => name)).toEqual([
      'core.handshake',
      'core.command',
      'core.query',
      'core.subscribe',
      'core.next_event_batch',
      'core.cancel',
    ]);
    expect((calls[0][1])).toEqual(SDK_BINDING);
    expect((calls[1][1])).toEqual(command);
    expect((calls[4][1])).toBe(subscriptionId);
  });

  it('preserves only the exact safe API error shape and never reflects hostile details', async () => {
    const safe = {
      code: 'locked',
      retry: 'retry',
      display_code: 'device_locked',
      field_path: null,
      correlation_id: 'correlation_mock-locked',
      retry_after_ms: null,
    };
    const safeClient = makeClient(async <T>(): Promise<T> => Promise.reject(safe));
    const request = {
      correlation_id: synthetic<CorrelationId>('correlation_mock-query'),
      query: {kind: 'lock_status'},
    } as const;
    const safeError = await safeClient.query(request).catch((error: unknown) => error);
    expect(safeError).toBeInstanceOf(SdkTransportError);
    expect(safeError).toMatchObject(safe);

    TestBed.resetTestingModule();
    const hostile = '<img src=x onerror=alert(1)> C:\\secret\\key';
    const hostileClient = makeClient(async <T>(): Promise<T> => Promise.reject({message: hostile}));
    const normalized = await hostileClient.query(request).catch((error: unknown) => error);
    expect(normalized).toBeInstanceOf(SdkTransportError);
    expect((normalized as Error).message).not.toContain(hostile);
    expect(normalized).toMatchObject({
      code: 'internal',
      display_code: 'unexpected_failure',
      correlation_id: 'correlation_mock-sdk-client',
    });
  });

  it('rejects oversized requests before invocation and malformed or oversized results', async () => {
    let invoked = false;
    const client = makeClient(async <T>(): Promise<T> => {
      invoked = true;
      return '' as T;
    });
    const oversized: CommandRequest = {
      correlation_id: synthetic('correlation_mock-oversized'),
      idempotency_key: synthetic('idempotency_mock-oversized'),
      command: {
        kind: 'create_channel_post',
        args: {
          channel_id: synthetic('resource_mock-channel'),
          body: synthetic('x'.repeat(MAX_SDK_REQUEST_BYTES)),
        },
      },
    };
    await expect(client.command(oversized)).rejects.toMatchObject({code: 'oversized'});
    expect(invoked).toBe(false);

    TestBed.resetTestingModule();
    const malformed = makeClient(async <T>(): Promise<T> => '{' as T);
    await expect(
      malformed.handshake({
        api_major: APP_API_MAJOR,
        api_minor: APP_API_MINOR,
        schema_sha256: APP_API_SCHEMA_SHA256,
      }),
    ).rejects.toMatchObject({code: 'internal'});

    TestBed.resetTestingModule();
    const huge = makeClient(async <T>(): Promise<T> =>
      ({events: ['x'.repeat(MAX_SDK_EVENT_BATCH_BYTES)]}) as T,
    );
    await expect(huge.nextEventBatch(synthetic('subscription_mock-huge'))).rejects.toMatchObject({
      code: 'internal',
    });
  });

  it('rejects structurally invalid branded requests before invoking Rust', async () => {
    let invocations = 0;
    const client = makeClient(async <T>(): Promise<T> => {
      invocations += 1;
      return '' as T;
    });
    const invalid = {
      correlation_id: 'caller_wrong-prefix',
      query: {kind: 'lock_status', args: {}},
    } as unknown as QueryRequest;
    await expect(client.query(invalid)).rejects.toMatchObject({
      code: 'internal',
      display_code: 'unexpected_failure',
    });
    expect(invocations).toBe(0);
  });

  it('rejects historical version and current-version wrong hash before invocation', async () => {
    let invocations = 0;
    const client = makeClient(async <T>(): Promise<T> => {
      invocations += 1;
      return '' as T;
    });
    const historical = {
      api_major: 0,
      api_minor: 1,
      schema_sha256: '8c24efbc4e49a8802a9d7c11f246b7b4d4e79c9ce3386c66f4197cad5e586ae8',
    } as unknown as Parameters<PulchraAppClient['handshake']>[0];
    const wrongHash = {
      api_major: APP_API_MAJOR,
      api_minor: APP_API_MINOR,
      schema_sha256: '0'.repeat(64),
    } as unknown as Parameters<PulchraAppClient['handshake']>[0];
    await expect(client.handshake(historical)).rejects.toMatchObject({code: 'internal'});
    await expect(client.handshake(wrongHash)).rejects.toMatchObject({code: 'internal'});
    expect(invocations).toBe(0);
  });

  it('sends OS unlock to Core only after the separate authentication client has granted it', async () => {
    const request: CommandRequest = {
      correlation_id: synthetic('correlation_mock-native-presence'),
      idempotency_key: synthetic('idempotency_mock-native-presence'),
      command: {kind: 'begin_unlock', args: {method: 'operating_system'}},
    };
    const operation = {
      kind: 'accepted',
      args: {
        receipt: {
          operation_id: synthetic('op_mock-native-presence'),
          phase: 'queued',
          accepted_revision: synthetic('0'),
        },
      },
    };
    const calls: string[] = [];
    const accepted = makeClient(async <T>(command: string): Promise<T> => {
      calls.push(command);
      return (operation) as T;
    });
    await expect(accepted.command(request)).resolves.toEqual(operation);
    expect(calls).toEqual(['core.command']);
  });

  it('validates the exact serialized bytes and rejects inherited toJSON substitution', async () => {
    let invocations = 0;
    const client = makeClient(async <T>(): Promise<T> => {
      invocations += 1;
      return '' as T;
    });
    const prototype = Object.create(null) as {toJSON: () => unknown};
    Object.defineProperty(prototype, 'toJSON', {
      enumerable: false,
      value: () => ({
        correlation_id: 'correlation_mock-to-json',
        query: {kind: 'arbitrary_sign'},
      }),
    });
    const request = Object.assign(Object.create(prototype) as Record<string, unknown>, {
      correlation_id: 'correlation_mock-original',
      query: {kind: 'lock_status'},
    }) as unknown as QueryRequest;

    await expect(client.query(request)).rejects.toMatchObject({code: 'internal'});
    expect(invocations).toBe(0);
  });

  it('reads a stateful getter once and rejects the invalid bytes it produced', async () => {
    let invocations = 0;
    let queryReads = 0;
    const client = makeClient(async <T>(): Promise<T> => {
      invocations += 1;
      return '' as T;
    });
    const request: Record<string, unknown> = {
      correlation_id: 'correlation_mock-getter',
    };
    Object.defineProperty(request, 'query', {
      enumerable: true,
      get: () => {
        queryReads += 1;
        return queryReads === 1 ? {kind: 'raw_decrypt'} : {kind: 'lock_status'};
      },
    });

    await expect(client.query(request as unknown as QueryRequest)).rejects.toMatchObject({
      code: 'internal',
    });
    expect(queryReads).toBe(1);
    expect(invocations).toBe(0);
  });
});
