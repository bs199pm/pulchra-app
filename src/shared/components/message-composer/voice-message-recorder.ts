import {computed, signal} from '@angular/core';
import {reportError} from '@core/services/report-error';

export class VoiceMessageRecorder {
  constructor(
    private readonly context: () => string | null,
    private readonly onRecorded: (file: File) => void,
    private readonly onError: (message: string) => void,
  ) {}

  readonly recording = signal<'idle' | 'requesting' | 'recording' | 'stopping'>('idle');
  readonly recordingSeconds = signal(0);
  readonly recordingTime = computed(() => `${Math.floor(this.recordingSeconds() / 60)}:${String(this.recordingSeconds() % 60).padStart(2, '0')}`);
  readonly recordingWaveform = signal<readonly number[]>([]);
  private waveformContext?: AudioContext;
  private waveformSource?: MediaStreamAudioSourceNode;
  private waveformTimer?: ReturnType<typeof setInterval>;
  private recorder?: MediaRecorder;
  private recordingStream?: MediaStream;
  private recordingTimer?: ReturnType<typeof setInterval>;
  private recordingGeneration = 0;
  private showRecordingError(message: string): void {
    this.onError(message);
  }

  async startRecording(): Promise<void> {
    if (!this.context() || this.recording() !== 'idle') return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      this.showRecordingError('Audio recording is unavailable in this browser.');
      return;
    }
    const generation = ++this.recordingGeneration;
    const channelID = this.context();
    this.recording.set('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio: true});
      if (generation !== this.recordingGeneration || channelID !== this.context()) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.recordingStream = stream;
      const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4']
        .find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? {mimeType} : undefined);
      this.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => {
        this.cancelRecording();
        this.showRecordingError('Recording failed. Please try again.');
      };
      recorder.onstop = () => {
        if (generation !== this.recordingGeneration) return;
        this.releaseRecording();
        this.recording.set('idle');
        if (channelID !== this.context()) return;
        const type = recorder.mimeType.split(';')[0];
        const extension = type === 'audio/mp4' ? 'm4a' : type === 'audio/ogg' ? 'ogg' : 'webm';
        const file = new File(chunks, `Audio message.${extension}`, {type});
        if (!file.size) { this.showRecordingError('No audio was captured. Please try again.'); return; }
        this.onRecorded(file);
      };
      recorder.start();
      this.recordingSeconds.set(0);
      this.recording.set('recording');
      this.startWaveform(stream);
      this.recordingTimer = setInterval(() => {
        this.recordingSeconds.update(seconds => seconds + 1);
        if (this.recordingSeconds() >= 300) this.stopRecording();
      }, 1000);
    } catch (error) {
      if (generation !== this.recordingGeneration) return;
      this.cancelRecording();
      this.showRecordingError(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Microphone access was denied. Allow microphone access and try again.'
        : 'Could not access your microphone. Check that it is connected and try again.');
    }
  }

  async restartRecording(): Promise<void> {
    if (this.recording() !== 'recording' || !this.context()) return;
    this.cancelRecording();
    this.recordingSeconds.set(0);
    await this.startRecording();
  }

  stopRecording(): void {
    if (this.recorder?.state !== 'recording') return;
    this.recording.set('stopping');
    clearInterval(this.recordingTimer);
    this.recorder.stop();
    this.recordingStream?.getTracks().forEach(track => track.stop());
  }

  cancelRecording(): void {
    ++this.recordingGeneration;
    this.releaseRecording();
    this.recording.set('idle');
  }

  private startWaveform(stream: MediaStream): void {
    this.recordingWaveform.set([]);
    try {
      const context = new AudioContext();
      this.waveformContext = context;
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      const source = context.createMediaStreamSource(stream);
      this.waveformSource = source;
      source.connect(analyser);
      // Analyze the microphone without connecting it to the speakers.
      void context.resume().catch(() => { if (this.waveformContext === context) this.stopWaveform(); });
      const samples = new Float32Array(analyser.fftSize);
      this.waveformTimer = setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
        const height = Math.max(2, Math.min(24, Math.sqrt(rms) * 60));
        this.recordingWaveform.update(bars => [...bars.slice(-299), height]);
      }, 100);
    } catch (error) {
      this.stopWaveform();
      reportError(error, 'send-message:waveform');
    }
  }

  private stopWaveform(): void {
    clearInterval(this.waveformTimer);
    this.waveformSource?.disconnect();
    this.waveformSource = undefined;
    const context = this.waveformContext;
    this.waveformContext = undefined;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
    this.recordingWaveform.set([]);
  }

  private releaseRecording(): void {
    this.stopWaveform();
    clearInterval(this.recordingTimer);
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    this.recordingStream?.getTracks().forEach(track => track.stop());
    this.recorder = undefined;
    this.recordingStream = undefined;
  }
}
