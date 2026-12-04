import {Component} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {ClickPopoverDirective} from './click-popover.directive';
import {OverlayHostComponent} from './overlay-host';

@Component({
  imports: [ClickPopoverDirective, OverlayHostComponent],
  template: `
    <button [clickPopover]="picker" clickPopoverPlacement="top"
      clickPopoverAlignment="end" clickPopoverWidth="352px">Emoji</button>
    <ng-template #picker><div style="height: 400px">Emoji picker</div></ng-template>
    <app-overlay-host />`,
})
class PickerHost {}

describe('rendered popover positioning', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('opens below the trigger when the rendered picker is too tall to fit above', async () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1200);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('overlay-panel')
        ? new DOMRect(0, 0, 352, 400)
        : new DOMRect(1000, 300, 40, 40);
    });
    const fixture = TestBed.createComponent(PickerHost);
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button').click();
    await fixture.whenStable();
    await vi.waitFor(() => {
      const panel = document.querySelector<HTMLElement>('.overlay-panel')!;
      expect(panel.style.top).toBe('348px');
    });
    fixture.destroy();
  });

  it('repositions on resize, ancestor scroll and content resize, and disconnects when closed', async () => {
    let anchor = new DOMRect(1000, 700, 40, 40);
    let height = 400;
    let notifyResize: () => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { notifyResize = callback; }
      observe() {}
      disconnect = disconnect;
    });
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1200);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('overlay-panel') ? new DOMRect(0, 0, 352, height) : anchor;
    });
    const fixture = TestBed.createComponent(PickerHost);
    await fixture.whenStable();
    const trigger = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    trigger.click();
    await fixture.whenStable();
    const panel = document.querySelector<HTMLElement>('.overlay-panel')!;
    await vi.waitFor(() => expect(panel.style.opacity).toBe('1'));
    expect(panel.style.top).toBe('692px');

    anchor = new DOMRect(1000, 300, 40, 40);
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(panel.style.top).toBe('348px'));

    anchor = new DOMRect(1000, 650, 40, 40);
    fixture.nativeElement.dispatchEvent(new Event('scroll'));
    await vi.waitFor(() => expect(panel.style.top).toBe('642px'));

    anchor = new DOMRect(1000, 300, 40, 40);
    height = 100;
    notifyResize();
    await vi.waitFor(() => expect(panel.style.top).toBe('292px'));

    trigger.click();
    await fixture.whenStable();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(document.querySelector('.overlay-panel')).toBeNull();
    fixture.destroy();
  });

  it('excludes the native titlebar when deciding whether the picker fits above', async () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1200);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('overlay-panel')
        ? new DOMRect(0, 0, 352, 400)
        : new DOMRect(1000, 430, 40, 40);
    });
    const fixture = TestBed.createComponent(PickerHost);
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button').click();
    await fixture.whenStable();
    const panel = document.querySelector<HTMLElement>('.overlay-panel')!;
    panel.style.setProperty('--desktop-titlebar-height', '50px');
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(panel.style.top).toBe('478px'));
    expect(panel.style.maxHeight).toContain('--desktop-titlebar-height');
    fixture.destroy();
  });

});
