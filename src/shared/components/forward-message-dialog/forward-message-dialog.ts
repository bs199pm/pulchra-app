import {reportError} from '@core/services/report-error';
import { Component, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';
import { HlmDialogHeader, HlmDialogFooter } from '@spartan-ng/helm/dialog';

import { ChannelService } from '@core/services/channel.service';
import { Message } from '@core/services/message.service';
import {
  ContentSharingService,
  type ShareableContent,
} from '@core/services/content-sharing.service';
import {MessageForwardingService} from '@core/services/message-forwarding';
import {PostShareDestinations} from '@core/services/posts/post-share-destinations';
import {ForwardDestinationPickerComponent} from '../forward-destination-picker/forward-destination-picker.component';
import { OVERLAY_DATA, OVERLAY_REF, OverlayRef } from '../../overlay';
import { GoogleIconComponent } from '../google-icon/google-icon';
import { UserDisplayComponent } from '../user-display/user-display';
import { MediaDisplayComponent } from '../media-display/media-display';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { MessageComposer } from '../message-composer/message-composer.component';

export interface ForwardMessageDialogData {
  content: ShareableContent;
}

@Component({
  selector: 'forward-message-dialog',
  templateUrl: './forward-message-dialog.html',
  styleUrl: './forward-message-dialog.css',
  providers: [provideIcons({lucideX})],
  imports: [
    NgIcon,
    HlmDialogHeader,
    HlmDialogFooter,
    ForwardDestinationPickerComponent,
    GoogleIconComponent,
    UserDisplayComponent,
    MediaDisplayComponent,
    HlmAlertImports,
    HlmButtonImports,
    HlmFieldImports,
    HlmSpinnerImports,
    MessageComposer,
  ]
})
export class ForwardMessageDialogComponent {
  readonly channelService = inject(ChannelService);
  private readonly sharing = inject(ContentSharingService);
  private readonly overlayRef = inject(OVERLAY_REF) as OverlayRef<Message | true>;
  private readonly data = inject(OVERLAY_DATA) as ForwardMessageDialogData;

  readonly content = this.data.content;
  readonly message = this.content.kind === 'message' ? this.content.message : undefined;
  readonly post = this.content.kind === 'post' ? this.content.post : undefined;
  readonly title = this.content.kind === 'post' ? 'Share post' : 'Forward message';
  readonly forwarding = inject(MessageForwardingService);
  readonly communities = inject(PostShareDestinations);
  readonly destinations = computed(() => this.content.kind === 'post'
    ? [...this.communities.destinations(), ...this.forwarding.directDestinations()] : this.forwarding.directDestinations());
  readonly selectedChannelID = signal('');
  constructor() { this.refresh(); }
  refresh(): void {
    void this.forwarding.refresh();
    if (this.content.kind === 'post') void this.communities.refresh();
  }

  readonly optionalMessage = signal('');
  readonly sendPending = signal(false);
  readonly errorMessage = signal<string | undefined>(undefined);

  readonly selectedChannel = computed(() => {
    const channelID = this.selectedChannelID();
    return this.channelService.channels().find(channel => channel.channelID === channelID);
  });

  readonly previewUserID = computed(() =>
    this.post?.userID
      ?? this.message?.forwardedMessage?.originalUserID
      ?? this.message?.userID
  );

  readonly previewIsAnonymous = computed(() =>
    this.message?.forwardedMessage?.originalIsAnonymous ?? this.message?.isAnonymous ?? false
  );

  readonly previewText = computed(() =>
    this.post?.description
      ?? this.message?.forwardedMessage?.message
      ?? this.message?.message
  );

  readonly previewMediaID = computed(() => this.post?.media[0]?.mediaID);

  readonly showsPrivateChannelWarning = computed(() => {
    const destinationChannel = this.selectedChannel();
    if (!this.message) {
      return false;
    }
    const sourceChannel = this.channelService.getChannelByID(this.message.channelID);
    const sourceIsRestricted = this.message.forwardedMessage?.source.privateSource
      || (this.message.forwardedMessage?.source.restricted
      ?? sourceChannel?.restricted
      ?? false);

    return sourceIsRestricted && destinationChannel?.restricted === false;
  });

  readonly canSend = computed(() =>
    !!this.selectedChannelID()
    && (this.content.kind === 'post' || !!this.message?.messageID)
    && !this.sendPending()
  );

  cancel(): void {
    if (!this.sendPending()) {
      this.overlayRef.close();
    }
  }

  async send(): Promise<void> {
    const destinationChannelID = this.selectedChannelID();

    if (!destinationChannelID || this.sendPending()) {
      return;
    }

    this.sendPending.set(true);
    this.errorMessage.set(undefined);

    try {
      const optionalMessage = this.optionalMessage();
      const forwardedMessage = await this.sharing.share(this.content, {
        destinationChannelID,
        ...(optionalMessage.trim() ? { message: optionalMessage } : {})
      });

      this.overlayRef.close(forwardedMessage);
    } catch (error) {reportError(error,'forward-message-dialog.ts:182');
      this.errorMessage.set(
        error instanceof Error
          ? error.message
          : this.content.kind === 'post'
            ? 'The post could not be shared.'
            : 'The message could not be forwarded.'
      );
    } finally {
      this.sendPending.set(false);
    }
  }
}
