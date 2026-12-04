import {TestBed} from '@angular/core/testing';
import {CALL_AUDIO_CONTEXT, CallAudioPlaybackService} from './call-audio-playback.service';

describe('CallAudioPlaybackService', () => {
  afterEach(() => TestBed.resetTestingModule());
  it('routes the shared call audio context to the selected speaker and retains selection on failure', async () => {
    const setSinkId = vi.fn(async () => {});
    const context = {state:'running',setSinkId,close:vi.fn(async()=>{})};
    TestBed.configureTestingModule({providers:[{provide:CALL_AUDIO_CONTEXT,useValue:()=>context}]});
    const playback=TestBed.inject(CallAudioPlaybackService);
    await playback.selectOutput('speaker-b');
    expect(setSinkId).toHaveBeenCalledWith('speaker-b'); expect(playback.outputDevice()).toBe('speaker-b');
    setSinkId.mockRejectedValueOnce(new Error('disconnected'));
    await expect(playback.selectOutput('missing')).rejects.toThrow('disconnected');
    expect(playback.outputDevice()).toBe('speaker-b');
  });  it('gives each playback sink independent 0-2 gain and cleans up without stopping remote tracks', () => {
    const gains: Array<{gain: {value: number}; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>}> = [];
    const sources: Array<{connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>}> = [];
    const context = {state: 'running', destination: {}, close: vi.fn(async () => undefined),
      createGain: () => { const gain = {gain: {value: 1}, connect: vi.fn(), disconnect: vi.fn()}; gains.push(gain); return gain; },
      createMediaStreamSource: () => { const source = {connect: vi.fn(), disconnect: vi.fn()}; sources.push(source); return source; },
    };
    TestBed.configureTestingModule({providers: [{provide: CALL_AUDIO_CONTEXT, useValue: () => context}]});
    const playback = TestBed.inject(CallAudioPlaybackService);
    const audioA = document.createElement('audio'); const audioB = document.createElement('audio');
    const stop = vi.fn(); const remote = {getTracks: () => [{stop}], getAudioTracks: () => [{stop}]} as unknown as MediaStream;
    audioA.srcObject = remote;
    const a = playback.attach(audioA); const b = playback.attach(audioB);
    a.setStream(remote); b.setStream(remote);
    a.setVolume(0); b.setVolume(200);
    expect(audioA.muted).toBe(true); expect(gains.map(gain => gain.gain.value)).toEqual([0, 2]);
    a.setVolume(55); expect(audioA.muted).toBe(true); expect(gains[0].gain.value).toBe(.55);
    b.setVolume(900); expect(gains[1].gain.value).toBe(2);
    expect(sources[0].connect).toHaveBeenCalledWith(gains[0]);
    expect(gains[0].connect).toHaveBeenCalledWith(context.destination);
    playback.close();
    expect(audioA.srcObject).toBeNull(); expect(audioB.srcObject).toBeNull();
    expect(sources.every(source => source.disconnect.mock.calls.length === 1)).toBe(true);
    expect(context.close).toHaveBeenCalledOnce(); expect(stop).not.toHaveBeenCalled();
  });
  it('retains local mute and attenuation when audio gain is unavailable', () => {
    TestBed.configureTestingModule({providers: [{provide: CALL_AUDIO_CONTEXT, useValue: () => null}]});
    const playback = TestBed.inject(CallAudioPlaybackService); const audio = document.createElement('audio');
    const sink = playback.attach(audio);
    sink.setVolume(0); expect(audio.muted).toBe(true);
    sink.setVolume(50); expect(audio.volume).toBe(.5);
    sink.setVolume(200); expect(audio.volume).toBe(1); expect(playback.boostUnavailable()).toBe(true);
  });
});
