/** Validate the destination without reserializing signed media URLs. */
export function isKlipyMedia(value: unknown): value is string {
  if (typeof value !== 'string' || /[\s<>"']/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && /^static[12]?\.klipy\.com$/.test(url.hostname);
  } catch {return false;}
}

/** Recognize provider media and share links, not arbitrary image URLs. */
export function gifProvider(value: string): 'Klipy' | 'Giphy' | 'Tenor' | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined;
    const host = url.hostname.replace(/^www\./, '');
    if (isKlipyMedia(value) || (host === 'klipy.com' && /^\/gifs\/[\w-]+(?:\/player)?\/?$/.test(url.pathname))) return 'Klipy';
    if ((/^(?:media[0-9]*|i)\.giphy\.com$/.test(host) && /\.gif$/i.test(url.pathname)) ||
        (host === 'giphy.com' && /^\/(?:gifs|embed)\/[\w-]+\/?$/.test(url.pathname)) || host === 'gph.is') return 'Giphy';
    if ((/^media[0-9]*\.tenor\.com$/.test(host) && /\.gif$/i.test(url.pathname)) ||
        (host === 'tenor.com' && /^\/(?:[\w-]+\.gif|view\/[\w-]+)\/?$/.test(url.pathname))) return 'Tenor';
    return undefined;
  } catch {return undefined;}
}
