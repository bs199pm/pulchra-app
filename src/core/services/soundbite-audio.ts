export const validSoundbiteId = (id: unknown): id is string => typeof id === 'string' && /^sb_[a-f0-9]{28}$/u.test(id);
/** Normalize browser-supported audio to the protocol's bounded mono PCM format. */
export async function soundbiteWav(file: File): Promise<Uint8Array<ArrayBuffer>> {
  if (!file.size || file.size > 20 * 1024 * 1024) throw new Error('Choose an audio file of at most 20 MB.');
  const decoder = new AudioContext();
  try {
    const audio = await decoder.decodeAudioData(await file.arrayBuffer());
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) throw new Error('Choose an audio file with playable audio.');
    const frames = Math.max(1, Math.round(Math.min(audio.duration, 10) * 48000));
    const renderer = new OfflineAudioContext(1, frames, 48000);
    const source = renderer.createBufferSource();
    source.buffer = audio; source.connect(renderer.destination); source.start();
    const samples = (await renderer.startRendering()).getChannelData(0);
    const bytes = new Uint8Array(44 + samples.length * 2), view = new DataView(bytes.buffer);
    const text = (at: number, value: string) => [...value].forEach((char, i) => bytes[at + i] = char.charCodeAt(0));
    text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, 48000, true); view.setUint32(28, 96000, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, samples.length * 2, true);
    samples.forEach((sample, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, sample)) * (sample < 0 ? 32768 : 32767)), true));
    return bytes;
  } finally { await decoder.close(); }
}

export function soundbiteBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  return btoa(binary);
}
