import {decodePiece, draftVideoPoster, needsVideoConversion, releaseMediaUrl, videoUrl} from '@core/services/video-url';
import {ACCEPTED_IMAGE_MIME_TYPES, needsImagePreparation, prepareImageInput} from '@core/utils/image-input';
import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/browser';
import {CentralHostError} from '@pulchra/standard-library/central';
import {encodePostVideo, VideoTooLarge} from './posts/post-video';
import {reportError} from './report-error';
import {ProtocolMediaTransferService, protocolMediaUrl} from './protocol-media-transfer.service';
import {
  Injectable,
  OnDestroy,
  Optional,
  Signal,
  computed,
  inject,
  signal
} from '@angular/core';
import { Subscription } from 'rxjs';

import { ApiError, ApiService, centralProfileAppearance } from './api.service';
import { RealtimeEvent, RealtimeService } from './realtime.service';
import { EpochSecond } from '../types/datetime.types';
import { UserID, UUIDv4, UUIDv7 } from '../types/id.types';
import { toEpochSecond } from '../utils/datetime.utils';
import { toUUID, toUUIDv4, toUUIDv7 } from '../utils/uuid.utils';
export {ACCEPTED_IMAGE_MIME_TYPES} from '../utils/image-input';

export const ACCEPTED_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime'
] as const;

export const ACCEPTED_MEDIA_MIME_TYPES = [
  ...ACCEPTED_IMAGE_MIME_TYPES,
  ...ACCEPTED_VIDEO_MIME_TYPES
] as const;

export const VOICE_MESSAGE_MIME_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4'] as const;
const DISPLAYABLE_MEDIA_MIME_TYPES = [...ACCEPTED_MEDIA_MIME_TYPES, ...VOICE_MESSAGE_MIME_TYPES] as const;

export const MAX_MEDIA_FILE_SIZE_BYTES = 100 * 1024 * 1024;
// The native fallback buffers its entire input. WebCodecs reads the source in slices.
const MAX_NATIVE_VIDEO_BYTES = 500 * 1024 * 1024;

export const MEDIA_UPLOAD_EVENT_TIMEOUT_MILLISECONDS = 15 * 60 * 1000;
const MEDIA_NOT_FOUND_CACHE_MILLISECONDS = 30 * 1000;
const MEDIA_ASSET_BATCH_WINDOW_MILLISECONDS = 10;
const MAX_MEDIA_ASSET_BATCH_SIZE = 25;
const MAX_CONCURRENT_MEDIA_ASSET_BATCH_LOADS = 1;

export type AcceptedImageMimeType =
  typeof ACCEPTED_IMAGE_MIME_TYPES[number];

export type AcceptedMediaMimeType =
  typeof DISPLAYABLE_MEDIA_MIME_TYPES[number];

export type ImageResizePreset = 'compact';

export type MediaUploadStatus =
  | 'pending'
  | 'processing'
  | 'ready'
  | 'failed';

export type MediaThumbnailStatus =
  | 'pending'
  | 'processing'
  | 'ready'
  | 'failed';

export interface MediaAsset {
  mediaID: UUIDv4;
  url: string;
  thumbnailUrl?: string;
  apngUrl?: string;
  mimeType: AcceptedMediaMimeType;
  fileSizeBytes: number;
  spoilered?: boolean;
  imageWidthPixels?: number;
  imageHeightPixels?: number;
  checksumSHA256?: string;
  uploadStatus?: MediaUploadStatus;
  thumbnailStatus?: MediaThumbnailStatus;
}

export interface CreateMediaUploadRequest {
  mimeType: string;
  fileSizeBytes: number;
  checksumSHA256: string;
  spoilered?: boolean;
  imageResizePreset?: ImageResizePreset;
  imageWidthPixels?: number;
  imageHeightPixels?: number;
}

export interface UploadMediaFileOptions {
  spoilered?: boolean;
  imageResizePreset?: ImageResizePreset;
}

export interface MediaUpload {
  mediaID: UUIDv4;
  uploadUrl: string;
  uploadHeaders: Record<string, string>;
  asset: MediaAsset;
}

export interface ListChannelMediaRequest {
  limit?: number;
  cursor?: string;
}

export interface ChannelMediaReference {
  channelID: UUIDv4;
  messageID: UUIDv7;
  mediaID: UUIDv4;
  userID?: UserID;
  isAnonymous?: boolean;
  isOwnMessage?: boolean;
  createdAt: EpochSecond;
}

export interface ChannelMediaItem extends ChannelMediaReference, MediaAsset {}

export interface ListChannelMediaResponse {
  items: ChannelMediaItem[];
  cursor: string | null;
}

interface CachedChannelMedia {
  items: readonly ChannelMediaReference[];
  nextCursor: string | null;
  initialPageLoaded: boolean;
}

interface MediaAssetReadyWaiter {
  promise: Promise<MediaAsset>;
  resolve: (mediaAsset: MediaAsset) => void;
  reject: (error: Error) => void;
  timeoutID: ReturnType<typeof setTimeout>;
}

interface MissingMediaAssetCacheEntry {
  error: ApiError;
  expiresAt: number;
}

interface QueuedMediaAssetLoad {
  mediaID: UUIDv4;
  resolve: (mediaAsset: MediaAsset) => void;
  reject: (error: unknown) => void;
}

interface MediaAssetBatchError {
  mediaID: UUIDv4;
  status: number;
  message: string;
}

interface MediaAssetBatchResponse {
  items: MediaAsset[];
  errors: MediaAssetBatchError[];
}

@Injectable({
  providedIn: 'root'
})
export class MediaService implements OnDestroy {
  // Images and video transcodes share one non-blocking host decoder.
  // Queue only conversion, keeping staging and network transfers concurrent.
  private mediaFinish = Promise.resolve();

  prepareConversationMedia(scopeId: string, file: File) {
    const requestId = newRequestId(), session = this.apiService.sessionToken();
    const controller = new AbortController();
    const metadata = signal<{filename: string; mimeType: string; poster?: string} | null | undefined>(undefined);
    const cleanup = async () => {
      if (session !== this.apiService.sessionToken()) return;
      try { await centralHost().file.cancelStage(requestId); }
      catch (error) { reportError(error, 'dm-media.cancel'); }
    };
    // Keep the sealed file local until Send chooses ordinary or protected transfer.
    const ready = this.uploadCentralFile(scopeId, file, requestId, undefined, false, controller.signal)
      .then(async id => {
        const info = await centralHost().file.description(id, {signal: controller.signal});
        if (controller.signal.aborted || session !== this.apiService.sessionToken()) return;
        metadata.set(info);
        if (info.mimeType.startsWith('video/')) {
          void draftVideoPoster(centralHost(), id, controller.signal).then(poster => {
            if (poster && !controller.signal.aborted && session === this.apiService.sessionToken()) metadata.set({...info, poster});
          });
        }
      }).catch(error => {
        if (controller.signal.aborted) return;
        reportError(error, 'dm-media.prepare');
        metadata.set(null);
        return cleanup();
      });
    return {scopeId, requestId, metadata: metadata.asReadonly(), cancel: () => {
      if (controller.signal.aborted || metadata() === null) return;
      controller.abort();
      void ready.then(cleanup);
    }};
  }

