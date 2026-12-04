import {
  Component,
  EventEmitter,
  Input,
  OnDestroy,
  Output,
  computed,
  inject,
  signal
} from '@angular/core';
import { HlmButtonImports } from '@spartan-ng/helm/button';

import {
  ChannelService,
  type Channel
} from '@core/services/channel.service';

const CHANNEL_AUTO_RESOLVE_DELAY_MS = 250;

@Component({
  selector: 'mention-channel-search',
  templateUrl: './mention-channel-search.html',
  styleUrl: './mention-channel-search.css',
  imports: [HlmButtonImports]
})
export class MentionChannelSearchComponent implements OnDestroy {
  private readonly channelService = inject(ChannelService);
  private readonly querySignal = signal('');
  private autoResolveTimer?: ReturnType<typeof setTimeout>;

  @Input() autoResolveExactMatch = false;

  @Input({ required: true })
  set query(value: string) {
    this.querySignal.set(value);
    this.scheduleAutoResolve();
  }

  get query(): string {
    return this.querySignal();
  }

  @Output() readonly channelSelected = new EventEmitter<Channel>();

  readonly displayedChannels = computed(() => {
    const normalizedQuery = this.querySignal().trim().toLowerCase();

    if (!normalizedQuery) {
      return [];
    }

    return this.channelService.boardChannels().filter(channel =>
      channel.name.toLowerCase().includes(normalizedQuery)
    );
  });

  ngOnDestroy(): void {
    this.clearAutoResolveTimer();
  }

  selectChannel(channel: Channel): void {
    this.channelSelected.emit(channel);
  }

  private scheduleAutoResolve(): void {
    this.clearAutoResolveTimer();

    if (!this.query.trim()) {
      return;
    }

    this.autoResolveTimer = setTimeout(() => {
      this.autoResolveTimer = undefined;

      if (!this.autoResolveExactMatch) {
        return;
      }

      const normalizedQuery = this.query.trim().toLowerCase();
      const exactMatches = this.displayedChannels().filter(
        channel => channel.name.trim().toLowerCase() === normalizedQuery
      );

      if (exactMatches.length === 1) {
        this.channelSelected.emit(exactMatches[0]);
      }
    }, CHANNEL_AUTO_RESOLVE_DELAY_MS);
  }

  private clearAutoResolveTimer(): void {
    if (this.autoResolveTimer === undefined) {
      return;
    }

    clearTimeout(this.autoResolveTimer);
    this.autoResolveTimer = undefined;
  }
}
