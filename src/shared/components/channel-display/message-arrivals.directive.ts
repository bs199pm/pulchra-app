import {afterRenderEffect, Directive, ElementRef, inject, input} from '@angular/core';

/** Animate appended rows only; initial history, prepends and retained rows stay still. */
@Directive({selector: '[messageArrivals]'})
export class MessageArrivalsDirective {
  readonly messageArrivals = input.required<readonly unknown[]>();
  readonly arrivalContext = input<string>();
  readonly arrivalsReady = input(true);
  readonly arrivalsActive = input(true);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private previous: HTMLElement[] | null = null;
  private context?: string;

  constructor() {
    afterRenderEffect(() => {
      this.messageArrivals();
      const context = this.arrivalContext();
      const ready = this.arrivalsReady(), active = this.arrivalsActive();
      if (context !== this.context || !ready || !active) this.previous = null;
      this.context = context;
      if (!ready || !active) return;
      const rows = Array.from(this.host.querySelectorAll<HTMLElement>(':scope > user-message[data-message-id]'));
      const previous = this.previous;
      this.previous = rows;
      const document = this.host.ownerDocument;
      if (!previous || document.hidden || document.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const last = previous.at(-1);
      const index = last ? rows.indexOf(last) : -1;
      // A replaced page/channel is history, not a batch of newly received messages.
      if (last && index < 0) return;
      const known = new Set(previous);
      for (const row of rows.slice(index + 1)) {
        if (known.has(row)) continue;
        // Keep the outer row stationary for scroll anchoring and message targeting.
        row.querySelector<HTMLElement>('[messageSurface]')?.animate([
          {opacity: 0, transform: 'translateY(8px)'},
          {opacity: 1, transform: 'translateY(0)'},
        ], {duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)'});
      }
    });
  }
}
