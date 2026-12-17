export interface VideoEdit {
  start: number;
  end: number;
  longEdge: number;
  compression: number;
  /** Bits per second, or zero to omit the audio track. */
  audioBitrate?: number;
}

export class VideoTooLarge extends Error {
  constructor() { super('Compressed video exceeds 100 MB. Select the video to edit it.'); }
}

export function videoSettings(width: number, height: number, longEdge = 1920, compression = 50) {
  const scale = Math.min(1, longEdge / Math.max(width, height));
  const even = (value: number) => Math.max(2, 2 * Math.round(value * scale / 2));
  const w = even(width), h = even(height);
  const bitrate = Math.round(Math.max(300_000, w * h * 2.5) * 2 ** ((50 - compression) / 25));
  return {width: w, height: h, bitrate};
}

export const AUDIO_BITRATE = 128_000;

export async function hasPostVideoAudio(source: File): Promise<boolean> {
  const mb = await import('mediabunny');
  const input = new mb.Input({source: new mb.BlobSource(source), formats: mb.ALL_FORMATS});
  try {
    return !!await input.getPrimaryAudioTrack();
  } finally {
    input.dispose();
  }
}

export async function encodePostVideo(source: File, limit: number, edit?: VideoEdit,
  progress?: (percent: number) => void, signal?: AbortSignal): Promise<File> {
  const mb = await import('mediabunny');
  const input = new mb.Input({source: new mb.BlobSource(source), formats: mb.ALL_FORMATS});
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error('No video track found.');
    const settings = videoSettings(await video.getDisplayWidth(), await video.getDisplayHeight(),
      edit?.longEdge, edit?.compression);
    const audioBitrate = edit?.audioBitrate ?? AUDIO_BITRATE;
    const mp4 = await mb.canEncodeVideo('avc', settings)
      && (!audioBitrate || !await input.getPrimaryAudioTrack() || await mb.canEncodeAudio('aac', {bitrate: audioBitrate}));
    const target = new mb.BufferTarget();
    const output = new mb.Output({target, format: mp4
      ? new mb.Mp4OutputFormat({fastStart: false}) : new mb.WebMOutputFormat()});
    const conversion = await mb.Conversion.init({
      input, output, tracks: 'primary',
      trim: edit && {start: edit.start, end: edit.end},
      video: {...settings, fit: 'contain', codec: mp4 ? 'avc' : 'vp8', forceTranscode: true},
      audio: audioBitrate === 0 ? {discard: true}
        : {codec: mp4 ? 'aac' : 'opus', bitrate: audioBitrate, forceTranscode: true},
    });
    if (!conversion.isValid || conversion.discardedTracks.some(track => track.reason !== 'discarded_by_user')) {
      throw new Error('Unsupported video or audio format.');
    }
    let exceeded = false;
    const cancel = () => { void conversion.cancel(); };
    target.on('write', ({end}) => {
      if (end > limit && !exceeded) {
        exceeded = true;
        cancel();
      }
    });
    conversion.onProgress = fraction => progress?.(Math.floor(fraction * 100));
    signal?.throwIfAborted();
    signal?.addEventListener('abort', cancel, {once: true});
    try {
      await conversion.execute();
    } catch (error) {
      if (exceeded) throw new VideoTooLarge();
      throw error;
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    signal?.throwIfAborted();
    if (exceeded || (target.buffer && target.buffer.byteLength > limit)) throw new VideoTooLarge();
    if (!target.buffer?.byteLength) throw new Error('No video was encoded.');
    const extension = mp4 ? 'mp4' : 'webm';
    return new File([target.buffer], source.name.replace(/\.[^.]+$/, '') + '.' + extension,
      {type: 'video/' + extension});
  } finally {
    input.dispose();
  }
}
