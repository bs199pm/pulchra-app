import { booleanAttribute, Component, input } from '@angular/core';

export type SkeletonShape = 'rectangle' | 'text' | 'circle';

const SHIMMER_DURATION_MS = 3_600;
const shimmerEpoch = Date.now();

function synchronizedShimmerDelay(): string {
  return `${-((Date.now() - shimmerEpoch) % SHIMMER_DURATION_MS)}ms`;
}

@Component({
  selector: 'app-skeleton',
  template: '',
  styleUrl: './skeleton.css',
  host: {
    'aria-hidden': 'true',
    'data-slot': 'skeleton',
    '[attr.data-shape]': 'shape()',
    '[class.skeleton--animated]': 'animated()',
    '[class.skeleton--circle]': 'shape() === "circle"',
    '[class.skeleton--text]': 'shape() === "text"',
    '[style.--skeleton-shimmer-delay]': 'shimmerDelay',
  },
})
export class Skeleton {
  readonly shape = input<SkeletonShape>('rectangle');
  readonly animated = input(true, { transform: booleanAttribute });

  protected readonly shimmerDelay = synchronizedShimmerDelay();
}
