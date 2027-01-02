import {TestBed} from '@angular/core/testing';
import {GradientEditorComponent, gradientLayersForm} from './gradient-editor.component';

describe('GradientEditorComponent', () => {
  async function setup() {
    const fixture = TestBed.createComponent(GradientEditorComponent);
    const layers = gradientLayersForm();
    fixture.componentRef.setInput('layers', layers);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const ramp = root.querySelector<HTMLElement>('.gradient-ramp')!;
    vi.spyOn(ramp, 'getBoundingClientRect').mockReturnValue({left: 100, top: 100, width: 400, height: 40} as DOMRect);
    return {fixture, layers, root, ramp};
  }

  it('shows short Spartan tooltips for gradient layer actions', async () => {
    const {fixture, root} = await setup();
    fixture.componentInstance.addLayer();
    fixture.componentInstance.addLayer();
    await fixture.whenStable();
    const actions = root.querySelectorAll('.gradient-layer-actions')[1];
    expect(actions.querySelector('[title]')).toBeNull();
    const hover = async (label: string, text: string) => {
      const button = actions.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
      button.dispatchEvent(new PointerEvent('pointerenter', {pointerType: 'mouse'}));
      await vi.waitFor(() => {
        const tooltip = document.getElementById(button.getAttribute('aria-describedby') ?? '');
        expect(tooltip?.textContent?.trim()).toBe(text);
      }, {timeout: 2000});
      button.dispatchEvent(new PointerEvent('pointerleave', {pointerType: 'mouse'}));
      return button;
    };
    const lock = 'Lock layer 2 during randomization';
    const visibility = 'Layer 2 preview visibility';
    (await hover(lock, 'Lock layer')).click();
    await fixture.whenStable();
    await hover(lock, 'Unlock layer');
    (await hover(visibility, 'Hide in preview')).click();
    await fixture.whenStable();
    await hover(visibility, 'Show in preview');
    await hover('Move layer 2 up', 'Move up');
    await hover('Move layer 2 down', 'Move down');
    await hover('Remove layer 2', 'Remove layer');
  }, 15000);

  it('toggles preview visibility without changing the form and follows layers when reordered', async () => {
    const {fixture, layers, root} = await setup();
    fixture.componentInstance.addLayer();
    await fixture.whenStable();
    layers.markAsPristine();
    const original = layers.getRawValue();
    const first = layers.at(0);
    const details = root.querySelector('details')!;
    const open = details.open;
    root.querySelector<HTMLButtonElement>('[aria-label="Layer 1 preview visibility"]')!.click();
    await fixture.whenStable();
    expect(details.open).toBe(open);
    expect(layers.pristine).toBe(true);
    expect(layers.getRawValue()).toEqual(original);
    expect(fixture.componentInstance.preview()['background-image']!.split('linear-gradient')).toHaveLength(2);
    fixture.componentInstance.moveLayer(0, 1);
    await fixture.whenStable();
    expect(layers.at(1)).toBe(first);
    expect(root.querySelector('[aria-label="Layer 2 preview visibility"]')!.getAttribute('aria-pressed')).toBe('false');
    root.querySelector<HTMLButtonElement>('[aria-label="Layer 1 preview visibility"]')!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.preview()['background-image']).toBe('none');
    root.querySelector<HTMLButtonElement>('[aria-label="Layer 2 preview visibility"]')!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.preview()['background-image']).toContain('linear-gradient');
  });

  function pointer(target: HTMLElement, type: string, x: number, y = 120) {
    target.setPointerCapture ??= vi.fn();
    target.hasPointerCapture ??= () => true;
    target.releasePointerCapture ??= vi.fn();
    const event = new MouseEvent(type, {bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0});
    Object.defineProperties(event, {pointerId: {value: 1}, isPrimary: {value: true}});
    target.dispatchEvent(event);
  }

  it('adds at the click, drags across other stops, clamps at edges, and stops on cancellation', async () => {
    const {fixture, layers, root} = await setup();
    const bar = root.querySelector<HTMLElement>('.gradient-ramp-add')!;
    pointer(bar, 'pointerdown', 200);
    pointer(bar, 'pointerup', 200);
    await fixture.whenStable();
    const stops = layers.at(0).controls.stops;
    expect(stops.length).toBe(4);
    const inserted = stops.at(3);
    expect(inserted.controls.position.value).toBe(25);
    expect(inserted.controls.color.value).not.toBe('#ffffff');
    expect(layers.dirty).toBe(true);
    const handle = root.querySelector<HTMLElement>('#gradient-handle-0-3')!;
    pointer(handle, 'pointerdown', 200);
    pointer(handle, 'pointermove', 420);
    await fixture.whenStable();
    expect(inserted.controls.position.value).toBe(80);
    expect(root.querySelector('#gradient-handle-0-3')).toBe(handle);
    expect(root.querySelector<HTMLInputElement>('#gradient-position-0-3')!.value).toBe('80');
    pointer(handle, 'pointermove', 700);
    expect(inserted.controls.position.value).toBe(100);
    pointer(handle, 'pointermove', 0);
    expect(inserted.controls.position.value).toBe(0);
    pointer(handle, 'pointercancel', 0);
    pointer(handle, 'pointermove', 300);
    expect(inserted.controls.position.value).toBe(0);
  });

  it('supports keyboard positioning, selecting overlapping stops, removal, and the stop limit', async () => {
    const {fixture, layers, root} = await setup();
    const handle = root.querySelector<HTMLElement>('#gradient-handle-0-1')!;
    handle.focus();
    handle.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', shiftKey: true, bubbles: true}));
    await fixture.whenStable();
    expect(layers.at(0).controls.stops.at(1).controls.position.value).toBe(67);
    expect(root.querySelector('#gradient-position-0-1')).not.toBeNull();
    const bar = root.querySelector<HTMLElement>('.gradient-ramp-add')!;
    for (let i = 0; i < 9; i++) bar.click();
    await fixture.whenStable();
    expect(layers.at(0).controls.stops.length).toBe(10);
    expect(root.querySelectorAll('.gradient-stop-handle').length).toBe(10);
    expect(bar.getAttribute('aria-disabled')).toBe('true');
    root.querySelector<HTMLElement>('#gradient-handle-0-4')!.focus();
    await fixture.whenStable();
    expect(root.querySelector('#gradient-color-0-4')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[aria-label="Remove layer 1 stop 5"]')!.click();
    await fixture.whenStable();
    expect(layers.at(0).controls.stops.length).toBe(9);
    expect(bar.getAttribute('aria-disabled')).toBe('false');
  });

  it.runIf(typeof ResizeObserver !== 'undefined')('insets the dial in the angle field and matches its text color', async () => {
    const {root} = await setup();
    root.style.setProperty('--profile-field-text', '#ffeedd');
    const group = root.querySelector<HTMLElement>('.gradient-angle [data-slot="input-group"]')!;
    const dial = group.querySelector<HTMLElement>('.gradient-angle-dial')!;
    const input = group.querySelector('input')!;
    const box = group.getBoundingClientRect();
    const circle = dial.getBoundingClientRect();
    expect(circle.left - box.left).toBeCloseTo(4);
    expect(circle.top - box.top).toBeCloseTo(box.bottom - circle.bottom);
    expect(circle.right).toBeLessThanOrEqual(input.getBoundingClientRect().left);
    expect(getComputedStyle(input).color).toBe('rgb(255, 238, 221)');
    expect(getComputedStyle(dial).borderTopColor).toBe(getComputedStyle(input).color);
    expect(getComputedStyle(dial.firstElementChild!, '::after').backgroundColor).toBe(getComputedStyle(input).color);
  });

  it('maps the dial to CSS angles, updates the preview, and supports keyboard and numeric entry', async () => {
    const {fixture, layers, root} = await setup();
    const dial = root.querySelector<HTMLElement>('.gradient-angle-dial')!;
    vi.spyOn(dial, 'getBoundingClientRect').mockReturnValue({left: 100, top: 100, width: 40, height: 40} as DOMRect);
    pointer(dial, 'pointerdown', 120, 100);
    expect(layers.at(0).controls.angle.value).toBe(0);
    for (const [x, y, angle] of [[140, 120, 90], [120, 140, 180], [100, 120, 270], [120, 100, 0]]) {
      pointer(dial, 'pointermove', x, y);
      expect(layers.at(0).controls.angle.value).toBe(angle);
    }
    pointer(dial, 'pointerup', 120, 100);
    dial.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));
    await fixture.whenStable();
    expect(root.querySelector<HTMLInputElement>('#gradient-angle-0')!.value).toBe('1');
    const input = root.querySelector<HTMLInputElement>('#gradient-angle-0')!;
    input.value = '142';
    input.dispatchEvent(new Event('input', {bubbles: true}));
    await fixture.whenStable();
    expect(dial.getAttribute('aria-valuenow')).toBe('142');
    expect(root.querySelector<HTMLElement>('.gradient-angle-needle')!.style.transform).toBe('rotate(142deg)');
    expect(root.querySelector<HTMLElement>('.gradient-preview > div')!.style.backgroundImage).toContain('142deg');
    layers.at(0).controls.type.setValue('radial');
    await fixture.whenStable();
    expect(root.querySelector('.gradient-angle-dial')).toBeNull();
  });
});
