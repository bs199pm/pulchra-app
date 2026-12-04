import {Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {ClickPopoverDirective} from './click-popover.directive';
import {HoverPopoverDirective} from './hover-popover.directive';
import {OverlayRef} from './overlay-ref';
import {OverlayService} from './overlay.service';
import type {PopoverOverlayConfig} from './overlay.types';

@Component({imports: [ClickPopoverDirective, HoverPopoverDirective], template: `
  <ng-template #panel>Content</ng-template>
  <button [clickPopover]="panel" [clickPopoverConfig]="{offset: 8, width: '20rem'}"
    clickPopoverOffset="0" clickPopoverCloseOnEscape="false">Click</button>
  <button [hoverPopover]="panel" [hoverPopoverConfig]="{offset: 8, width: '20rem'}"
    hoverPopoverOffset="0" hoverPopoverCloseOnEscape="false">Hover</button>`})
class PopoverHost {}

function setup() {
  const configs: PopoverOverlayConfig[] = [];
  const refs: OverlayRef[] = [];
  const openPopover = vi.fn((_content: unknown, config: PopoverOverlayConfig) => {
    configs.push(config);
    const ref = new OverlayRef(String(refs.length), result => ref.finishClose(result));
    refs.push(ref);
    return ref;
  });
  TestBed.configureTestingModule({providers: [{provide: OverlayService, useValue: {
    openPopover, entries: signal([]), isDescendantOf: () => false,
  }}]});
  return {fixture: TestBed.createComponent(PopoverHost), openPopover, configs, refs};
}

describe('popover directive integration', () => {
  it('click opens with normalized overrides, toggles closed and cleans up on destruction', async () => {
    const {fixture, openPopover, configs, refs} = setup();
    await fixture.whenStable();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    button.click();
    expect(openPopover).toHaveBeenCalledTimes(1);
    expect(configs[0]).toMatchObject({offset: 0, width: '20rem', closeOnEscape: false});
    expect(configs[0]?.panelPointerLifecycle).toBeUndefined();
    const closed = vi.fn();
    refs[0]!.afterClosed.subscribe(closed);
    button.click();
    expect(closed).toHaveBeenCalledTimes(1);
    button.click();
    const directive = fixture.debugElement.query(By.directive(ClickPopoverDirective)).injector.get(ClickPopoverDirective);
    expect(directive.isOpen).toBe(true);
    fixture.destroy();
    expect(directive.isOpen).toBe(false);
  });

  it('hover ignores touch and keeps the panel open while moving from trigger to panel', async () => {
    const {fixture, openPopover, configs, refs} = setup();
    await fixture.whenStable();
    const directive = fixture.debugElement.query(By.directive(HoverPopoverDirective)).injector.get(HoverPopoverDirective);
    directive.onTriggerPointerEnter({pointerType: 'touch'} as PointerEvent);
    expect(openPopover).not.toHaveBeenCalled();
    const mouse = {pointerType: 'mouse'} as PointerEvent;
    directive.onTriggerPointerEnter(mouse);
    expect(configs[0]).toMatchObject({offset: 0, width: '20rem', closeOnEscape: false});
    const closed = vi.fn();
    refs[0]!.afterClosed.subscribe(closed);
    configs[0]!.panelPointerLifecycle!.pointerEnter!(mouse, refs[0]!);
    directive.onTriggerPointerExit();
    expect(closed).not.toHaveBeenCalled();
    configs[0]!.panelPointerLifecycle!.pointerLeave!(mouse, refs[0]!);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(directive.overlayRef).toBeNull();
    directive.onTriggerPointerEnter(mouse);
    fixture.destroy();
    expect(directive.overlayRef).toBeNull();
  });
});
