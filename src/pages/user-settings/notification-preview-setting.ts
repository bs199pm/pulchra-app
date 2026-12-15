import {ChangeDetectionStrategy, Component, DestroyRef, inject, signal} from '@angular/core';
import {HlmFieldImports} from '@spartan-ng/helm/field';
import {HlmSwitchImports} from '@spartan-ng/helm/switch';
import {centralHost} from '@core/runtime/central-host.mjs';
import {accountTransition} from '@core/services/standard-library-bridge';

@Component({
  selector: 'app-notification-preview-setting',
  imports: [HlmFieldImports, HlmSwitchImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div hlmField orientation="horizontal">
      <div class="flex-1">
        <label hlmFieldLabel for="notification-previews">Message previews in notifications</label>
        <p hlmFieldDescription>Show message text in notifications on this device, including desktop popups. Changes save automatically.</p>
      </div>
      <hlm-switch inputId="notification-previews" [checked]="enabled() === true"
        [disabled]="enabled() === null || saving()" (checkedChange)="save($event)" />
    </div>
    @if (error()) { <p role="status">{{ error() }}</p> }
  `,
})
export class NotificationPreviewSetting {
  readonly enabled = signal<boolean | null>(null);
  readonly saving = signal(false);
  readonly error = signal('');
  private readonly abort = new AbortController();
  private readonly session = accountTransition;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abort.abort());
    void this.load();
  }

  private current(): boolean {
    return !this.abort.signal.aborted && accountTransition === this.session;
  }

  private async load(): Promise<void> {
    try {
      const policy = await centralHost().notification.policy({signal: this.abort.signal});
      if (this.current()) this.enabled.set(policy.previews);
    } catch {
      if (this.current()) this.error.set('Could not load the notification preview setting.');
    }
  }

  async save(previews: boolean): Promise<void> {
    if (!this.current() || this.enabled() === null || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const notifications = centralHost().notification;
      const options = {signal: this.abort.signal};
      const policy = await notifications.policy(options);
      if (!this.current()) return;
      const saved = await notifications.setPolicy({...policy, previews}, options);
      if (this.current()) this.enabled.set(saved.previews);
    } catch {
      if (this.current()) this.error.set('Could not save the notification preview setting.');
    } finally {
      if (this.current()) this.saving.set(false);
    }
  }
}
