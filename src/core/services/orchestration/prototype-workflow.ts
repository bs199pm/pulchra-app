import {signal} from '@angular/core';
import {reportError} from '../report-error';

/** Serializes one workflow's actions without dropping callers or blocking other workflows. */
export class PrototypeWorkflow {
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly message = signal<string | null>(null);
  private tail: Promise<void> | null = null;
  private pending = 0;

  async run(action: () => Promise<void>, failureMessage: string | ((error: unknown) => string) = 'Pulchra could not confirm that action. Refresh before trying again.',
    current: () => boolean = () => true, blocking = true): Promise<void> {
    const previous = this.tail;
    let release!: () => void;
    const completion = new Promise<void>(resolve => {release = resolve;});
    this.tail = completion;
    if (blocking) {
      this.pending++;
      this.busy.set(true);
    }
    if (previous) await previous;
    try {
      if (!current()) return;
      this.error.set(null);
      this.message.set(null);
      await action();
    } catch (error) {
      reportError(error, 'prototype-workflow');
      if (current()) this.error.set(typeof failureMessage === 'function' ? failureMessage(error) : failureMessage);
    } finally {
      if (this.tail === completion) this.tail = null;
      if (blocking) this.busy.set(--this.pending > 0);
      release();
    }
  }
}
