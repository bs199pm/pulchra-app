import {VISIBLE_CHANNEL_AT_LATEST} from '../channel-display/message-viewport';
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
  readonly showUnreadCount = input(true);
  readonly muteWhenRead = input(false);
  readonly read = computed(() => this.muteWhenRead() && this.boards.isChannelRead(this.channelID()));
  readonly channel = computed<BoardChannel | null>(
    () => this.boards.boardChannels().find((channel) => channel.channelID === this.channelID()) ?? null,
  );
  private readonly visibleAtLatest = inject(VISIBLE_CHANNEL_AT_LATEST);
  readonly unreadCount = computed(() => !this.showUnreadCount() || this.visibleAtLatest() === this.channelID()
    ? 0 : this.boards.unreadCountForChannel(this.channelID()));
  readonly selected = computed(() => this.boards.selectedChannel()?.channelID === this.channelID());
  readonly stillIconID = computed(() => this.channel()?.stillMediaID ?? this.channel()?.mediaID);
  readonly animatedIcon = viewChild<MediaDisplay>('animatedIcon');
}
