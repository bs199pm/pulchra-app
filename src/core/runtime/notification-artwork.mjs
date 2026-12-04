import {decode64, encode64, concat, text} from './browser-utils.mjs';
import {delay} from './browser-utils.mjs';

const MAX_BYTES = 2 * 1024 * 1024;
// Original media follows the same bound as the app's SDK media transfer path.
const MAX_MEDIA_BYTES = 100 * 1024 * 1024;

async function retry(read, signal) {
  for (let attempt=0;;attempt++) {
    signal.throwIfAborted();
    try {const value=await read();signal.throwIfAborted();return value;}
    catch (error) {
      const status=error?.status, code=error?.code ?? error?.error?.code ?? error?.cause?.code;
      const temporary=[408,409,425,429].includes(status) || status>=500
        || ['unavailable','timeout','ETIMEDOUT','ECONNRESET','ECONNREFUSED','EPIPE'].includes(code);
      if (signal.aborted || !temporary || attempt>=2) throw error;
      await delay(attempt===0 ? 250 : 750,undefined,{signal});
    }
  }
}

const uncached = (_owner,_key,signal,read) => read(signal);

/** Account-owned, bounded memory cache. Only successful immutable images are reused. */
export function createNotificationArtwork(options) {
  const entries=new Map();
  let owners=new WeakMap(), nextOwner=0, size=0, controller=new AbortController();
  const reset=()=>{controller.abort();controller=new AbortController();entries.clear();owners=new WeakMap();size=0;};
  const readImage=async (owner,key,signal,read) => {
    signal.throwIfAborted();
    if (!key) return read(signal);
    if (!owners.has(owner)) owners.set(owner,++nextOwner);
    const cacheKey=owners.get(owner)+':'+key;
    let entry=entries.get(cacheKey);
    if (entry) {entries.delete(cacheKey);entries.set(cacheKey,entry);}
    else {
      const scope=controller.signal;
      entry={bytes:0};
      entries.set(cacheKey,entry);
      entry.promise=Promise.resolve().then(()=>read(AbortSignal.any([scope,AbortSignal.timeout(15000)]))).then(image=>{
        scope.throwIfAborted();
        if (entries.get(cacheKey)!==entry) return image;
        if (!image || image.length*2>32*1024*1024) {entries.delete(cacheKey);return image;}
        entry.bytes=image.length*2;size+=entry.bytes;
        while (size>32*1024*1024 || entries.size>128) {
          const [oldKey,old]=entries.entries().next().value;entries.delete(oldKey);size-=old.bytes;
        }
        return image;
      }).catch(error=>{if(entries.get(cacheKey)===entry)entries.delete(cacheKey);throw error;});
    }
    const image=await entry.promise;
    signal.throwIfAborted();
    return image;
  };
  return {load:(value,signal)=>notificationArtwork(value,{...options,signal,readImage}),reset};
}

export function notificationArtworkUrl(bytes, maximumBytes = MAX_BYTES) {
  const type = text(bytes.subarray(0, 4)) === 'RIFF' && text(bytes.subarray(8, 12)) === 'WEBP' ? 'webp'
    : [137, 80, 78, 71, 13, 10, 26, 10].every((value,index) => bytes[index] === value) ? 'png'
    : bytes[0] === 255 && bytes[1] === 216 ? 'jpeg' : undefined;
  return type && bytes.length <= maximumBytes ? `data:image/${type};base64,${encode64(bytes)}` : undefined;
}

function imageBytes(value) {
  if (!value || !/^image\/(png|apng|webp|jpeg)$/u.test(value.media_type)
      || typeof value.content_base64 !== 'string' || value.content_base64.length > Math.ceil(MAX_BYTES / 3) * 4) return;
  const bytes = decode64(value.content_base64);
  if (bytes.length && bytes.length <= MAX_BYTES) return bytes;
}

