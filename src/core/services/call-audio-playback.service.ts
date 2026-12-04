import {reportError} from '@core/services/report-error';
import {inject, Injectable, InjectionToken, OnDestroy, signal} from '@angular/core';
import {callVolumePercent} from './call-volume-preferences.service';
import {observeActivityAudio} from './call-activity-audio';

export const CALL_AUDIO_CONTEXT = new InjectionToken<() => AudioContext | null>('CALL_AUDIO_CONTEXT', {
  providedIn: 'root', factory: () => () => typeof AudioContext === 'undefined' ? null : new AudioContext(),
});

export interface CallAudioSink {
  setStream(stream: MediaStream): void;
  setVolume(percent: number): void;
  dispose(): void;
}

/** A single local output context; its gains never enter outgoing WebRTC senders. */
@Injectable({providedIn: 'root'})
export class CallAudioPlaybackService implements OnDestroy {
  private readonly createContext = inject(CALL_AUDIO_CONTEXT);
  private context: AudioContext | null = null;
  private readonly sinks = new Set<CallAudioSink>();
  readonly boostUnavailable = signal(false);
  readonly outputDevice = signal('');
  private soundbite: AudioBufferSourceNode | null = null;
  private soundbiteGeneration = 0;

  async playSoundbite(bytes: Uint8Array<ArrayBuffer>, current: () => boolean = () => true, percent = 100): Promise<void> {
    this.prepare();
    if (!this.context) throw new Error('Audio playback is unavailable.');
    const generation = ++this.soundbiteGeneration;
    const buffer = await this.context.decodeAudioData(bytes.slice().buffer);
    if (buffer.duration > 10 || buffer.duration <= 0) throw new Error('Invalid soundbite duration.');
    if (generation !== this.soundbiteGeneration || !current()) return;
    this.soundbite?.stop();
    const source = this.context.createBufferSource();
    const gain = this.context.createGain(); gain.gain.value = callVolumePercent(percent) / 100;
    source.buffer = buffer; source.connect(gain); gain.connect(this.context.destination);
    source.onended = () => {source.disconnect(); gain.disconnect(); if (this.soundbite === source) this.soundbite = null;};
    this.soundbite = source; source.start();
  }

  stopSoundbite(): void {
    this.soundbiteGeneration++; this.soundbite?.stop(); this.soundbite = null;
  }

  async selectOutput(deviceId: string): Promise<void> {
    this.prepare();
    if (!this.context || !('setSinkId' in this.context)) throw new Error('speaker_selection_unavailable');
    await (this.context as AudioContext & {setSinkId(id: string): Promise<void>}).setSinkId(deviceId);
    this.outputDevice.set(deviceId);
  }

  // Called synchronously by Join, before waiting for microphone permission.
  prepare(): void {
    try {
      if (!this.context || this.context.state === 'closed') this.context = this.createContext();
      this.boostUnavailable.set(this.context === null);
      if (this.context?.state === 'suspended') void this.context.resume().catch((caughtError) => {reportError(caughtError,'call-audio-playback.service.ts:26');return undefined;});
    } catch (caughtError) {reportError(caughtError,'call-audio-playback.service.ts:27'); this.boostUnavailable.set(true); }
  }

  attach(element: HTMLAudioElement): CallAudioSink {
    this.prepare();
    let source: MediaStreamAudioSourceNode | null = null;
    let gain: GainNode | null = null;
    let stream: MediaStream | null = null;
    let volume = 0;
    element.muted = true;
    try {
      if (this.context) {
        gain = this.context.createGain();
        gain.gain.value = 0;
        gain.connect(this.context.destination);
      }
    } catch (caughtError) {reportError(caughtError,'call-audio-playback.service.ts:41');
      gain?.disconnect();
      gain = null;
      this.boostUnavailable.set(true);
    }
    let disposed = false;
    const applyVolume = () => {
      // WebRTC audio goes directly through Web Audio. The HTML element must
      // never provide a second, uncontrolled output alongside this graph.
      element.muted = gain !== null || volume === 0;
      element.volume = Math.min(1, volume);
      if (gain) gain.gain.value = volume;
    };
    const sink: CallAudioSink = {
      setStream: next => {
        if (disposed || stream === next) return;
        source?.disconnect(); source = null;
        stream = next;
        element.muted = true;
        element.srcObject = next;
        if (gain && this.context && next.getAudioTracks().length) {
          try {
            source = this.context.createMediaStreamSource(next);
            source.connect(gain);
          } catch (error) {
            reportError(error, 'call-audio-playback.service.ts:setStream');
            source?.disconnect(); source = null;
            gain.disconnect(); gain = null;
            this.boostUnavailable.set(true);
          }
        }
        applyVolume();
      },
      setVolume: percent => {
        if (disposed) return;
        volume = callVolumePercent(percent) / 100;
        applyVolume();
      },
      dispose: () => {
        if (disposed) return;
        disposed = true;
        element.muted = true;
        element.srcObject = null;
        source?.disconnect();
        gain?.disconnect();
        this.sinks.delete(sink);
      },
    };
    this.sinks.add(sink);
    return sink;
  }

  observeActivity(stream: MediaStream, publish: (levels: number[]) => void): () => void {
    this.prepare();
    return this.context ? observeActivityAudio(this.context, stream, publish) : () => {};
  }

  observeSpeaking(stream: MediaStream, publish: (speaking: boolean, level: number) => void): () => void {
    this.prepare();
    if (!this.context || !stream.getAudioTracks().length) return () => {};
    const analyser = this.context.createAnalyser();
    analyser.fftSize = 1024;
    const source = this.context.createMediaStreamSource(stream);
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let lastActive = 0;
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
      if (rms >= .02) lastActive = performance.now();
      publish(lastActive > 0 && performance.now() - lastActive < 250, Math.min(1, rms * 4));
    }, 100);
    return () => { clearInterval(timer); source.disconnect(); analyser.disconnect(); publish(false, 0); };
  }

  close(): void {
    this.stopSoundbite();
    for (const sink of [...this.sinks]) sink.dispose();
    const context = this.context;
    this.context = null;
    this.outputDevice.set('');
    if (context && context.state !== 'closed') void context.close().catch((caughtError) => {reportError(caughtError,'call-audio-playback.service.ts:75');return undefined;});
  }

  ngOnDestroy(): void { this.close(); }
}
