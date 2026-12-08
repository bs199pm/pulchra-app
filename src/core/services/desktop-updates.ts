import {DestroyRef, Injectable, computed, inject, signal} from '@angular/core';
import type {DesktopUpdateState} from '@core/interfaces/desktop';
import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';

@Injectable({providedIn: 'root'})
export class DesktopUpdates {
  private readonly api = globalThis.window?.pulchraDesktop?.updates;
  private readonly confirmation = inject(ConfirmationService);
  private prompting = false;
  private promptedVersion: string | null = null;
  readonly state = signal<DesktopUpdateState | null>(null);
  readonly available = computed(() => this.state()?.available === true);
  readonly error = signal<string | null>(null);
  readonly busy = computed(() => ['downloading', 'installing'].includes(this.state()?.phase ?? ''));
  readonly label = computed(() => {
    const state = this.state();
    if (state?.phase === 'downloading') return state.progress === 100 ? 'Preparing update\u2026' : `Downloading ${state.progress}%`;
    if (state?.phase === 'downloaded') return 'Restart to update';
    if (state?.phase === 'installing') return 'Restarting\u2026';
    return 'Update';
  });
  constructor() {
    const receive = (state: DesktopUpdateState) => {
      if (state.revision < (this.state()?.revision ?? -1)) return;
      this.state.set(state);
      this.error.set(state.error);
      if (state.phase === 'downloaded' && this.promptedVersion !== state.latestVersion) {
        this.promptedVersion = state.latestVersion;
        void this.promptRestart();
      }
    };
    if (this.api) {
      inject(DestroyRef).onDestroy(this.api.onChange(receive));
      void this.api.state().then(receive).catch(() => {});
    }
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
      if (await this.confirmation.confirm(`Version ${this.state()?.latestVersion} is ready. Restart Pulchra to install the update.`, {title: 'Update ready', action: 'Restart now'})) {
        await this.api?.restart();
      }
    } catch { this.error.set('Could not restart to update. Please try again.'); }
    finally { this.prompting = false; }
  }
}
