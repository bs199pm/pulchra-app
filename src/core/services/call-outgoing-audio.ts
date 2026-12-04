// One negotiated audio sender carries microphone and optional screen audio.
// The microphone track's enabled flag remains independent of screen audio.
export class CallOutgoingAudio {
  private closed = false;
  private readonly context = new AudioContext();
  private readonly destination = this.context.createMediaStreamDestination();
  private microphone: MediaStreamAudioSourceNode | null = null;
  private screen: MediaStreamAudioSourceNode | null = null;
  readonly track = this.destination.stream.getAudioTracks()[0];

  async resume(): Promise<void> { await this.context.resume(); }
  setMicrophone(track: MediaStreamTrack | null): void {
    this.microphone?.disconnect();
    this.microphone = track ? this.context.createMediaStreamSource(new MediaStream([track])) : null;
    this.microphone?.connect(this.destination);
  }
  setScreen(track: MediaStreamTrack | null): void {
    this.screen?.disconnect();
    this.screen = track ? this.context.createMediaStreamSource(new MediaStream([track])) : null;
    this.screen?.connect(this.destination);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.microphone?.disconnect(); this.screen?.disconnect(); this.track.stop();
    void this.context.close();
  }
}
