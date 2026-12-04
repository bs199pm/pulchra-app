import {reportError} from '@core/services/report-error';
import {ChangeDetectionStrategy, Component, computed, input, model, signal} from '@angular/core';
import Color from 'colorjs.io';
import {synchronizeDisplayNameAnimation} from '@shared/components/user-display/display-name-style';
import {toObservable, toSignal} from '@angular/core/rxjs-interop';
import {FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {map, startWith, switchMap} from 'rxjs';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideArrowUp, lucideArrowDown, lucideTrash2, lucideEye, lucideEyeOff} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmCheckboxImports} from '@spartan-ng/helm/checkbox';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {HlmSliderImports} from '@spartan-ng/helm/slider';
import {HlmSelectImports} from '@spartan-ng/helm/select';
import {ColorInputComponent} from '@shared/components/color-input/color-input.component';
import {parseProfileColor, PROFILE_COLOR_ERROR} from '@core/utils/profile-color';
import {defaultNameGradient, MAX_GRADIENT_LAYERS, MAX_GRADIENT_STOPS, NAME_GRADIENT_BLEND_MODES,
  nameGradientAnimation, nameGradientBackground, nameGradientImage, parseNameGradientLayers, type NameGradientStop} from '@core/utils/name-gradient';

const numberControl = (value: number, min: number, max: number) => new FormControl(value, {nonNullable: true,
  validators: [Validators.required, Validators.min(min), Validators.max(max), control =>
    typeof control.value === 'number' && Number.isFinite(control.value) ? null : {number: true}]});
export function gradientStopForm(stop: NameGradientStop) {
  return new FormGroup({color: new FormControl(stop.color, {nonNullable: true,
    validators: control => parseProfileColor(control.value) ? null : {color: true}}), position: numberControl(stop.position, 0, 100)});
}
export function gradientLayerForm(layer = defaultNameGradient()) {
  return new FormGroup({type: new FormControl(layer.type, {nonNullable: true}), angle: numberControl(layer.angle, 0, 360),
    repeating: new FormControl(layer.repeating, {nonNullable: true}), animationSpeed: numberControl(layer.animationSpeed ?? 0, -10, 10),
    motion: new FormControl(layer.motion ?? 'continuous', {nonNullable: true}),
    blendMode: new FormControl(layer.blendMode ?? 'normal', {nonNullable: true}),
    size: numberControl(layer.size, 0, 256),
    x: numberControl(layer.x, -256, 256), y: numberControl(layer.y, -256, 256),
    stops: new FormArray(layer.stops.map(gradientStopForm))});
}
export function gradientLayersForm(layers = [defaultNameGradient()]) {
  return new FormArray(layers.map(gradientLayerForm), {validators: control => {
    try { parseNameGradientLayers(control.getRawValue()); return null; } catch (caughtError) {reportError(caughtError,'gradient-editor.component.ts:33'); return {gradient: true}; }
  }});
}
export type GradientLayersForm = ReturnType<typeof gradientLayersForm>;
export type GradientLayerForm = ReturnType<typeof gradientLayerForm>;
type GradientStopForm = ReturnType<typeof gradientStopForm>;

