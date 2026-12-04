/** Angular bundles worker URLs declared in its TypeScript compilation. */
export function createVoiceFrameWorker(): Worker {
  return new Worker(new URL('./central-voice-frames.worker.mjs', import.meta.url), {type: 'module'});
}
