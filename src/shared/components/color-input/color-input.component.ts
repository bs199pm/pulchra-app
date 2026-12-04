import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';
import {toObservable, toSignal} from '@angular/core/rxjs-interop';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {map, startWith, switchMap} from 'rxjs';
import {parseProfileColor} from '@core/utils/profile-color';

@Component({
  selector: 'app-color-input',
  imports: [ReactiveFormsModule, HlmInputGroupImports, HlmInputImports],
  template: `
    <div hlmInputGroup class="color-input" [class.color-input--invalid]="state().invalid">
      <span class="color-input__swatch" [class.color-input__swatch--disabled]="state().disabled">
        <span class="color-input__paint" [style.background]="parsedColor() ?? 'transparent'" aria-hidden="true"></span>
        <input type="color" class="color-input__picker" [value]="pickerValue()"
          [disabled]="state().disabled" [attr.aria-label]="pickerLabel()"
          (input)="pickColor($event)" (blur)="control().markAsTouched()" />
      </span>
      <input hlmInput class="color-input__text" [attr.data-slot]="'input-group-control'" [id]="inputId()" [formControl]="control()"
        autocomplete="off" autocapitalize="off" spellcheck="false"
        [placeholder]="placeholder()"
        [attr.aria-invalid]="state().invalid" [aria-describedby]="describedBy()" />
    </div>
  `,
  styles: `
    :host { display: block; width: 100%; min-width: 0; }
    .color-input { --swatch-inset: 0.25rem; }
    .color-input__text { flex: 1; border: 0; border-radius: 0; background: transparent; box-shadow: none; }
    .color-input__swatch {
      position: relative; flex: 0 0 1.5rem; width: 1.5rem; height: 1.5rem;
      margin-left: calc(var(--swatch-inset) - 1px); overflow: hidden;
      border-radius: max(0px, calc(var(--radius) - var(--swatch-inset)));
      border: 1px solid color-mix(in oklch, var(--foreground) 20%, transparent);
      background: repeating-conic-gradient(var(--muted) 0% 25%, var(--background) 0% 50%) 50% / 8px 8px;
    }
    .color-input__paint, .color-input__picker { position: absolute; inset: 0; width: 100%; height: 100%; }
    .color-input__picker { opacity: 0; padding: 0; border: 0; cursor: pointer; }
    .color-input__swatch--disabled { opacity: 0.5; }
    .color-input__picker:disabled { cursor: not-allowed; }
    .color-input:has(.color-input__picker:focus-visible) {
      border-color: var(--ring); box-shadow: 0 0 0 3px color-mix(in oklch, var(--ring) 50%, transparent);
    }
    .color-input--invalid {
      border-color: var(--destructive);
      box-shadow: 0 0 0 3px color-mix(in oklch, var(--destructive) 20%, transparent);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ColorInputComponent {
  readonly control = input.required<FormControl<string>>();
  readonly inputId = input.required<string>();
  readonly pickerLabel = input('Choose color');
  readonly placeholder = input('#ec4899 or rgb(236, 72, 153)');
  readonly describedBy = input<string | null>(null);
  private readonly changes = toSignal(toObservable(this.control).pipe(
    switchMap(control => control.events.pipe(startWith(null), map(() => this.readState(control)))),
  ));
  readonly state = computed(() => this.changes() ?? this.readState(this.control()));
  readonly parsedColor = computed(() => parseProfileColor(this.state().value));
  readonly pickerValue = computed(() => {
    let value = this.parsedColor();
    if (value?.startsWith('var(') && typeof document !== 'undefined') {
      value = parseProfileColor(getComputedStyle(document.documentElement).getPropertyValue(value.slice(4, -1)));
    }
    return value?.startsWith('#') ? value.slice(0, 7) : '#64748b';
  });

  pickColor(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    const previous = this.parsedColor();
    const control = this.control();
    control.setValue(previous?.startsWith('#') && previous.length === 9 ? value + previous.slice(7) : value);
    control.markAsDirty();
  }

  private readState(control: FormControl<string>) {
    return {value: control.value, disabled: control.disabled,
      invalid: control.invalid && (control.dirty || control.touched)};
  }
}
