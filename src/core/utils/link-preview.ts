import {linkPreview} from '../runtime/client.mjs';
import {SERVER_CONFIGURATION_PREFIX} from './server-configuration-link';
import {gifProvider} from './gif-links';

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  image_attachment_index: number | null;
}
export interface LinkPreviewDraft {
  preview: LinkPreview;
  image?: File;
  imageUrl?: string;
}

export function firstPreviewUrl(text: string): string | undefined {
  const plain = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/gu,'');
  return [...plain.matchAll(/https:\/\/[^\s<>"']+/gu)].map(match=>match[0].replace(/[),.!?;]+$/u,''))
    .find(url => !url.startsWith(SERVER_CONFIGURATION_PREFIX) && !gifProvider(url) && safePreviewUrl(url));
}

export function safePreviewUrl(value: string): boolean {
  try {const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && !url.port && value.length <= 2048;} catch {return false;}
}

export function readLinkPreview(value: unknown, body: string, attachments: readonly unknown[]): LinkPreview | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const p = value as LinkPreview;
  const bytes = (text: string) => new TextEncoder().encode(text).length;
  if (typeof p.url !== 'string' || !safePreviewUrl(p.url) || !body.includes(p.url)
    || typeof p.title !== 'string' || !p.title.trim() || bytes(p.title) > 300
    || typeof p.description !== 'string' || bytes(p.description) > 1000
    || p.image_attachment_index !== null && (!Number.isInteger(p.image_attachment_index)
      || p.image_attachment_index < 0 || p.image_attachment_index >= attachments.length)) return undefined;
  return {url:p.url,title:p.title,description:p.description,image_attachment_index:p.image_attachment_index};
}

export async function fetchPreviewDraft(url: string, signal: AbortSignal): Promise<LinkPreviewDraft | null> {
  const value = await linkPreview(url,signal).catch(()=>null);
  if (!value) return null;
  const preview = readLinkPreview({...value,image_attachment_index:null},url,[]);
  if (!preview) return null;
  const result: LinkPreviewDraft = {preview};
  if (typeof value.image === 'string' && /^data:image\/(?:png|jpeg|webp|gif);base64,/u.test(value.image)) {
    try {
      const [header, encoded] = value.image.split(',', 2);
      const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
      const source = new Blob([bytes], {type: header.slice(5, -7)});
      const bitmap = await createImageBitmap(source);
      try {
        if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 40_000_000) return result;
        const scale = Math.min(1,640/Math.max(bitmap.width,bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1,Math.round(bitmap.width*scale)); canvas.height = Math.max(1,Math.round(bitmap.height*scale));
        canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height);
        const blob = await new Promise<Blob | null>(resolve=>canvas.toBlob(resolve,'image/webp',0.8));
        if (blob && !signal.aborted) {result.image = new File([blob],'link-preview.webp',{type:blob.type}); result.imageUrl = canvas.toDataURL('image/webp',0.8);}
      } finally {bitmap.close();}
    } catch { /* Send text-only metadata if thumbnail decoding fails. */ }
  }
  signal.throwIfAborted();
  return result;
}
