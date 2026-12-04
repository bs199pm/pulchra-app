import { Component, Input } from '@angular/core';

@Component({
  selector: 'google-icon',
  templateUrl: './google-icon.html',
  styleUrls: ['./google-icon.css'],
  host: {
    '[style.width]': 'resolvedSize',
    '[style.height]': 'resolvedSize',
  },
  standalone: true,
})
export class GoogleIconComponent {
  @Input() size: number | string = 24;
  @Input() fill: number = 0;
  @Input() weight: number = 400;
  @Input() grad: number = 0;
  @Input() opticalSize: number = 24;

  get resolvedSize(): string {
    return typeof this.size === 'number' ? `${this.size}px` : this.size;
  }

  get fontVariationSettings(): string {
    return `"FILL" ${this.fill}, "wght" ${this.weight}, "GRAD" ${this.grad}, "opsz" ${this.opticalSize}`;
  }
}