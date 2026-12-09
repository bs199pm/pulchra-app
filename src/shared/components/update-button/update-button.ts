import {ChangeDetectionStrategy, Component, inject} from '@angular/core';
import {DesktopUpdates} from '@core/services/desktop-updates';
import {DatePipe} from '@angular/common';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';

@Component({
  selector: 'app-update-button',
  imports: [DatePipe, HlmTooltipImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (updates.available()) {
    <button type="button" class="update-button" [disabled]="updates.busy()"
      [hlmTooltip]="releaseDetails" position="bottom" (click)="updates.activate()">
      <span aria-live="polite">{{ updates.label() }}</span>
    </button>
    <ng-template #releaseDetails>
      @if (updates.state(); as release) {
        <dl class="release-details">
          <dt>Current version</dt><dd>{{ release.currentVersion }}</dd>
          <dt>Latest version</dt><dd>{{ release.latestVersion }}</dd>
          <dt>Released</dt><dd>{{ (release.publishedAt | date:'mediumDate') ?? 'Date unavailable' }}</dd>
        </dl>
      }
    </ng-template>
    @if (updates.error()) { <span class="update-error" role="alert">{{ updates.error() }}</span> }
  }`,
  styles: `:host { position: relative; -webkit-app-region: no-drag; }
    .update-button { background: var(--app-primary); color: var(--app-primary-foreground); border-radius: .3rem; padding: .25rem .65rem; font-size: .75rem; white-space: nowrap; cursor: pointer; }
    .update-button:disabled { cursor: default; opacity: .8; }
    .update-button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
    .release-details { display: grid; grid-template-columns: auto auto; gap: .25rem 1rem; padding: .2rem 0; text-align: left; white-space: nowrap; }
    .release-details dd { margin: 0; font-weight: 600; }
    .update-error { position: absolute; right: 0; top: 100%; width: 16rem; padding: .5rem; background: var(--popover); color: var(--popover-foreground); z-index: 50; font-size: .75rem; }`,
})
export class UpdateButton {
  readonly updates = inject(DesktopUpdates);
}
