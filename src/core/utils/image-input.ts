import {bitmapToWebp} from './bitmap-to-webp';
import {prepareHeicPhoto} from './heic-photo';
import {prepareProfileImage} from './profile-image';

// The picker filter, MIME inference, and pre-crop decoder all come from this registry.
const formats = {
  'image/jpeg': {extensions: ['jpg','jpeg']}, 'image/png': {extensions: ['png']},
  'image/apng': {extensions: ['apng']}, 'image/gif': {extensions: ['gif']},
  'image/webp': {extensions: ['webp']}, 'image/avif': {extensions: ['avif'], prepare: prepareAvif},
  'image/svg+xml': {extensions: ['svg'], prepare: prepareProfileImage},
  'image/bmp': {extensions: ['bmp'], prepare: prepareBitmap},
  'image/tiff': {extensions: ['tif','tiff'], prepare: prepareTiff},
  'image/heic': {extensions: ['heic'], prepare: prepareHeicPhoto},
  'image/heif': {extensions: ['heif','hif'], prepare: prepareHeicPhoto},
  'image/x-icon': {extensions: ['ico'], prepare: prepareBitmap},
  'image/vnd.microsoft.icon': {extensions: [], prepare: prepareBitmap},
};
type Mime = keyof typeof formats;
type Format = {extensions: string[]; prepare?: (file: File, maxSide: number) => Promise<File>};
const registry: Record<Mime, Format> = formats;
export const ACCEPTED_IMAGE_MIME_TYPES = Object.keys(formats) as Mime[];
const extensions = new Map(Object.entries(formats).flatMap(([mime, format]) =>
  format.extensions.map(name => [name, mime as Mime] as const)));
export const IMAGE_INPUT_ACCEPT = [...ACCEPTED_IMAGE_MIME_TYPES, ...Array.from(extensions.keys(), ext => '.' + ext)].join(',');

export function imageInputType(name: string, type: string): Mime | undefined {
  if (Object.hasOwn(formats, type)) return type as Mime;
  if (type === 'image/heic-sequence') return 'image/heic';
  if (type === 'image/heif-sequence') return 'image/heif';
  if (type && type !== 'application/octet-stream' && !type.startsWith('image/')) return undefined;
  return extensions.get(name.toLowerCase().match(/\.([^.]+)$/)?.[1] ?? '');
}

export function needsImagePreparation(file: File): boolean {
  const mime = imageInputType(file.name, file.type);
  return !!mime && (mime !== file.type || !!registry[mime].prepare);
}

async function prepareBitmap(file: File, maxSide: number): Promise<File> {
  return bitmapToWebp(await createImageBitmap(file), file, maxSide);
}

async function prepareAvif(file: File, maxSide: number): Promise<File> {
  // Sequence containers go to the frame-aware host decoder.
  const header = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  if (header.length < 16) throw new Error('Invalid AVIF image.');
  const end = Math.min(new DataView(header.buffer).getUint32(0), header.length);
  for (let i = 8; i + 4 <= end; i += 4) {
    if (String.fromCharCode(...header.subarray(i, i + 4)) === 'avis') return file;
  }
  return prepareBitmap(file, maxSide);
}

async function prepareTiff(file: File, maxSide: number): Promise<File> {
  const data = await file.arrayBuffer();
  const {default: tiff} = await import('utif2');
  const pages = tiff.decode(data).filter(page => page.t256 && page.t257);
  if (pages.length !== 1) throw new Error('Choose a single-page TIFF image.');
  const page = pages[0];
  const width = page.t256[0], height = page.t257[0];
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width > 16384 || height > 16384 || width * height > 8192 * 6144) throw new Error('The photo dimensions exceed the image limit.');
  tiff.decodeImage(data, page);
  const pixels = new ImageData(width, height);
  pixels.data.set(tiff.toRGBA8(page));
  return bitmapToWebp(await createImageBitmap(pixels), file, maxSide);
}

/** Produce a previewable input. Keep animated sources intact for host normalization. */
export async function prepareImageInput(file: File, maxSide = 2048): Promise<File> {
  const mime = imageInputType(file.name, file.type);
  if (!mime) return file;
  if (mime !== file.type) file = new File([file], file.name, {type: mime, lastModified: file.lastModified});
  const prepare = registry[mime].prepare;
  if (!prepare) return file;
  if (!file.size || file.size > 100 * 1024 * 1024) throw new Error('Choose an image of at most 100 MB.');
  return prepare(file, maxSide);
}
