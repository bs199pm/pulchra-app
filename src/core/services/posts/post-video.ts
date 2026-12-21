import type {AudioSample} from 'mediabunny';

export interface VideoEdit {
  start: number;
  end: number;
  longEdge: number;
  compression: number;
  speed?: number;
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

export interface VideoMeasurement {
  edit: VideoEdit;
  bitrate: number;
  bytes: number;
}

// A completed export of the same frames is a better starting point than a
// requested bitrate, especially when the encoder hit a rate floor or ceiling.
export function estimateVideoEdit(edit: VideoEdit, bitrate: number, previous: VideoMeasurement): number | null {
  const prior = previous.edit;
  if (edit.start !== prior.start || edit.end !== prior.end || edit.longEdge !== prior.longEdge
    || edit.speed !== prior.speed || Math.abs(edit.compression - prior.compression) > 5) return null;
  const seconds = (edit.end - edit.start) / (edit.speed ?? 1);
  const previousAudio = (prior.audioBitrate ?? AUDIO_BITRATE) * seconds / 8;
  const video = Math.max(0, previous.bytes - previousAudio);
  const ratio = video / (previous.bitrate * seconds / 8);
  const scale = Math.abs(ratio - 1) <= .1 ? bitrate / previous.bitrate : 1;
  return Math.round(video * scale + (edit.audioBitrate ?? AUDIO_BITRATE) * seconds / 8);
}

export async function hasPostVideoAudio(source: File): Promise<boolean> {
  const mb = await import('mediabunny');
  const input = new mb.Input({source: new mb.BlobSource(source), formats: mb.ALL_FORMATS});
  try {
    return !!await input.getPrimaryAudioTrack();
  } finally {
    input.dispose();
  }
}

// Resample one block at a time. Rounding absolute frame boundaries prevents
// small fractional errors from accumulating across a long clip.
function retimeAudio(sample: AudioSample, speed: number, Sample: typeof AudioSample): AudioSample | null {
  const {sampleRate, numberOfChannels: channels, numberOfFrames: frames} = sample;
  const start = Math.round(sample.timestamp * sampleRate);
  const first = Math.round(start / speed);
  const count = Math.round((start + frames) / speed) - first;
  if (!count) return null;
  const source = new Float32Array(frames * channels);
  sample.copyTo(source, {format: 'f32', planeIndex: 0});
  const data = new Float32Array(count * channels);
  for (let i = 0; i < count; i++) {
    const position = Math.max(0, (first + i) * speed - start);
    const left = Math.min(frames - 1, Math.floor(position));
    const right = Math.min(frames - 1, left + 1);
    for (let c = 0; c < channels; c++) {
      if (speed < 1) {
        const a = source[left * channels + c];
        data[i * channels + c] = a + (source[right * channels + c] - a) * (position - left);
      } else {
        // Average the covered input frames rather than skipping samples.
        const end = Math.min(frames, position + speed);
        let sum = 0;
        for (let j = left; j < end; j++) {
          sum += source[j * channels + c] * (Math.min(end, j + 1) - Math.max(position, j));
        }
        data[i * channels + c] = sum / (end - position);
      }
    }
  }
  return new Sample({data, format: 'f32', numberOfChannels: channels, sampleRate, timestamp: first / sampleRate});
}

// Progress counts frames sent to the encoder, while the muxer writes completed
// chunks. Sample only on new writes so buffered frames don't pull the rate down.
function sizeProjection(duration: number, mp4: boolean) {
  let previous = 0;
  let lag: number | undefined;
  let firstChunk = 0;
  let estimate: number | undefined;
  return (fraction: number, written: number) => {
    if (written <= previous || fraction <= 0 || fraction >= 1) return estimate;
    previous = written;
    const seconds = duration * fraction;
    // Non-fragmented MP4 interleaves half-second chunks. The first flush
    // includes encoder latency, which varies with frame rate and device.
    if (mp4 && seconds >= .5 && lag === undefined) {
      lag = Math.min(.5, seconds - .5);
      firstChunk = written;
    }
    const sampled = seconds - (lag ?? 0);
    if (sampled < 1.45) return estimate;
    // Once a full GOP has passed, avoid extrapolating an unusually large
    // opening keyframe over the rest of the clip.
    const rate = written / sampled;
    const startup = sampled >= 3 ? Math.max(0, firstChunk - .5 * rate) : 0;
    const projected = written + (written - startup) / sampled * (duration - sampled);
    estimate = estimate === undefined ? projected : .65 * estimate + .35 * projected;
    return Math.max(written, Math.round(estimate));
  };
}

export async function encodePostVideo(source: File, limit: number, edit?: VideoEdit,
  progress?: (percent: number, estimate?: number) => void, signal?: AbortSignal): Promise<File> {
  const mb = await import('mediabunny');
  const input = new mb.Input({source: new mb.BlobSource(source), formats: mb.ALL_FORMATS});
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error('No video track found.');
    const settings = videoSettings(await video.getDisplayWidth(), await video.getDisplayHeight(),
      edit?.longEdge, edit?.compression);
    const speed = edit?.speed ?? 1;
    if (!Number.isFinite(speed) || speed < 0.5 || speed > 4) throw new RangeError('Invalid video speed.');
    // Mediabunny samples the trimmed timeline before our timestamp transform.
    // Keep normal playback untouched and avoid encoding extra frames at higher speeds.
    let frameRate: number | undefined;
    if (speed > 1) {
      const {averagePacketRate} = await video.computePacketStats(120);
      frameRate = Math.min(averagePacketRate || 60, 60) / speed;
    }
    const audioBitrate = edit?.audioBitrate ?? AUDIO_BITRATE;
    const mp4 = await mb.canEncodeVideo('avc', settings)
      && (!audioBitrate || !await input.getPrimaryAudioTrack() || await mb.canEncodeAudio('aac', {bitrate: audioBitrate}));
    const target = new mb.BufferTarget();
    const output = new mb.Output({target, format: mp4
      ? new mb.Mp4OutputFormat({fastStart: false}) : new mb.WebMOutputFormat()});
    signal?.throwIfAborted();
    const conversion = await mb.Conversion.init({
      input, output, tracks: 'primary',
      trim: edit && {start: edit.start, end: edit.end},
      video: {
        ...settings, fit: 'contain', codec: mp4 ? 'avc' : 'vp8', forceTranscode: true, frameRate,
        process: speed === 1 ? undefined : sample => {
          sample.setTimestamp(sample.timestamp / speed);
          sample.setDuration(sample.duration / speed);
          return sample;
        },
      },
      audio: audioBitrate === 0 ? {discard: true}
        : {
          codec: mp4 ? 'aac' : 'opus', bitrate: audioBitrate, forceTranscode: true,
          process: speed === 1 ? undefined : sample => retimeAudio(sample, speed, mb.AudioSample),
        },
    });
    if (!conversion.isValid || conversion.discardedTracks.some(track => track.reason !== 'discarded_by_user')) {
      throw new Error('Unsupported video or audio format.');
    }
    let exceeded = false;
    let written = 0;
    const cancel = () => { void conversion.cancel(); };
    target.on('write', ({end}) => {
      written = Math.max(written, end);
      if (end > limit && !exceeded) {
        exceeded = true;
        cancel();
      }
    });
    const project = edit && sizeProjection((edit.end - edit.start) / speed, mp4);
    conversion.onProgress = fraction => progress?.(Math.floor(fraction * 100), project?.(fraction, written));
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
