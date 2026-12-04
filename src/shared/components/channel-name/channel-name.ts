import {booleanAttribute, ChangeDetectionStrategy, Component, computed, inject, input} from '@angular/core';
import {ChannelPresentation} from '../channel-presentation/channel-presentation.component';
import {ChannelService} from '@core/services/channel.service';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideHash} from '@ng-icons/lucide';
import {toUUIDv4} from '@core/utils/uuid.utils';
import {MediaDisplayComponent} from '../media-display/media-display';
import {GroupDMIconComponent} from '../group-dm-icon/group-dm-icon';

@Component({
  selector: 'channel-name',
  templateUrl: './channel-name.html',
  imports: [ChannelPresentation, NgIcon, GroupDMIconComponent, MediaDisplayComponent],
  providers: [provideIcons({lucideHash})],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelNameComponent {
  private readonly channels = inject(ChannelService);
  readonly channelID = input<string | null>();
  readonly showUnreadCount = input(true, {transform: booleanAttribute});
  readonly mentioned = input(false, {transform: booleanAttribute});
  readonly channel = computed(() => {
    const id = this.channelID();
    return id ? this.channels.getChannelByID(toUUIDv4(id)) : undefined;
  });
  readonly unreadCount = computed(() => {
    const id = this.channelID();
    return id && this.showUnreadCount() ? this.channels.unreadCountForChannel(toUUIDv4(id)) : 0;
  });
}
