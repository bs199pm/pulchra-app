import {needsImagePreparation} from '@core/utils/image-input';
import {reportError} from '../report-error';
import {centralHost} from '@core/runtime/central-host.mjs';
import {postRequestId} from './post-request-id';
import {forEachPostMedia} from './post-media-batch';
import { inject, Injectable } from '@angular/core';
import { ApiService } from '../api.service';
import { MAX_MEDIA_FILE_SIZE_BYTES, MediaService, type MediaAsset } from '../media.service';
import {VideoTooLarge} from './post-video';

import type { PostAudience } from './post.service';

export interface PostDraftMedia {
  id: string;
  name: string;
  type: string;
  blob: Blob;
  /** A browser preview is already owned by the composer. Never persisted. */
  hasPreview?: boolean;
}

export interface PostDraft {
  nsfw?: boolean;
  spoilered?: boolean;
  id: string;
  description: string;
  audience: PostAudience;
  media: readonly PostDraftMedia[];
  createdAt: number;
  updatedAt: number;
}

interface StoredDraft extends Omit<PostDraft, 'media'> {
  media: readonly {id: string; name: string; type: string; mediaID: string}[];
}
const DRAFT = '/users/me/preferences/post-draft';
const CHUNK_BYTES = 1024 * 1024;

@Injectable({ providedIn: 'root' })
export class PostDraftService {
  private readonly api = inject(ApiService);
  private readonly media = inject(MediaService);
  private uploaded = new WeakMap<Blob, string>();
  private readonly oversized = new WeakSet<Blob>();
  private writes: Promise<void> = Promise.resolve();

  constructor() {
    this.api.sessionChanged.subscribe(() => { this.uploaded = new WeakMap(); });
  }

  restoredFile(item: PostDraftMedia): File {
    const file = new File([item.blob], item.name, {type: item.type});
    const mediaID = this.uploaded.get(item.blob);
    if (mediaID) this.uploaded.set(file, mediaID);
    return file;
  }

  async load(): Promise<PostDraft | null> {
    const session = this.api.sessionToken();
    await this.writes;
    this.requireSession(session);
    const stored = await this.api.get<StoredDraft | null>(DRAFT);
    if (stored === null) return null;
    if (!Array.isArray(stored.media) || stored.media.length > 20) throw new Error('Invalid saved draft.');
    const media: PostDraftMedia[] = [];
    await forEachPostMedia(stored.media, async (item, index) => {
      this.requireSession(session);
      const parts: Uint8Array<ArrayBuffer>[] = [];
      let offset = 0;
      let length = 0;
      let normalizedName = item.name;
      let contentType: string | undefined;
      do {
        const piece = await centralHost().file.contentPiece(item.mediaID, offset / CHUNK_BYTES);
        if (piece.filename) normalizedName = piece.filename;
        const chunk = {data: piece.contentBase64, fileSizeBytes: piece.plaintextBytes, mimeType: piece.mimeType};
        this.requireSession(session);
        if (typeof chunk.mimeType !== 'string' || !/^(image|video)\/[a-z0-9.+-]+$/u.test(chunk.mimeType)
          || (contentType !== undefined && contentType !== chunk.mimeType)
          || (length > 0 && length !== chunk.fileSizeBytes)) throw new Error('Invalid saved draft attachment.');
        contentType = chunk.mimeType;
        if (!Number.isSafeInteger(chunk.fileSizeBytes) || chunk.fileSizeBytes < 1 || chunk.fileSizeBytes > 100 * 1024 * 1024) throw new Error('Invalid saved draft attachment.');
        length = chunk.fileSizeBytes;
        const binary = atob(chunk.data);
        if (binary.length !== Math.min(CHUNK_BYTES, length - offset)) throw new Error('Incomplete saved draft attachment.');
        parts.push(Uint8Array.from(binary, character => character.charCodeAt(0)));
        offset += binary.length;
      } while (offset < length);
      const blob = new Blob(parts, {type: contentType});
      this.requireSession(session);
      this.uploaded.set(blob, item.mediaID);
      media[index] = {id: item.id, name: normalizedName, type: blob.type, blob};
    });
    this.requireSession(session);
    return {...stored, media};
  }

  async loadMetadata(): Promise<Pick<PostDraft, 'id' | 'createdAt'> | null> {
    const session = this.api.sessionToken();
    await this.writes;
    this.requireSession(session);
    const stored = await this.api.get<StoredDraft | null>(DRAFT);
    this.requireSession(session);
    if (stored === null) return null;
    if (typeof stored.id !== 'string' || !stored.id || stored.id.length > 128
      || !Number.isSafeInteger(stored.createdAt) || stored.createdAt < 0) {
      throw new Error('Invalid saved draft metadata.');
    }
    return {id: stored.id, createdAt: stored.createdAt};
  }

