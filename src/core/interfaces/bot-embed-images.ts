import {reportError} from '@core/services/report-error';
import type {BotEmbedNode} from './bot-embed';
import type {BotEmbedAsset, EmbedAssetReader} from './bot-embed-assets';

interface Entry {id: string; asset?:BotEmbedAsset; revision?:string; alt: string; url?: string; busy: boolean; visible: boolean; next: number}

/** Object URLs are owned by one live card and never accepted from authors. */
export function createEmbedImages(
  load: (id: string) => Promise<Uint8Array | null>,
  allowed: (id: string) => Promise<boolean>,
  assets?:EmbedAssetReader,
  communityArtwork?: (kind: 'community_icon' | 'community_banner') => string | null,
) {
  const entries = new Map<HTMLImageElement, Entry>();
  let disposed = false;
  const revoke = (image: HTMLImageElement, entry: Entry) => {
    image.removeAttribute('src');
    if (entry.url) URL.revokeObjectURL(entry.url);
    entry.url = undefined;
  };
  const refresh = async (image: HTMLImageElement, entry: Entry) => {
    if (communityArtwork && (entry.asset?.kind === 'community_icon' || entry.asset?.kind === 'community_banner')) return;
    if (disposed || entry.busy || Date.now() < entry.next || !entry.visible && !entry.url) return;
    entry.busy = true;
    const live = () => !disposed && entries.get(image) === entry;
    try {
      if (entry.url) {
        const access=entry.asset ? await assets?.allowed(entry.asset,entry.revision??'') : await allowed(entry.id);
        if (!access && live()) {revoke(image, entry); image.alt = `Image unavailable: ${entry.alt}`; image.dataset['embedImageState'] = 'error';}
      } else {
        image.alt = `Loading image: ${entry.alt}`; image.setAttribute('aria-busy', 'true');
        const asset=entry.asset ? await assets?.load(entry.asset) : undefined;
        const bytes = entry.asset ? asset?.bytes : await load(entry.id);
        if (!live()) return;
        if (!bytes) {image.alt = `Image unavailable: ${entry.alt}`; image.dataset['embedImageState'] = 'error'; return;}
        entry.revision=asset?.revision;
        entry.url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], {type: asset?.mimeType ?? 'image/webp'}));
        image.src = entry.url; image.alt = entry.alt; image.dataset['embedImageState'] = 'loaded';
      }
    } catch (caughtError) {reportError(caughtError,'bot-embed-images.ts:37');
      if (live()) {revoke(image, entry); image.alt = `Image unavailable: ${entry.alt}`; image.dataset['embedImageState'] = 'error';}
    } finally {
      entry.busy = false; entry.next = Date.now() + (entry.url ? 5000 : 2000);
      if (live()) image.removeAttribute('aria-busy');
    }
  };
  const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(changes => {
    for (const change of changes) {
      const image = change.target as HTMLImageElement, entry = entries.get(image);
      if (entry) {entry.visible = change.isIntersecting; if (entry.visible) void refresh(image, entry);}
    }
  });
  const timer = setInterval(() => {for (const [image, entry] of entries) void refresh(image, entry);}, 1000);
  return {
    update(root: BotEmbedNode, element: (node: BotEmbedNode) => Element | undefined) {
      const retained = new Set<HTMLImageElement>();
      const visit = (node: BotEmbedNode) => {
        if (node.image) {
          const image = element(node) as HTMLImageElement;
          if (!image) return;
          // Attachment dimensions are unavailable until the image decodes.
          // Preserve explicitly sized images and compact icons/avatars.
          image.toggleAttribute('data-embed-image-frame', 'attachment_id' in node.image &&
            !node.styles['height'] && !node.attributes?.['height']);
          retained.add(image);
          const asset='asset' in node.image ? node.image.asset : undefined;
          const id='attachment_id' in node.image ? node.image.attachment_id : JSON.stringify(asset);
          let entry = entries.get(image);
          if (entry && entry.id !== id) {revoke(image, entry); entries.delete(image); entry = undefined;}
          if (!entry) {
            entry = {id, asset, alt: node.image.alt, busy: false, visible: !observer, next: 0};
            entries.set(image, entry); image.alt = `Loading image: ${entry.alt}`; image.decoding = 'async';
            observer?.observe(image); void refresh(image, entry);
          } else {entry.alt = node.image.alt; if (entry.url) image.alt = entry.alt;}
          if (communityArtwork && (asset?.kind === 'community_icon' || asset?.kind === 'community_banner')) {
            const source = communityArtwork(asset.kind);
            if (source && source !== image.getAttribute('src')) image.src = source;
            if (!source) image.removeAttribute('src');
            image.alt = source ? node.image.alt : '';
            image.dataset['embedImageState'] = source ? 'loaded' : 'unavailable';
          }
        }
        node.children.forEach(visit);
      };
      visit(root);
      for (const [image, entry] of entries) if (!retained.has(image)) {observer?.unobserve(image); revoke(image, entry); entries.delete(image);}
    },
    dispose() {
      disposed = true; clearInterval(timer); observer?.disconnect();
      for (const [image, entry] of entries) revoke(image, entry);
      entries.clear();
    },
  };
}
