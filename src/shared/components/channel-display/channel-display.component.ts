import {ChannelService} from '@core/services/channel.service';
import {ChannelUsageService} from '@core/services/channel-usage.service';
import {CommunityPresenceService} from '@core/services/community-presence.service';
import {DatePipe} from '@angular/common';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideBell, lucideBellOff, lucideTriangleAlert} from '@ng-icons/lucide';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDropdownMenuImports} from '@spartan-ng/helm/dropdown-menu';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {ChannelNotificationPreferencesService, NOTIFICATION_MUTE_DURATIONS} from '@core/services/channel-notification-preferences.service';
import {AppNotificationService} from '@core/services/app-notification.service';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  model,
  output,
  viewChild,
  untracked,
  ViewEncapsulation,
} from '@angular/core';
import {HlmTabsImports} from '@spartan-ng/helm/tabs';
import {MessageBoardService} from '@core/services/message-board.service';
import {ChannelName} from '@shared/components/channel-name/channel-name.component';
import {ChannelMessagesTab} from './channel-messages-tab/channel-messages-tab.component';
import {ChannelCallTab} from './channel-call-tab/channel-call-tab.component';
import {ChannelMediaTab} from './channel-media-tab/channel-media-tab.component';
import {ChannelPinsTab} from './channel-pins-tab/channel-pins-tab.component';
import {ChannelSettingsTab} from './channel-settings-tab/channel-settings-tab.component';
import {ChannelUsersTab} from './channel-users-tab/channel-users-tab.component';
import {AnonymousBoardService} from '@core/services/anonymous-board.service';
import {AnonymousMessages} from './anonymous-messages';

import {ChannelHeader} from '../channel-header/channel-header.component';
import {SkeletonLayout} from '../skeleton/skeleton-layout';
import {CHANNEL_PAGES, type ChannelPage} from '../channel-header/channel-pages';
export {isChannelPage, type ChannelPage} from '../channel-header/channel-pages';

@Component({
  selector: 'channel-display',
  imports: [
    DatePipe, NgIcon, HlmButtonImports, HlmDropdownMenuImports, HlmTooltipImports,
    ChannelHeader,
    SkeletonLayout,
    HlmTabsImports,
    ChannelName,
    ChannelMessagesTab,
    ChannelCallTab,
    ChannelMediaTab,
    ChannelPinsTab,
    ChannelSettingsTab,
    ChannelUsersTab,
    AnonymousMessages,
  ],
  providers: [provideIcons({lucideBell, lucideBellOff, lucideTriangleAlert})],
  templateUrl: './channel-display.component.html',
  styleUrl: './channel-display.component.scss',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelDisplay {
  private readonly usage=inject(ChannelUsageService);
  private readonly presence = inject(CommunityPresenceService);
  readonly anonymous = inject(AnonymousBoardService);
  readonly boards = inject(MessageBoardService);
  private readonly socialChannels = inject(ChannelService);
  readonly anonymousWarning = 'Anon messages cannot be guaranteed in communities under 3 people. Use at your own risk.';
  readonly showAnonymousWarning = computed(() => {const count=this.boards.communityMemberCount();return this.anonymous.enabled()&&count!==null&&count<3;});
  readonly notifications = inject(ChannelNotificationPreferencesService);
  private readonly appNotifications = inject(AppNotificationService);
  readonly muteOptions = NOTIFICATION_MUTE_DURATIONS;
  readonly mutedUntil = computed(() => this.notifications.mutedUntil(this.channelID()));
  readonly canManageChannel = computed(() => this.boards.canManageChannel(this.channelID()));
  readonly callTab = viewChild(ChannelCallTab);
  readonly channelID = input.required<string>();
  readonly channelTab = model<ChannelPage>('messages');
  readonly tabSlide = linkedSignal({
    source: () => ({channelID: this.channelID(), tab: this.channelTab()}),
    computation: (current, previous): 'left' | 'right' | null => {
      if (!previous || previous.source.channelID !== current.channelID || previous.source.tab === current.tab) return null;
      const index = (tab: ChannelPage) => CHANNEL_PAGES.findIndex(page => page.id === tab);
      return index(current.tab) > index(previous.source.tab) ? 'right' : 'left';
    },
  });
  readonly selectedMessageID = input<string | null>(null);
  readonly messageSelected = output<string | null>();
  readonly channel = computed(
    () =>
      this.boards
        .boardChannels()
        .find((channel) => channel.channelID === this.channelID()) ?? null,
  );
  readonly callingEnabled = computed(() => this.channel()?.callingEnabled !== false);
  readonly pages = computed(() => CHANNEL_PAGES.filter(page =>
    (!this.anonymous.enabled() || (page.id !== 'vc' && page.id !== 'pins' && page.id !== 'users')) &&
    (page.id !== 'vc' || this.callingEnabled()) && (page.id !== 'settings' || this.canManageChannel() || (this.boards.hasCommunityPermission(44) || this.boards.hasCommunityPermission(36)))));

  constructor() {
    effect(onCleanup => {
      const id=this.channelID(),channel=this.socialChannels.channels().find(row=>row.channelID===id&&row.kind!=='board');
      if(!channel)return;
      untracked(()=>void this.boards.openConversation({channelID:id,kind:'board',name:channel.name,description:channel.description??null,
        nsfw:channel.nsfw,callingEnabled:false,permissions:(channel.currentUserPermissions?.includes('message.read')?1:0)|(channel.currentUserPermissions?.includes('message.create')?2:0)}));
      onCleanup(()=>this.boards.closeConversation(id));
    });
    effect(() => { this.channelID(); untracked(() => void this.notifications.load()); });
    effect(onCleanup => {
      const channel = this.channelID();
      const row=this.channel();
      if(row && !row.internal && row.settingsAvailable && row.anonymousEnabled===false && this.boards.canOpenChannel(row))
        onCleanup(untracked(() => this.presence.viewChannel(channel)));
    });
    effect(onCleanup => {
      const channel = this.channelID();
      onCleanup(untracked(() => this.usage.view(channel)));
    });
    effect(() => { const channel = this.channelID(),social=this.socialChannels.channels().some(row=>row.channelID===channel&&row.kind!=='board'); untracked(() => this.anonymous.select(social?'':channel)); });
    effect(() => {
      // Refresh temporarily disables permission-dependent actions. It is not a
      // revocation and must not destroy the user's open settings draft.
      if (this.boards.channelLoadState() !== 'loading'
        && !this.pages().some(page => page.id === this.channelTab())) this.channelTab.set('messages');
    });
  }

  async setNotificationMute(duration: number | null): Promise<void> {
    if (!await this.notifications.setMute(this.channelID(), duration)) {
      this.appNotifications.sendAppNotification({level: 'error',
        message: this.notifications.error() || 'Could not save notification settings. Please try again.'});
    }
  }

  setCurrentPage(page: ChannelPage): void {
    this.channelTab.set(page);
  }

  showPinnedMessage(messageID: string): void {
    this.channelTab.set('messages');
    this.messageSelected.emit(messageID);
  }
}