  /** Stage and seal on the host; retrying the same request resumes that upload. */
  async uploadCentralFile(scopeId: string, file: File, requestId: string, onProgress?: (percent: number, phase?: 'waiting' | 'processing') => void, remote = true, signal?: AbortSignal, gallery = false): Promise<string> {
    const session = this.apiService.sessionToken(), host = centralHost();
    const current = () => { signal?.throwIfAborted(); if (session !== this.apiService.sessionToken()) throw Error('The upload account session changed.'); };
    current();
    if (file.type.startsWith('video/') && file.size > MAX_NATIVE_VIDEO_BYTES) {
      file = await this.prepareVideoUpload(file, undefined, signal);
      current();
    }
    this.toMediaFileSizeBytes(file.size, file.type);
    if (!file.size) throw Error('The selected file is empty.');
    if (needsImagePreparation(file)) { file = await this.prepareUploadFile(file); current(); }
    // Draft staging is idempotent by request ID and piece index. The Host can
    // briefly return 503 while another large photo holds the local write lock.
    const stageRequest = async <T>(run: () => Promise<T>): Promise<T> => {
      for (let attempt = 0; ; attempt++) {
        current();
        try { return await run(); }
        catch (error) {
          if (remote || !(error instanceof CentralHostError) || error.status !== 503 || attempt >= 2) throw error;
          await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
        }
      }
    };
    const stage = await stageRequest(() => host.file.stage({requestId, scopeId, filename: file.name, mimeType: file.type || 'application/octet-stream', plaintextBytes: file.size}, {signal}));
    current();
    if (stage.cancelled) throw Error('Upload was cancelled.');
    if (!remote && onProgress) onProgress(stage.finished ? 100 : Math.floor(100 * stage.receivedPieces / stage.totalPieces));
    if (!stage.finished) for (let index = stage.receivedPieces; index < stage.totalPieces; index++) {
      const bytes = new Uint8Array(await file.slice(index * 1048576, (index + 1) * 1048576).arrayBuffer());
      current();
      const native = bytes as Uint8Array & {toBase64?(): string};
      let contentBase64: string;
      if (native.toBase64) {
        contentBase64 = native.toBase64();
      } else {
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
        contentBase64 = btoa(binary);
      }
      await stageRequest(() => host.file.stagePiece(requestId, {index, contentBase64}, {signal}));
      current();
      if (!remote && index + 1 < stage.totalPieces) onProgress?.(Math.floor(100 * (index + 1) / stage.totalPieces));
    }
    const needsDecoder = !stage.finished && (file.type.startsWith('image/') || needsVideoConversion(file.type)
      || (file.type.startsWith('video/') && file.size > MAX_MEDIA_FILE_SIZE_BYTES));
    if (!remote && needsDecoder) onProgress?.(99, 'waiting');
    const finish = () => {
      current();
      if (!remote && needsDecoder) onProgress?.(99, 'processing');
      return stageRequest(() => host.file.finishStage(requestId, {signal}));
    };
    const pending = needsDecoder ? this.mediaFinish.then(finish) : finish();
    if (needsDecoder) this.mediaFinish = pending.then(() => {}, () => {});
    const asset = await pending; current();
    if (remote) {
      if (stage.finished) {
        const saved = await host.file.status(asset.fileId, {signal});
        current();
        if (saved.availableRemotely) {
          onProgress?.(100);
          return asset.fileId;
        }
      }
      for (let step = 0; step < 420; step++) {
        const status = await (gallery ? host.file.galleryUpload : host.file.upload)(asset.fileId, {signal}); current();
        if (status.status === 'quota') throw Error('This upload exceeds your account’s server storage limit.');
        if (status.availableRemotely) { onProgress?.(100); return asset.fileId; }
        const totalChunks = Math.ceil(asset.ciphertextBytes / 65536);
        onProgress?.(Math.min(99, Math.floor(100 * status.uploadedChunks / totalChunks)));
      }
      throw Error('Attachment upload remains incomplete. Retry to resume.');
    }
    onProgress?.(100); return asset.fileId;
  }
  private profileMediaScope?:{session:string;promise:Promise<string>};
  private readonly profileUploads=new WeakMap<File,{session:string;requestId:string}>();
  async uploadProfileImage(file:File):Promise<MediaAsset>{
    const session=this.apiService.sessionToken(),host=centralHost();
    if(!file.type.startsWith('image/'))throw Error('Choose an image.');
    if(this.profileMediaScope?.session!==session){
      const promise=(async()=>{const own=await host.server.session(),known=await host.profileChat.get(own.identityId);
        const scopeId=known?.scopeId??(await host.profileChat.create({requestId:newRequestId(),postingPolicy:2})).scopeId;
        if(session!==this.apiService.sessionToken())throw Error('The profile account session changed.');
        await host.message.sync(scopeId);
        if(session!==this.apiService.sessionToken())throw Error('The profile account session changed.');return scopeId;})();
      const pending={session,promise};this.profileMediaScope=pending;
      void promise.catch(()=>{if(this.profileMediaScope===pending)this.profileMediaScope=undefined;});
    }
    const scopeId=await this.profileMediaScope!.promise;
    let upload=this.profileUploads.get(file);if(upload?.session!==session){upload={session,requestId:newRequestId()};this.profileUploads.set(file,upload);}
    const prepared=await this.prepareUploadFile(file);
    if(session!==this.apiService.sessionToken())throw Error('The profile account session changed.');
    const id=await this.uploadCentralFile(scopeId,prepared,upload.requestId);
    return this.APILoadMediaAssetByID(id,{force:true});
  }
  readonly apiService = inject(ApiService);
  private readonly transfer = inject(ProtocolMediaTransferService);
  private preparedImages = new WeakMap<File, Promise<File>>();

