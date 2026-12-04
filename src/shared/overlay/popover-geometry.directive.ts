import {Directive, ElementRef, effect, inject, input, output} from '@angular/core';

export interface PopoverGeometry {
  width: number;
  height: number;
  titlebarHeight: number;
}

/** Measure portalled content and follow its anchor when the viewport moves. */
@Directive({selector: '[pmPopoverGeometry]'})
export class PopoverGeometryDirective {
  readonly enabled = input(false, {alias: 'pmPopoverGeometry'});
  readonly geometryChange = output<PopoverGeometry>();
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    effect(onCleanup => {
      if (!this.enabled()) return;
      const panel = this.element.nativeElement;
      let frame = 0;
      const measure = () => {
        frame = 0;
        const {width, height} = panel.getBoundingClientRect();
        const titlebarHeight = Number.parseFloat(getComputedStyle(panel).getPropertyValue('--desktop-titlebar-height')) || 0;
        this.geometryChange.emit({width, height, titlebarHeight});
      };
      const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
      const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
      observer?.observe(panel);
      window.addEventListener('resize', schedule);
      // Capture scrolls from ancestor containers, which do not bubble.
      const onScroll = (event: Event) => {
        if (event.target instanceof Node && panel.contains(event.target)) return;
        schedule();
      };
      window.addEventListener('scroll', onScroll, true);
      schedule();
      onCleanup(() => {
        cancelAnimationFrame(frame);
        observer?.disconnect();
        window.removeEventListener('resize', schedule);
        window.removeEventListener('scroll', onScroll, true);
      });
    });
  }
}
