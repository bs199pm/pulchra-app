import {jsonByteLength} from '@core/services/sdk-json';
import {reportError} from '@core/services/report-error';
import {readStandardLibraryMedia} from '@core/services/standard-library-media';
import {fileBase64} from '@core/services/browser-files';
import {SDK_BINDING} from '@core/interfaces/sdk-binding';
import {InjectionToken, Provider, inject} from '@angular/core';
import type {
  ApiEnvelope,
  ApiError,
  ApiInfo,
  CancelRequest,
  CancellationOutcome,
  CommandOutcome,
  CommandRequest,
  EventBatch,
  HandshakeRequest,
  MediaPresentationHandle,
  PulchraV05AppClient,
  QueryRequest,
  QueryResult,
  SubscribeRequest,
} from '@core/interfaces/app-api-0.5';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';

import type {ChannelSettings, ChannelSettingsUpdate, ChannelSidebar} from '@core/interfaces/channel-settings';

export const PULCHRA_V05_APP_CLIENT = new InjectionToken<PulchraV05AppClient>(
  'PULCHRA_V05_APP_CLIENT',
);

export const V05_EXACT_HANDSHAKE: HandshakeRequest = SDK_BINDING;

export class V05ClientError extends Error {
  override readonly name = 'V05ClientError';
  constructor(readonly apiError: ApiError | null) {
    super('Pulchra message-board request failed');
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function prepareRequest(message: ApiEnvelope['message']): unknown {
  const body = ({contract: 'app-api/0.5', message});
  if (jsonByteLength(body) > 256 * 1024) throw new V05ClientError(null);
  return body;
}

function responseValue(raw: unknown, expectedKind: ApiEnvelope['message']['kind']): unknown {
  if (jsonByteLength(raw) > 1024 * 1024) {
    throw new V05ClientError(null);
  }
  const parsed: unknown = raw;
  if (!record(parsed) || parsed['contract'] !== 'app-api/0.5' || !record(parsed['message'])) {
    throw new V05ClientError(null);
  }
  const message = parsed['message'];
  if (message['kind'] === 'error' && record(message['args']) && record(message['args']['value'])) {
    throw new V05ClientError(message['args']['value'] as unknown as ApiError);
  }
  if (message['kind'] !== expectedKind || !record(message['args']) || !('value' in message['args'])) {
    throw new V05ClientError(null);
  }
  return message['args']['value'];
}

export class SdkMessageBoardClient implements PulchraV05AppClient {
  private readonly invoke = inject(SDK_REQUEST);

  async uploadChannelIcon(file: File, channelID: string, operationID: string, crop?: {x: number; y: number; zoom: number}): Promise<{icon:string; still:string | null}> {
    const content_base64 = await fileBase64(file,2*1024*1024);
    const raw=await this.invoke<unknown>('asset.channelIconImages',({
      operation_id:operationID.replace(/^op05_/,''),channel_id:channelID.replace(/^channel05_/,''),content_base64, ...(crop ? {crop} : {}),
    }));
    if(jsonByteLength(raw) >16384) throw new V05ClientError(null);
    const value=raw;
    if (!record(value)) throw new V05ClientError(null);
    const id=(entry: unknown): string => {
      if(!record(entry) || typeof entry['attachment_id']!=='string' || !/^[0-9a-f]{64}$/.test(entry['attachment_id'])) throw new V05ClientError(null);
      return `attachment05_${entry['attachment_id']}`;
    };
    return {icon:id(value),still:value['still']===null ? null : id(value['still'])};
  }

  private async settings(request: unknown): Promise<Record<string, unknown>> {
    const raw = await this.invoke<unknown>('channel.settings', (request));
    if (jsonByteLength(raw) > 128 * 1024) throw new V05ClientError(null);
    const parsed: unknown = raw;
    if (!record(parsed)) throw new V05ClientError(null);
    if (record(parsed['error'])) throw new V05ClientError(parsed['error'] as unknown as ApiError);
    return parsed;
  }

  async channelSettings(channelIDs: readonly string[]): Promise<readonly ChannelSettings[]> {
    const value = await this.settings({kind: 'read', channel_ids: channelIDs});
    return this.parseSettings(value, channelIDs);
  }

  async channelSidebar(channelIDs: readonly string[]): Promise<readonly ChannelSidebar[]> {
    const value = await this.invoke<unknown>('channel.sidebar', {channel_ids: channelIDs});
    if (!record(value) || jsonByteLength(value) > 512 * 1024) throw new V05ClientError(null);
    const rows = this.parseSettings(value, channelIDs);
    for (const raw of rows) {
      const row = raw as ChannelSidebar;
      if (typeof row.anonymous_enabled !== 'boolean') throw new V05ClientError(null);
      const presentation = row.icon_presentation;
      if (typeof row.unread_count !== 'string' || !/^\d+$/.test(row.unread_count)
          || !Number.isSafeInteger(Number(row.unread_count))) throw new V05ClientError(null);
      if (row.icon === null) { if (presentation !== null) throw new V05ClientError(null); continue; }
      if (!presentation || presentation.attachment_id !== (row.icon_still ?? row.icon)
          || !/^media_view05_[0-9a-f]{64}$/.test(presentation.presentation_handle)
          || typeof presentation.display_name !== 'string' || typeof presentation.media_type !== 'string'
          || !/^\d+$/.test(presentation.byte_length) || BigInt(presentation.byte_length) > 100n * 1024n * 1024n
          || !/^\d+$/.test(presentation.expires_at_ms)) throw new V05ClientError(null);
    }
    return rows as readonly ChannelSidebar[];
  }

  private parseSettings(value: Record<string, unknown>, channelIDs: readonly string[]): readonly ChannelSettings[] {
    if (value['kind'] !== 'settings' || !Array.isArray(value['rows']) || value['rows'].length !== channelIDs.length) {
      throw new V05ClientError(null);
    }
    const rows = value['rows'];
    if (!rows.every((row: unknown, index: number) => record(row) && row['channel_id'] === channelIDs[index]
      && typeof row['calling_enabled'] === 'boolean'
      && (row['slowmode_seconds'] === undefined || [0, 60, 300, 600, 1800, 3600, 10800, 28800, 86400].includes(row['slowmode_seconds'] as number))
      && typeof row['nsfw_message'] === 'string' && row['nsfw_message'].length <= 2000
      && (row['mention_color'] == null || typeof row['mention_color'] === 'string' && /^#[0-9a-f]{6}$/iu.test(row['mention_color']))
      && (row['icon_still'] === null || typeof row['icon_still'] === 'string' && /^attachment05_[0-9a-f]{64}$/u.test(row['icon_still']))
      && (row['icon_still'] === null || row['icon'] !== null)
      && (row['icon'] === null || typeof row['icon'] === 'string' && /^attachment05_[0-9a-f]{64}$/u.test(row['icon'])))) {
      throw new V05ClientError(null);
    }
    return rows as ChannelSettings[];
  }

  async updateChannelSettings(settings: ChannelSettingsUpdate): Promise<boolean> {
    return (await this.settings({kind: 'save', ...settings}))['kind'] === 'saved';
  }

  private async call<T>(command: string, message: ApiEnvelope['message'], expected: ApiEnvelope['message']['kind'], communityId?: string): Promise<T> {
    const raw = await this.invoke<unknown>(command, prepareRequest(message), communityId ? {communityId} : undefined);
    return responseValue(raw, expected) as T;
  }

  handshake(request: HandshakeRequest, communityId?: string): Promise<ApiInfo> {
    return this.call('message.handshake', {kind: 'handshake_request', args: {value: request}}, 'handshake_response', communityId);
  }

  command(request: CommandRequest, communityId?: string): Promise<CommandOutcome> {
    return this.call('message.command', {kind: 'command_request', args: {value: request}}, 'command_outcome', communityId);
  }

  query(request: QueryRequest, communityId?: string): Promise<QueryResult> {
    return this.call('message.query', {kind: 'query_request', args: {value: request}}, 'query_result', communityId);
  }

  events(request: SubscribeRequest): Promise<EventBatch> {
    return this.call('message.events', {kind: 'subscribe_request', args: {value: request}}, 'event_batch');
  }

  cancel(request: CancelRequest): Promise<CancellationOutcome> {
    return this.call('message.cancel', {kind: 'cancel_request', args: {value: request}}, 'cancel_outcome');
  }

  readMedia(handle: MediaPresentationHandle, _embedImage = false, onAspectRatio?: (ratio: number) => void): Promise<Uint8Array> {
    return readStandardLibraryMedia(handle, onAspectRatio);
  }
}

export function provideSdkMessageBoardClient(): Provider[] {
  return [
    SdkMessageBoardClient,
    {provide: PULCHRA_V05_APP_CLIENT, useExisting: SdkMessageBoardClient},
  ];
}
