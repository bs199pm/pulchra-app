import {bitmapToWebp} from './bitmap-to-webp';
import {imageDimensionsFromData} from 'image-dimensions';

/** Prepare pixels locally for pickers that preview, crop, or validate an image before upload. */
export async function prepareHeicPhoto(file: File, maxSide = 2048): Promise<File> {
  if (!file.size || file.size > 100 * 1024 * 1024) throw new Error('Choose an image of at most 100 MB.');
  const dimensions = imageDimensionsFromData(new Uint8Array(await file.arrayBuffer()));
  // Full-resolution iPhone photos can be 8064 x 6048 before downscaling.
  if (!dimensions || dimensions.type !== 'heic' || dimensions.width > 16384 || dimensions.height > 16384
      || dimensions.width * dimensions.height > 8192 * 6144) throw new Error('The photo dimensions exceed the image limit.');
  const {heicTo} = await import('heic-to/csp');
  const image = await heicTo({blob: file, type: 'bitmap'});
  return bitmapToWebp(image, file, maxSide);
}
