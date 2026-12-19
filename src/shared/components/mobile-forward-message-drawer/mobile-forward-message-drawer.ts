import {reportError} from '@core/services/report-error';
import {AppNotificationService} from '@core/services/app-notification.service';
import { Component, ViewChild, computed, inject, input, output, signal } from '@angular/core';

import { Channel, ChannelService } from '@core/services/channel.service';
import {MessageForwardingService} from '@core/services/message-forwarding';
import {PostShareDestinations} from '@core/services/posts/post-share-destinations';
import {ForwardDestinationPickerComponent} from '../forward-destination-picker/forward-destination-picker.component';
import {
  ContentSharingService,
  type ShareableContent,
} from '@core/services/content-sharing.service';
import { UserID, UserService } from '@core/services/user.service';
import { UUIDv4 } from '@core/types/id.types';
import { GoogleIconComponent } from '../google-icon/google-icon';
import { GroupDMIconComponent } from '../group-dm-icon/group-dm-icon';
import { MediaDisplayComponent } from '../media-display/media-display';
import { UserDisplayComponent } from '../user-display/user-display';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDrawer, HlmDrawerImports } from '@spartan-ng/helm/drawer';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmTextareaImports } from '@spartan-ng/helm/textarea';

@Component({
  selector: 'mobile-forward-message-drawer',
  templateUrl: './mobile-forward-message-drawer.html',
  styleUrl: './mobile-forward-message-drawer.css',
  imports: [
    ForwardDestinationPickerComponent,
    GoogleIconComponent,
    GroupDMIconComponent,
    MediaDisplayComponent,
    UserDisplayComponent,
    HlmAlertImports,
    HlmButtonImports,
    HlmDrawerImports,
    HlmEmptyImports,
    HlmFieldImports,
    HlmInputImports,
    HlmSpinnerImports,
    HlmTextareaImports,
  ],
})
export class MobileForwardMessageDrawerComponent {
  private readonly channelService = inject(ChannelService);
  private readonly sharing = inject(ContentSharingService);
  private readonly notifications = inject(AppNotificationService);
  readonly communities = inject(PostShareDestinations);
  readonly forwarding = inject(MessageForwardingService);
  readonly postDestinations = computed(() => [...this.communities.destinations(), ...this.forwarding.directDestinations()]);
  refreshDestinations(): void { void this.communities.refresh(); void this.forwarding.refresh(); }
  private readonly userService = inject(UserService);
  private readonly requestedMemberChannelIDs = new Set<UUIDv4>();

  @ViewChild('drawer') private readonly drawerRef?: HlmDrawer;

  readonly content = input<ShareableContent | undefined>();
  readonly shareCompleted = output<ShareableContent>();
  private readonly openedContent = signal<ShareableContent | undefined>(undefined);
  readonly shareContent = computed(() => this.openedContent() ?? this.content());
  readonly message = computed(() => {
    const content = this.shareContent();
    return content?.kind === 'message' ? content.message : undefined;
  });
  readonly selectedChannelID = signal('');
  readonly channelQuery = signal('');
  readonly optionalMessage = signal('');
  readonly sendPending = signal(false);
  readonly errorMessage = signal<string | undefined>(undefined);

