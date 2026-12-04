import {Directive, effect, ElementRef, inject, input, OnDestroy} from '@angular/core';
import {CallAudioPlaybackService, type CallAudioSink} from '@core/services/call-audio-playback.service';
import {CallVolumePreferencesService} from '@core/services/call-volume-preferences.service';

@Directive({selector: 'audio[callPeerAudio]'})
export class CallPeerAudio implements OnDestroy {
  readonly callPeerAudio = input.required<MediaStream>();
  readonly listenerID = input<string | null>(null);
  readonly participantID = input.required<string>();
  private readonly element = inject<ElementRef<HTMLAudioElement>>(ElementRef).nativeElement;
  private readonly playback = inject(CallAudioPlaybackService);
  private readonly preferences = inject(CallVolumePreferencesService);
  private sink: CallAudioSink | null = null;

  constructor() {
    effect(() => {
      const stream = this.callPeerAudio();
      const listener = this.listenerID();
      const percent = listener && this.preferences.ready(listener, this.participantID()) ? this.preferences.volume(listener, this.participantID()) : 0;
      // Muting before attachment prevents a saved local mute from leaking an initial sample.
      this.element.muted = true;
      this.sink ??= this.playback.attach(this.element);
      this.sink.setStream(stream);
      this.sink.setVolume(percent);
    });
  }

  ngOnDestroy(): void { this.sink?.dispose(); }
}
