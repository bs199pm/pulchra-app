/** Sample received call audio locally; never connect a second audible output. */
export function observeActivityAudio(context: AudioContext, stream: MediaStream, publish: (levels: number[]) => void): () => void {
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = .65;
  const bins = new Uint8Array(analyser.frequencyBinCount);
  let source: MediaStreamAudioSourceNode | null = null;
  let frame = 0;
  let last = 0;
  const attach = () => {
    source?.disconnect(); source = null;
    if (stream.getAudioTracks().length) {
      source = context.createMediaStreamSource(stream);
      source.connect(analyser);
    }
  };
  const draw = (time: number) => {
    if (time - last >= 1000 / 60 - 1) {
      last = time;
      analyser.getByteFrequencyData(bins);
      const levels = Array.from({length: 64}, (_, index) => {
        const start = Math.floor(Math.pow(bins.length, index / 64));
        const end = Math.max(start + 1, Math.floor(Math.pow(bins.length, (index + 1) / 64)));
        let total = 0;
        for (let bin = start; bin < end; bin++) total += bins[bin] ?? 0;
        return total / (end - start) / 255;
      });
      publish(levels);
    }
    frame = requestAnimationFrame(draw);
  };
  attach(); stream.addEventListener('addtrack', attach); stream.addEventListener('removetrack', attach);
  frame = requestAnimationFrame(draw);
  return () => {cancelAnimationFrame(frame); stream.removeEventListener('addtrack', attach); stream.removeEventListener('removetrack', attach); source?.disconnect(); analyser.disconnect();};
}
