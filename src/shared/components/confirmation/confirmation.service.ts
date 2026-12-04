import {ChangeDetectionStrategy, Component, DestroyRef, Injectable, inject} from '@angular/core';
import {NavigationStart, Router} from '@angular/router';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {firstValueFrom} from 'rxjs';
import {BrnDialogRef, injectBrnDialogContext} from '@spartan-ng/brain/dialog';
import {HlmDialogImports, HlmDialogService} from '@spartan-ng/helm/dialog';
import {HlmButtonImports} from '@spartan-ng/helm/button';

interface ConfirmationOptions {title?: string; action?: string; destructive?: boolean;}
interface ConfirmationData extends ConfirmationOptions {message: string;}

@Component({
  selector: 'app-confirmation',
  imports: [HlmDialogImports, HlmButtonImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {class: 'grid gap-4'},
  template: `
    <hlm-dialog-header>
      <h2 hlmDialogTitle>{{ data.title ?? 'Confirm action' }}</h2>
      <p hlmDialogDescription>{{ data.message }}</p>
    </hlm-dialog-header>
    <hlm-dialog-footer>
      <button hlmBtn type="button" variant="outline" data-confirm-cancel (click)="dialog.close(false)">Cancel</button>
      <button hlmBtn type="button" [variant]="data.destructive ? 'destructive' : 'default'" (click)="dialog.close(true)">{{ data.action ?? 'Continue' }}</button>
    </hlm-dialog-footer>`,
})
export class ConfirmationDialog {
  readonly data = injectBrnDialogContext<ConfirmationData>();
  readonly dialog = inject<BrnDialogRef<boolean>>(BrnDialogRef);
}

@Injectable({providedIn: 'root'})
export class ConfirmationService {
  private readonly dialogs = inject(HlmDialogService);
  private active: BrnDialogRef<boolean> | null = null;
  constructor() {
    inject(Router, {optional: true})?.events.pipe(takeUntilDestroyed()).subscribe(event => {
      if (event instanceof NavigationStart) this.active?.forceClose(false);
    });
  }
  async confirm(message: string, options: ConfirmationOptions = {}, owner?: DestroyRef): Promise<boolean> {
    if (this.active || owner?.destroyed) return false;
    const ref = this.dialogs.open<boolean, ConfirmationData>(ConfirmationDialog, {
      context: {message, ...options}, role: 'alertdialog', showCloseButton: false,
      autoFocus: '[data-confirm-cancel]', closeOnOutsidePointerEvents: false,
    });
    this.active = ref;
    const unregister = owner?.onDestroy(() => ref.forceClose(false));
    try {return (await firstValueFrom(ref.closed$, {defaultValue: false})) === true && !owner?.destroyed;}
    finally {if (!owner?.destroyed) unregister?.(); if (this.active === ref) this.active = null;}
  }
}

/** Bind confirmations to the lifetime of the page that requested them. */
export function injectConfirmation() {
  const service = inject(ConfirmationService), owner = inject(DestroyRef);
  return (message: string, options?: ConfirmationOptions) => service.confirm(message, options, owner);
}
