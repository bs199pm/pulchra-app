import type {centralHost} from '@core/runtime/central-host.mjs';

type Piece = Awaited<ReturnType<ReturnType<typeof centralHost>['file']['contentPiece']>>;
const pieceSize = 1024 * 1024;

export function needsVideoConversion(type: string): boolean {
  return type.startsWith('video/') && !['video/mp4', 'video/webm', 'video/ogg'].includes(type);
}

/** Read the locally prepared video so even a MOV the browser cannot decode has a cover. */
export async function draftVideoPoster(host: ReturnType<typeof centralHost>, id: string, signal?: AbortSignal): Promise<string | undefined> {
  const video = document.createElement('video');
  let url: string | undefined;
  try {
    const first = await host.file.contentPiece(id, 0, {signal});
    if (!first.mimeType.startsWith('video/') || first.fileId !== id) return;
    url = await videoUrl(first, (index, request) => host.file.contentPiece(id, index, {signal: request ?? signal}),
      () => !signal?.aborted && !host.signal.aborted);
    signal?.throwIfAborted();
    video.muted = true;
    await new Promise<void>((resolve, reject) => {
      const cancel = () => finish(false);
      const timeout = setTimeout(cancel, 8000);
      const finish = (ok: boolean) => {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', cancel);
        if (ok) resolve(); else reject(Error('Video preview unavailable'));
      };
      signal?.addEventListener('abort', cancel, {once:true});
      // Fragmented MP4 can start with an empty presentation interval.
      video.onloadeddata = () => {
        video.currentTime = video.duration > 0 ? Math.min(0.2, video.duration / 2) : 0.2;
      };
      video.onseeked = () => finish(true);
      video.onerror = cancel;
      video.src = url!;
    });
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 160 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.8);
  } catch {
    // A missing preview must not prevent sending a prepared file.
    return undefined;
  } finally {
    video.onloadeddata = video.onseeked = video.onerror = null;
    if (url) {
      video.removeAttribute('src');
      video.load();
      releaseMediaUrl(url);
    }
  }
}
const sources = new Map<string, {
  read(offset: number | null, port: MessagePort): Promise<void>;
  lifetime: AbortController;
}>();
let ready: Promise<boolean> | undefined;

async function install(): Promise<boolean> {
  if (!navigator.serviceWorker) return false;
  const workers = navigator.serviceWorker;
  workers.addEventListener('message', event => {
    if (event.source !== workers.controller || !event.ports.length) return;
    const source = sources.get(event.data?.path);
    if (source) void source.read(event.data.offset, event.ports[0]);
    else event.ports[0].postMessage(null);
  });
  await workers.register('/video-worker.js');
  if (!workers.controller) {
    await new Promise<void>(resolve => {
      const finish = () => {
        clearTimeout(timer);
        workers.removeEventListener('controllerchange', finish);
        resolve();
      };
      const timer = setTimeout(finish, 4000);
      workers.addEventListener('controllerchange', finish);
    });
  }
  return workers.controller?.scriptURL === new URL('/video-worker.js', location.href).href;
}

export function releaseMediaUrl(url: string): void {
  const source = sources.get(url);
  if (!source) return URL.revokeObjectURL(url);
  sources.delete(url);
  source.lifetime.abort();
}

export function decodePiece(piece: Piece, first: Piece, index: number): Uint8Array<ArrayBuffer> {
  if (piece.fileId !== first.fileId || piece.index !== index || piece.totalPieces !== first.totalPieces ||
      piece.plaintextBytes !== first.plaintextBytes || piece.filename !== first.filename ||
      piece.mimeType !== first.mimeType || piece.contentBase64.length > 1_398_104) throw Error('Invalid media piece');
  const raw = atob(piece.contentBase64);
  if (raw.length !== Math.min(pieceSize, first.plaintextBytes - index * pieceSize)) throw Error('Incomplete media piece');
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

// Keep the authorized first piece only until the player consumes it. A seek
// goes straight to the requested piece, including MP4 metadata at the tail.
export async function videoUrl(first: Piece, read: (index: number, signal?: AbortSignal) => Promise<Piece>, current: () => boolean): Promise<string> {
  if (first.totalPieces <= 1 || !(await (ready ??= install().catch(() => false)))) {
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (let i = 0; i < first.totalPieces; i++) {
      const piece = i === 0 ? first : await read(i);
      if (!current()) throw Error('Video unavailable');
      parts.push(decodePiece(piece, first, i));
    }
    return URL.createObjectURL(new Blob(parts, {type: first.mimeType}));
  }
  if (!current()) throw Error('Video unavailable');
  const path = '/_video/' + crypto.randomUUID();
  const {plaintextBytes: size, mimeType: type} = first;
  let initial: Uint8Array<ArrayBuffer> | undefined = decodePiece(first, first, 0);
  first = {...first, contentBase64: ''};
  const lifetime = new AbortController();
  sources.set(path, {lifetime, async read(offset, port) {
    try {
      if (!current()) throw Error('Video unavailable');
      if (offset === null) return port.postMessage({size, type, pieceSize});
      if (!Number.isSafeInteger(offset) || offset < 0 || offset >= size) throw Error('Invalid offset');
      const index = Math.floor(offset / pieceSize);
      const request = new AbortController();
      port.onmessage = () => request.abort();
      const signal = AbortSignal.any([lifetime.signal, request.signal]);
      const bytes = index === 0 && initial ? initial : decodePiece(await read(index, signal), first, index);
      signal.throwIfAborted();
      if (index === 0) initial = undefined;
      if (!sources.has(path) || !current()) throw Error('Video unavailable');
      port.postMessage(bytes.subarray(offset % pieceSize), [bytes.buffer]);
    } catch {
      port.postMessage(null);
    } finally {
      port.close();
    }
  }});
  return path;
}
