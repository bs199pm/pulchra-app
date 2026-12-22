import {Injectable, inject} from '@angular/core';
import {DESKTOP_WINDOW} from './desktop-window.service';
import {reportError} from './report-error';
import {protectRegion} from './capture-region';

// Native capture exclusion takes effect on a subsequent desktop composition.
// Give the renderer a paint between changing protection and revealing content,
// and between removing content and restoring capture.
function afterPaint(): Promise<void> {
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

@Injectable({providedIn: 'root'})
export class CaptureProtectionService {
  private readonly desktop = inject(DESKTOP_WINDOW);
  private count = 0;
  private activation?: Promise<boolean>;
  private generation = 0;

  protectElement(slot: HTMLElement, fittedSurface?: HTMLElement) {
    return protectRegion(slot, this.desktop?.captureRegion, fittedSurface);
  }

  /** Await ready before showing private content. Remove it before calling release. */
  acquire() {
    this.count++;
    this.generation++;
    const ready = this.activation ??= this.enable();
    let released = false;
    return {
      ready: ready.then(active => active && !released),
      release: () => {
        if (released) return;
        released = true;
        if (--this.count === 0) void this.restore(ready, this.generation);
      },
    };
  }

  private async enable(): Promise<boolean> {
    try {
      if (!await this.desktop?.setCaptureProtection?.(true)) return false;
      await afterPaint();
      return true;
    } catch (error) {
      reportError(error, 'enable capture protection');
      return false;
    }
  }

  private async restore(ready: Promise<boolean>, generation: number): Promise<void> {
    if (await ready) await afterPaint();
    if (this.generation !== generation) return;
    this.activation = undefined;
    try {
      await this.desktop?.setCaptureProtection?.(false);
    } catch (error) {
      reportError(error, 'restore window capture');
    }
  }
}
