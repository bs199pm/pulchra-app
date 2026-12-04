import {lookup} from 'node:dns/promises';
import {request} from 'node:https';
import ipaddr from 'ipaddr.js';
import {parse} from 'parse5';

export function publicAddress(address) {
  try {return ipaddr.process(address).range() === 'unicast';} catch {return false;}
}

function webUrl(value, base) {
  const url = new URL(value, base);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 2048) throw new Error('Invalid preview URL');
  url.hash = '';
  return url;
}

async function fetchPublic(value, signal, limit, redirects = 0) {
  const url = webUrl(value);
  const addresses = await lookup(url.hostname, {all:true,verbatim:true});
  if (!addresses.length || addresses.some(({address}) => !publicAddress(address))) throw new Error('Private preview destination');
  signal.throwIfAborted();
  const result = await new Promise((resolve,reject) => {
    const req = request(url, {signal, headers:{'User-Agent':'Pulchra-LinkPreview/1','Accept':'text/html,image/png,image/jpeg,image/webp,image/gif'},
      // Use precisely the checked DNS results for this connection, including redirects.
      lookup:(_hostname, options, callback) => options.all
        ? callback(null,addresses) : callback(null,addresses[0].address,addresses[0].family)}, response => {
      if ([301,302,303,307,308].includes(response.statusCode)) {
        response.destroy(); resolve({redirect:response.headers.location}); return;
      }
      if (response.statusCode !== 200) {response.destroy();reject(new Error('Preview unavailable'));return;}
      const chunks = []; let length = 0;
      response.on('data', chunk => {length += chunk.length;if (length > limit) response.destroy(new Error('Preview too large'));else chunks.push(chunk);});
      response.on('error',reject);
      response.on('end',() => resolve({bytes:Buffer.concat(chunks),type:String(response.headers['content-type'] ?? '').split(';')[0].toLowerCase(),url:url.href}));
    });
    req.on('error',reject);req.end();
  });
  if ('redirect' in result) {
    if (!result.redirect || redirects >= 4) throw new Error('Invalid preview redirect');
    return fetchPublic(webUrl(result.redirect,url).href,signal,limit,redirects+1);
  }
  return result;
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
    while (Buffer.byteLength(result) > limit) result = result.slice(0,-1);
    return result;
  };
  const result = {url,title:bounded(metadata.get('og:title') || metadata.get('twitter:title') || title,300),
    description:bounded(metadata.get('og:description') || metadata.get('twitter:description') || metadata.get('description'),1000)};
  const image = metadata.get('og:image:secure_url') || metadata.get('og:image') || metadata.get('twitter:image');
  try {if (image) result.image = webUrl(image,url).href;} catch { /* Text-only cards are valid. */ }
  return result;
}

export async function resolveLinkPreview(value, signal = AbortSignal.timeout(10000)) {
  const original = webUrl(value).href;
  const page = await fetchPublic(original,signal,1024*1024);
  if (page.type !== 'text/html' && page.type !== 'application/xhtml+xml') return null;
  const preview = previewMetadata(page.bytes.toString('utf8'),page.url);
  // Preserve the actual link in the message; redirects only resolve metadata and relative images.
  preview.url = value;
  if (!preview.title) return null;
  const imageUrl = preview.image; delete preview.image;
  if (imageUrl) {
    try {
      const image = await fetchPublic(imageUrl,signal,4*1024*1024);
      if (['image/png','image/jpeg','image/webp','image/gif'].includes(image.type)) {
        preview.image = `data:${image.type};base64,${image.bytes.toString('base64')}`;
      }
    } catch { /* A failed thumbnail must not prevent sending. */ }
  }
  return preview;
}
