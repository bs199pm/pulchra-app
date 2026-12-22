import {Directive, TemplateRef, ViewContainerRef, effect, inject, input} from '@angular/core';
import {CaptureProtectionService} from '../services/capture-protection.service';

/**
 * *captureProtection protects the whole desktop window while this view is mounted.
 * Use *captureProtection="true; else unavailable" for an unsupported-platform fallback.
 * Passing false deliberately renders the view without protection.
 */
@Directive({selector: '[captureProtection]'})
export class CaptureProtectionDirective {
  readonly captureProtection = input(true, {transform: (value: boolean | '') => value !== false});
  readonly captureProtectionElse = input<TemplateRef<unknown>>();
  private readonly protection = inject(CaptureProtectionService);
  private readonly container = inject(ViewContainerRef);
  private readonly template = inject(TemplateRef);

  constructor() {
    effect(onCleanup => {
      const enabled = this.captureProtection();
      const fallback = this.captureProtectionElse();
      const lease = enabled ? this.protection.acquire() : undefined;
      let disposed = false;
      onCleanup(() => {
        disposed = true;
        this.container.clear();
        lease?.release();
      });
      if (!lease) {
        this.container.createEmbeddedView(this.template);
        return;
      }
      void lease.ready.then(active => {
        const view = active ? this.template : fallback;
        if (!disposed && view) this.container.createEmbeddedView(view);
      });
    });
  }
}
