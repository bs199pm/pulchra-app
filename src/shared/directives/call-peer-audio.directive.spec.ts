import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {CALL_AUDIO_CONTEXT} from '@core/services/call-audio-playback.service';
import {CALL_VOLUME_STORE, CallVolumePreferencesService} from '@core/services/call-volume-preferences.service';
import {CallPeerAudio} from './call-peer-audio.directive';

@Component({imports: [CallPeerAudio], template: '<audio autoplay [callPeerAudio]="stream()" [listenerID]="owner()" participantID="bob"></audio>'})
class Host {
  readonly stream = signal({getAudioTracks: () => [{}]} as MediaStream);
  readonly owner = signal<string | null>('me');
}

describe('CallPeerAudio', () => {
  afterEach(() => TestBed.resetTestingModule());
  it('waits for saved mute, applies live gain, and reuses the audio graph across track changes', async () => {
    let loaded!: (value: number) => void;
    const gain = {gain: {value: 1}, connect: vi.fn(), disconnect: vi.fn()};
    const source = {connect: vi.fn(), disconnect: vi.fn()};
    const createSource = vi.fn(() => source);
    TestBed.configureTestingModule({providers: [
      {provide: CALL_VOLUME_STORE, useValue: {read: () => new Promise<number>(resolve => { loaded = resolve; }), write: async () => undefined}},
      {provide: CALL_AUDIO_CONTEXT, useValue: () => ({state: 'running', createGain: () => gain, createMediaStreamSource: createSource, destination: {}, close: async () => undefined})},
    ]});
    const fixture = TestBed.createComponent(Host); await fixture.whenStable();
    const audio: HTMLAudioElement = fixture.nativeElement.querySelector('audio');
    expect(audio.muted).toBe(true); expect(gain.gain.value).toBe(0);
    loaded(0); await fixture.whenStable(); expect(audio.muted).toBe(true);
    TestBed.inject(CallVolumePreferencesService).setVolume('me', 'bob', 200); await fixture.whenStable();
    expect(gain.gain.value).toBe(2); expect(audio.muted).toBe(true);
    fixture.componentInstance.stream.set({getAudioTracks: () => [{}]} as MediaStream); await fixture.whenStable();
    expect(createSource).toHaveBeenCalledTimes(2); expect(gain.gain.value).toBe(2);
    fixture.componentInstance.owner.set(null); await fixture.whenStable(); expect(audio.muted).toBe(true);
    fixture.destroy(); expect(source.disconnect).toHaveBeenCalledTimes(2); expect(audio.srcObject).toBeNull();
  });
});
