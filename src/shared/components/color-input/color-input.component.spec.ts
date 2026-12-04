import {TestBed} from '@angular/core/testing';
import {FormControl} from '@angular/forms';
import {parseProfileColor} from '@core/utils/profile-color';
import {ColorInputComponent} from './color-input.component';

describe('ColorInputComponent', () => {
  async function setup() {
    const control = new FormControl('rgba(236, 72, 153, 0.5)', {nonNullable: true,
      validators: value => parseProfileColor(value.value) === null ? {color: true} : null});
    const fixture = TestBed.createComponent(ColorInputComponent);
    fixture.componentRef.setInput('control', control);
    fixture.componentRef.setInput('inputId', 'test-color');
    fixture.componentRef.setInput('pickerLabel', 'Choose test color');
    fixture.componentRef.setInput('describedBy', 'test-color-error');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    return {control, fixture, root, text: root.querySelector<HTMLInputElement>('#test-color')!,
      picker: root.querySelector<HTMLInputElement>('input[type="color"]')!};
  }

  it('keeps typed and programmatic changes in sync with the swatch', async () => {
    const {control, fixture, text, picker, root} = await setup();
    expect(text.value).toBe('rgba(236, 72, 153, 0.5)');
    expect(picker.value).toBe('#ec4899');
    expect(root.querySelector<HTMLElement>('.color-input__paint')?.style.background)
      .toBe('rgba(236, 72, 153, 0.5)');
    text.value = 'hsl(120 100% 50%)';
    text.dispatchEvent(new Event('input', {bubbles: true}));
    await fixture.whenStable();
    expect(control.value).toBe('hsl(120 100% 50%)');
    expect(control.dirty).toBe(true);
    expect(picker.value).toBe('#00ff00');
    control.reset('#123456');
    await fixture.whenStable();
    expect(text.value).toBe('#123456');
    expect(picker.value).toBe('#123456');
  });

  it('preserves alpha when choosing a color and follows disabled state', async () => {
    const {control, fixture, text, picker} = await setup();
    picker.value = '#123456';
    picker.dispatchEvent(new Event('input', {bubbles: true}));
    picker.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    expect(text.value).toBe('#12345680');
    expect(control.dirty).toBe(true);
    expect(control.touched).toBe(true);
    control.disable();
    await fixture.whenStable();
    expect(text.disabled).toBe(true);
    expect(picker.disabled).toBe(true);
  });

  it('keeps invalid text editable with a linked error and recovers after correction', async () => {
    const {control, fixture, text, root} = await setup();
    text.value = 'not a color';
    text.dispatchEvent(new Event('input', {bubbles: true}));
    await fixture.whenStable();
    expect(text.value).toBe('not a color');
    expect(control.invalid).toBe(true);
    expect(text.getAttribute('aria-invalid')).toBe('true');
    expect(text.getAttribute('aria-describedby')).toBe('test-color-error');
    expect(root.querySelector('.color-input--invalid')).not.toBeNull();
    text.value = '#ec4899';
    text.dispatchEvent(new Event('input', {bubbles: true}));
    await fixture.whenStable();
    expect(control.valid).toBe(true);
    expect(root.querySelector('.color-input--invalid')).toBeNull();
  });
});
