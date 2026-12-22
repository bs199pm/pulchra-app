import {OverlayContainer} from '@angular/cdk/overlay';
import {FocusMonitor} from '@angular/cdk/a11y';
import {AppOverlayContainer} from '@core/providers/app-overlay-container';
import axe from 'axe-core';
import {Component} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {HlmTooltip, HlmTooltipBehavior} from '@spartan-ng/helm/tooltip';
import {By} from '@angular/platform-browser';
import {vi} from 'vitest';

@Component({
  imports: [HlmTooltip],
  template: `<main><button hlmTooltip="Helpful explanation" [showDelay]="showDelay" [hideDelay]="100">Action</button></main>`,
})
class TooltipHost { showDelay = 0; }

describe('shared tooltip content hover', () => {
  afterEach(() => TestBed.resetTestingModule());
  const advance = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

  async function setup() {
    TestBed.configureTestingModule({providers: [{provide: OverlayContainer, useClass: AppOverlayContainer}]});
    const fixture = TestBed.createComponent(TooltipHost);
    document.body.append(fixture.nativeElement);
    await fixture.whenStable();
    const trigger = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    const pointer = (element: Element, type: string, pointerType = 'mouse') => {
      element.dispatchEvent(new PointerEvent(type, {pointerType}));
    };
    pointer(trigger, 'pointerenter');
    await advance(20);
    await fixture.whenStable();
    const content = document.querySelector<HTMLElement>('[role="tooltip"]')!;
    expect(content).not.toBeNull();
    const panel = content.closest<HTMLElement>('.cdk-overlay-pane')!;
    const overlay = panel.parentElement!;
    return {fixture, trigger, content, panel, overlay, pointer};
  }

  it('contains open tooltips in a labelled shared landmark', async () => {
    const {content} = await setup();
    const region = content.closest('[role="region"]');
    expect(region?.getAttribute('aria-label')).toBe('Popups');
    expect((await axe.run(document.body)).violations).toEqual([]);
  });

  it('dismisses after one second over content and frees the covered controls', async () => {
    const {fixture, trigger, content, panel, overlay, pointer} = await setup();
    pointer(trigger, 'pointerleave');
    pointer(overlay, 'pointerenter');
    await advance(700);
    await fixture.whenStable();
    expect(content.getAttribute('data-state')).toBe('open');
    await advance(400);
    await fixture.whenStable();
    expect(panel.style.pointerEvents).toBe('none');
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
  });

  it('does not expire on the trigger and cancels the content timer when returning to it', async () => {
    const {fixture, trigger, content, overlay, pointer} = await setup();
    await advance(1200);
    expect(content.getAttribute('data-state')).toBe('open');
    pointer(trigger, 'pointerleave');
    pointer(overlay, 'pointerenter');
    await advance(300);
    pointer(overlay, 'pointerleave');
    pointer(trigger, 'pointerenter');
    await advance(1200);
    await fixture.whenStable();
    expect(content.getAttribute('data-state')).toBe('open');
    pointer(trigger, 'pointerleave');
    await advance(150);
    await fixture.whenStable();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('keeps keyboard focus tooltips until dismissal and can reopen after the content timeout', async () => {
    const {fixture, trigger, overlay, pointer} = await setup();
    pointer(trigger, 'pointerleave');
    pointer(overlay, 'pointerenter');
    await advance(1100);
    await fixture.whenStable();
    TestBed.inject(FocusMonitor).focusVia(trigger, 'keyboard');
    await advance(20);
    await fixture.whenStable();
    expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
    await advance(1200);
    expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
    await fixture.whenStable();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('cleans up the content timer when its trigger is destroyed', async () => {
    const {fixture, trigger, overlay, pointer} = await setup();
    pointer(trigger, 'pointerleave');
    pointer(overlay, 'pointerenter');
    fixture.destroy();
    await advance(1200);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('dismisses on non-bubbling container scroll even while the tooltip is hovered', async () => {
    const {fixture, trigger, overlay, pointer, panel} = await setup();
    pointer(trigger, 'pointerleave');
    pointer(overlay, 'pointerenter');
    trigger.parentElement!.dispatchEvent(new Event('scroll'));
    await advance(20);
    await fixture.whenStable();
    expect(panel.style.pointerEvents).toBe('none');
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
    // A new intentional hover still works after scrolling.
    pointer(trigger, 'pointerenter');
    await advance(20);
    await fixture.whenStable();
    expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
  });

  it('clears visible and delayed tooltips when navigating away from a retained page', async () => {
    const {fixture, trigger, pointer} = await setup();
    const tooltip = fixture.debugElement.query(By.css('button')).injector.get(HlmTooltipBehavior);
    tooltip.dismissForNavigation();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
    // Even a zero-delay hover queues the show for the next timer tick.
    pointer(trigger, 'pointerenter');
    tooltip.dismissForNavigation();
    await advance(20);
    await fixture.whenStable();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    pointer(trigger, 'pointerenter');
    await advance(20);
    await fixture.whenStable();
    expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
  });

  it('cancels a pending tooltip when its container scrolls', async () => {
    const fixture = TestBed.createComponent(TooltipHost);
    fixture.componentInstance.showDelay = 100;
    document.body.append(fixture.nativeElement);
    await fixture.whenStable();
    const trigger = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    trigger.dispatchEvent(new PointerEvent('pointerenter', {pointerType:'mouse'}));
    trigger.parentElement!.dispatchEvent(new Event('scroll'));
    await advance(150);
    await fixture.whenStable();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
  });

  it('only watches scroll while a tooltip is pending or open', async () => {
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    try {
      const fixture = TestBed.createComponent(TooltipHost);
      fixture.componentInstance.showDelay = 500;
      await fixture.whenStable();
      const trigger: HTMLButtonElement = fixture.nativeElement.querySelector('button');
      const listeners = () => added.mock.calls.filter(([name, , options]) =>
        name === 'scroll' && typeof options === 'object' && options?.capture);
      expect(listeners()).toHaveLength(0);
      trigger.dispatchEvent(new PointerEvent('pointerenter', {pointerType:'mouse'}));
      expect(listeners()).toHaveLength(1);
      window.dispatchEvent(new Event('scroll'));
      expect(removed.mock.calls.some(([name, fn]) => name === 'scroll' && fn === listeners()[0][1])).toBe(true);
    } finally {
      added.mockRestore();
      removed.mockRestore();
    }
  });

  it('keeps restored focus without showing a tooltip for programmatic, mouse or touch focus', async () => {
    const {fixture, trigger, pointer} = await setup();
    pointer(trigger, 'pointerleave');
    await advance(150);
    await fixture.whenStable();
    const monitor = TestBed.inject(FocusMonitor);
    for (const origin of ['program', 'mouse', 'touch'] as const) {
      monitor.focusVia(trigger, origin);
      await advance(20);
      await fixture.whenStable();
      expect(document.activeElement).toBe(trigger);
      expect(document.querySelector('[role="tooltip"]')).toBeNull();
      trigger.blur();
    }
  });
});
