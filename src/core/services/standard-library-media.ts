import {prepareImageInput} from '../utils/image-input';
import {readMedia} from '../runtime/client.mjs';
// Existing picker presentation model. Upload protocol adaptation remains FE-P06.
export interface SelectedMedia {
  kind: 'selected'; source_handle: string; declared_size: string;
  display_name: string; media_type: string; preview_data_url?: string;
  still?: SelectedMedia;
}
import {imageDimensionsFromData} from 'image-dimensions';
import {accountTransition, standardLibraryRequest} from './standard-library-bridge';

const MAX_BYTES = 100 * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;

export async function uploadStandardLibraryMedia(file: File, signal?: AbortSignal, onProgress?: (percent: number) => void): Promise<SelectedMedia> {
  signal?.throwIfAborted();
  if (file.size < 1 || file.size > MAX_BYTES) throw new Error('Choose a file between 1 byte and 100 MB.');
  onProgress?.(0);
  const session = accountTransition;
  file = await prepareImageInput(file, 2560);
  signal?.throwIfAborted();
  if (session !== accountTransition) throw new Error('Account changed during upload.');
  const begin = await standardLibraryRequest<{upload_id:string; maximum_chunk_bytes:number}>('media.begin', {
    display_name:file.name, media_type:file.type || 'application/octet-stream', byte_length:file.size,
  }, undefined, signal);
  const size = Math.min(CHUNK_BYTES, begin.maximum_chunk_bytes);
  if (!Number.isInteger(size) || size < 1) throw new Error('Invalid upload chunk size.');
  for (let offset = 0; offset < file.size; offset += size) {
    const bytes = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());
    signal?.throwIfAborted();
    if (session !== accountTransition) throw new Error('Account changed during upload.');
    const content_base64 = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
    const result = await standardLibraryRequest<SelectedMedia | {received_bytes:number}>('media.chunk', {
      upload_id:begin.upload_id,offset,content_base64,complete:offset + bytes.length === file.size,
    }, undefined, signal);
    if (session !== accountTransition) throw new Error('Account changed during upload.');
    if ('kind' in result && result.kind === 'selected' && offset + bytes.length === file.size) {
      onProgress?.(100);
      return result;
    }
    onProgress?.(Math.min(99, Math.floor((offset + bytes.length) / file.size * 100)));
  }
  throw new Error('The host did not finish importing the file.');
}

export async function readStandardLibraryMedia(presentation_handle: string, onAspectRatio?: (ratio: number) => void): Promise<Uint8Array> {
  const session = accountTransition;
  let bytes:Uint8Array | undefined;
  let offset = 0, dimensionsRead = false;
  for await (const chunk of readMedia(presentation_handle)) {
      if (session !== accountTransition) throw new Error('Account changed during media read.');
      bytes ??= new Uint8Array(chunk.total);
      const previousOffset=offset;
      bytes.set(chunk.bytes,offset);offset+=chunk.bytes.length;
      // Headers usually arrive in the first packet. Bound parsing to 64 KB,
      // and never decode or expose incomplete image pixels.
      if (onAspectRatio && !dimensionsRead && previousOffset < CHUNK_BYTES) {
        let size;
        try { size = imageDimensionsFromData(bytes.subarray(0, Math.min(offset, CHUNK_BYTES))); }
        catch { /* A container header may straddle packets. */ }
        if (size && Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0) {
          dimensionsRead = true;
          onAspectRatio(size.width / size.height);
        }
      }
    }
  if (!bytes || offset !== bytes.length) throw new Error('Invalid media response.');
  return bytes;
}

export async function selectBrowserFile(accept = ''): Promise<File | null> {
  return (await selectBrowserFiles(accept, false))[0] ?? null;
}

export function selectBrowserFiles(accept = '', multiple = true): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.multiple = multiple;
    input.addEventListener('change', () => resolve(Array.from(input.files ?? [])), {once:true});
    input.addEventListener('cancel', () => resolve([]), {once:true});
    input.click();
  });
}
