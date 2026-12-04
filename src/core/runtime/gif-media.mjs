import {concat,text} from './browser-utils.mjs';
// Public GIF presentation only. Never fetch arbitrary hosts or forward credentials.
export function providerUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) throw new Error('Invalid GIF URL');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^(?:(?:www\.)?(?:klipy|giphy|tenor)\.com|gph\.is|media[0-9]*\.(?:giphy|tenor)\.com|i\.giphy\.com|static[12]?\.klipy\.com)$/.test(url.hostname)) {
    throw new Error('Unsupported GIF provider');
  }
  return url;
}

async function boundedBody(response, limit) {
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('GIF response too large');
    chunks.push(chunk);
  }
  return concat(chunks);
}

async function request(url, signal, fetcher) {
  for (let redirects = 0; redirects < 6; redirects++) {
    const response = await fetcher(providerUrl(url), {signal, redirect:'manual'});
    if ([301,302,303,307,308].includes(response.status)) {
      await response.body?.cancel();
      url = new URL(response.headers.get('location'), url).href;
      continue;
    }
    if (!response.ok) {await response.body?.cancel(); throw new Error('GIF provider unavailable');}
    return response;
  }
  throw new Error('Too many GIF redirects');
}

function imageMetadata(html) {
  const metadata = new Map();
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attributes = Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)]
      .map(match => [match[1].toLowerCase(), match[3].replace(/&amp;/g, '&')]));
    metadata.set(attributes.property ?? attributes.name, attributes.content);
  }
  // Only GIFs, never a still thumbnail or an executable provider embed.
  return ['og:image','og:image:url','twitter:image'].map(key => metadata.get(key))
    .find(value => value && /\.gif(?:[?#]|$)/i.test(value));
}

export async function loadGif(value, {signal, fetcher = fetch} = {}) {
  let url = providerUrl(value);
  if (/^(?:www\.)?giphy\.com$/.test(url.hostname)) {
    const id = /^\/(?:gifs|embed)\/(?:[\w-]*-)?([A-Za-z0-9]+)\/?$/.exec(url.pathname)?.[1];
    if (id) url = new URL(`https://media.giphy.com/media/${id}/giphy.gif`);
  }
  // Player URLs describe the same Klipy item as the share page.
  if (url.hostname === 'klipy.com') url.pathname = url.pathname.replace(/\/player\/?$/, '');
  let response = await request(url.href, signal, fetcher);
  if (response.headers.get('content-type')?.includes('text/html')) {
    const image = imageMetadata(text(await boundedBody(response, 2 * 1024 * 1024)));
    if (!image) throw new Error('No GIF in provider page');
    response = await request(image, signal, fetcher);
  }
  const bytes = await boundedBody(response, 20 * 1024 * 1024);
  if (!/^GIF8[79]a$/.test(text(bytes.subarray(0, 6)))) throw new Error('Provider did not return a GIF');
  return bytes;
}
