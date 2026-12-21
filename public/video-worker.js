// Only the requesting window can supply bytes. No host credentials or media
// are persisted here, and restarting the worker does not invalidate a URL.
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/_video/')) return;
  event.respondWith(serve(event, url.pathname));
});

function read(client, path, offset, signal) {
  return new Promise((resolve, reject) => {
    const {port1, port2} = new MessageChannel();
    const cancel = () => {
      port1.postMessage('cancel');
      finish(null);
    };
    const finish = data => {
      signal?.removeEventListener('abort', cancel);
      clearTimeout(timer);
      port1.close();
      if (data) resolve(data);
      else reject(new Error('Video unavailable'));
    };
    const timer = setTimeout(cancel, 30000);
    signal?.addEventListener('abort', cancel, {once: true});
    port1.onmessage = event => finish(event.data);
    client.postMessage({path, offset}, [port2]);
  });
}

async function serve(event, path) {
  const client = event.clientId && await self.clients.get(event.clientId);
  if (!client || event.request.method !== 'GET') return new Response(null, {status: 403});
  const range = event.request.headers.get('Range');
  const match = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  const metadata = await read(client, path, null).catch(() => null);
  if (!metadata) return new Response(null, {status: 410});
  const {size, type, pieceSize = size} = metadata;
  const start = !match ? 0 : match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match && match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if ((range && !match) || start > end) {
    return new Response(null, {status: 416, headers: {'Content-Range': 'bytes */' + size}});
  }
  const headers = new Headers({
    'Content-Type': type, 'Content-Length': String(end - start + 1),
    'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff'
  });
  if (match) headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  // Keep one read ahead within this byte range. Only advance when the
  // browser pulls, so a slow consumer cannot queue the rest of the file.
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const signal = AbortSignal.any([event.request.signal, controller.signal]);
  const load = offset => read(client, path, offset, signal).catch(() => null);
  let offset = start;
  let pending;
  const body = new ReadableStream({
    async pull(stream) {
      if (signal.aborted) return stream.error(signal.reason);
      const current = pending ?? load(offset);
      const next = offset + pieceSize - (offset % pieceSize);
      pending = next <= end ? load(next) : undefined;
      const bytes = await current;
      if (signal.aborted) return stream.error(signal.reason);
      if (!bytes) {
        cancel();
        return stream.error(new Error('Video unavailable'));
      }
      const part = bytes.subarray(0, end - offset + 1);
      stream.enqueue(part);
      offset += part.length;
      if (offset > end) stream.close();
    },
    cancel
  });
  return new Response(body, {status: match ? 206 : 200, headers});
}
