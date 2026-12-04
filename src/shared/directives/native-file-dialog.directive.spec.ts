import {Component} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {NativeDialogTracker} from '@core/services/native-dialog-tracker';
import {NativeFileDialogDirective} from './native-file-dialog.directive';

@Component({imports: [NativeFileDialogDirective], template: '<input type="file" appNativeFileDialog />'})
class PickerHost {}

describe('browser file dialog focus handoff', () => {
  function setup() {
    const fixture = TestBed.createComponent(PickerHost);
    fixture.detectChanges();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input');
    const tracker = TestBed.inject(NativeDialogTracker);
    // Prevent the unit test from opening an OS dialog; still exercise the host listener.
    input.addEventListener('click', event => event.preventDefault());
    return {fixture, input, tracker};
  }

  for (const outcome of ['change', 'cancel']) {
    it(`exempts picker focus loss and releases it on ${outcome}`, async () => {
      const {input, tracker} = setup();
      input.click();
      expect(tracker.blurExempt()).toBe(true);
      input.dispatchEvent(new Event(outcome));
      await Promise.resolve();
      expect(tracker.blurExempt()).toBe(false);
      input.click();
      expect(tracker.blurExempt()).toBe(true);
      input.dispatchEvent(new Event('cancel'));
      await Promise.resolve();
      expect(tracker.blurExempt()).toBe(false);
    });
  }

  it('does not exempt a later window switch after focus returns', () => {
    const {input, tracker} = setup();
    input.click();
    tracker.windowRegainedFocus();
    expect(tracker.blurExempt()).toBe(false);
  });

  it('releases an abandoned picker when its editor is destroyed', async () => {
    const {fixture, input, tracker} = setup();
    input.click();
    input.click();
    fixture.destroy();
    await Promise.resolve();
    expect(tracker.blurExempt()).toBe(false);
  });
});