  async prepareVideoUpload(file: File, progress?: (percent: number) => void, signal?: AbortSignal): Promise<File> {
    try {
      return await encodePostVideo(file, MAX_MEDIA_FILE_SIZE_BYTES, undefined, progress, signal);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof VideoTooLarge) throw error;
      if (file.size <= MAX_NATIVE_VIDEO_BYTES) return file;
      throw new Error('Could not compress this video on this device. Try exporting it as an H.264 MP4.', {cause: error});
    }
  }

  prepareUploadFile(file: File): Promise<File> {
    if (file.type.startsWith('video/') && file.size > MAX_NATIVE_VIDEO_BYTES) return this.prepareVideoUpload(file);
    if (!needsImagePreparation(file)) return Promise.resolve(file);
    const existing = this.preparedImages.get(file);
    if (existing) return existing;
    const generation = this.mediaAssetBatchGeneration;
    const result = prepareImageInput(file, 2560).then(prepared => {
      if (generation !== this.mediaAssetBatchGeneration) throw new Error('The upload account session changed.');
      return prepared;
    }).catch(error => {reportError(error,'media.service.ts:183');
      if (this.preparedImages.get(file) === result) this.preparedImages.delete(file);
      throw error;
    });
    this.preparedImages.set(file, result);
    return result;
  }

  uploadReservedFile(mediaID: string, file: Blob, onProgress?: (percent: number) => void): Promise<void> {
    return this.transfer.upload(mediaID, file, onProgress);
  }
  private readonly mediaAssetsSignal = signal<MediaAsset[]>([]);
  private readonly centralMediaUrls = new Map<string,string>();
  private readonly centralMediaReads = new Set<AbortController>();
  private readonly channelMediaSignal = signal<
    Readonly<Record<string, CachedChannelMedia>>
  >({});

  private readonly mediaAssetLoadPromises =
    new Map<UUIDv4, Promise<MediaAsset>>();
  private readonly queuedMediaAssetLoads: QueuedMediaAssetLoad[] = [];
  private activeMediaAssetBatchLoadCount = 0;
  private mediaAssetBatchGeneration = 0;
  private mediaAssetBatchDispatchTimer?: ReturnType<typeof setTimeout>;
  private readonly missingMediaAssetCache =
    new Map<UUIDv4, MissingMediaAssetCacheEntry>();
  private readonly mediaAssetReadyWaiters =
    new Map<UUIDv4, MediaAssetReadyWaiter>();
  private readonly channelMediaLoadPromises =
    new Map<string, Promise<ListChannelMediaResponse>>();
  private readonly realtimeSubscription = new Subscription();

  readonly mediaAssets = this.mediaAssetsSignal.asReadonly();

  readonly mediaAssetCount = computed(
    () => this.mediaAssetsSignal().length
  );

  constructor(@Optional() realtimeService?: RealtimeService) {
    this.realtimeSubscription.add(this.apiService.sessionChanged.subscribe(() => this.clearMediaAssets()));
    if (!realtimeService) {
      return;
    }

    this.realtimeSubscription.add(
      realtimeService.onEvent('media.updated').subscribe(event => {
        this.applyRealtimeMediaUpdate(event);
      })
    );
    this.realtimeSubscription.add(
      realtimeService.connectionOpened.subscribe(() => {
        this.refreshPendingMediaAssets();
      })
    );
  }

  ngOnDestroy(): void {
    this.clearMediaAssets();
    this.realtimeSubscription.unsubscribe();
    this.cancelQueuedMediaAssetLoads();
    this.rejectMediaAssetReadyWaiters('Media service was destroyed.');
  }


  /* ==========================================================================
   * MEDIA ASSET CREATION
   * ======================================================================== */

  createMediaAsset(params: {
    mediaID: string;
    url: string;
    thumbnailUrl?: string;
    apngUrl?: string;
    mimeType: string;
    fileSizeBytes: number;
    imageWidthPixels?: number;
    imageHeightPixels?: number;
    checksumSHA256?: string;
    uploadStatus?: string;
    thumbnailStatus?: string;
    spoilered?: boolean;
  }): MediaAsset {
    const uploadStatus = params.uploadStatus !== undefined
      ? this.toMediaUploadStatus(params.uploadStatus)
      : undefined;
    const mimeType = this.toSupportedMediaMimeType(params.mimeType);
    const imageDimensions = this.toOptionalImageDimensions(
      params,
      mimeType
    );

    return {
      mediaID: toUUIDv4(params.mediaID),
      url: this.toMediaUrl(params.url, uploadStatus, params.mediaID.startsWith('blob_')),

      ...(params.thumbnailUrl !== undefined
        ? {
            thumbnailUrl: this.toOptionalMediaUrl(
              params.thumbnailUrl,
              'Media thumbnail URL'
            )
          }
        : {}),
      ...(params.apngUrl !== undefined
        ? {
            apngUrl: this.toOptionalMediaUrl(
              params.apngUrl,
              'Media APNG URL'
            )
          }
        : {}),
      mimeType,
      fileSizeBytes: this.toMediaFileSizeBytes(params.fileSizeBytes, mimeType),
      ...(params.spoilered !== undefined
        ? { spoilered: this.toSpoilered(params.spoilered) }
        : {}),

      ...(imageDimensions !== undefined
        ? imageDimensions
        : {}),

      ...(params.checksumSHA256 !== undefined
        ? {
            checksumSHA256: this.toChecksumSHA256(
              params.checksumSHA256
            )
          }
        : {}),

      ...(uploadStatus !== undefined
        ? { uploadStatus }
        : {}),

      ...(params.thumbnailStatus !== undefined
        ? {
            thumbnailStatus: this.toMediaThumbnailStatus(
              params.thumbnailStatus
            )
          }
        : {})
    };
  }


  /* ==========================================================================
   * LOCAL MEDIA ASSET STATE
   * ======================================================================== */

  addMediaAsset(mediaAsset: MediaAsset): void {
    this.validateMediaAsset(mediaAsset);

    if (
      this.mediaAssetsSignal().some(
        existingMediaAsset =>
          existingMediaAsset.mediaID === mediaAsset.mediaID
      )
    ) {
      throw new Error(
        `Media asset already exists: ${mediaAsset.mediaID}`
      );
    }

    this.mediaAssetsSignal.update(mediaAssets => [
      ...mediaAssets,
      mediaAsset
    ]);
    this.missingMediaAssetCache.delete(mediaAsset.mediaID);
  }

  upsertMediaAsset(mediaAsset: MediaAsset): void {
    this.validateMediaAsset(mediaAsset);
    this.missingMediaAssetCache.delete(mediaAsset.mediaID);

    this.mediaAssetsSignal.update(mediaAssets => {
      const existingIndex = mediaAssets.findIndex(
        existingMediaAsset =>
          existingMediaAsset.mediaID === mediaAsset.mediaID
      );

      if (existingIndex === -1) {
        return [...mediaAssets, mediaAsset];
      }

      return mediaAssets.map(existingMediaAsset =>
        existingMediaAsset.mediaID === mediaAsset.mediaID
          ? mediaAsset
          : existingMediaAsset
      );
    });
  }

  private readonly mediaDeadlines = new Map<UUIDv4, ReturnType<typeof setTimeout>>();

  expireMediaAsset(mediaID: UUIDv4, deadline: number): void {
    if (this.mediaDeadlines.has(mediaID)) return;
    this.mediaDeadlines.set(mediaID, setTimeout(() => {
      this.mediaDeadlines.delete(mediaID);
      this.removeMediaAsset(mediaID);
    }, Math.max(0, deadline - Date.now())));
  }

  removeMediaAsset(mediaID: UUIDv4): void {
    const url=this.centralMediaUrls.get(mediaID);
    if(url)releaseMediaUrl(url);
    this.centralMediaUrls.delete(mediaID);
    if (!this.getMediaAssetByID(mediaID)) return;
    this.mediaAssetsSignal.update(mediaAssets =>
      mediaAssets.filter(
        mediaAsset => mediaAsset.mediaID !== mediaID
      )
    );
  }

  clearMediaAssets(): void {
    for (const timer of this.mediaDeadlines.values()) clearTimeout(timer);
    this.mediaDeadlines.clear();
    for(const read of this.centralMediaReads)read.abort();
    this.centralMediaReads.clear();
    for(const url of this.centralMediaUrls.values())releaseMediaUrl(url);
    this.centralMediaUrls.clear();
    this.preparedImages = new WeakMap();
    this.mediaAssetBatchGeneration += 1;
    this.activeMediaAssetBatchLoadCount = 0;
    this.mediaAssetsSignal.set([]);
    this.channelMediaSignal.set({});
    this.mediaAssetLoadPromises.clear();
    this.cancelQueuedMediaAssetLoads();
    this.missingMediaAssetCache.clear();
    this.rejectMediaAssetReadyWaiters('Media assets were cleared.');
    this.channelMediaLoadPromises.clear();
  }


  /* ==========================================================================
   * LOCAL MEDIA ASSET LOOKUPS
   * ======================================================================== */

  getMediaAssetByID(
    mediaID: UUIDv4
  ): MediaAsset | undefined {
    return this.mediaAssetsSignal().find(
      mediaAsset => mediaAsset.mediaID === mediaID
    );
  }

  mediaAssetByID(
    mediaID: UUIDv4
  ): Signal<MediaAsset | undefined> {
    const normalizedMediaID = toUUIDv4(mediaID);

    return computed(() =>
      this.getMediaAssetByID(normalizedMediaID)
    );
  }

  mediaAssetUrlByID(
    mediaID: UUIDv4
  ): Signal<string | undefined> {
    const mediaAsset = this.mediaAssetByID(mediaID);

    return computed(() => mediaAsset()?.url);
  }

  getChannelMediaItems(
    channelID: string
  ): ChannelMediaItem[] {
    const normalizedChannelID = toUUIDv4(channelID);
    const cachedChannelMedia =
      this.channelMediaSignal()[normalizedChannelID];

    if (!cachedChannelMedia) {
      return [];
    }

    return cachedChannelMedia.items.flatMap(channelMedia => {
      const mediaAsset = this.getMediaAssetByID(channelMedia.mediaID);

      return mediaAsset
        ? [{
            ...channelMedia,
            ...this.cloneMediaAsset(mediaAsset)
          }]
        : [];
    });
  }

  hasLoadedChannelMedia(channelID: string): boolean {
    const normalizedChannelID = toUUIDv4(channelID);

    return this.channelMediaSignal()[normalizedChannelID]?.initialPageLoaded ?? false;
  }

  hasMoreChannelMedia(channelID: string): boolean {
    const normalizedChannelID = toUUIDv4(channelID);
    const cachedChannelMedia =
      this.channelMediaSignal()[normalizedChannelID];

    return cachedChannelMedia?.nextCursor !== undefined
      && cachedChannelMedia.nextCursor !== null;
  }

  getNextChannelMediaCursor(channelID: string): string | undefined {
    const normalizedChannelID = toUUIDv4(channelID);

    return this.channelMediaSignal()[normalizedChannelID]?.nextCursor ?? undefined;
  }


  /* ==========================================================================
   * API ACTIONS
   * ======================================================================== */

  async APICreateMediaUpload(
    request: CreateMediaUploadRequest
  ): Promise<MediaUpload> {
    const mimeType = this.toSupportedMediaMimeType(
      request.mimeType
    );
    const imageDimensions = this.toOptionalImageDimensions(
      request,
      mimeType
    );
    const imageResizePreset = this.toOptionalImageResizePreset(
      request.imageResizePreset,
      mimeType
    );
    const payload = {
      mimeType,
      fileSizeBytes: this.toMediaFileSizeBytes(
        request.fileSizeBytes, mimeType
      ),
      checksumSHA256: this.toChecksumSHA256(
        request.checksumSHA256
      ),
      spoilered: this.toSpoilered(request.spoilered ?? false),

      ...(imageResizePreset !== undefined
        ? { imageResizePreset }
        : {}),

      ...(imageDimensions !== undefined
        ? imageDimensions
        : {})
    };

    const response = await this.apiService.post<unknown>(
      '/media',
      payload
    );

    const upload = this.toMediaUpload(response);

    this.upsertMediaAsset(upload.asset);

    return {
      ...upload,
      asset: this.cloneMediaAsset(upload.asset)
    };
  }

  async APIUploadMediaFile(
    file: File,
    options: UploadMediaFileOptions = {}
  ): Promise<MediaAsset> {
    const session = this.apiService.sessionToken();
    file = await this.prepareUploadFile(file);
    const imageDimensions =
      await this.loadImageDimensions(file);
    const checksumSHA256 = await this.calculateSHA256Base64(file);
    if (session !== this.apiService.sessionToken()) throw new Error('The upload account session changed.');

    const upload = await this.APICreateMediaUpload({
      mimeType: file.type,
      fileSizeBytes: file.size,
      checksumSHA256,
      spoilered: options.spoilered ?? false,
      imageResizePreset: options.imageResizePreset,

      ...(imageDimensions !== undefined
        ? imageDimensions
        : {})
    });

    if (session !== this.apiService.sessionToken()) throw new Error('The upload account session changed.');
    await this.uploadReservedFile(upload.mediaID, file);
    if (session !== this.apiService.sessionToken()) throw new Error('The upload account session changed.');
    return this.APILoadMediaAssetByID(upload.mediaID, {force: true});
  }

  async APILoadMediaAssetByID(
    mediaID: string,
    options: { force?: boolean; avatarOwner?:UserID } = {}
  ): Promise<MediaAsset> {
    const session = this.apiService.sessionToken();
    const normalizedMediaID = toUUIDv4(mediaID);

    if (!options.force && !normalizedMediaID.startsWith('blob_')) {
      const existingMediaAsset =
        this.getMediaAssetByID(normalizedMediaID);

      if (existingMediaAsset) {
        return this.cloneMediaAsset(existingMediaAsset);
      }

      const missingMediaAsset =
        this.getCachedMissingMediaAsset(normalizedMediaID);

      if (missingMediaAsset) {
        throw missingMediaAsset;
      }
    }

    const existingPromise =
      this.mediaAssetLoadPromises.get(normalizedMediaID);

    // A forced refresh bypasses the cached value, but it should still join an
    // active request. Multiple renderers can discover an expired signed URL at
    // the same time, and issuing one refresh per renderer creates a request
    // stampede and allows older responses to overwrite newer signed URLs.
    if (existingPromise) {
      return existingPromise.then(mediaAsset =>
        this.cloneMediaAsset(mediaAsset)
      );
    }

    const loadPromise = (normalizedMediaID.startsWith('blob_')
      ? this.loadCentralMedia(normalizedMediaID,session,options.avatarOwner)
      : this.enqueueMediaAssetLoad(normalizedMediaID))
      .catch(error => {
        if (!(error instanceof Error && error.name === 'AbortError')) reportError(error,'media.service.ts:588');
        if (session === this.apiService.sessionToken() && normalizedMediaID.startsWith('blob_')
          && error instanceof CentralHostError && (error.status === 401 || error.status === 403)) this.removeMediaAsset(normalizedMediaID);
        if (session === this.apiService.sessionToken() && error instanceof ApiError && error.status === 404) {
          this.missingMediaAssetCache.set(normalizedMediaID, {
            error,
            expiresAt: Date.now() + MEDIA_NOT_FOUND_CACHE_MILLISECONDS
          });
        }

        throw error;
      })
      .finally(() => {
        if (this.mediaAssetLoadPromises.get(normalizedMediaID) === loadPromise) this.mediaAssetLoadPromises.delete(normalizedMediaID);
      });

    this.mediaAssetLoadPromises.set(
      normalizedMediaID,
      loadPromise
    );

    return loadPromise.then(mediaAsset =>
      this.cloneMediaAsset(mediaAsset)
    );
  }

  /** Host authorizes and decrypts; the renderer only owns a revocable display URL. */
  private async loadCentralMedia(mediaID:UUIDv4,session:string,avatarOwner?:UserID):Promise<MediaAsset> {
    const host=centralHost(),controller=new AbortController(),options={signal:controller.signal};
    this.centralMediaReads.add(controller);
    const deadline = this.mediaDeadlines.get(mediaID);
    const current=()=>{
      if (deadline !== undefined && deadline !== this.mediaDeadlines.get(mediaID)) throw Error('Attachment expired');
      controller.signal.throwIfAborted();if(session!==this.apiService.sessionToken())throw Error('The media account session changed.');};
    let bytes:Uint8Array<ArrayBuffer>|undefined;
    try {
      const first=await host.file.contentPiece(mediaID,0,options).catch(async error=>{
        current();
        if(!(error instanceof CentralHostError)||error.code!=='rejected'||error.status!==403)throw error;
        if(avatarOwner?.startsWith('pid_')){
          // Refresh the owner's signed selection before downloading their avatar.
          const profile=await host.identity.get(avatarOwner,options);current();
          const picture=centralProfileAppearance(profile.appearance)['profilePicture'];
          if(!profile.keyBindingVerified || profile.identityId!==avatarOwner || !picture || typeof picture!=='object' || !('imageMediaID' in picture) || picture.imageMediaID!==mediaID)throw error;
        }
        // The host transfers up to 8 MiB per call, for files up to 100 MiB.
        for(let batch=0;batch<13;batch++){
          const downloaded=await host.file.download(mediaID,options);current();
          if(downloaded.fileId!==mediaID)throw error;
          if(downloaded.availableLocally)return host.file.contentPiece(mediaID,0,options);
          if(downloaded.status!=='downloading')throw error;
        }
        throw error;
      });
      current();
      const size=first.plaintextBytes,count=first.totalPieces,mimeType=this.toSupportedMediaMimeType(first.mimeType);
      if(first.fileId!==mediaID||!Number.isSafeInteger(size)||size<1||size>100*1024*1024||count!==Math.ceil(size/(1024*1024)))throw Error('Invalid central media size.');
      let url: string;
      if (mimeType.startsWith('video/')) {
        url = await videoUrl(first, (index, signal) => host.file.contentPiece(mediaID,index,signal ? {signal} : options),
          () => !controller.signal.aborted && session === this.apiService.sessionToken());
      } else {
        bytes=new Uint8Array(size);
        for(let index=0;index<count;index++){
          const piece=index===0?first:await host.file.contentPiece(mediaID,index,options);current();
          const part=decodePiece(piece,first,index);
          bytes.set(part,index*1024*1024);
          part.fill(0);
        }
        url=URL.createObjectURL(new Blob([bytes],{type:mimeType}));
      }
      try{
        current();
        const asset=this.createMediaAsset({mediaID,url,mimeType,fileSizeBytes:size,uploadStatus:'ready'});
        const previous=this.centralMediaUrls.get(mediaID);
        this.centralMediaUrls.set(mediaID,url);this.upsertMediaAsset(asset);
        if(previous)releaseMediaUrl(previous);
        return asset;
      }catch(error){releaseMediaUrl(url);throw error;}
    }finally{bytes?.fill(0);this.centralMediaReads.delete(controller);}
  }

  private enqueueMediaAssetLoad(
    mediaID: UUIDv4
  ): Promise<MediaAsset> {
    const promise = new Promise<MediaAsset>((resolve, reject) => {
      this.queuedMediaAssetLoads.push({ mediaID, resolve, reject });
    });

    this.scheduleMediaAssetBatchDispatch();

    return promise;
  }

  private scheduleMediaAssetBatchDispatch(): void {
    if (
      this.mediaAssetBatchDispatchTimer
      || this.activeMediaAssetBatchLoadCount
        >= MAX_CONCURRENT_MEDIA_ASSET_BATCH_LOADS
      || this.queuedMediaAssetLoads.length === 0
    ) {
      return;
    }

    this.mediaAssetBatchDispatchTimer = setTimeout(() => {
      this.mediaAssetBatchDispatchTimer = undefined;
      this.drainMediaAssetLoadQueue();
    }, MEDIA_ASSET_BATCH_WINDOW_MILLISECONDS);
  }

  private drainMediaAssetLoadQueue(): void {
    while (
      this.activeMediaAssetBatchLoadCount
        < MAX_CONCURRENT_MEDIA_ASSET_BATCH_LOADS
      && this.queuedMediaAssetLoads.length > 0
    ) {
      const queuedLoads = this.queuedMediaAssetLoads.splice(
        0,
        MAX_MEDIA_ASSET_BATCH_SIZE
      );
      this.activeMediaAssetBatchLoadCount += 1;
      const generation = this.mediaAssetBatchGeneration;

      void this.loadMediaAssetBatch(queuedLoads)
        .finally(() => {
          if (generation !== this.mediaAssetBatchGeneration) return;
          this.activeMediaAssetBatchLoadCount -= 1;
          this.scheduleMediaAssetBatchDispatch();
        });
    }
  }

  private async loadMediaAssetBatch(
    queuedLoads: readonly QueuedMediaAssetLoad[]
  ): Promise<void> {
    const session = this.apiService.sessionToken();
    try {
      const response = await this.apiService.post<unknown>(
        '/media/batch',
        { mediaIDs: queuedLoads.map(load => load.mediaID) }
      );
      if (session !== this.apiService.sessionToken()) throw new Error('The media account session changed.');
      const batchResponse = this.toMediaAssetBatchResponse(response);
      const requestedMediaIDs = new Set(
        queuedLoads.map(load => load.mediaID)
      );

      if (
        batchResponse.items.some(
          item => !requestedMediaIDs.has(item.mediaID)
        )
        || batchResponse.errors.some(
          error => !requestedMediaIDs.has(error.mediaID)
        )
      ) {
        throw new Error(
          'Media batch API returned an unrequested media asset.'
        );
      }

      const itemsByMediaID = new Map(
        batchResponse.items.map(item => [item.mediaID, item])
      );
      const errorsByMediaID = new Map(
        batchResponse.errors.map(error => [error.mediaID, error])
      );

      batchResponse.items.forEach(item => {
        this.upsertMediaAsset(item);
        this.settleMediaAssetReadyWaiter(item);
      });

      queuedLoads.forEach(queuedLoad => {
        const item = itemsByMediaID.get(queuedLoad.mediaID);
        if (item) {
          queuedLoad.resolve(item);
          return;
        }

        const batchError = errorsByMediaID.get(queuedLoad.mediaID);
        if (!batchError) {
          queuedLoad.reject(new Error(
            'Media batch API omitted a requested media asset.'
          ));
          return;
        }

        queuedLoad.reject(new ApiError(
          batchError.message,
          batchError.status,
          batchError.status === 404 ? 'Not Found' : 'Request Failed',
          '/media/batch',
          batchError
        ));
      });
    } catch (error) {reportError(error,'media.service.ts:726');
      queuedLoads.forEach(queuedLoad => queuedLoad.reject(error));
    }
  }

  private cancelQueuedMediaAssetLoads(): void {
    if (this.mediaAssetBatchDispatchTimer) {
      clearTimeout(this.mediaAssetBatchDispatchTimer);
      this.mediaAssetBatchDispatchTimer = undefined;
    }

    const queuedLoads = this.queuedMediaAssetLoads.splice(0);

    queuedLoads.forEach(queuedLoad => {
      queuedLoad.reject(new Error('Media assets were cleared.'));
    });
  }

  private getCachedMissingMediaAsset(
    mediaID: UUIDv4
  ): ApiError | undefined {
    const cachedEntry = this.missingMediaAssetCache.get(mediaID);

    if (!cachedEntry) {
      return undefined;
    }

    if (cachedEntry.expiresAt <= Date.now()) {
      this.missingMediaAssetCache.delete(mediaID);
      return undefined;
    }

    return cachedEntry.error;
  }

  async APILoadMediaAssetsByID(
    mediaIDs: readonly string[]
  ): Promise<MediaAsset[]> {
    const uniqueMediaIDs = Array.from(
      new Set(
        mediaIDs.map(mediaID => toUUIDv4(mediaID))
      )
    );

    return Promise.all(
      uniqueMediaIDs.map(mediaID =>
        this.APILoadMediaAssetByID(mediaID)
      )
    );
  }

  async APIWaitForMediaAssetReady(
    mediaID: string,
    options: {
      timeoutMilliseconds?: number;
    } = {}
  ): Promise<MediaAsset> {
    const normalizedMediaID = toUUIDv4(mediaID);
    const existingMediaAsset = this.getMediaAssetByID(normalizedMediaID);

    if (existingMediaAsset?.uploadStatus === 'ready' && existingMediaAsset.url) {
      return this.cloneMediaAsset(existingMediaAsset);
    }

    if (existingMediaAsset?.uploadStatus === 'failed') {
      throw new Error('Media processing failed.');
    }

    const existingWaiter = this.mediaAssetReadyWaiters.get(normalizedMediaID);

    if (existingWaiter) {
      return existingWaiter.promise.then(mediaAsset => this.cloneMediaAsset(mediaAsset));
    }

    const timeoutMilliseconds = options.timeoutMilliseconds
      ?? MEDIA_UPLOAD_EVENT_TIMEOUT_MILLISECONDS;

    if (!Number.isFinite(timeoutMilliseconds) || timeoutMilliseconds <= 0) {
      throw new Error('Media event timeout must be a positive number.');
    }

    let resolveWaiter!: (mediaAsset: MediaAsset) => void;
    let rejectWaiter!: (error: Error) => void;
    const promise = new Promise<MediaAsset>((resolve, reject) => {
      resolveWaiter = resolve;
      rejectWaiter = reject;
    });
    const timeoutID = setTimeout(() => {
      if (this.mediaAssetReadyWaiters.get(normalizedMediaID)?.promise !== promise) {
        return;
      }

      this.mediaAssetReadyWaiters.delete(normalizedMediaID);
      rejectWaiter(new Error('Timed out while waiting for the media processing event.'));
    }, timeoutMilliseconds);

    this.mediaAssetReadyWaiters.set(normalizedMediaID, {
      promise,
      resolve: resolveWaiter,
      reject: rejectWaiter,
      timeoutID
    });

    return promise.then(mediaAsset => this.cloneMediaAsset(mediaAsset));
  }

  async APILoadChannelMediaPage(
    channelID: string,
    request: ListChannelMediaRequest = {}
  ): Promise<ListChannelMediaResponse> {
    const normalizedChannelID = toUUIDv4(channelID);
    const cursor = this.toOptionalCursor(request.cursor);
    const loadKey = `${normalizedChannelID}:${cursor ?? ''}:${request.limit ?? ''}`;
    const existingPromise = this.channelMediaLoadPromises.get(loadKey);

    if (existingPromise) {
      return existingPromise.then(response => this.cloneChannelMediaResponse(response));
    }

    const generation = this.mediaAssetBatchGeneration;
    const page = normalizedChannelID.startsWith('scope_')
      ? this.readConversationMedia(normalizedChannelID, cursor, request.limit)
      : this.apiService.get<unknown>(
        `/channels/${normalizedChannelID}/media`,
        {
          query: {
            limit: request.limit,
            cursor
          }
        }
      );
    const loadPromise = page
      .then(response => {
        if (generation !== this.mediaAssetBatchGeneration) throw new Error('The media account session changed.');
        const channelMediaResponse = this.toChannelMediaListResponse(response);

        if (channelMediaResponse.items.some(item => item.channelID !== normalizedChannelID)) {
          throw new Error('Channel media API returned an item for a different channel.');
        }

        channelMediaResponse.items.forEach(item => {
          if (!item.mediaID.startsWith('blob_') || !this.getMediaAssetByID(item.mediaID)?.url) {
            this.upsertMediaAsset(this.createMediaAsset(item));
          }
        });
        this.cacheChannelMediaPage(
          normalizedChannelID,
          channelMediaResponse,
          cursor
        );

        return channelMediaResponse;
      })
      .finally(() => {
        if (this.channelMediaLoadPromises.get(loadKey) === loadPromise) this.channelMediaLoadPromises.delete(loadKey);
      });

    this.channelMediaLoadPromises.set(loadKey, loadPromise);

    return loadPromise.then(response => this.cloneChannelMediaResponse(response));
  }

  private async readConversationMedia(channelID: UUIDv4, cursor?: string, limit = 24): Promise<ListChannelMediaResponse> {
    const boundary = cursor?.match(/^([1-9]\d*)(?::(\d+))?$/);
    if ((cursor && !boundary) || !Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid media page.');
    let before = boundary?.[1] ?? null;
    let offset = Number(boundary?.[2] ?? 0);
    const host = centralHost();
    const controller = new AbortController();
    const options = {signal:controller.signal};
    this.centralMediaReads.add(controller);
    try {
      const {identityId} = await host.server.session(options);
      const items: ChannelMediaItem[] = [];
      do {
        const history = await host.message.history({scopeId:channelID, before}, options);
        if (history.scopeId !== channelID) throw new Error('Invalid conversation history.');
        for (const row of history.messages.slice().reverse()) {
          if (row.viewOnce || row.expiresAtMs) continue;
          const resumeBefore = String(BigInt(row.sequence) + 1n);
          const start = before === resumeBefore ? offset : 0;
          for (let i = start; i < row.attachments.length; i++) {
            if (items.length === limit) return {items, cursor:`${resumeBefore}:${i}`};
            const id = row.attachments[i];
            const file = await host.file.description(id, options);
            if (file.fileId !== id || file.scopeId !== channelID) throw new Error('Invalid conversation attachment.');
            if (!(DISPLAYABLE_MEDIA_MIME_TYPES as readonly string[]).includes(file.mimeType)) continue;
            if (row.acceptedAtMs == null) throw new Error('Attachment history is still synchronizing.');
            items.push({
              ...this.createMediaAsset({mediaID:id, url:'', mimeType:file.mimeType, fileSizeBytes:file.plaintextBytes, uploadStatus:'ready'}),
              channelID, messageID:toUUIDv7(row.operationId), createdAt:toEpochSecond(Math.floor(row.acceptedAtMs / 1000)) as EpochSecond,
              ...(row.anonymous ? {} : {userID:toUUID(row.authorIdentity)}),
              isAnonymous:row.anonymous, isOwnMessage:row.anonymous ? row.anonymousOwned : row.authorIdentity === identityId,
            });
          }
        }
        const next = history.nextBefore ?? null;
        if (next && before && BigInt(next) >= BigInt(before)) throw new Error('Invalid conversation history cursor.');
        before = next;
        offset = 0;
      } while (before && !items.length);
      return {items, cursor:before};
    } finally {
      this.centralMediaReads.delete(controller);
    }
  }

  async APIDeleteMediaAsset(
    mediaID: string
  ): Promise<void> {
    const normalizedMediaID = toUUIDv4(mediaID);

    await this.apiService.delete<void>(
      `/media/${normalizedMediaID}`
    );

    this.removeMediaAsset(normalizedMediaID);
  }

  private applyRealtimeMediaUpdate(event: RealtimeEvent): void {
    if (!event.payload || typeof event.payload !== 'object' || Array.isArray(event.payload)) {
      return;
    }

    const payload = event.payload as Record<string, unknown>;
    const uploadStatus = payload['uploadStatus'];
    let mediaID: UUIDv4;

    try {
      mediaID = toUUIDv4(payload['mediaID'] as string);
    } catch (caughtError) {reportError(caughtError,'media.service.ts:905');
      return;
    }

    const existingMediaAsset = this.getMediaAssetByID(mediaID);

    // Profile metadata can arrive before the replicated image. A previous 404
    // must be retried when the host announces that its bytes are now available.
    const requested = existingMediaAsset || this.missingMediaAssetCache.has(mediaID)
      || this.mediaAssetLoadPromises.has(mediaID);
    if (!requested || (uploadStatus !== 'ready' && uploadStatus !== 'failed')) {
      return;
    }

    if (uploadStatus === 'failed') {
      if (!existingMediaAsset) return;
      const failedMediaAsset: MediaAsset = {
        ...existingMediaAsset,
        url: '',
        uploadStatus: 'failed'
      };

      this.upsertMediaAsset(failedMediaAsset);
      this.settleMediaAssetReadyWaiter(failedMediaAsset);
      return;
    }

    this.refreshMediaAssetAfterEvent(mediaID);
  }

  private refreshPendingMediaAssets(): void {
    this.mediaAssetsSignal()
      .filter(mediaAsset =>
        mediaAsset.uploadStatus === 'pending' || mediaAsset.uploadStatus === 'processing'
      )
      .forEach(mediaAsset => {
        this.refreshMediaAssetAfterEvent(mediaAsset.mediaID);
      });
  }

  private refreshMediaAssetAfterEvent(mediaID: UUIDv4): void {
    const session = this.apiService.sessionToken();
    const pending = this.mediaAssetLoadPromises.get(mediaID);
    // Do not join a read started before the readiness event: it can still
    // return 404 and otherwise swallow the only notification of arrival.
    void (async () => {
      if (pending) await pending.catch(() => undefined);
      if (session !== this.apiService.sessionToken()) return;
      await this.APILoadMediaAssetByID(mediaID, { force: true });
    })().catch(error => {reportError(error,'media.service.ts:941');
      this.rejectMediaAssetReadyWaiter(
        mediaID,
        error instanceof Error ? error : new Error('Failed to refresh processed media.')
      );
    });
  }

  private settleMediaAssetReadyWaiter(mediaAsset: MediaAsset): void {
    if (mediaAsset.uploadStatus === 'ready' && mediaAsset.url) {
      const waiter = this.takeMediaAssetReadyWaiter(mediaAsset.mediaID);
      waiter?.resolve(this.cloneMediaAsset(mediaAsset));
      return;
    }

    if (mediaAsset.uploadStatus === 'failed') {
      this.rejectMediaAssetReadyWaiter(
        mediaAsset.mediaID,
        new Error('Media processing failed.')
      );
    }
  }

  private rejectMediaAssetReadyWaiter(mediaID: UUIDv4, error: Error): void {
    this.takeMediaAssetReadyWaiter(mediaID)?.reject(error);
  }

  private takeMediaAssetReadyWaiter(
    mediaID: UUIDv4
  ): MediaAssetReadyWaiter | undefined {
    const waiter = this.mediaAssetReadyWaiters.get(mediaID);

    if (!waiter) {
      return undefined;
    }

    clearTimeout(waiter.timeoutID);
    this.mediaAssetReadyWaiters.delete(mediaID);
    return waiter;
  }

  private rejectMediaAssetReadyWaiters(message: string): void {
    const waiters = Array.from(this.mediaAssetReadyWaiters.values());

    this.mediaAssetReadyWaiters.clear();
    waiters.forEach(waiter => {
      clearTimeout(waiter.timeoutID);
      waiter.reject(new Error(message));
    });
  }


  /* ==========================================================================
   * MEDIA ASSET VALIDATION
   * ======================================================================== */

  validateMediaAsset(
    mediaAsset: MediaAsset
  ): void {
    toUUIDv4(mediaAsset.mediaID);

    this.toMediaUrl(
      mediaAsset.url,
      mediaAsset.uploadStatus,
      mediaAsset.mediaID.startsWith('blob_')
    );

    this.toSupportedMediaMimeType(
      mediaAsset.mimeType
    );

    this.toMediaFileSizeBytes(
      mediaAsset.fileSizeBytes, mediaAsset.mimeType
    );

    if (mediaAsset.spoilered !== undefined) {
      this.toSpoilered(mediaAsset.spoilered);
    }

    if (mediaAsset.checksumSHA256 !== undefined) {
      this.toChecksumSHA256(
        mediaAsset.checksumSHA256
      );
    }

    this.toOptionalImageDimensions(
      mediaAsset,
      mediaAsset.mimeType
    );

    if (mediaAsset.uploadStatus !== undefined) {
      this.toMediaUploadStatus(
        mediaAsset.uploadStatus
      );
    }

    if (mediaAsset.thumbnailUrl !== undefined) {
      this.toOptionalMediaUrl(
        mediaAsset.thumbnailUrl,
        'Media thumbnail URL'
      );
    }

    if (mediaAsset.apngUrl !== undefined) {
      this.toOptionalMediaUrl(
        mediaAsset.apngUrl,
        'Media APNG URL'
      );
    }

    if (mediaAsset.thumbnailStatus !== undefined) {
      this.toMediaThumbnailStatus(
        mediaAsset.thumbnailStatus
      );
    }
  }


  /* ==========================================================================
   * VALUE NORMALIZATION
   * ======================================================================== */

  private toMediaUrl(
    value: string,
    uploadStatus?: MediaUploadStatus,
    central = false
  ): string {
    if (typeof value !== 'string') {
      throw new Error('Media URL must be a string.');
    }

    const trimmedValue = value.trim();

    if (
      !trimmedValue &&
      !central &&
      uploadStatus !== 'pending' &&
      uploadStatus !== 'processing' &&
      uploadStatus !== 'failed'
    ) {
      throw new Error('Media URL cannot be empty.');
    }

    return protocolMediaUrl(trimmedValue);
  }

  private toSpoilered(value: boolean): boolean {
    if (typeof value !== 'boolean') {
      throw new Error('Media spoilered flag must be a boolean.');
    }

    return value;
  }

  private toOptionalMediaUrl(
    value: string,
    label: string
  ): string {
    if (typeof value !== 'string') {
      throw new Error(`${label} must be a string.`);
    }

    return value.trim();
  }

  private toSupportedMediaMimeType(
    value: string
  ): AcceptedMediaMimeType {
    const normalizedValue = value
      .trim()
      .toLowerCase();

    if (
      !(DISPLAYABLE_MEDIA_MIME_TYPES as readonly string[])
        .includes(normalizedValue)
    ) {
      throw new Error(
        `Media MIME type must be one of: ${
          DISPLAYABLE_MEDIA_MIME_TYPES.join(', ')
        }.`
      );
    }

    return normalizedValue as AcceptedMediaMimeType;
  }

  private toMediaFileSizeBytes(value: number, mimeType: string): number {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error('Media file size must be a non-negative integer.');
    }
    const video = mimeType.startsWith('video/');
    const maximum = video ? MAX_NATIVE_VIDEO_BYTES : MAX_MEDIA_FILE_SIZE_BYTES;
    if (value > maximum) {
      throw new Error(video
        ? 'Video must be compressed before native staging.'
        : 'Media files must be 100 MB or smaller.');
    }
    return value;
  }

  private toOptionalImageDimensions(
    value: {
      imageWidthPixels?: number;
      imageHeightPixels?: number;
    },
    mimeType: AcceptedMediaMimeType
  ): {
    imageWidthPixels: number;
    imageHeightPixels: number;
  } | undefined {
    const hasWidth = value.imageWidthPixels !== undefined;
    const hasHeight = value.imageHeightPixels !== undefined;

    if (!hasWidth && !hasHeight) {
      return undefined;
    }

    if (!hasWidth || !hasHeight) {
      throw new Error(
        'Image width and height must be provided together.'
      );
    }

    if (!mimeType.startsWith('image/')) {
      throw new Error(
        'Image dimensions can only be set for image media.'
      );
    }

    return {
      imageWidthPixels: this.toImageDimensionPixels(
        value.imageWidthPixels as number,
        'Image width'
      ),
      imageHeightPixels: this.toImageDimensionPixels(
        value.imageHeightPixels as number,
        'Image height'
      )
    };
  }

  private toOptionalImageResizePreset(
    value: ImageResizePreset | undefined,
    mimeType: AcceptedMediaMimeType
  ): ImageResizePreset | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (!mimeType.startsWith('image/')) {
      throw new Error(
        'Image resize presets can only be set for image media.'
      );
    }

    if (value !== 'compact') {
      throw new Error(
        `Unsupported image resize preset: ${value}`
      );
    }

    return value;
  }

  private toImageDimensionPixels(
    value: number,
    label: string
  ): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(
        `${label} must be a positive integer.`
      );
    }

    return value;
  }

  private toChecksumSHA256(
    value: string
  ): string {
    if (typeof value !== 'string') {
      throw new Error(
        'Media checksum must be a string.'
      );
    }

    const trimmedValue = value.trim();

    if (!trimmedValue) {
      throw new Error(
        'Media checksum cannot be empty.'
      );
    }

    return trimmedValue;
  }

  private toMediaUploadStatus(
    value: string
  ): MediaUploadStatus {
    if (typeof value !== 'string') {
      throw new Error(
        'Media upload status must be a string.'
      );
    }

    const normalizedValue = value
      .trim()
      .toLowerCase();

    if (
      normalizedValue === 'pending' ||
      normalizedValue === 'processing' ||
      normalizedValue === 'ready' ||
      normalizedValue === 'failed'
    ) {
      return normalizedValue;
    }

    throw new Error(
      `Unsupported media upload status. Received: ${value}`
    );
  }

  private toMediaThumbnailStatus(
    value: string
  ): MediaThumbnailStatus {
    if (typeof value !== 'string') {
      throw new Error(
        'Media thumbnail status must be a string.'
      );
    }

    const normalizedValue = value
      .trim()
      .toLowerCase();

    if (
      normalizedValue === 'pending' ||
      normalizedValue === 'processing' ||
      normalizedValue === 'ready' ||
      normalizedValue === 'failed'
    ) {
      return normalizedValue;
    }

    throw new Error(
      `Unsupported media thumbnail status. Received: ${value}`
    );
  }


  /* ==========================================================================
   * API RESPONSE PARSING
   * ======================================================================== */

  private toMediaUpload(
    value: unknown
  ): MediaUpload {
    if (!value || typeof value !== 'object') {
      throw new Error(
        'Media upload API returned an invalid response.'
      );
    }

    const response = value as {
      mediaID?: unknown;
      uploadUrl?: unknown;
      uploadHeaders?: unknown;
      asset?: unknown;
    };

    const asset = this.toMediaAsset(response.asset);

    const uploadUrl =
      typeof response.uploadUrl === 'string'
        ? response.uploadUrl.trim()
        : '';

    if (!uploadUrl) {
      throw new Error(
        'Media upload API returned an invalid upload URL.'
      );
    }

    if (
      !response.uploadHeaders ||
      typeof response.uploadHeaders !== 'object'
    ) {
      throw new Error(
        'Media upload API returned invalid upload headers.'
      );
    }

    return {
      mediaID: toUUIDv4(response.mediaID as string),
      uploadUrl,
      uploadHeaders: this.toUploadHeaders(
        response.uploadHeaders
      ),
      asset
    };
  }

  private toMediaAssetBatchResponse(
    value: unknown
  ): MediaAssetBatchResponse {
    if (!value || typeof value !== 'object') {
      throw new Error('Media batch API returned an invalid response.');
    }

    const response = value as {
      items?: unknown;
      errors?: unknown;
    };

    if (!Array.isArray(response.items) || !Array.isArray(response.errors)) {
      throw new Error('Media batch API returned invalid result lists.');
    }

    const items = response.items.map(item => this.toMediaAsset(item));
    const errors = response.errors.map(error => {
      if (!error || typeof error !== 'object') {
        throw new Error('Media batch API returned an invalid error.');
      }

      const batchError = error as {
        mediaID?: unknown;
        status?: unknown;
        message?: unknown;
      };
      const status = Number(batchError.status);
      const message = typeof batchError.message === 'string'
        ? batchError.message.trim()
        : '';

      if (
        !Number.isInteger(status)
        || status < 400
        || status > 599
        || !message
      ) {
        throw new Error('Media batch API returned an invalid error.');
      }

      return {
        mediaID: toUUIDv4(batchError.mediaID as string),
        status,
        message
      };
    });

    const resultMediaIDs = [
      ...items.map(item => item.mediaID),
      ...errors.map(error => error.mediaID)
    ];
    if (new Set(resultMediaIDs).size !== resultMediaIDs.length) {
      throw new Error('Media batch API returned duplicate media assets.');
    }

    return { items, errors };
  }

  private toChannelMediaListResponse(
    value: unknown
  ): ListChannelMediaResponse {
    if (!value || typeof value !== 'object') {
      throw new Error('Channel media API returned an invalid response.');
    }

    const response = value as {
      items?: unknown;
      cursor?: unknown;
    };

    if (!Array.isArray(response.items)) {
      throw new Error('Channel media API returned invalid media items.');
    }

    return {
      items: response.items.map(item => this.toChannelMediaItem(item)),
      cursor: this.toChannelMediaCursor(response.cursor)
    };
  }

  private toChannelMediaItem(
    value: unknown
  ): ChannelMediaItem {
    if (!value || typeof value !== 'object') {
      throw new Error('Channel media API returned an invalid media item.');
    }

    const response = value as {
      channelID?: unknown;
      messageID?: unknown;
      userID?: unknown;
      isAnonymous?: unknown;
      isOwnMessage?: unknown;
      createdAt?: unknown;
    };
    const mediaAsset = this.toMediaAsset(value);

    return {
      channelID: toUUIDv4(response.channelID as string),
      messageID: toUUIDv7(response.messageID as string),
      ...(response.userID !== undefined
        ? { userID: toUUID(response.userID as string) }
        : {}),
      isAnonymous: response.isAnonymous === true,
      isOwnMessage: response.isOwnMessage === true,
      createdAt: toEpochSecond(response.createdAt as number) as EpochSecond,
      ...mediaAsset
    };
  }

  private toChannelMediaCursor(value: unknown): string | null {
    if (value === null || value === undefined) {
      return null;
    }

    if (typeof value !== 'string' || !value.trim()) {
      throw new Error('Channel media API returned an invalid cursor.');
    }

    return value;
  }

  private toMediaAsset(
    value: unknown
  ): MediaAsset {
    if (!value || typeof value !== 'object') {
      throw new Error(
        'Media API returned an invalid asset.'
      );
    }

    const response = value as {
      mediaID?: unknown;
      url?: unknown;
      thumbnailUrl?: unknown;
      apngUrl?: unknown;
      mimeType?: unknown;
      fileSizeBytes?: unknown;
      imageWidthPixels?: unknown;
      imageHeightPixels?: unknown;
      checksumSHA256?: unknown;
      uploadStatus?: unknown;
      thumbnailStatus?: unknown;
      spoilered?: unknown;
    };

    return this.createMediaAsset({
      mediaID: response.mediaID as string,

      url:
        typeof response.url === 'string'
          ? response.url
          : '',

      ...(response.thumbnailUrl !== undefined
        ? {
            thumbnailUrl:
              typeof response.thumbnailUrl === 'string'
                ? response.thumbnailUrl
                : response.thumbnailUrl as string
          }
        : {}),

      ...(response.apngUrl !== undefined
        ? {
            apngUrl:
              typeof response.apngUrl === 'string'
                ? response.apngUrl
                : response.apngUrl as string
          }
        : {}),

      mimeType: response.mimeType as string,

      fileSizeBytes:
        response.fileSizeBytes as number,

      ...(response.spoilered !== undefined
        ? { spoilered: response.spoilered as boolean }
        : {}),

      ...(response.imageWidthPixels !== undefined ||
        response.imageHeightPixels !== undefined
        ? {
            imageWidthPixels:
              response.imageWidthPixels as number,
            imageHeightPixels:
              response.imageHeightPixels as number
          }
        : {}),

      ...(response.checksumSHA256 !== undefined
        ? {
            checksumSHA256:
              response.checksumSHA256 as string
          }
        : {}),

      ...(response.uploadStatus !== undefined
        ? {
            uploadStatus:
              response.uploadStatus as string
          }
        : {}),

      ...(response.thumbnailStatus !== undefined
        ? {
            thumbnailStatus:
              response.thumbnailStatus as string
          }
        : {})
    });
  }

  private toOptionalCursor(value: string | undefined): string | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (!value.trim()) {
      throw new Error('Channel media cursor cannot be empty.');
    }

    return value;
  }

  private cacheChannelMediaPage(
    channelID: UUIDv4,
    response: ListChannelMediaResponse,
    cursor: string | undefined
  ): void {
    const pageItems = response.items.map(item => this.toChannelMediaReference(item));

    this.channelMediaSignal.update(cachedMediaByChannel => {
      const existingCache = cachedMediaByChannel[channelID];
      const items = cursor === undefined
        ? pageItems
        : this.mergeChannelMediaReferences(existingCache?.items ?? [], pageItems);

      return {
        ...cachedMediaByChannel,
        [channelID]: {
          items,
          nextCursor: response.cursor,
          initialPageLoaded: existingCache?.initialPageLoaded ?? (cursor === undefined)
        }
      };
    });
  }

  private mergeChannelMediaReferences(
    currentItems: readonly ChannelMediaReference[],
    nextItems: readonly ChannelMediaReference[]
  ): ChannelMediaReference[] {
    const uniqueItems = new Map<string, ChannelMediaReference>();

    [...currentItems, ...nextItems].forEach(item => {
      uniqueItems.set(`${item.messageID}:${item.mediaID}`, item);
    });

    return Array.from(uniqueItems.values());
  }

  private toChannelMediaReference(
    item: ChannelMediaItem
  ): ChannelMediaReference {
    return {
      channelID: item.channelID,
      messageID: item.messageID,
      mediaID: item.mediaID,
      ...(item.userID !== undefined ? { userID: item.userID } : {}),
      isAnonymous: item.isAnonymous,
      isOwnMessage: item.isOwnMessage,
      createdAt: item.createdAt
    };
  }

  private toUploadHeaders(
    value: object
  ): Record<string, string> {
    return Object.fromEntries(
      Object.entries(value).map(
        ([key, headerValue]) => {
          if (typeof headerValue !== 'string') {
            throw new Error(
              `Media upload header must be a string: ${key}`
            );
          }

          return [key, headerValue];
        }
      )
    );
  }


  /* ==========================================================================
   * UTILITIES
   * ======================================================================== */

  private async loadImageDimensions(
    file: File
  ): Promise<{
    imageWidthPixels: number;
    imageHeightPixels: number;
  } | undefined> {
    const mimeType = file.type.trim().toLowerCase();

    if (!mimeType.startsWith('image/')) {
      return undefined;
    }

    const imageUrl = URL.createObjectURL(file);

    try {
      const image = new Image();

      await new Promise<void>((resolve, reject) => {
        image.addEventListener('load', () => resolve(), {
          once: true
        });
        image.addEventListener('error', () => reject(), {
          once: true
        });
        image.src = imageUrl;
      });

      if (
        Number.isSafeInteger(image.naturalWidth) &&
        Number.isSafeInteger(image.naturalHeight) &&
        image.naturalWidth > 0 &&
        image.naturalHeight > 0
      ) {
        return {
          imageWidthPixels: image.naturalWidth,
          imageHeightPixels: image.naturalHeight
        };
      }

      return undefined;
    } catch (caughtError) {reportError(caughtError,'media.service.ts:1689');
      return undefined;
    } finally {
      URL.revokeObjectURL(imageUrl);
    }
  }

  private async calculateSHA256Base64(
    file: File
  ): Promise<string> {
    const bytes = await file.arrayBuffer();

    const digest = await crypto.subtle.digest(
      'SHA-256',
      bytes
    );

    const digestBytes = new Uint8Array(digest);

    let binary = '';

    digestBytes.forEach(byte => {
      binary += String.fromCharCode(byte);
    });

    return btoa(binary);
  }

  private cloneMediaAsset(
    mediaAsset: MediaAsset
  ): MediaAsset {
    return { ...mediaAsset };
  }

  private cloneChannelMediaResponse(
    response: ListChannelMediaResponse
  ): ListChannelMediaResponse {
    return {
      items: response.items.map(item => ({ ...item })),
      cursor: response.cursor
    };
  }
}