  readonly normalizedChannelQuery = computed(() =>
    this.channelQuery().trim().replace(/^#/, '').trim().toLowerCase()
  );

  readonly matchingChannels = computed(() => {
    const query = this.normalizedChannelQuery();

    return this.channelService.channels().filter(channel => {
      if (!query) {
        return true;
      }

      const destinationUser = this.destinationUser(channel);
      return [
        channel.name,
        destinationUser?.displayName,
        destinationUser?.username,
      ].some(value => value?.toLowerCase().includes(query));
    });
  });

  readonly selectedChannel = computed(() => {
    const channelID = this.selectedChannelID();
    return this.channelService.channels().find(channel => channel.channelID === channelID);
  });

  readonly showsPrivateChannelWarning = computed(() => {
    const message = this.message();
    const destinationChannel = this.selectedChannel();

    if (!message || !destinationChannel) {
      return false;
    }

    const sourceChannel = this.channelService.getChannelByID(message.channelID);
    const sourceIsRestricted = message.forwardedMessage?.source.restricted
      ?? sourceChannel?.restricted
      ?? false;

    return sourceIsRestricted && destinationChannel.restricted === false;
  });

  readonly canSend = computed(() => {
    const content = this.shareContent();
    return !!content
      && (content.kind === 'post' || !!content.message.messageID)
      && !!this.selectedChannelID()
      && !this.sendPending();
  });

  open(content = this.content()): void {
    if (!content || !this.drawerRef) {
      return;
    }

    this.reset();
    this.openedContent.set(content);
    if (content.kind === 'post') this.refreshDestinations();
    this.loadDirectMessageMembers();
    this.drawerRef.open();
  }

  selectChannel(channel: Channel): void {
    if (this.sendPending()) {
      return;
    }

    this.selectedChannelID.set(channel.channelID);
    this.errorMessage.set(undefined);
  }

  onChannelQueryInput(event: Event): void {
    const inputElement = event.target;

    if (inputElement instanceof HTMLInputElement) {
      this.channelQuery.set(inputElement.value);
      this.errorMessage.set(undefined);
    }
  }

  onOptionalMessageInput(event: Event): void {
    const textarea = event.target;

    if (textarea instanceof HTMLTextAreaElement) {
      this.optionalMessage.set(textarea.value);
    }
  }

  destinationUserID(channel: Channel): UserID | undefined {
    if (channel.kind === 'profile_chat') {
      return channel.profileUserID;
    }

    if (channel.kind !== 'dm' || channel.dmType !== 'direct') {
      return undefined;
    }

    const currentUserID = this.userService.myUser()?.userID;
    return this.channelService.channelMembers()
      .find(member =>
        member.channelID === channel.channelID
        && member.userID !== currentUserID
      )
      ?.userID;
  }

  destinationLabel(channel: Channel): string {
    const user = this.destinationUser(channel);
    return user?.displayName ?? user?.username ?? channel.name;
  }

  async send(): Promise<void> {
    const content = this.shareContent();
    const destinationChannelID = this.selectedChannelID();

    if (!content || !destinationChannelID || this.sendPending()) {
      return;
    }

    this.sendPending.set(true);
    this.errorMessage.set(undefined);

    try {
      const optionalMessage = this.optionalMessage();
      await this.sharing.share(content, {
        destinationChannelID,
        ...(optionalMessage.trim() ? { message: optionalMessage } : {}),
      });

      this.shareCompleted.emit(content);
      this.drawerRef?.close();
    } catch (error) {reportError(error,'mobile-forward-message-drawer.ts:194');
      const fallback = content.kind === 'post' ? 'The post could not be shared.' : 'The message could not be forwarded.';
      const message = error instanceof Error && error.message || fallback;
      if (content.kind === 'post') {
        this.notifications.sendAppNotification({level: 'error', message, inApp: {duration: 5000}});
      } else {
        this.errorMessage.set(message);
      }
    } finally {
      this.sendPending.set(false);
    }
  }

  onClosed(): void {
    if (!this.sendPending()) {
      this.reset();
    }
  }

  private destinationUser(channel: Channel) {
    const userID = this.destinationUserID(channel);
    return userID ? this.userService.getUserByID(userID) : undefined;
  }

  private loadDirectMessageMembers(): void {
    this.channelService.channels()
      .filter(channel => channel.kind === 'dm')
      .forEach(channel => {
        if (
          this.requestedMemberChannelIDs.has(channel.channelID)
          || this.channelService.channelMembers().some(
            member => member.channelID === channel.channelID
          )
        ) {
          return;
        }

        this.requestedMemberChannelIDs.add(channel.channelID);
        void this.channelService.loadChannelMembersFromApi(channel.channelID).catch((caughtError) => {reportError(caughtError,'mobile-forward-message-drawer.ts:232');
          this.requestedMemberChannelIDs.delete(channel.channelID);
        });
      });
  }

  private reset(): void {
    this.openedContent.set(undefined);
    this.selectedChannelID.set('');
    this.channelQuery.set('');
    this.optionalMessage.set('');
    this.errorMessage.set(undefined);
  }
}
