import {jsonByteLength} from '@core/services/sdk-json';
import {reportError} from '@core/services/report-error';
import {SDK_BINDING} from '@core/interfaces/sdk-binding';
import {Provider, inject} from '@angular/core';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';
import {centralHost} from '@core/runtime/central-host.mjs';
import {
  ApiError,
  ApiInfo,
  CancelRequest,
  CancellationOutcome,
  CommandOutcome,
  CommandRequest,
  CorrelationId,
  DisplayCode,
  ErrorCode,
  EventBatch,
  HandshakeRequest,
  PulchraAppClient,
  QueryRequest,
  QueryResult,
  SubscribeRequest,
  SubscriptionId,
  SubscriptionReceipt,
} from '@core/interfaces/app-api';
import {
  RuntimeValidator,
  isApiError,
  isApiInfo,
  isCancelRequest,
  isCancellationOutcome,
  isCommandOutcome,
  isCommandRequest,
  isEventBatch,
  isHandshakeRequest,
  isQueryRequest,
  isQueryResult,
  isSubscribeRequest,
  isSubscriptionId,
  isSubscriptionReceipt,
} from '@core/services/app-api-runtime';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';
import {synthetic} from '@core/services/synthetic';

export const MAX_SDK_REQUEST_BYTES = 256 * 1024;
export const MAX_SDK_RESPONSE_BYTES = 1024 * 1024;
export const MAX_SDK_EVENT_BATCH_BYTES = 64 * 1024;

const textEncoder = new TextEncoder();

export class SdkTransportError extends Error implements ApiError {
  override readonly name = 'SdkTransportError';

  constructor(
    readonly code: ErrorCode,
    readonly retry: ApiError['retry'],
    readonly display_code: DisplayCode,
    readonly field_path: ApiError['field_path'],
    readonly correlation_id: CorrelationId,
    readonly retry_after_ms: ApiError['retry_after_ms'],
  ) {
    super('Pulchra application request failed');
  }
}

function safeInternalError(): SdkTransportError {
  return new SdkTransportError(
    'internal',
    'never',
    'unexpected_failure',
    null,
    synthetic('correlation_mock-sdk-client'),
    null,
  );
}

function normalizeError(value: unknown): SdkTransportError {
  if (!isApiError(value)) {
    return safeInternalError();
  }
  return new SdkTransportError(
    value['code'],
    value['retry'],
    value['display_code'],
    value['field_path'] as ApiError['field_path'],
    value['correlation_id'],
    value['retry_after_ms'] as ApiError['retry_after_ms'],
  );
}

function prepareRequest<T>(request: T, validate: RuntimeValidator<T>): T {
  // Validate a stable JSON snapshot so getters/toJSON cannot change the request after validation.
  let payload: unknown;
  try {
    payload = JSON.stringify(request);
  } catch (caughtError) {reportError(caughtError,'sdk-client.ts:99');
    throw safeInternalError();
  }
  if (typeof payload !== 'string') {
    throw safeInternalError();
  }
  const bytes = textEncoder.encode(payload);
  if (bytes.byteLength > MAX_SDK_REQUEST_BYTES) {
    throw new SdkTransportError(
      'oversized',
      'never',
      'request_too_large',
      null,
      synthetic('correlation_mock-sdk-client'),
      null,
    );
  }
  let serialized: unknown;
  try {
    serialized = JSON.parse(payload);
  } catch (caughtError) {reportError(caughtError,'sdk-client.ts:119');
    throw safeInternalError();
  }
  if (!validate(serialized)) {
    throw safeInternalError();
  }
  return serialized;
}

function validateResponseValue<T>(raw: unknown, limit: number, validate: RuntimeValidator<T>): T {
  if (jsonByteLength(raw) > limit) {
    throw safeInternalError();
  }
  if (!validate(raw)) {
    throw safeInternalError();
  }
  return raw;
}

export class SdkPulchraClient implements PulchraAppClient {
  localAccountState() {return centralHost().account.session();}
  private readonly invoke = inject(SDK_REQUEST);

  private async call<Request, Response>(
    command: string,
    request: Request,
    validateRequest: RuntimeValidator<Request>,
    limit: number,
    validateResponse: RuntimeValidator<Response>,
  ): Promise<Response> {
    const body = prepareRequest(request, validateRequest);
    try {
      const raw = await this.invoke<unknown>(command, body);
      return validateResponseValue(raw, limit, validateResponse);
    } catch (error: unknown) {reportError(error,'sdk-client.ts:158');
      if (error instanceof SdkTransportError) {
        throw error;
      }
      throw normalizeError(error);
    }
  }

  handshake(request: HandshakeRequest): Promise<ApiInfo> {
    if (!isHandshakeRequest(request)) return Promise.reject(safeInternalError());
    return this.call('core.handshake', SDK_BINDING,
      (value): value is typeof SDK_BINDING => value === SDK_BINDING || JSON.stringify(value) === JSON.stringify(SDK_BINDING),
      MAX_SDK_RESPONSE_BYTES, isApiInfo);
  }

  command(request: CommandRequest): Promise<CommandOutcome> {
    return this.call(
      'core.command',
      request,
      isCommandRequest,
      MAX_SDK_RESPONSE_BYTES,
      isCommandOutcome,
    );
  }

  query(request: QueryRequest): Promise<QueryResult> {
    return this.call('core.query', request, isQueryRequest, MAX_SDK_RESPONSE_BYTES, isQueryResult);
  }

  subscribe(request: SubscribeRequest): Promise<SubscriptionReceipt> {
    return this.call(
      'core.subscribe',
      request,
      isSubscribeRequest,
      MAX_SDK_RESPONSE_BYTES,
      isSubscriptionReceipt,
    );
  }

  nextEventBatch(subscriptionId: SubscriptionId): Promise<EventBatch> {
    return this.call(
      'core.next_event_batch',
      subscriptionId,
      isSubscriptionId,
      MAX_SDK_EVENT_BATCH_BYTES,
      isEventBatch,
    );
  }

  cancel(request: CancelRequest): Promise<CancellationOutcome> {
    return this.call(
      'core.cancel',
      request,
      isCancelRequest,
      MAX_SDK_RESPONSE_BYTES,
      isCancellationOutcome,
    );
  }
}

/** UI envelope client. Its invocation port uses the standard-library bridge. */
export function provideSdkClient(): Provider[] {
  return [SdkPulchraClient, {provide: PULCHRA_APP_CLIENT, useExisting: SdkPulchraClient}];
}
