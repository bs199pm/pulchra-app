import {reportError} from '@core/services/report-error';
import {imageDimensionsFromData} from 'image-dimensions';

/** Read container headers only: never mount or decode a concealed image. */
export function imageAspectRatio(bytes: Uint8Array): number | null {
  try {
    const size = imageDimensionsFromData(bytes);
    if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height)
        || size.width <= 0 || size.height <= 0) return null;
    // The upload processor normalizes orientation and strips source metadata.
    return size.width / size.height;
  } catch (caughtError) {reportError(caughtError,'media-aspect-ratio.ts:11');
    return null;
  }
}
