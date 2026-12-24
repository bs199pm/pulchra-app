import {MAX_MEDIA_FILE_SIZE_BYTES} from '@core/services/media.service';
import {encodePostVideo} from '@core/services/posts/post-video';
import {bitmapToWebp} from '@core/utils/bitmap-to-webp';
import {mediaDuration} from '@core/utils/gallery-duration';

export type StorySelection = {file: File; start: number; end: number} | {file: File};

export async function prepareStoryMedia(selection: StorySelection, signal: AbortSignal, progress?: (percent: number) => void): Promise<File> {
  signal.throwIfAborted();
  const {file} = selection;
  if (!('start' in selection)) {
    if (!file.type.startsWith('image/')) throw new Error('Choose a photo.');
    const photo = file.type === 'image/webp' ? file : await bitmapToWebp(await createImageBitmap(file), file, 2048);
    signal.throwIfAborted();
    return photo;
  }
  const {start, end} = selection;
  if (!(start >= 0 && end > start && end - start <= 60)) throw new Error('Select up to 1 minute of video.');
  const video = await encodePostVideo(file, MAX_MEDIA_FILE_SIZE_BYTES,
    {start, end, longEdge: 1920, compression: 50}, progress, signal);
  if (await mediaDuration(video) > 60_000) throw new Error('The exported video exceeds 1 minute. Shorten the clip slightly.');
  signal.throwIfAborted();
  return video;
}
