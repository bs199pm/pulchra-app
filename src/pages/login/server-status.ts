import {ChangeDetectionStrategy, Component, Injectable, input, signal} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideCheck, lucideEllipsis, lucideX} from '@ng-icons/lucide';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';

@Injectable()
export class ServerStatuses {
  readonly values = signal<Partial<Record<string, string>>>({});
  private readonly pending = new Map<string, Promise<void>>();

  check(url: string, refresh = false): Promise<void> {
    const pending = this.pending.get(url);
    if (pending) return pending;
    if (!refresh && this.values()[url]) return Promise.resolve();
    const request = window.pulchraDesktop!.serverStatus!(url)
      .catch(() => 'Unavailable')
      .then(status => {
        if (this.pending.get(url) === request) this.set(url, status);
      });
    this.pending.set(url, request);
    return request;
  }

  set(url: string, status: string): void {
    this.pending.delete(url);
    this.values.update(values => ({...values, [url]: status}));
  }
}

@Component({
  selector: 'server-status-icon',
  imports: [NgIcon, HlmTooltipImports],
  providers: [provideIcons({lucideCheck, lucideX, lucideEllipsis})],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {class: 'inline-flex shrink-0 items-center'},
  template: `
    <span class="inline-flex" role="img" [attr.aria-label]="status() || 'Checking'" [hlmTooltip]="status() || 'Checking'">
      @if (status() === 'Reachable') {
        <ng-icon name="lucideCheck" style="color: var(--color-green-500)" aria-hidden="true" />
      } @else if (status()) {
        <ng-icon name="lucideX" style="color: var(--destructive)" aria-hidden="true" />
      } @else {
        <ng-icon name="lucideEllipsis" style="color: var(--muted-foreground)" aria-hidden="true" />
      }
    </span>`,
})
export class ServerStatusIcon {
  readonly status = input<string>();
}
