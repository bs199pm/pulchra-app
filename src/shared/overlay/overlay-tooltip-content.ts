import { Component, inject } from '@angular/core';
import { OVERLAY_DATA } from './overlay.tokens';

interface OverlayTooltipTextData {
  text: string;
}

@Component({
  selector: 'app-overlay-tooltip-content',
  template: `{{ text }}`,
  styles: `
    :host {
      display: block;
      max-width: 260px;
      padding: 6px 8px;
      color: var(--foreground);
      font-size: 0.875rem;
      overflow-wrap: anywhere;
    }
  `,
})
export class OverlayTooltipContentComponent {
  private readonly data = inject<OverlayTooltipTextData>(OVERLAY_DATA);

  readonly text = this.data.text;
}
