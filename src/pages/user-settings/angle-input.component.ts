import {Component, input} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {GradientDrag} from './gradient-drag';

@Component({
  selector: 'app-angle-input',
  imports: [ReactiveFormsModule, HlmInputGroupImports],
  template: `
    <div hlmInputGroup class="gradient-angle-controls">
      <div class="gradient-angle-dial" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="360"
        [attr.aria-label]="dialLabel()" [attr.aria-valuenow]="control().value"
        [attr.aria-valuetext]="control().value + ' degrees'"
        (pointerdown)="startAngleDrag($event, control())" (pointermove)="movePointer($event)"
        (pointerup)="endPointer($event)" (pointercancel)="endPointer($event)" (lostpointercapture)="endPointer($event)"
        (keydown)="adjustNumber($event, control(), 360)">
        <span class="gradient-angle-needle" [style.transform]="'rotate(' + control().value + 'deg)'" aria-hidden="true"></span>
      </div>
      <input hlmInputGroupInput type="number" min="0" max="360" step="any" [id]="inputId()" [formControl]="control()" />
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .gradient-angle-controls { color: var(--profile-field-text, var(--foreground)); }
    .gradient-angle-controls input { min-width: 0; color: inherit; }
    .gradient-angle-dial {
      position: relative; flex: 0 0 1.5rem; height: 1.5rem; margin-left: calc(.25rem - 1px);
      border: 2px solid currentColor; border-radius: 50%; cursor: crosshair; touch-action: none;
    }
    .gradient-angle-needle { position: absolute; inset: 2px; pointer-events: none; }
    .gradient-angle-needle::after {
      content: ''; position: absolute; width: .375rem; height: .375rem; top: 0; left: 50%;
      transform: translateX(-50%); background: currentColor; border-radius: 50%;
    }
    .gradient-angle-dial:focus-visible { outline: 1px solid var(--ring); outline-offset: -1px; box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent); }
  `,
})
export class AngleInputComponent extends GradientDrag {
  readonly control = input.required<FormControl<number>>();
  readonly inputId = input.required<string>();
  readonly dialLabel = input.required<string>();

  startAngleDrag(event: PointerEvent, angle: FormControl<number>): void {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const update = (pointer: PointerEvent) => {
      const x = pointer.clientX - rect.left - rect.width / 2;
      const y = pointer.clientY - rect.top - rect.height / 2;
      if (Math.hypot(x, y) < 3) return;
      this.setNumber(angle, (Math.round(Math.atan2(x, -y) * 180 / Math.PI) + 360) % 360);
    };
    update(event);
    this.capturePointer(event, update);
  }
}
