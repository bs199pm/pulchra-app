import {ChannelPresentation} from '../channel-presentation/channel-presentation.component';
import {ChangeDetectionStrategy, Component, computed, inject, input, viewChild} from '@angular/core';
import type {BoardChannel} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideHash} from '@ng-icons/lucide';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';

@Component({
  selector: 'channel-name',
  imports: [ChannelPresentation, NgIcon, MediaDisplay],
  providers: [provideIcons({lucideHash})],
  templateUrl: './channel-name.component.html',
  host: {'[class.channel-name-compact]': 'compact()'},
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelName {
  private readonly boards = inject(MessageBoardService);
  readonly channelID = input.required<string>();
  readonly compact = input(false);
  readonly showDescription = input(true);
  readonly muteWhenRead = input(false);
  // Unknown read state is not evidence of unread content. Only a confirmed
  // positive count should give a sidebar channel the attention styling.
  readonly read = computed(() => this.muteWhenRead() && this.unreadCount() === 0);
  readonly channel = computed<BoardChannel | null>(
    () => this.boards.boardChannels().find((channel) => channel.channelID === this.channelID()) ?? null,
  );
  readonly unreadCount = computed(() => this.boards.unreadCountForChannel(this.channelID() as never));
  readonly selected = computed(() => this.boards.selectedChannel()?.channelID === this.channelID());
  readonly stillIconID = computed(() => this.channel()?.stillMediaID ?? this.channel()?.mediaID);
  readonly animatedIcon = viewChild<MediaDisplay>('animatedIcon');
}
