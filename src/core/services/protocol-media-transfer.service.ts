import {mediaUrl} from '../runtime/client.mjs';
import {inject, Injectable} from '@angular/core';
import {ApiService} from './api.service';

const CHUNK_BYTES = 96 * 1024;
const MAX_BYTES = 100 * 1024 * 1024;

/** Only opaque media identifiers cross the presentation/native boundary. */
@Injectable({providedIn: 'root'})
export class ProtocolMediaTransferService {
  private readonly api = inject(ApiService);
  async upload(mediaID: string, file: Blob, onProgress: (percent: number) => void = () => undefined): Promise<void> {
    const session = this.api.sessionToken();
    const video = file.type.startsWith('video/');
    const maximum = video ? 500 * 1024 * 1024 : MAX_BYTES;
    if (file.size === 0 || file.size > maximum) throw new Error(video
      ? 'Videos must be between 1 byte and 500 MB before compression.'
      : 'Media must be between 1 byte and 100 MB.');
    for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
      const bytes = new Uint8Array(await file.slice(offset, offset + CHUNK_BYTES).arrayBuffer());
      if (session !== this.api.sessionToken()) throw new Error('The upload account session changed.');
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      await this.api.put(`/media/${mediaID}/content`, {offset, data: btoa(binary), complete: offset + bytes.length === file.size});
      if (session !== this.api.sessionToken()) throw new Error('The upload account session changed.');
      onProgress(Math.round((offset + bytes.length) / file.size * 40));
    }
  }
}

export function protocolMediaUrl(value: string): string {
  if (!value.startsWith('pulchra-media:')) return value;
  const id = value.slice('pulchra-media:'.length);
  if (!/^[a-zA-Z0-9_-]{16,128}$/u.test(id)) throw new Error('Invalid media presentation handle.');
  return mediaUrl(id);
}
