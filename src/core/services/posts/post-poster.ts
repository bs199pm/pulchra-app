const PREFIX = 'pulchra:post-poster:v1:';
const WEBP = 'data:image/webp;base64,';

// The host prepares a post in an 8192-byte JSON request. Reserve space for
// identifiers, flags, quotes and separators, including the outer JSON escaping.
export function posterBudget(description: string, count: number, index: number): number {
  const captionBytes = new TextEncoder().encode(JSON.stringify(JSON.stringify(description))).length;
  const available = Math.floor((7500 - captionBytes) / 4) * 3;
  if (count === 1) return available;
  const other = Math.floor(available * 0.55 / (count - 1));
  return index === 0 ? available - other * (count - 1) : other;
}

export function postBody(description: string, posters?: readonly string[]): string {
  if (!posters?.length && !description.startsWith(PREFIX)) return description;
  return PREFIX + JSON.stringify([description, ...(posters ?? []).map(url => url.slice(WEBP.length))]);
}

export function readPostBody(text: string): {description: string; posters?: string[]} {
  if (text.startsWith(PREFIX) && text.length <= 16384) {
    try {
      const data: unknown = JSON.parse(text.slice(PREFIX.length));
      if (Array.isArray(data) && data.length <= 21 && typeof data[0] === 'string') {
        const [description, ...encoded] = data;
        if (encoded.every(value => typeof value === 'string' && /^UklGR[A-Za-z0-9+/]+={0,2}$/.test(value))) {
          return {description, posters: encoded.map(value => WEBP + value)};
        }
      }
    } catch { /* An older caption can begin with the format marker. */ }
  }
  return {description: text};
}

// Chromium includes an ICC profile even on tiny default-sRGB canvases. Keep
// the opaque VP8 frame in a simple WebP container, without re-encoding it.
function compactWebP(url: string): string {
  const bytes = atob(url.slice(WEBP.length));
  if (bytes.slice(12, 16) !== 'VP8X' || bytes.slice(30, 34) !== 'ICCP') return url;
  const length = (at: number) => bytes.charCodeAt(at) + bytes.charCodeAt(at + 1) * 256
    + bytes.charCodeAt(at + 2) * 65536 + bytes.charCodeAt(at + 3) * 16777216;
  const offset = 38 + length(34) + length(34) % 2;
  if (bytes.slice(offset, offset + 4) !== 'VP8 ') return url;
  const frame = bytes.slice(offset);
  const size = frame.length + 4;
  return WEBP + btoa('RIFF' + String.fromCharCode(size & 255, size >> 8 & 255, size >> 16 & 255, 0) + 'WEBP' + frame);
}

export async function createPostPoster(file: File, budget: number): Promise<string> {
  const canvas = document.createElement('canvas');
  const resize = (width: number, height: number) => {
    const scale = Math.min(1, 320 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
  };
  const draw = (source: CanvasImageSource) => {
    const ctx = canvas.getContext('2d', {alpha: false})!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  };
  if (file.type.startsWith('video/')) {
    const mb = await import('mediabunny');
    const input = new mb.Input({source: new mb.BlobSource(file), formats: mb.ALL_FORMATS});
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw Error('No video track for the post cover.');
      resize(await track.getDisplayWidth(), await track.getDisplayHeight());
      const sink = new mb.CanvasSink(track, {width: canvas.width, height: canvas.height, fit: 'contain'});
      const frame = await sink.getCanvas(await track.getFirstTimestamp());
      if (!frame) throw Error('Unable to read the video cover frame.');
      draw(frame.canvas);
    } finally {
      input.dispose();
    }
  } else {
    const image = await createImageBitmap(file);
    try {
      resize(image.width, image.height);
      draw(image);
    } finally {
      image.close();
    }
  }
  const output = document.createElement('canvas');
  const maxLength = WEBP.length + Math.floor(budget / 3) * 4;
  for (const edge of [320, 240, 160, 96, 64, 40, 24, 16, 8, 4]) {
    if (edge > Math.max(40, Math.sqrt(budget) * 5)) continue;
    const scale = Math.min(1, edge / Math.max(canvas.width, canvas.height));
    output.width = Math.max(1, Math.round(canvas.width * scale));
    output.height = Math.max(1, Math.round(canvas.height * scale));
    const ctx = output.getContext('2d', {alpha: false})!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, output.width, output.height);
    for (const quality of [0.72, 0.4, 0.18]) {
      const url = output.toDataURL('image/webp', quality);
      if (!url.startsWith(WEBP) || url.length > maxLength + 1024) continue;
      const poster = compactWebP(url);
      if (poster.length <= maxLength) return poster;
    }
  }
  throw Error('Unable to create a small post cover.');
}
