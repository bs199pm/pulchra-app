import {parse} from 'parse5';
import {encode64,text} from './browser-utils.mjs';
function webUrl(value, base) {
  const url = new URL(value, base);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 2048) throw new Error('Invalid preview URL');
  url.hash = '';
  return url;
}

async function fetchPublic(value, signal, limit, fetcher, redirects=0) {
  const url=webUrl(value);
  const response=await fetcher(url,{signal,limit});
  if([301,302,303,307,308].includes(response.status)) {
    if(redirects>=5)throw new Error('Too many redirects');
    return fetchPublic(webUrl(response.headers.get('location'),url).href,signal,limit,fetcher,redirects+1);
  }
  if(!response.ok)throw new Error('Preview unavailable');
  return {type:response.headers.get('content-type')?.split(';')[0],bytes:new Uint8Array(await response.arrayBuffer()),url:url.href};
}

export function previewMetadata(html, url) {
  const metadata = new Map(); let title = '';
  const walk = node => {
    if (node.tagName === 'meta') {
      const attrs = Object.fromEntries(node.attrs.map(({name,value})=>[name,value]));
      const key = attrs.property || attrs.name;
      if (!metadata.has(key)) metadata.set(key,attrs.content);
    }
    if (node.tagName === 'title') title = (node.childNodes ?? []).map(node=>node.value ?? '').join('');
    for (const child of node.childNodes ?? []) walk(child);
  };
  walk(parse(html));
  const bounded = (value,limit) => {
    let result = String(value ?? '').replace(/\s+/g,' ').trim();
    while (new TextEncoder().encode(result).length > limit) result = result.slice(0,-1);
    return result;
  };
  const result = {url,title:bounded(metadata.get('og:title') || metadata.get('twitter:title') || title,300),
    description:bounded(metadata.get('og:description') || metadata.get('twitter:description') || metadata.get('description'),1000)};
  const image = metadata.get('og:image:secure_url') || metadata.get('og:image') || metadata.get('twitter:image');
  try {if (image) result.image = webUrl(image,url).href;} catch { /* Text-only cards are valid. */ }
  return result;
}

export async function resolveLinkPreview(value, signal, fetcher) {
  const original = webUrl(value).href;
  const page = await fetchPublic(original,signal,1024*1024,fetcher);
  if (page.type !== 'text/html' && page.type !== 'application/xhtml+xml') return null;
  const preview = previewMetadata(text(page.bytes),page.url);
  // Preserve the actual link in the message; redirects only resolve metadata and relative images.
  preview.url = value;
  if (!preview.title) return null;
  const imageUrl = preview.image; delete preview.image;
  if (imageUrl) {
    try {
      const image = await fetchPublic(imageUrl,signal,4*1024*1024,fetcher);
      if (['image/png','image/jpeg','image/webp','image/gif'].includes(image.type)) {
        preview.image = `data:${image.type};base64,${encode64(image.bytes)}`;
      }
    } catch { /* A failed thumbnail must not prevent sending. */ }
  }
  return preview;
}
