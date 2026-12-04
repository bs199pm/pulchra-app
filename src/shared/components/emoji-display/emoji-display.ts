import { ChangeDetectionStrategy, Component, Input, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { EmojiService } from '@core/services/emoji.service';
import { Skeleton } from '../skeleton/skeleton';

@Component({
  selector: 'emoji-display',
  templateUrl: './emoji-display.html',
  styleUrl: './emoji-display.css',
  imports: [Skeleton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.width]': 'resolvedSize',
    '[style.height]': 'resolvedSize',
  },
})
export class EmojiDisplayComponent {
  private readonly emojiService = inject(EmojiService);
  private readonly identifier = signal('');
  readonly independentAnimation = input(false);
  private readonly animationID = crypto.randomUUID();
  private readonly resolvedImage = computed(() => {
    const url = this.emojiService.getImageUrl(this.identifier());
    // A stable fragment isolates the browser's animation state without fetching
    // another copy of the community emoji or owning another object URL.
    return this.independentAnimation() && url.startsWith('blob:')
      ? `${url}#${this.animationID}` : url;
  });
  readonly imageState = linkedSignal(() => {
    this.identifier();
    this.resolvedImage();
    return 'loading' as 'loading' | 'loaded' | 'failed';
  });

  @Input({ required: true })
  set emojiIdentifier(value: string) {
    this.identifier.set(value ?? '');
  }

  get emojiIdentifier(): string {
    return this.identifier();
  }

  @Input() size: number | string = 24;
  @Input() loadingSkeleton = false;

  get imageUrl(): string { return this.resolvedImage(); }
  get imageLoadFailed(): boolean { return this.imageState() === 'failed'; }

  get resolvedSize(): string {
    return typeof this.size === 'number' ? `${this.size}px` : this.size;
  }

  cacheImage(event: Event): void {
    this.imageState.set('loaded');
    this.emojiService.retainImage(event.currentTarget as HTMLImageElement);
  }

  handleImageError(): void {
    this.imageState.set('failed');
  }
}
