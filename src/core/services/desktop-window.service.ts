import {reportError} from '@core/services/report-error';
import {DestroyRef, inject, Injectable, InjectionToken, signal} from '@angular/core';
import {AppNotificationService} from '@core/services/app-notification.service';
import type {DesktopWindow} from '@core/interfaces/desktop';
export const DESKTOP_WINDOW = new InjectionToken<DesktopWindow | null>('Main desktop window', {
  providedIn: 'root', factory: () => window.pulchraDesktop?.window ?? null,
});

@Injectable({providedIn: 'root'})
export class DesktopWindowService {
  private readonly appNotifications = inject(AppNotificationService);
  private readonly window = inject(DESKTOP_WINDOW);
  private readonly destroyRef = inject(DestroyRef);
  readonly enabled = signal(false);
  readonly maximized = signal(false);
  readonly pending = signal(false);
  private resizeRevision = 0;

  constructor() {
    void this.initialize();
  }

  private async initialize(): Promise<void> {
    const window = this.window;
    if (!window) return;
    try {
      if (await window.isDecorated() || this.destroyRef.destroyed) return;
      this.enabled.set(true);
      const stop = await window.onResized(() => { void this.refreshMaximized(); });
      if (this.destroyRef.destroyed) { stop(); return; }
      this.destroyRef.onDestroy(stop);
      await this.refreshMaximized();
    } catch (caughtError) {reportError(caughtError,'desktop-window.service.ts:31'); /* Browser previews and decorated shells keep their native controls. */ }
  }

  private async refreshMaximized(): Promise<void> {
    const revision = ++this.resizeRevision;
    const value = await this.window?.isMaximized().catch((caughtError) => {reportError(caughtError,'desktop-window.service.ts:36');return null;});
    if (!this.destroyRef.destroyed && revision === this.resizeRevision && value != null) this.maximized.set(value);
  }

  async act(action: 'minimize' | 'toggleMaximize' | 'close'): Promise<void> {
    if (!this.window || !this.enabled() || this.pending()) return;
    this.pending.set(true);
    try {
      await this.window[action]();
      if (action === 'toggleMaximize') await this.refreshMaximized();
    } catch (caughtError) {reportError(caughtError,'desktop-window.service.ts:46');
      this.appNotifications.sendAppNotification({level: 'error', message: 'Could not update the window. Please try again.'});
    } finally { this.pending.set(false); }
  }
}
