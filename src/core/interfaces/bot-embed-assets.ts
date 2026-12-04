import {jsonByteLength} from '../services/sdk-json';
import type {BotEmbedNode} from './bot-embed';

export function embedMemberAvatar(node: BotEmbedNode): string | undefined {
  return node.tag === 'img' && node.image && 'asset' in node.image && node.image.asset.kind === 'member_avatar'
    ? node.image.asset.member_id : undefined;
}
export type BotEmbedAsset =
  | {kind:'channel_icon'; channel_id:string}
  | {kind:'member_avatar'; member_id:string}
  | {kind:'community_icon' | 'community_banner' | 'viewer_avatar'}
  | {kind:'emoji'; emoji_id:string};

export function validEmbedAsset(value:unknown): value is BotEmbedAsset {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v=value as Record<string,unknown>, kind=v['kind'];
  const field=kind==='channel_icon'?'channel_id':kind==='member_avatar'?'member_id':kind==='emoji'?'emoji_id':null;
  if (field) {
    const id=v[field];
    return Object.keys(v).sort().join(',')===[field,'kind'].sort().join(',') && typeof id==='string'
      && (field==='emoji_id'? /^ce_[a-f0-9]{28}$/u.test(id):/^[a-f0-9]{64}$/u.test(id) && !/^0+$/u.test(id));
  }
  return (kind==='community_icon' || kind==='community_banner' || kind==='viewer_avatar') && Object.keys(v).join(',')==='kind';
}

export interface EmbedAssetReader {
  load(asset:BotEmbedAsset):Promise<{bytes:Uint8Array;revision:string;mimeType?:'image/webp'|'image/png'|'image/jpeg'} | null>;
  allowed(asset:BotEmbedAsset,revision:string):Promise<boolean>;
}
export function createEmbedAssetReader(call:(request:unknown)=>Promise<unknown>):EmbedAssetReader {
  const request=async(kind:'read'|'describe',asset:BotEmbedAsset)=> {
    const raw=await call({kind,asset});
    if (jsonByteLength(raw)>3*1024*1024) throw new Error('Asset unavailable.');
    const value:unknown=raw;
    if (value===null) return null;
    if (!value || typeof value!=='object' || Array.isArray(value)) throw new Error('Invalid asset.');
    const result=value as Record<string,unknown>;
    if (typeof result['revision']!=='string' || !/^[a-f0-9]{64}$/u.test(result['revision'])) throw new Error('Invalid asset revision.');
    return result;
  };
  return {
    async load(asset) {
      const result=await request('read',asset);
      if (!result) return null;
      const encoded=result['content_base64'];
      if (result['media_type']!=='image/webp' || typeof encoded!=='string' || encoded.length>2796204
        || !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) throw new Error('Invalid asset image.');
      const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
      if (!bytes.length || bytes.length>2097152) throw new Error('Invalid asset image.');
      return {bytes,revision:result['revision'] as string};
    },
    async allowed(asset,revision) {return (await request('describe',asset))?.['revision']===revision;},
  };
}
