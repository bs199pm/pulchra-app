import {DestroyRef, inject} from '@angular/core';

export class ManagementLoadRetry {
  private timer?: ReturnType<typeof setTimeout>;
  private delay = 1000;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancel());
  }

  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  reset(): void {
    this.cancel();
    this.delay = 1000;
  }

  schedule(load: () => void): void {
    this.cancel();
    this.timer = setTimeout(load, this.delay);
    this.delay = Math.min(this.delay * 2, 30000);
  }
}
