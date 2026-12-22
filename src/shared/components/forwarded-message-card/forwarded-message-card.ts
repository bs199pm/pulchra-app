import {ChannelCapture} from '@core/directives/channel-capture.directive';
import {UserService} from '@core/services/user.service';
import {LinkPreviewCard} from '../link-preview/link-preview.component';
import {reportError} from '@core/services/report-error';
import { Component, computed, inject, Input, signal } from '@angular/core';
import { Router } from '@angular/router';

import { ChannelService } from '@core/services/channel.service';
import { ApiService } from '@core/services/api.service';
import { ForwardedMessage } from '@core/services/message.service';
import { FormatDatePipe } from '@core/pipes/format-date.pipe';
import { TooltipDirective } from '../../overlay';
import { MediaDisplayComponent } from '../media-display/media-display';
import { MarkdownRendererComponent } from '../markdown-renderer/markdown-renderer';
import { UserDisplayComponent } from '../user-display/user-display';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import {CommunityForwardAttribution} from '../community-forward-attribution/community-forward-attribution';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideForward} from '@ng-icons/lucide';

@Component({
  selector: 'forwarded-message-card',
  templateUrl: './forwarded-message-card.html',
  styleUrl: './forwarded-message-card.css',
  providers: [provideIcons({lucideForward})],
  imports: [
    ChannelCapture,
    NgIcon,
    CommunityForwardAttribution,
    LinkPreviewCard,
    FormatDatePipe,
    HlmButtonImports,
    MarkdownRendererComponent,
    MediaDisplayComponent,
    TooltipDirective,
    UserDisplayComponent
  ]
})
export class ForwardedMessageCardComponent {
  private readonly channelService = inject(ChannelService);
  private readonly router = inject(Router);
  private readonly users = inject(UserService);
  private readonly api = inject(ApiService);
  readonly sourceError = signal<string | undefined>(undefined);
  private readonly forwardedMessageSignal = signal<ForwardedMessage | undefined>(undefined);

  @Input({ required: true }) set forwardedMessage(value: ForwardedMessage) {
    this.forwardedMessageSignal.set(value);
    this.sourceError.set(undefined);
  }

  readonly message = computed(() => this.forwardedMessageSignal());
  readonly attachmentIDs = computed(() => (this.message()?.attachmentIDs ?? []).filter((_,index) => index !== this.message()?.linkPreview?.image_attachment_index));

  readonly sourceChannel = computed(() => {
    const source = this.message()?.source;

    if (!source?.channelID || source.restricted) {
      return undefined;
    }

    return this.channelService.getChannelByID(source.channelID)
      ?? (source.profileUserID || source.privateSource ? { name: source.channelName ?? (source.privateSource ? 'Private channel' : 'Profile chat') } : undefined);
  });

  readonly canJumpToSource = computed(() => {
    const source = this.message()?.source;
    return !!source?.messageID && !!this.sourceChannel();
  });

  async jumpToSource(originalEvent: MouseEvent): Promise<void> {
    originalEvent.stopPropagation();

    const sourceChannelID = this.message()?.source.channelID;
    const sourceMessageID = this.message()?.source.messageID;
    if (!sourceChannelID || !sourceMessageID) {
      return;
    }

    if (this.message()?.source.privateSource) {
      const session = this.api.sessionToken();
      this.sourceError.set(undefined);
      try {
        await this.channelService.loadChannelsFromApi({ kind: 'dm' });
        if (session !== this.api.sessionToken()) return;
        await this.router.navigate(['/a/dm'], { queryParams: {
          selectedChannelID: sourceChannelID, channelTab: 'messages', selectedMessageID: sourceMessageID
        } });
      } catch (caughtError) {reportError(caughtError,'forwarded-message-card.ts:78');
        if (session === this.api.sessionToken()) this.sourceError.set('Could not open the original message.');
      }
      return;
    }

    const sourceChannel = this.channelService.getChannelByID(sourceChannelID);
    const owner = this.message()?.source.profileUserID ?? sourceChannel?.profileUserID;
    if (owner) {
      const session = this.api.sessionToken();
      this.sourceError.set(undefined);
      try {
        await this.channelService.loadChannelsFromApi({ kind: 'profile_chat', profileUserID: owner });
        const user = await this.users.getUserProfile(owner);
        if (session !== this.api.sessionToken()) return;
        await this.router.navigate(['/a/u', user.username], { queryParams: { tab: 'chat', selectedMessageID: sourceMessageID } });
      } catch (caughtError) {reportError(caughtError,'forwarded-message-card.ts:93');
        if (session === this.api.sessionToken()) this.sourceError.set('Could not open the original message.');
      }
      return;
    }
    if (!sourceChannel) {
      return;
    }

    void this.router.navigate(['/a/home'], {
      queryParams: {
        selectedChannelID: sourceChannelID,
        channelTab: 'messages',
        selectedMessageID: sourceMessageID
      },
      queryParamsHandling: 'merge'
    });
  }
}
