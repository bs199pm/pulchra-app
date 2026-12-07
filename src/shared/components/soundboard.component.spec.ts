import {CentralHostError} from '@pulchra/standard-library/browser';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {CommunitySoundbiteService} from '@core/services/community-soundbite.service';
import {CallAudioPlaybackService} from '@core/services/call-audio-playback.service';
import {NativeDialogTracker} from '@core/services/native-dialog-tracker';
import {SoundboardComponent} from './soundboard.component';

describe('Soundboard upload dialogs', () => {
  it('recovers previews without repeating a successful catalog read and cancels on close',async()=>{
    vi.useFakeTimers();
    const entries=signal([{id:'sound',name:'chime'}]),refresh=vi.fn().mockResolvedValue(undefined);
    const getMedia=vi.fn().mockRejectedValueOnce(new CentralHostError('unavailable')).mockResolvedValue({audio:new Uint8Array([1]),image:''});
    TestBed.configureTestingModule({providers:[
      {provide:CommunitySoundbiteService,useValue:{scopeToken:signal(0),available:signal(true),entries,images:signal(new Map()),refresh,getMedia}},
      {provide:CallAudioPlaybackService,useValue:{}},
    ]});
    const fixture=TestBed.createComponent(SoundboardComponent);
    try{
      TestBed.tick();await vi.advanceTimersByTimeAsync(1000);TestBed.tick();
      expect(getMedia).toHaveBeenCalledTimes(2);expect(refresh).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(300000);expect(getMedia).toHaveBeenCalledTimes(2);
      getMedia.mockRejectedValue(new CentralHostError('unavailable'));
      entries.set([{id:'next',name:'next'}]);TestBed.tick();await vi.advanceTimersByTimeAsync(0);
      fixture.destroy();const count=getMedia.mock.calls.length;
      await vi.advanceTimersByTimeAsync(300000);expect(getMedia).toHaveBeenCalledTimes(count);
    }finally{fixture.destroy();vi.useRealTimers();}
  });
  it('recovers a failed catalog without an event and keeps successful thumbnails idle',async()=>{
    vi.useFakeTimers();
    const entries=signal<{id:string;name:string}[]>([]),refresh=vi.fn().mockRejectedValueOnce(new CentralHostError('unavailable')).mockResolvedValue(undefined);
    const getMedia=vi.fn().mockResolvedValue({audio:new Uint8Array([1]),image:''});
    TestBed.configureTestingModule({providers:[
      {provide:CommunitySoundbiteService,useValue:{scopeToken:signal(0),available:signal(true),entries,images:signal(new Map()),refresh,getMedia}},
      {provide:CallAudioPlaybackService,useValue:{}},
    ]});
    const fixture=TestBed.createComponent(SoundboardComponent);TestBed.tick();await vi.advanceTimersByTimeAsync(0);
    try{
      await vi.advanceTimersByTimeAsync(1000);TestBed.tick();expect(refresh).toHaveBeenCalledTimes(2);
      const count=refresh.mock.calls.length;await vi.advanceTimersByTimeAsync(300000);expect(refresh).toHaveBeenCalledTimes(count);
      entries.set([{id:'sound',name:'chime'}]);TestBed.tick();await vi.advanceTimersByTimeAsync(0);
      expect(getMedia).toHaveBeenCalledWith('sound');expect(refresh).toHaveBeenCalledTimes(count);
      fixture.destroy();entries.set([{id:'late',name:'late'}]);TestBed.tick();expect(getMedia).not.toHaveBeenCalledWith('late');
    }finally{fixture.destroy();vi.useRealTimers();}
  });

  it('offers a visible preview that plays locally without sending to the call', async () => {
    const audio = new Uint8Array([1, 2, 3]);
    const playback = {prepare: vi.fn(), playSoundbite: vi.fn().mockResolvedValue(undefined)};
    TestBed.configureTestingModule({providers: [
      {provide: CommunitySoundbiteService, useValue: {
        scopeToken: signal(0), available: signal(true), entries: signal([{id: 'sound', name: 'chime'}]),
        images: signal(new Map()), refresh: async () => {}, getMedia: async () => ({audio}),
      }},
      {provide: CallAudioPlaybackService, useValue: playback},
    ]});
    const fixture = TestBed.createComponent(SoundboardComponent);
    fixture.componentRef.setInput('management', true);
    const send = vi.fn();
    fixture.componentInstance.play.subscribe(send);
    await fixture.whenStable();
    const preview: HTMLButtonElement = fixture.nativeElement.querySelector('[aria-label="Preview chime"]');
    expect(preview.textContent).toContain('Preview');
    preview.click();
    await fixture.whenStable();
    expect(playback.prepare).toHaveBeenCalled();
    expect(playback.playSoundbite).toHaveBeenCalledWith(audio, expect.any(Function));
    expect(send).not.toHaveBeenCalled();
  });

  it('opens management uploads in a dialog while retaining the table, and discards cancelled drafts', async () => {
    TestBed.configureTestingModule({providers: [
      {provide: CommunitySoundbiteService, useValue: {
        scopeToken: signal(0), available: signal(true), entries: signal([]),
        images: signal(new Map()), refresh: async () => {},
      }},
      {provide: CallAudioPlaybackService, useValue: {}},
    ]});
    const fixture = TestBed.createComponent(SoundboardComponent);
    fixture.componentRef.setInput('management', true);
    fixture.componentRef.setInput('canManage', true);
    await fixture.whenStable();
    const open = async () => {
      fixture.nativeElement.querySelector('header button[aria-label="Add soundbite"]').click();
      await fixture.whenStable();
    };
    await open();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Add soundbite');
    expect(fixture.nativeElement.querySelector('table')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('form')).toBeNull();
    const name = dialog.querySelector<HTMLInputElement>('[aria-label="Soundbite name"]')!;
    name.value = 'draft';
    name.dispatchEvent(new Event('input', {bubbles: true}));
    await fixture.whenStable();
    const input = dialog.querySelector<HTMLInputElement>('input[type=file]')!;
    input.addEventListener('click', event => event.preventDefault());
    input.click();
    expect(TestBed.inject(NativeDialogTracker).blurExempt()).toBe(true);
    input.dispatchEvent(new Event('cancel'));
    await fixture.whenStable();
    expect(TestBed.inject(NativeDialogTracker).blurExempt()).toBe(false);
    [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === 'Cancel')!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
    await open();
    expect(document.querySelector<HTMLInputElement>('[role="dialog"] [aria-label="Soundbite name"]')!.value).toBe('');
  });

  for (const label of ['Audio file (up to 10 seconds)', 'Image (optional)']) {
    for (const outcome of ['change', 'cancel']) {
      it(`exempts ${label} focus loss until ${outcome}`, async () => {
        TestBed.configureTestingModule({providers: [
          {provide: CommunitySoundbiteService, useValue: {
            scopeToken: signal(0), available: signal(true), entries: signal([]),
            images: signal(new Map()), refresh: async () => {},
          }},
          {provide: CallAudioPlaybackService, useValue: {}},
        ]});
        const fixture = TestBed.createComponent(SoundboardComponent);
        await fixture.whenStable();
        fixture.nativeElement.querySelector('[aria-label="Add soundbite"]').click();
        await fixture.whenStable();
        const input: HTMLInputElement = fixture.nativeElement.querySelector(`input[aria-label="${label}"]`);
        // Exercise the real input listener without opening an OS modal in the unit runner.
        input.addEventListener('click', event => event.preventDefault());
        const tracker = TestBed.inject(NativeDialogTracker);
        input.click();
        expect(tracker.blurExempt()).toBe(true);
        input.dispatchEvent(new Event(outcome));
        await fixture.whenStable();
        expect(tracker.blurExempt()).toBe(false);
      });
    }
  }
});
