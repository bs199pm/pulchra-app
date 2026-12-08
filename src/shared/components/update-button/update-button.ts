import {ChangeDetectionStrategy, Component, inject} from '@angular/core';
import {DesktopUpdates} from '@core/services/desktop-updates';

@Component({
  selector: 'app-update-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (updates.available()) {
    <button type="button" class="update-button" [disabled]="updates.busy()"
      [title]="updates.error() ?? 'Update Pulchra'" (click)="updates.activate()">
      <span aria-live="polite">{{ updates.label() }}</span>
    </button>
    @if (updates.error()) { <span class="update-error" role="alert">{{ updates.error() }}</span> }
  }`,
  styles: `:host { position: relative; -webkit-app-region: no-drag; }
    .update-button { background: var(--app-primary); color: var(--app-primary-foreground); border-radius: .3rem; padding: .25rem .65rem; font-size: .75rem; white-space: nowrap; cursor: pointer; }
    .update-button:disabled { cursor: default; opacity: .8; }
    .update-button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
    .update-error { position: absolute; right: 0; top: 100%; width: 16rem; padding: .5rem; background: var(--popover); color: var(--popover-foreground); z-index: 50; font-size: .75rem; }`,
})
export class UpdateButton {
  readonly updates = inject(DesktopUpdates);
}
