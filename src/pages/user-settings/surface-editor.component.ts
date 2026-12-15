import {ChangeDetectionStrategy, Component, effect, input, output, signal, untracked} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {HlmToggleGroupImports} from '@spartan-ng/helm/toggle-group';
import {HlmSliderImports} from '@spartan-ng/helm/slider';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {ColorInputComponent} from '@shared/components/color-input/color-input.component';
import {parseProfileColor} from '@core/utils/profile-color';
import {PROFILE_BACKDROP_BLUR} from '@core/services/user.service';
import {defaultNameGradient, nameGradientImage, type NameGradientLayer} from '@core/utils/name-gradient';
import {GradientEditorComponent, gradientLayersForm, gradientLayerForm} from './gradient-editor.component';

/** Only adopt CSS that the visual controls can represent without losing information. */
export function surfaceGradient(value: string): NameGradientLayer | null {
  const match = /^linear-gradient\((.*)\)$/is.exec(value.trim());
  if (!match) return null;
  const parts: string[] = []; let depth = 0, start = 0;
  for (let i = 0; i < match[1].length; i++) {
    const ch = match[1][i];
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(match[1].slice(start, i).trim()); start = i + 1; }
  }
  parts.push(match[1].slice(start).trim());
  let angle = 180;
  const direction = /^(\d+(?:\.\d+)?)deg$/.exec(parts[0]);
  const directions: Record<string, number> = {'to top':0, 'to right':90, 'to bottom':180, 'to left':270};
  if (direction) { angle = Number(direction[1]); parts.shift(); }
  else if (Object.hasOwn(directions, parts[0])) { angle = directions[parts.shift()!]; }
  if (angle > 360 || parts.length < 2 || parts.length > 10) return null;
  const stops = parts.map((part, index) => {
    const positioned = /^(.*?)\s+([\d.]+)%$/.exec(part);
    const color = parseProfileColor(positioned ? positioned[1] : part);
    const position = positioned ? Number(positioned[2]) : index * 100 / (parts.length - 1);
    return {color, position, explicit: !!positioned};
  });
  if (stops.some(s => !s.color || !Number.isFinite(s.position) || s.position < 0 || s.position > 100)) return null;
  // Mixed implicit positions and hard edges remain editable as raw CSS.
  if (stops.some(s => s.explicit) && !stops.every(s => s.explicit)) return null;
  if (stops.some((s, i) => i > 0 && s.position < stops[i - 1].position)) return null;
  return {...defaultNameGradient(), angle, stops: stops.map(s => ({color:s.color!, position:s.position}))};
}

@Component({
  selector: 'app-surface-editor',
  imports: [ReactiveFormsModule, HlmToggleGroupImports, HlmSliderImports, HlmInputImports, ColorInputComponent, GradientEditorComponent],
  templateUrl: './surface-editor.component.html',
  styleUrl: './surface-editor.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SurfaceEditorComponent {
  readonly control = input.required<FormControl<string>>();
  readonly inputId = input.required<string>();
  readonly label = input.required<string>();
  readonly blurPx = input<number>();
  readonly blurChange = output<number[]>();
  readonly maxBlur = PROFILE_BACKDROP_BLUR.max;
  readonly mode = signal<'none' | 'solid' | 'gradient' | 'custom'>('none');
  readonly advanced = signal(false);
  readonly color = new FormControl('#00000080', {nonNullable:true});
  readonly opacity = signal(50);
  readonly layers = gradientLayersForm([{...defaultNameGradient(), angle:180, stops:[{color:'#00000000',position:0},{color:'#00000099',position:100}]}]);
  private syncing = false;
  constructor() {
    effect(onCleanup => {
      const control = this.control();
      const source = control.valueChanges.subscribe(value => { if (!this.syncing) this.read(value); });
      const solid = this.color.valueChanges.subscribe(value => {
        const parsed = parseProfileColor(value);
        this.opacity.set(parsed?.length === 9 ? Math.round(parseInt(parsed.slice(7), 16) / 255 * 100) : 100);
        if (!this.syncing && this.mode() === 'solid') this.write(value);
      });
      const gradient = this.layers.valueChanges.subscribe(() => {
        if (!this.syncing && this.mode() === 'gradient' && this.layers.valid) this.write(nameGradientImage(this.layers.at(0).getRawValue()));
      });
      untracked(() => this.read(control.value));
      onCleanup(() => { source.unsubscribe(); solid.unsubscribe(); gradient.unsubscribe(); });
    });
  }
  private read(value: string): void {
    this.syncing = true;
    try {
      if (value.trim() === 'none' || !value.trim()) { this.mode.set('none'); return; }
      const gradient = surfaceGradient(value);
      if (gradient) { this.layers.setControl(0, gradientLayerForm(gradient)); this.mode.set('gradient'); return; }
      const color = parseProfileColor(value);
      if (color) { this.color.setValue(color); this.mode.set('solid'); return; }
      this.mode.set('custom'); this.advanced.set(true);
    } finally { this.syncing = false; }
  }
  choose(value: unknown): void {
    if (value !== 'none' && value !== 'solid' && value !== 'gradient') return;
    this.mode.set(value);
    this.write(value === 'none' ? 'none' : value === 'solid' ? this.color.value : nameGradientImage(this.layers.at(0).getRawValue()));
  }
  setOpacity(value: unknown): void {
    const percent = Array.isArray(value) ? value[0] : value;
    let color = parseProfileColor(this.color.value);
    if (color?.startsWith('var(')) color = parseProfileColor(getComputedStyle(document.documentElement).getPropertyValue(color.slice(4, -1)));
    if (typeof percent !== 'number' || !color?.startsWith('#')) return;
    this.color.setValue(color.slice(0, 7) + Math.round(percent * 255 / 100).toString(16).padStart(2, '0'));
  }
  private write(value: string): void {
    this.syncing = true;
    try { this.control().setValue(value); this.control().markAsDirty(); }
    finally { this.syncing = false; }
  }
}
