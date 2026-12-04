import type {MediaPreviewTransitionOrigin} from './full-size-media-viewer';

/** Keep the return target scoped to this gallery, including repeated attachments in other messages. */
export function mediaTransitionOrigin(host: HTMLElement, ids: readonly string[]): MediaPreviewTransitionOrigin | null {
  const expected = new Set(ids);
  let scope = host;
  if (expected.size > 1) {
    for (let parent = host.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const found = new Set(Array.from(parent.querySelectorAll<HTMLElement>('media-display[data-media-id]'))
        .map(element => element.dataset['mediaId']).filter(id => id && expected.has(id)));
      if (found.size === expected.size) { scope = parent; break; }
    }
  }
  const measure = (target: HTMLElement | undefined): MediaPreviewTransitionOrigin | null => {
    const source = target?.querySelector('img, video');
    if (!target?.isConnected || !(source instanceof HTMLElement)) return null;
    let {left, top, width, height} = source.getBoundingClientRect();
    const naturalWidth = source instanceof HTMLImageElement ? source.naturalWidth : source instanceof HTMLVideoElement ? source.videoWidth : 0;
    const naturalHeight = source instanceof HTMLImageElement ? source.naturalHeight : source instanceof HTMLVideoElement ? source.videoHeight : 0;
    if (naturalWidth && naturalHeight && getComputedStyle(source).objectFit === 'contain') {
      const scale = Math.min(width / naturalWidth, height / naturalHeight);
      left += (width - naturalWidth * scale) / 2;
      top += (height - naturalHeight * scale) / 2;
      width = naturalWidth * scale; height = naturalHeight * scale;
    }
    if (width <= 0 || height <= 0 || top + height <= 0 || left + width <= 0 || top >= innerHeight || left >= innerWidth) return null;
    const radius = getComputedStyle(target).borderRadius;
    const pending = target.closest('.awaiting-replication');
    const appearance = pending ? getComputedStyle(pending) : null;
    return {left, top, width, height, borderRadius: parseFloat(radius) ? radius : getComputedStyle(target.parentElement ?? target).borderRadius,
      opacity: appearance ? Number(appearance.opacity) : 1, filter: appearance?.filter ?? 'grayscale(0)'};
  };
  const initial = measure(host);
  return initial ? {...initial, resolve: id => measure(!id || id === host.dataset['mediaId'] ? host :
    Array.from(scope.querySelectorAll<HTMLElement>('media-display[data-media-id]')).find(element => element.dataset['mediaId'] === id))} : null;
}
