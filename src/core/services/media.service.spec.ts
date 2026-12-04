import {TestBed} from '@angular/core/testing';
import {EMPTY, Subject} from 'rxjs';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ApiService} from './api.service';
import {MediaService} from './media.service';
import {ProtocolMediaTransferService} from './protocol-media-transfer.service';
import {RealtimeService, type RealtimeEvent} from './realtime.service';
import {toUUIDv4} from '../utils/uuid.utils';

describe('Account media metadata isolation', () => {
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); });

  it.each([false, true])('loads a replicated avatar after an initial 404 (read pending: %s)', async pending => {
    vi.useFakeTimers();
    const mediaID = '00000000-0000-4000-8000-000000000001';
    const updates = new Subject<RealtimeEvent>();
    const asset = {mediaID, mimeType: 'image/png', fileSizeBytes: 70,
      url: 'pulchra-media:abcdefghijklmnop', uploadStatus: 'ready'};
    let finish!: (value: unknown) => void;
    const post = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue({items: [asset], errors: []});
    TestBed.configureTestingModule({providers: [
      {provide: ApiService, useValue: {post, sessionChanged: EMPTY, sessionToken: () => 'observer'}},
      {provide: ProtocolMediaTransferService, useValue: {}},
      {provide: RealtimeService, useValue: {onEvent: () => updates, connectionOpened: EMPTY}},
    ]});
    const service = TestBed.inject(MediaService);
    const initial = service.APILoadMediaAssetByID(mediaID).catch(error => error);
    await vi.advanceTimersByTimeAsync(10);
    const ready = () => updates.next({type: 'media.updated', occurredAt: 1, payload: asset});
    if (pending) ready();
    finish({items: [], errors: [{mediaID, status: 404, message: 'Not replicated yet'}]});
    expect((await initial).status).toBe(404);
    if (!pending) ready();
    await vi.advanceTimersByTimeAsync(10);
    expect(service.getMediaAssetByID(toUUIDv4(mediaID))?.url).toBe('/api/social-media/abcdefghijklmnop');
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('starts the new session queue and retains its pending lookup when the old batch finishes', async () => {
    vi.useFakeTimers();
    const mediaID = '00000000-0000-4000-8000-000000000001';
    let session = 'alice:1';
    const sessionChanged = new Subject<void>();
    const completions: Array<(value: unknown) => void> = [];
    const post = vi.fn(() => new Promise<unknown>(resolve => completions.push(resolve)));
    TestBed.configureTestingModule({providers: [
      {provide: ApiService, useValue: {post, sessionChanged, sessionToken: () => session}},
      {provide: ProtocolMediaTransferService, useValue: {}},
      {provide: RealtimeService, useValue: null},
    ]});
    const service = TestBed.inject(MediaService);
    const oldLoad = service.APILoadMediaAssetByID(mediaID).catch(error => error);
    await vi.advanceTimersByTimeAsync(10);
    session = 'bob:2';
    sessionChanged.next();
    const newLoad = service.APILoadMediaAssetByID(mediaID).catch(error => error);
    await vi.advanceTimersByTimeAsync(10);
    expect(post).toHaveBeenCalledTimes(2);
    const missing = {items: [], errors: [{mediaID, status: 404, message: 'Missing media'}]};
    completions[0](missing);
    await oldLoad;
    const joined = service.APILoadMediaAssetByID(mediaID).catch(error => error);
    await vi.advanceTimersByTimeAsync(10);
    expect(post).toHaveBeenCalledTimes(2);
    completions[1](missing);
    expect((await newLoad).status).toBe(404);
    expect((await joined).status).toBe(404);
  });
});