// Independent images stream as soon as they are ready; one slow asset cannot
// hold back the rest of a visible notification.
export async function* notificationArtwork(value, {open, community, signal, onError = () => {}, readImage = uncached}) {
  const check = () => signal.throwIfAborted();
  check();
  const connection = value.target.direct ? Promise.resolve(null) : retry(community,signal).then(session => {
    check();
    return session.communityId === value.target.communityID && !session.signal.aborted ? session : null;
  });
  connection.catch(() => {});
  async function* one(key, read) {const image = await read();check();if (image) yield {[key]:image};}
  async function* safely(name, stream) {
    try {yield* stream;}
    catch (error) {if (!signal.aborted) onError(name,error);}
  }
  const streams = [
    safely('notification_avatar',one('avatarArtwork',() => avatarArtwork(value,open,signal,readImage))),
    safely('notification_channel_icon',one('artwork',async () => {
      const session=await connection;
      if (session) return channelArtwork(value.target.channelID,session,open,signal,readImage);
    })),
    safely('notification_community_icon',one('communityArtwork',async () => {
      const session=await connection;
      if (!session) return;
      const image=await readImage(session,value.data.communityArtworkRevision ? 'community:'+value.data.communityArtworkRevision : null,signal,async loadSignal=>{
        const combined=AbortSignal.any([loadSignal,session.signal]);
        const bytes=imageBytes(await retry(()=>session.client.asset.get({kind:'read',asset:{kind:'community_icon'}}),combined));
        if (bytes) return notificationArtworkUrl(bytes);
      });
      check();
      if (!session.signal.aborted) return image;
    })),
    safely('notification_emoji',(async function* () {
      const session=await connection;
      if (session) yield* notificationEmojiArtwork(value,session,signal,readImage,onError);
    })()),
  ];
  const pending=new Map();
  const advance=iterator=>pending.set(iterator,iterator.next().then(result=>({iterator,result})));
  for (const stream of streams) advance(stream);
  while (pending.size) {
    const {iterator,result}=await Promise.race(pending.values());
    check();
    if (result.done) pending.delete(iterator);
    else {advance(iterator);yield result.value;}
  }
}

async function avatarArtwork(value,open,signal,readImage) {
  const id=!value.data.anonymous && value.data.sender?.profilePicture?.imageMediaID;
  if (!id) return;
  const host=await open();
  return readImage(host,'avatar:'+id,signal,async signal=>{
  const chunks=[];
  let offset=0,total;
  do {
    signal.throwIfAborted();
    const page=await retry(()=>host.request('social.read_media',{media_id:id,offset,limit:65536}),signal);
    signal.throwIfAborted();
    const bytes=imageBytes(page);
    if (!bytes || bytes.length>65536 || page.offset!==offset || !Number.isSafeInteger(page.total_bytes)
        || page.total_bytes<1 || page.total_bytes>MAX_MEDIA_BYTES || total!==undefined && total!==page.total_bytes
        || offset+bytes.length>page.total_bytes) throw new Error('Invalid avatar media');
    total=page.total_bytes;offset+=bytes.length;chunks.push(bytes);
    if (page.complete!==(offset===total)) throw new Error('Incomplete avatar media');
  } while (offset<total);
  return notificationArtworkUrl(concat(chunks),MAX_MEDIA_BYTES);
  });
}

async function channelArtwork(channelID, session, open, signal,readImage) {
  const check = () => {signal.throwIfAborted(); session.signal.throwIfAborted();};
  check();
  const settings = await retry(()=>session.client.channel.settings({kind:'read', channel_ids:[channelID]}),signal);
  check();
  const icon = settings.rows?.find(row => row.channel_id === channelID)?.icon;
  if (settings.kind !== 'settings' || !/^attachment05_[0-9a-f]{64}$/u.test(icon ?? '')) return;
  // Asset.read(channel_icon) returns a still preview. Resolve the original
  // attachment through the same authorized presentation path as the channel UI.
  const response = await retry(()=>session.client.message.query({contract:'app-api/0.5', message:{kind:'query_request', args:{value:{query:{
    kind:'media_presentation', args:{channel_id:channelID, attachment_id:icon},
  }}}}}),signal);
  check();
  const result = response.message?.args?.value;
  if (result?.kind !== 'media_presentation') return;
  const presentation = result.args.value, total = Number(presentation.byte_length);
  if (!Number.isSafeInteger(total) || total < 1 || total > MAX_MEDIA_BYTES
      || !/^image\/(png|apng|webp|jpeg)$/u.test(presentation.media_type)) return;
  return readImage(session,'channel:'+icon,signal,async loadSignal=>{
  const signal=AbortSignal.any([loadSignal,session.signal]);
  const host = await open(), chunks = [];
  let offset = 0;
  while (offset < total) {
    signal.throwIfAborted();
    const page = await retry(()=>host.request('media.read', {presentation_handle:presentation.presentation_handle, offset, limit:65536}),signal);
    const bytes = imageBytes({...page, media_type:presentation.media_type});
    if (!bytes || bytes.length > 65536 || page.offset !== offset || page.total_bytes !== total
        || offset + bytes.length > total || page.complete !== (offset + bytes.length === total)) throw new Error('Invalid channel icon media');
    chunks.push(bytes); offset += bytes.length;
  }
  return notificationArtworkUrl(concat(chunks), MAX_MEDIA_BYTES);
  });
}

