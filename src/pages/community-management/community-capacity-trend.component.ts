import {storageSize} from './storage-size';
import {ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked} from '@angular/core';
import {DOCUMENT} from '@angular/common';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideInfo} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {CapacityTrend, CommunityStorageClient} from '@core/services/community-storage-client';
import {CommunityManagementContext} from './community-management-context';

@Component({
  selector: 'app-community-capacity-trend',
  imports: [NgIcon, HlmButtonImports, HlmTooltipImports],
  providers: [provideIcons({lucideInfo})],
  templateUrl: './community-capacity-trend.component.html',
  styleUrl: './community-capacity-trend.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityCapacityTrendComponent {
  private readonly context = inject(CommunityManagementContext);
  private readonly client = inject(CommunityStorageClient);
  private readonly destroy = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly history = signal<CapacityTrend | null>(null);
  private generation = 0;
  private busy = false;

  protected readonly chart = computed(() => {
    const history = this.history();
    const actual = Array.from({length: 8}, (_, index) => {
      const value = history?.history_bytes[index];
      return value == null ? null : BigInt(value);
    });
    const current = actual[7], first = actual.findIndex(value => value !== null);
    const canEstimate = current !== null && first >= 0 && first < 7;
    const forecast = Array.from({length: 7}, (_, day) => {
      if (!canEstimate) return null;
      const value = current! + (current! - actual[first]!) * BigInt(day + 1) / BigInt(7 - first);
      return value < 0n ? 0n : value;
    });
    const values = [...actual, ...forecast];
    const maximum = values.reduce<bigint>((max, value) => value !== null && value > max ? value : max, 0n);
    const points = values.map((bytes, index) => {
      const day = index - 7;
      const when = day === 0 ? 'Now' : day < 0 ? `${-day} ${day === -1 ? 'day' : 'days'} ago` : `In ${day} ${day === 1 ? 'day' : 'days'} (estimate)`;
      return {
        day, bytes, x: index * 40,
        y: maximum === 0n || bytes === null ? 160 : 160 - 152 * Number(bytes) / Number(maximum),
        description: `${when}: ${bytes === null ? 'Not enough history' : storageSize(bytes)}`,
      };
    });
    const path = (from: number, to: number) => {
      let connected = false;
      return points.slice(from, to).map(point => {
        if (point.bytes === null) {connected = false; return '';}
        const segment = `${connected ? 'L' : 'M'}${point.x},${point.y}`;
        connected = true;
        return segment;
      }).join(' ');
    };
    return {points, actual: path(0, 8), forecast: canEstimate ? path(7, 15) : ''};
  });

  constructor() {
    effect(() => {this.context.scope(); untracked(() => {++this.generation; this.busy = false; this.history.set(null); void this.refresh();});});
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
    const history = await this.client.capacityTrend(scope.id);
    if (this.destroy.destroyed || generation !== this.generation || scope !== this.context.scope()) return;
    this.busy = false;
    this.history.set(history);
  }


}
