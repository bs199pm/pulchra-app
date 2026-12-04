import {TestBed} from '@angular/core/testing';
import {OverlayContainer} from '@angular/cdk/overlay';
import {CALL_VOLUME_STORE, CallVolumePreferencesService} from '@core/services/call-volume-preferences.service';
import {CallParticipantVolume} from './call-participant-volume.component';

describe('CallParticipantVolume', () => {
  afterEach(() => TestBed.resetTestingModule());
  it('opens an accessible local volume slider without moderation permission and supports mute, reset and Escape', async () => {
    const write = vi.fn(async () => undefined);
    TestBed.configureTestingModule({providers: [{provide: CALL_VOLUME_STORE, useValue: {read: async () => 150, write}}]});
    const fixture = TestBed.createComponent(CallParticipantVolume);
    fixture.componentRef.setInput('listenerID', 'me'); fixture.componentRef.setInput('participantID', 'bob');
    fixture.componentRef.setInput('participantName', 'Bob');
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button').click(); await fixture.whenStable();
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    const dialog = overlay.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-label')).toBe('Volume for Bob');
    const slider = dialog.querySelector('input')!;
    expect(slider.getAttribute('min')).toBe('0'); expect(slider.getAttribute('max')).toBe('200');
    slider.value = '200'; slider.dispatchEvent(new Event('input')); await fixture.whenStable();
    expect(TestBed.inject(CallVolumePreferencesService).volume('me', 'bob')).toBe(200);
    const button = (text: string) => [...dialog.querySelectorAll('button')].find(value => value.textContent?.includes(text))!;
    button('Mute for me').click(); await fixture.whenStable(); expect(slider.value).toBe('0');
    button('Reset to 100%').click(); await fixture.whenStable(); expect(slider.value).toBe('100');
    dialog.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})); await fixture.whenStable();
    expect(overlay.querySelector('[role="dialog"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('button').getAttribute('aria-expanded')).toBe('false');
    expect(write).toHaveBeenLastCalledWith('me', 'bob', 100);
  });
});
