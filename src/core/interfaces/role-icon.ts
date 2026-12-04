/** Compressed icon pair: main length (big endian), image bytes, optional WebP still. */
function unpack(value: unknown): {image: Uint8Array; still: Uint8Array} | null {
  if (typeof value !== 'string' || value.length > 8192) return null;
  try {
    const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
    if (bytes.length < 5 || bytes.length > 6144) return null;
    const length = new DataView(bytes.buffer).getUint32(0);
    if (length < 12 || length > bytes.length - 4) return null;
    const image = bytes.slice(4, 4 + length), still = bytes.slice(4 + length);
    const webp = (data: Uint8Array) => String.fromCharCode(...data.slice(0, 4)) === 'RIFF'
      && String.fromCharCode(...data.slice(8, 12)) === 'WEBP';
    const png = (data: Uint8Array) => [137,80,78,71,13,10,26,10].every((n,i) => data[i] === n);
    return (still.length ? png(image) && webp(still) : webp(image)) ? {image, still} : null;
  } catch { return null; }
}
export const isRoleIcon = (value: unknown): value is string => unpack(value) !== null;

export function roleIconUrl(value: string | null | undefined, animate = false): string | null {
  const pair = unpack(value);
  if (!pair) return null;
  const animated = animate && pair.still.length > 0;
  const bytes = !animate && pair.still.length ? pair.still : pair.image;
  const base64 = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
  return `data:image/${animated ? 'apng' : 'webp'};base64,${base64}`;
}
