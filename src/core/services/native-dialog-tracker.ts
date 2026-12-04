import {computed, Injectable, signal} from '@angular/core';

/** Tracks native dialogs that temporarily blur the webview as part of an in-app action. */
@Injectable({providedIn: 'root'})
export class NativeDialogTracker {
  private readonly activeCount = signal(0);
  private readonly focusExemption = signal(false);

  readonly blurExempt = computed(() => this.focusExemption() && this.activeCount() > 0);

  async run<T>(openDialog: () => Promise<T>): Promise<T> {
    this.activeCount.update((count) => count + 1);
    this.focusExemption.set(true);
    try {
      return await openDialog();
    } finally {
      this.activeCount.update((count) => Math.max(0, count - 1));
      if (this.activeCount() === 0) this.focusExemption.set(false);
    }
  }

  windowRegainedFocus(): void {
    this.focusExemption.set(false);
  }
}