async function* notificationEmojiArtwork(value, session, signal,readImage,onError) {
  // Match the message renderer's shortcodes, excluding URLs, code and escapes.
  const names = [...new Set([...String(value.data.markdown ?? value.data.preview ?? '').slice(0, 2000)
    .matchAll(/https?:\/\/\S+|`+[^`]*`+|\\:[a-zA-Z0-9_]+:|:([a-zA-Z0-9_]+):/gu)]
    .map(match => match[1]).filter(Boolean))].slice(0, 24);
  if (!names.length) return;
  const check = () => {signal.throwIfAborted(); session.signal.throwIfAborted();};
  const read = async request => {check(); const result = await retry(()=>session.client.asset.get(request),signal); check(); return result;};
  const entries = new Map(), cursors = new Set();
  try {
    let after = '';
    do {
      if (cursors.has(after) || cursors.size >= 128) return;
      cursors.add(after);
      const page = await read({kind:'emojis', after});
      for (const row of page.rows) {
        const previous = entries.get(row.id);
        entries.set(row.id, {...row, aliases:[...(previous?.aliases ?? []), ...(row.aliases ?? [])]});
      }
      after = page.next;
    } while (after);
  } catch (error) {check();onError('notification_emoji_directory',error);return;}
  const directory = [...entries.values()].sort((a,b) => a.id.localeCompare(b.id));
  const byName = new Map();
  for (const row of directory) if (!byName.has(row.name)) byName.set(row.name, row.id);
  for (const row of directory) for (const alias of row.aliases) if (!byName.has(alias)) byName.set(alias, row.id);
  const images = {}, loaded = new Map();
  let remaining = MAX_MEDIA_BYTES;
  for (const name of names) {
    const id = byName.get(name); if (!id) continue;
    try {
      if (!loaded.has(id)) {
        const image=await readImage(session,'emoji:'+id,signal,async loadSignal=>{
        const combined=AbortSignal.any([loadSignal,session.signal]);
        const chunks = []; let offset = 0, total;
        do {
          const page = await retry(()=>session.client.asset.get({kind:'emoji_image', emoji_id:id, offset}),combined);
          if (!['image/png','image/apng','image/webp'].includes(page.media_type) || page.offset !== offset
              || !Number.isSafeInteger(page.total) || page.total < 1 || page.total > remaining
              || total !== undefined && total !== page.total || typeof page.chunk !== 'string'
              || page.chunk.length > Math.ceil(240 * 1024 / 3) * 4) throw new Error('Invalid emoji media');
          const bytes = decode64(page.chunk);
          if (!bytes.length || bytes.length > 240 * 1024 || offset + bytes.length > page.total) throw new Error('Invalid emoji chunk');
          total = page.total; offset += bytes.length; chunks.push(bytes);
        } while (offset < total);
        return notificationArtworkUrl(concat(chunks), MAX_MEDIA_BYTES);
        });
        const bytes=image ? decode64(image.split(',')[1]).length : 0;
        if (bytes>remaining) throw new Error('Notification emoji media exceeds its byte limit');
        loaded.set(id,image);
        remaining -= bytes;
      }
      const image = loaded.get(id);
      if (image) {images[name] = image; yield {emojiArtwork:{...images}};}
    } catch (error) {check();onError('notification_emoji',error); /* Unknown or removed emoji stays readable as a shortcode. */}
  }
}