  async save(draft: PostDraft, mediaReady?: (id: string, asset?: MediaAsset) => void,
    mediaProgress?: (id: string, label: string) => void, mediaFailed?: (id: string, error: unknown) => void): Promise<void> {
    return this.enqueue(async (session) => {
      const attachments: StoredDraft['media'][number][] = [];
      const failures: {name: string; error: unknown}[] = [];
      let scope: Promise<string> | undefined;
      const getScope = () => scope ??= this.prepareScope(session, draft.id);
      await forEachPostMedia(draft.media, async (item, index) => {
        this.requireSession(session);
        try {
          const mediaID = await this.prepareItem(session, draft.id, item, getScope, mediaReady, mediaProgress);
          attachments[index] = {id: item.id, name: item.name, type: item.type, mediaID};
        } catch (error) {
          this.requireSession(session);
          mediaFailed?.(item.id, error);
          failures.push({name: item.name, error});
        }
      });
      if (failures.length) {
        const {name, error} = failures[0];
        throw new Error(`${name}: ${error instanceof Error ? error.message : 'Could not prepare media.'}`, {cause: error});
      }
      this.requireSession(session);
      await this.api.put(DRAFT, {...draft, media: attachments});
      this.requireSession(session);
      // The host persists draft references; file-cache cleanup retains its own lifecycle.
      // Forget removed blobs so adding one again obtains a fresh reservation.
      this.uploaded = new WeakMap(draft.media.map((item, index) => [item.blob, attachments[index].mediaID]));
    });
  }

  private async prepareScope(session: string, draftId: string): Promise<string> {
    const requestId = await postRequestId('draft-scope', draftId);
    this.requireSession(session);
    const prepared = await centralHost().post.prepare({requestId, text: '', followersOnly: true, nsfw: false, spoilered: false});
    return prepared.scopeId;
  }

  private async prepareItem(session: string, draftId: string, item: PostDraftMedia, getScope: () => Promise<string>,
    mediaReady?: (id: string, asset?: MediaAsset) => void,
    mediaProgress?: (id: string, label: string) => void): Promise<string> {
    let mediaID = this.uploaded.get(item.blob);
    if (mediaID === undefined) {
      if (this.oversized.has(item.blob)) throw new VideoTooLarge();
      const scopeId = await getScope();
      this.requireSession(session);
      const original = new File([item.blob], item.name, {type: item.type});
      mediaProgress?.(item.id, 'Preparing media…');
      let file = needsImagePreparation(original) ? await this.media.prepareUploadFile(original) : original;
      if (original.type.startsWith('video/') &&
          (original.size > MAX_MEDIA_FILE_SIZE_BYTES || original.type === 'video/quicktime')) {
        try {
          file = await this.media.prepareVideoUpload(original,
            percent => mediaProgress?.(item.id, `Compressing video · ${percent}%`));
        } catch (error) {
          if (error instanceof VideoTooLarge) this.oversized.add(item.blob);
          throw error;
        }
        this.requireSession(session);
      }
      const bytes = file === original ? item.blob : file;
      const manifest = new Uint8Array(await crypto.subtle.digest('SHA-256', await bytes.arrayBuffer()));
      const uploadId = await postRequestId('draft-file', draftId, item.id, file.name, file.type, Array.from(manifest));
      this.requireSession(session);
      mediaID = await this.media.uploadCentralFile(scopeId, file, uploadId, (percent, phase) => {
        const label = phase === 'waiting' ? 'Queued' : phase === 'processing' ? 'Processing image'
          : percent === 100 ? 'Loading preview' : 'Saving ' + percent + '%';
        mediaProgress?.(item.id, label);
      }, false);
      this.requireSession(session);
      this.uploaded.set(item.blob, mediaID);
    }
    if (mediaReady) {
      // Reading a staged file back decrypts and transfers the entire normalized image.
      const asset = item.hasPreview ? undefined : await this.media.APILoadMediaAssetByID(mediaID);
      this.requireSession(session);
      mediaReady(item.id, asset);
    }
    return mediaID;
  }

  async clear(): Promise<void> {
    return this.enqueue(async (session) => {
      await this.api.delete(DRAFT);
      this.requireSession(session);
      this.uploaded = new WeakMap();
    });
  }

  private requireSession(session: string): void {
    if (session !== this.api.sessionToken()) throw new Error('The draft account session changed.');
  }

  private enqueue(action: (session: string) => Promise<void>): Promise<void> {
    const session = this.api.sessionToken();
    const pending = this.writes.then(() => {
      this.requireSession(session);
      return action(session);
    });
    this.writes = pending.catch((caughtError) => {reportError(caughtError,'post-draft.service.ts:131');return undefined;});
    return pending;
  }
}
