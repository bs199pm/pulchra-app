import {Provider} from '@angular/core';
import {
  CancelRequest,
  CancellationOutcome,
  CommandOutcome,
  CommandRequest,
  EventBatch,
  HandshakeRequest,
  PulchraAppClient,
  QueryRequest,
  QueryResult,
  SubscribeRequest,
  SubscriptionId,
  SubscriptionReceipt,
} from '@core/interfaces/app-api';
import {PULCHRA_APP_CLIENT} from '@core/services/client-port';

/** Fail-closed placeholder used when no reviewed native adapter is present. */
export class UnavailableClient implements PulchraAppClient {
  private unavailable(): never {
    throw new Error('No reviewed application adapter is configured');
  }
  async handshake(_request: HandshakeRequest) { return this.unavailable(); }
  async command(_request: CommandRequest): Promise<CommandOutcome> { return this.unavailable(); }
  async query(_request: QueryRequest): Promise<QueryResult> { return this.unavailable(); }
  async subscribe(_request: SubscribeRequest): Promise<SubscriptionReceipt> { return this.unavailable(); }
  async nextEventBatch(_subscriptionId: SubscriptionId): Promise<EventBatch> { return this.unavailable(); }
  async cancel(_request: CancelRequest): Promise<CancellationOutcome> { return this.unavailable(); }
}

export function provideUnavailableClient(): Provider {
  return {provide: PULCHRA_APP_CLIENT, useClass: UnavailableClient};
}
