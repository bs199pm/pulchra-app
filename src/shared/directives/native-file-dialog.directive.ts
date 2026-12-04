import {Directive, OnDestroy, inject} from '@angular/core';
import {NativeDialogTracker} from '@core/services/native-dialog-tracker';

/** Includes browser-owned file dialogs in the app's native focus handoff. */
@Directive({
  selector: 'input[type=file][appNativeFileDialog]',
  host: {
    '(click)': 'dialogOpened()',
    '(change)': 'dialogClosed()',
    '(cancel)': 'dialogClosed()',
  },
})
export class NativeFileDialogDirective implements OnDestroy {
  private readonly dialogs = inject(NativeDialogTracker);
  private finishDialog: (() => void) | undefined;

  protected dialogOpened(): void {
    if (this.finishDialog) return;
    // The click listener runs before the browser opens its modal picker.
    void this.dialogs.run(() => new Promise<void>((resolve) => {
      this.finishDialog = resolve;
    }));
  }

  protected dialogClosed(): void {
    this.finishDialog?.();
    this.finishDialog = undefined;
  }

  ngOnDestroy(): void {
    this.dialogClosed();
  }
}
