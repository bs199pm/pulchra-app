import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideInfo} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';

@Component({
  selector: 'app-community-online-nodes-chart',
  imports: [NgIcon, HlmButtonImports, HlmTooltipImports],
  providers: [provideIcons({lucideInfo})],
  templateUrl: './community-online-nodes-chart.component.html',
  styleUrl: './community-consumption-chart.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityOnlineNodesChartComponent {
  readonly averages = input<readonly (number | null)[] | null>(null);
  protected readonly bars = computed(() => {
    const averages = this.averages();
    const maximum = Math.max(0, ...(averages ?? []).map(value => value ?? 0));
    return Array.from({length: 8}, (_, index) => {
      const value = averages?.[index] ?? null;
      const start = String(index * 3).padStart(2, '0'), end = String((index + 1) * 3).padStart(2, '0');
      return {
        label: end, missing: value === null,
        height: value === null || maximum === 0 ? 0 : 100 * value / maximum,
        description: `${start}:00–${end}:00 UTC: ${value === null ? 'Not enough history' : `${(value / 100).toLocaleString(undefined, {maximumFractionDigits: 2})} nodes online on average`}`,
      };
    });
  });
}
