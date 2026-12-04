import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';

@Component({
  selector: 'google-icon',
  template: `
    <i
      class="google-icon material-symbols-outlined"
      [style.width]="resolvedSize()"
      [style.height]="resolvedSize()"
      [style.font-size]="resolvedSize()"
      [style.line-height]="resolvedSize()"
      [style.font-variation-settings]="fontVariationSettings()"
    ><ng-content /></i>
  `,
  styleUrl: './google-icon.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GoogleIcon {
  readonly size = input<number | string>(24);
  readonly fill = input(0);
  readonly weight = input(400);
  readonly grad = input(0);
  readonly opticalSize = input(24);
  readonly resolvedSize = computed(() => typeof this.size() === 'number' ? `${this.size()}px` : this.size());
  readonly fontVariationSettings = computed(
    () => `"FILL" ${this.fill()}, "wght" ${this.weight()}, "GRAD" ${this.grad()}, "opsz" ${this.opticalSize()}`,
  );
}
