import {serverControls} from '@core/runtime/server-controls.mjs';
import {ChangeDetectionStrategy, Component, DestroyRef, Injectable, computed, inject, input, signal} from '@angular/core';
import type {ServerCheck} from '@core/interfaces/desktop';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideSignalHigh, lucideSignalMedium, lucideSignalLow, lucideEllipsis, lucideX} from '@ng-icons/lucide';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';

@Injectable()
export class ServerStatuses {
  readonly values = signal<Partial<Record<string, ServerCheck>>>({});
  private readonly pending = new Map<string, Promise<void>>();

  constructor() {
    const unsubscribe = serverControls()?.onActiveRoute?.(({url, result}) => {
      if (this.values()[url] && !this.pending.has(url)) this.set(url, result);
    });
    if (unsubscribe) inject(DestroyRef).onDestroy(unsubscribe);
  }

  check(url: string, refresh = false): Promise<void> {
    const pending = this.pending.get(url);
    if (pending) return pending;
    if (!refresh && this.values()[url]) return Promise.resolve();
    const started = performance.now();
    const request = serverControls()!.serverStatus!(url)
      .catch(() => ({status: 'Unavailable'}))
      .then(result => {
        if (this.pending.get(url) !== request) return;
        // A live UI reload can still be connected to an older desktop shell.
        this.set(url, typeof result === 'string'
          ? {status: result, latencyMs: Math.round(performance.now() - started)}
          : result);
      });
    this.pending.set(url, request);
    return request;
  }

  set(url: string, status: ServerCheck): void {
    this.pending.delete(url);
    this.values.update(values => ({...values, [url]: status}));
  }
}

@Component({
  selector: 'server-status-icon',
  imports: [NgIcon, HlmTooltipImports],
  providers: [provideIcons({lucideSignalHigh, lucideSignalMedium, lucideSignalLow, lucideX, lucideEllipsis})],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {class: 'inline-flex shrink-0 items-center'},
  template: `
    <span class="inline-flex" role="img" [attr.aria-label]="indicator().label" [hlmTooltip]="indicator().label">
      <ng-icon [name]="indicator().icon" [style.color]="indicator().color" aria-hidden="true" />
    </span>`,
})
export class ServerStatusIcon {
  readonly status = input<ServerCheck>();
  readonly indicator = computed(() => {
    const result = this.status();
    if (!result) return {icon: 'lucideEllipsis', color: 'var(--muted-foreground)', label: 'Checking'};
    if (result.status !== 'Reachable') return {icon: 'lucideX', color: 'var(--destructive)', label: result.status};
    const ms = result.latencyMs;
    if (ms == null) return {icon: 'lucideEllipsis', color: 'var(--muted-foreground)', label: 'Latency unavailable'};
    const route = result.mirror ? `Mirror ${result.mirror}` : 'Primary';
    const label = `${route} · ${ms || '<1'} ms`;
    if (ms < 150) return {icon: 'lucideSignalHigh', color: 'var(--color-green-500)', label};
    if (ms < 400) return {icon: 'lucideSignalMedium', color: 'var(--color-yellow-500)', label};
    return {icon: 'lucideSignalLow', color: 'var(--destructive)', label};
  });
}

// The account sheet creates this view on open, so each visit reads the active
// desktop server and checks only that server's reachability.
@Component({
  selector: 'current-server-summary',
  imports: [ServerStatusIcon],
  providers: [ServerStatuses],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {class: 'ml-auto inline-flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground'},
  template: `
    @if (url) {
      <server-status-icon [status]="statuses.values()[url]" />
      <span class="truncate" [title]="nickname()">{{ nickname() }}</span>
    }`,
})
export class CurrentServerSummary {
  private readonly desktop = serverControls();
  protected readonly url = this.desktop?.currentServer ? this.desktop.currentServer() : this.desktop?.server;
  protected readonly nickname = signal('Saved server');
  protected readonly statuses = inject(ServerStatuses);

  async ngOnInit(): Promise<void> {
    if (!this.url) return;
    if (this.desktop?.serverStatus) void this.statuses.check(this.url);
    else this.statuses.set(this.url, {status: 'Unavailable'});

    const entries = await this.desktop?.serverList?.().catch(() => []);
    this.nickname.set(entries?.find(entry => entry.url === this.url)?.nickname || 'Saved server');
  }
}
