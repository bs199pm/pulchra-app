import {storageSize} from './storage-size';
import {ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked} from '@angular/core';
import {DOCUMENT} from '@angular/common';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideInfo} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {CommunityStorageClient, ConsumptionWindow} from '@core/services/community-storage-client';
import {CommunityManagementContext} from './community-management-context';

@Component({selector: 'app-community-consumption-chart', imports: [NgIcon, HlmButtonImports, HlmTooltipImports],
  providers: [provideIcons({lucideInfo})], templateUrl: './community-consumption-chart.component.html',
  styleUrl: './community-consumption-chart.component.css', changeDetection: ChangeDetectionStrategy.OnPush})
export class CommunityConsumptionChartComponent {
  private readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityStorageClient);
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly windows = signal<ConsumptionWindow[] | null>(null);
  private generation = 0;
  private busy = false;
  protected readonly chart = computed(() => {
    const windows = this.windows();
    const maximum = Math.max(0, ...(windows ?? []).map(window => Number(window.average_bytes ?? 0)));
    const format = (bytes: number) => storageSize(BigInt(bytes));
    return {maximum: maximum ? format(maximum) : '', bars: Array.from({length: 8}, (_, index) => {
      const window = windows?.[index], bytes = window?.average_bytes == null ? null : Number(window.average_bytes);
      const start = String(index * 3).padStart(2, '0'), end = String((index + 1) * 3).padStart(2, '0');
      return {label: end, height: bytes === null || maximum === 0 ? 0 : 100 * bytes / maximum,
        missing: bytes === null,
        description: `${start}:00–${end}:00 UTC: ${bytes === null ? 'Not enough history' : `${format(bytes)} average, ${window!.observed_days} observed days`}`};
    })};
  });

  constructor() {
    effect(() => {this.context.scope(); untracked(() => {++this.generation; this.busy = false; this.windows.set(null); void this.refresh();});});
    const refresh = () => void this.refresh();
    const timer = window.setInterval(refresh, 60_000);
    this.document.addEventListener('visibilitychange', refresh);
    this.destroy.onDestroy(() => {window.clearInterval(timer); this.document.removeEventListener('visibilitychange', refresh);});
  }
  private async refresh(): Promise<void> {
    const scope = this.context.scope();
    if (!scope || this.busy || this.destroy.destroyed || this.document.visibilityState === 'hidden') return;
    this.busy = true;
    const generation = this.generation;
    const windows = await this.client.consumptionPattern(scope.id);
    if (this.destroy.destroyed || generation !== this.generation || scope !== this.context.scope()) return;
    this.busy = false; this.windows.set(windows);
  }
}