@Component({
  selector: 'app-gradient-editor',
  imports: [ReactiveFormsModule, ColorInputComponent, HlmButtonImports, HlmCheckboxImports, HlmSliderImports, HlmInputImports, HlmSelectImports, NgIcon],
  providers: [provideIcons({lucideArrowUp, lucideArrowDown, lucideTrash2, lucideEye, lucideEyeOff})],
  templateUrl: './gradient-editor.component.html',
  styleUrl: './gradient-editor.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GradientEditorComponent {
  readonly layers = input.required<GradientLayersForm>();
  readonly compact = input(false);
  // Debug state lives outside the form and is never serialized.
  readonly hiddenLayers = model<ReadonlySet<GradientLayerForm>>(new Set());
  toggleVisibility(layer: GradientLayerForm, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    const hidden = new Set(this.hiddenLayers());
    if (hidden.has(layer)) hidden.delete(layer); else hidden.add(layer);
    this.hiddenLayers.set(hidden);
  }
  readonly idPrefix = input('gradient');
  opacity(color: string): number {
    const parsed = parseProfileColor(color);
    return parsed?.length === 9 ? Math.round(parseInt(parsed.slice(7), 16) / 255 * 100) : 100;
  }
  setOpacity(control: FormControl<string>, value: unknown): void {
    const percent = Array.isArray(value) ? value[0] : value;
    const parsed = parseProfileColor(control.value);
    if (typeof percent !== 'number' || !parsed?.startsWith('#')) return;
    control.setValue(parsed.slice(0, 7) + Math.round(percent * 255 / 100).toString(16).padStart(2, '0'));
    control.markAsDirty();
  }
  readonly maxLayers = MAX_GRADIENT_LAYERS;
  readonly maxStops = MAX_GRADIENT_STOPS;
  readonly blendModes = NAME_GRADIENT_BLEND_MODES;
  readonly motionLabel = (value: unknown) => value === 'bounce' ? 'Bounce' : 'Continuous';
  readonly blendLabel = (value: unknown) => typeof value === 'string'
    ? value.charAt(0).toUpperCase() + value.slice(1).replaceAll('-', ' ') : 'Normal';
  readonly colorError = PROFILE_COLOR_ERROR;
  readonly typeLabel = (value: unknown) => value === 'radial' ? 'Radial' : value === 'conic' ? 'Conic' : 'Linear';
  readonly selectedStop = signal<GradientStopForm | null>(null);
  private drag: {pointerId: number; update: (event: PointerEvent) => void} | null = null;
  private readonly changes = toSignal(toObservable(this.layers).pipe(switchMap(layers =>
    layers.valueChanges.pipe(startWith(null), map(() => layers.getRawValue())))));
  protected readonly synchronizeDisplayNameAnimation = synchronizeDisplayNameAnimation;
  readonly preview = computed(() => {
    const values = this.changes() ?? this.layers().getRawValue();
    const layers = values.filter((_, index) => !this.hiddenLayers().has(this.layers().at(index)));
    return {...nameGradientBackground(layers, 0),
      ...(layers.length ? {} : {'background-image': 'none'}), animation: nameGradientAnimation(layers)};
  });
  // The editing ramp always maps left-to-right to 0–100%, regardless of layer geometry.
  layerImage(layer: GradientLayerForm): string {
    return nameGradientImage({...layer.getRawValue(), type: 'linear', angle: 90, repeating: false});
  }
  activeStop(layer: GradientLayerForm): GradientStopForm {
    const selected = this.selectedStop();
    return selected && layer.controls.stops.controls.includes(selected) ? selected : layer.controls.stops.at(0);
  }
  stopColor(stop: GradientStopForm): string { return parseProfileColor(stop.controls.color.value) ?? 'transparent'; }
  stopPosition(stop: GradientStopForm): number {
    return Math.min(100, Math.max(0, Number(stop.controls.position.value) || 0));
  }
  addStop(index: number, position = 50): GradientStopForm | undefined {
    const stops = this.layers().at(index).controls.stops;
    if (stops.length >= MAX_GRADIENT_STOPS) return;
    const ordered = [...stops.getRawValue()].sort((a, b) => a.position - b.position);
    const left = ordered.filter(stop => stop.position <= position).at(-1) ?? ordered[0];
    const right = ordered.find(stop => stop.position > position) ?? left;
    const resolve = (color: string) => {
      const parsed = parseProfileColor(color) ?? '#000000';
      return parsed.startsWith('var(')
        ? getComputedStyle(document.documentElement).getPropertyValue(parsed.slice(4, -1)).trim() || '#000000'
        : parsed;
    };
    const amount = right.position === left.position ? 0 : Math.max(0, (position - left.position) / (right.position - left.position));
    const color = new Color(resolve(left.color)).mix(resolve(right.color), amount,
      {space: 'srgb', premultiplied: true}).toString({format: 'hex', collapse: false});
    const stop = gradientStopForm({color, position});
    stops.push(stop);
    this.selectedStop.set(stop);
    this.layers().markAsDirty();
    return stop;
  }
  startStopDrag(event: PointerEvent, index: number, ramp: HTMLElement, stop?: GradientStopForm): void {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = ramp.getBoundingClientRect();
    const position = (pointer: PointerEvent) => Math.round(Math.min(100, Math.max(0,
      (pointer.clientX - rect.left) / rect.width * 100)) * 10) / 10;
    const selected = stop ?? this.addStop(index, position(event));
    if (!selected) return;
    this.selectedStop.set(selected);
    this.capturePointer(event, pointer => this.setNumber(selected.controls.position, position(pointer)));
  }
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
  movePointer(event: PointerEvent): void {
    if (this.drag?.pointerId === event.pointerId) this.drag.update(event);
  }
  endPointer(event: PointerEvent): void {
    if (this.drag?.pointerId !== event.pointerId) return;
    this.drag = null;
    const target = event.currentTarget as HTMLElement;
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
  }
  adjustNumber(event: KeyboardEvent, control: FormControl<number>, max: number): void {
    const step = event.shiftKey ? 10 : 1;
    const current = Number(control.value) || 0;
    const value = ({ArrowLeft: current - step, ArrowDown: current - step, ArrowRight: current + step,
      ArrowUp: current + step, Home: 0, End: max} as Record<string, number>)[event.key];
    if (value === undefined) return;
    event.preventDefault();
    this.setNumber(control, Math.max(0, Math.min(max, value)));
  }
  private capturePointer(event: PointerEvent, update: (event: PointerEvent) => void): void {
    const target = event.currentTarget as HTMLElement;
    target.focus({preventScroll: true});
    target.setPointerCapture(event.pointerId);
    this.drag = {pointerId: event.pointerId, update};
  }
  private setNumber(control: FormControl<number>, value: number): void {
    control.setValue(value);
    control.markAsDirty();
    control.markAsTouched();
  }
  removeStop(layer: number, stop: number): void {
    const stops = this.layers().at(layer).controls.stops;
    if (stops.length > 2) {
      stops.removeAt(stop);
      this.selectedStop.set(stops.at(Math.min(stop, stops.length - 1)));
      this.layers().markAsDirty();
    }
  }
  addLayer(): void {
    if (this.layers().length >= MAX_GRADIENT_LAYERS) return;
    this.layers().push(gradientLayerForm({...defaultNameGradient(), stops: [
      {color: '#ffffff80', position: 0}, {color: '#00000000', position: 100}]}));
    this.layers().markAsDirty();
  }
  removeLayer(index: number): void {
    if (this.layers().length > 1) { this.layers().removeAt(index); this.layers().markAsDirty(); }
  }
  moveLayer(index: number, delta: number): void {
    const layers = this.layers(), next = index + delta;
    if (next < 0 || next >= layers.length) return;
    const layer = layers.at(index);
    layers.removeAt(index, {emitEvent: false}); layers.insert(next, layer); layers.markAsDirty();
  }
}
