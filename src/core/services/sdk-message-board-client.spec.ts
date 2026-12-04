import {TestBed} from '@angular/core/testing';
import type {ApiEnvelope} from '@core/interfaces/app-api-0.5';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';

import {
  PULCHRA_V05_APP_CLIENT,
  SdkMessageBoardClient,
  V05_EXACT_HANDSHAKE,
  V05ClientError,
  provideSdkMessageBoardClient,
} from '@core/testing/sdk-message-board-client';

describe('SdkMessageBoardClient', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('uses only the exact app-api 0.5 envelope and command names', async () => {
    const calls: {command: string; body: unknown}[] = [];
    TestBed.configureTestingModule({providers: [
      ...provideSdkMessageBoardClient(),
      {provide: SDK_REQUEST, useValue: async <T>(command: string, bytes: unknown): Promise<T> => {
        calls.push({command, body: (bytes)});
        const response: ApiEnvelope = {
          contract: 'app-api/0.5',
          message: {kind: 'handshake_response', args: {value: {
            binding: V05_EXACT_HANDSHAKE,
            core_instance_id: 'core_v05-test' as never,
            core_build_id: 'test',
            platform_capabilities: ['read_messaging'],
            state_revision: '0' as never,
          }}},
        };
        return (response) as T;
      }},
    ]});
    const info = await TestBed.inject(PULCHRA_V05_APP_CLIENT).handshake(V05_EXACT_HANDSHAKE);
    expect(info.binding.wire_registry_sha256).toBe(V05_EXACT_HANDSHAKE.wire_registry_sha256);
    expect(calls).toEqual([{
      command: 'message.handshake',
      body: {contract: 'app-api/0.5', message: {kind: 'handshake_request', args: {value: V05_EXACT_HANDSHAKE}}},
    }]);
  });

  it('fails closed on a wrong contract and typed API error', async () => {
    for (const response of [
      {contract: 'app-api/0.3', message: {kind: 'handshake_response', args: {value: {}}}},
      {contract: 'app-api/0.4', message: {kind: 'error', args: {value: {category: 'locked', retry: 'never'}}}},
    ]) {
      TestBed.configureTestingModule({providers: [
        ...provideSdkMessageBoardClient(),
        {provide: SDK_REQUEST, useValue: async <T>(): Promise<T> => (response) as T},
      ]});
      await expect(TestBed.inject(PULCHRA_V05_APP_CLIENT).handshake(V05_EXACT_HANDSHAKE))
        .rejects.toBeInstanceOf(V05ClientError);
      TestBed.resetTestingModule();
    }
  });

  it('validates channel settings responses against the requested channels', async () => {
    const channelID = `channel05_${'a'.repeat(64)}`;
    let row: Record<string, unknown> = {channel_id: channelID, icon: null, icon_still: null, calling_enabled: false, nsfw_message: 'Custom warning'};
    TestBed.configureTestingModule({providers: [...provideSdkMessageBoardClient(),
      {provide: SDK_REQUEST, useValue: async () => ({kind: 'settings', rows: [row]})}]});
    const client = TestBed.inject(SdkMessageBoardClient);
    expect(await client.channelSettings([channelID])).toEqual([row]);
    row = {...row, mention_color: '#e879f9'};
    expect(await client.channelSettings([channelID])).toEqual([row]);
    row = {...row, mention_color: 'url(https://example.com)'};
    await expect(client.channelSettings([channelID])).rejects.toBeInstanceOf(V05ClientError);
    row = {...row, mention_color: null};
    expect(await client.channelSettings([channelID])).toEqual([row]);
    row = {...row, icon: 'file:///private/photo.png'};
    await expect(client.channelSettings([channelID])).rejects.toBeInstanceOf(V05ClientError);
    row = {channel_id: 'another-channel', icon: null, calling_enabled: true};
    await expect(client.channelSettings([channelID])).rejects.toBeInstanceOf(V05ClientError);
  });

  it('validates batched unread state and binds icon grants to the requested attachment', async () => {
    const channel_id = `channel05_${'a'.repeat(64)}`;
    const icon = `attachment05_${'b'.repeat(64)}`;
    let row: Record<string, unknown> = {channel_id, icon, icon_still: null, calling_enabled: true,
      anonymous_enabled: true, nsfw_message: '', unread_count: '17', icon_presentation: {attachment_id: icon, display_name: 'icon.png',
        media_type: 'image/png', byte_length: '123', expires_at_ms: String(Date.now() + 10000),
        presentation_handle: `media_view05_${'c'.repeat(64)}`}};
    const invoke = vi.fn(async () => ({kind: 'settings', rows: [row]}));
    TestBed.configureTestingModule({providers: [...provideSdkMessageBoardClient(), {provide: SDK_REQUEST, useValue: invoke}]});
    const client = TestBed.inject(SdkMessageBoardClient);
    expect(await client.channelSidebar([channel_id])).toEqual([row]);
    expect(invoke).toHaveBeenCalledWith('channel.sidebar', {channel_ids: [channel_id]});
    row = {...row, unread_count: '-1'};
    await expect(client.channelSidebar([channel_id])).rejects.toBeInstanceOf(V05ClientError);
    row = {...row, unread_count: '0', icon_presentation: {...row['icon_presentation'] as object, attachment_id: `attachment05_${'d'.repeat(64)}`}};
    await expect(client.channelSidebar([channel_id])).rejects.toBeInstanceOf(V05ClientError);
  });
});
