import {UpdateButton} from '../update-button/update-button';
import {NgOptimizedImage} from '@angular/common';
import {ChangeDetectionStrategy, Component, inject} from '@angular/core';
import {DesktopWindowService} from '@core/services/desktop-window.service';
import {WindowControls} from '../window-controls/window-controls.component';

@Component({
  selector: 'account-titlebar',
  imports: [NgOptimizedImage, WindowControls, UpdateButton],
  template: `@if (window.enabled()) {
    <header class="account-titlebar" data-sdk-drag-region>
      <span class="account-titlebar-brand"><img ngSrc="/logo-colorized.png" width="24" height="24" alt="" draggable="false" /> Pulchra</span>
      <div class="titlebar-actions"><ng-content /><app-update-button /><window-controls /></div>
    </header>
  }`,
  styles: `
    :host { display: block; flex: 0 0 auto; }
    .account-titlebar { display: flex; align-items: center; justify-content: space-between;
      min-height: var(--site-header-height); background: var(--background); border-bottom: 1px solid var(--border); user-select: none; }
    .account-titlebar-brand { display: flex; align-items: center; gap: .5rem; padding-left: .75rem;
      font-size: .8125rem; color: var(--muted-foreground); pointer-events: none; }
    .titlebar-actions { display:flex; align-items:center; gap:.75rem; }
    .account-titlebar-brand img { width: 24px; height: 24px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountTitlebar {
  protected readonly window = inject(DesktopWindowService);
}
