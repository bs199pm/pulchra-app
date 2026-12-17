import {ChangeDetectionStrategy, Component, DestroyRef, Injectable, computed, inject, signal} from '@angular/core';
import type {DesktopUpdateState} from '@core/interfaces/desktop';
import {firstValueFrom} from 'rxjs';
import {BrnDialogRef, injectBrnDialogContext} from '@spartan-ng/brain/dialog';
import {HlmDialogImports, HlmDialogService} from '@spartan-ng/helm/dialog';
import {HlmButtonImports} from '@spartan-ng/helm/button';

type UpdateChoice = 'restart' | 'toggle-on-close';
interface UpdatePrompt {version: string; scheduled: boolean;}

@Component({
  selector: 'app-update-ready-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmDialogImports, HlmButtonImports],
  host: {class: 'grid gap-4'},
  template: `
    <hlm-dialog-header>
      <h2 hlmDialogTitle>Update ready</h2>
      <p hlmDialogDescription>Version {{ data.version }} {{ data.scheduled
        ? 'will install when you close Pulchra.' : 'is ready to install.' }}</p>
    </hlm-dialog-header>
    <hlm-dialog-footer>
      <button hlmBtn type="button" variant="outline" data-update-cancel (click)="dialog.close()">Cancel</button>
      <button hlmBtn type="button" variant="outline" (click)="dialog.close('toggle-on-close')">
        {{ data.scheduled ? 'Undo install on close' : 'Install on close' }}
      </button>
      <button hlmBtn type="button" (click)="dialog.close('restart')">Restart now</button>
    </hlm-dialog-footer>`,
})
export class UpdateReadyDialog {
  readonly data = injectBrnDialogContext<UpdatePrompt>();
  readonly dialog = inject<BrnDialogRef<UpdateChoice>>(BrnDialogRef);
}

@Injectable({providedIn: 'root'})
export class DesktopUpdates {
  private readonly api = globalThis.window?.pulchraDesktop?.updates;
  private readonly dialogs = inject(HlmDialogService);
  private prompting = false;
  private promptedVersion: string | null = null;
  readonly state = signal<DesktopUpdateState | null>(null);
  readonly available = computed(() => this.state()?.available === true);
  readonly error = signal<string | null>(null);
  readonly busy = computed(() => ['downloading', 'installing'].includes(this.state()?.phase ?? ''));
  readonly label = computed(() => {
    const state = this.state();
    if (state?.phase === 'downloading') return state.progress === 100 ? 'Preparing update\u2026' : `Downloading ${state.progress}%`;
    if (state?.phase === 'downloaded') return state.installOnClose ? 'Update on close' : 'Restart to update';
    if (state?.phase === 'installing') return 'Restarting\u2026';
    return 'Update';
  });
  readonly canCheck = !!this.api?.check;
  readonly checkError = signal(false);
  private readonly receive = (state: DesktopUpdateState) => {
    if (state.revision < (this.state()?.revision ?? -1)) return;
    this.checkError.set(false);
    this.state.set(state);
    this.error.set(state.error);
    if (state.phase === 'downloaded' && !state.installOnClose && this.promptedVersion !== state.latestVersion) {
      this.promptedVersion = state.latestVersion;
      void this.promptRestart();
    }
  };
  constructor() {
    if (this.api) {
      inject(DestroyRef).onDestroy(this.api.onChange(this.receive));
      void this.api.state().then(this.receive).catch(() => { if (!this.state()) this.checkError.set(true); });
    }
  }
  async check() {
    if (!this.api?.check || this.state()?.checking || this.busy()) return;
    try { this.receive(await this.api.check()); }
    catch { this.checkError.set(true); }
  }
  async activate() {
    if (this.busy()) return;
    if (this.state()?.phase === 'downloaded') return this.promptRestart();
    try { await this.api?.download(); }
    catch { this.error.set('Download failed. Please try again.'); }
  }
  private async promptRestart() {
    if (this.prompting) return;
    this.prompting = true;
    try {
      const state = this.state();
      if (!state?.latestVersion || state.phase !== 'downloaded') return;
      const scheduled = state.installOnClose === true;
      const ref = this.dialogs.open<UpdateChoice, UpdatePrompt>(UpdateReadyDialog, {
        context: {version: state.latestVersion, scheduled}, contentClass: 'app-theme sm:max-w-lg',
        role: 'alertdialog', showCloseButton: false, autoFocus: '[data-update-cancel]', closeOnOutsidePointerEvents: false,
      });
      const choice = await firstValueFrom(ref.closed$, {defaultValue: undefined});
      if (choice === 'restart') await this.api?.restart();
      if (choice === 'toggle-on-close') await this.api?.setInstallOnClose(!scheduled);
    } catch { this.error.set('Could not apply the update choice. Please try again.'); }
    finally { this.prompting = false; }
  }
}
