import {TestBed} from '@angular/core/testing';
import {FormControl} from '@angular/forms';
import {SurfaceEditorComponent, surfaceGradient} from './surface-editor.component';

describe('SurfaceEditorComponent', () => {
  it('reads nested CSS colors and positioned stops without splitting color channels', () => {
    const layer = surfaceGradient('linear-gradient(45deg, rgba(255, 0, 0, 0.5) 0%, #0000ff 100%)');
    expect(layer?.angle).toBe(45);
    expect(layer?.stops).toEqual([{color:'#ff000080',position:0},{color:'#0000ff',position:100}]);
  });
  it('leaves unsupported or ambiguous CSS to the advanced editor', () => {
    for (const css of ['radial-gradient(red, blue)', 'linear-gradient(red 20%, green, blue 100%)',
      'linear-gradient(red 70%, blue 30%)', 'linear-gradient(red, blue), linear-gradient(white, black)']) {
      expect(surfaceGradient(css)).toBeNull();
    }
  });
  it('loads saved opacity before the first edit', async () => {
    const fixture = TestBed.createComponent(SurfaceEditorComponent);
    fixture.componentRef.setInput('control', new FormControl('#123456ff', {nonNullable:true}));
    fixture.componentRef.setInput('inputId','solid-surface');
    fixture.componentRef.setInput('label','Solid surface');
    await fixture.whenStable();
    expect(fixture.componentInstance.opacity()).toBe(100);
  });
  it('does not rewrite loaded CSS and follows external resets', async () => {
    const control = new FormControl('linear-gradient(rgba(0,0,0,0.2), #00000088)', {nonNullable:true});
    const writes = vi.fn(); control.valueChanges.subscribe(writes);
    const fixture = TestBed.createComponent(SurfaceEditorComponent);
    fixture.componentRef.setInput('control',control);
    fixture.componentRef.setInput('inputId','test-surface');
    fixture.componentRef.setInput('label','Test surface');
    await fixture.whenStable();
    expect(fixture.componentInstance.mode()).toBe('gradient');
    expect(writes).not.toHaveBeenCalled();
    expect(control.pristine).toBe(true);
    control.setValue('none'); await fixture.whenStable();
    expect(fixture.componentInstance.mode()).toBe('none');
    control.setValue('radial-gradient(red, blue)'); await fixture.whenStable();
    expect(fixture.componentInstance.mode()).toBe('custom');
    expect(control.value).toBe('radial-gradient(red, blue)');
  });
});
