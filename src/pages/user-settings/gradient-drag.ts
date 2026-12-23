import type {FormControl} from '@angular/forms';

export abstract class GradientDrag {
  private drag: {pointerId: number; update: (event: PointerEvent) => void} | null = null;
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
  protected capturePointer(event: PointerEvent, update: (event: PointerEvent) => void): void {
    const target = event.currentTarget as HTMLElement;
    target.focus({preventScroll: true});
    target.setPointerCapture(event.pointerId);
    this.drag = {pointerId: event.pointerId, update};
  }
  protected setNumber(control: FormControl<number>, value: number): void {
    control.setValue(value);
    control.markAsDirty();
    control.markAsTouched();
  }
}
