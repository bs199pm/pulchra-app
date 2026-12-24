import {ServerConfigurationCard} from '@shared/components/server-configuration-card';
import {readServerConfiguration} from '@core/utils/server-configuration-link';
import {LinkPreviewCard} from '../../link-preview/link-preview.component';
import {HlmSkeletonImports} from '@spartan-ng/helm/skeleton';
import {CommunityInviteCard} from '../../community-invite-card/community-invite-card';
import {MediaDisplay} from '../../media-display/media-display.component';
import {ChangeDetectionStrategy, Component, computed, inject, input, output} from '@angular/core';
import {MessageRow} from '../../message-row/message-row.component';
import {CommunityForwardAttribution} from '../../community-forward-attribution/community-forward-attribution';
import type {BoardMessage} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {MarkdownRenderer} from '@shared/components/markdown-renderer/markdown-renderer.component';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {BotCommandAttribution} from '../../bot-command-attribution/bot-command-attribution.component';
import {BotEmbed} from '../../bot-embed/bot-embed.component';
import {PostEmbedCardComponent} from '../../post-embed-card/post-embed-card';
import {readSharedProfilePost} from '@core/services/shared-profile-post';

@Component({selector: 'discord-message-format', imports: [ServerConfigurationCard, HlmSkeletonImports, CommunityInviteCard, PostEmbedCardComponent, LinkPreviewCard, MediaDisplay, MessageRow, MarkdownRenderer, UserDisplay, CommunityForwardAttribution, BotCommandAttribution, BotEmbed], templateUrl: './discord-message-format.component.html', styleUrl: './discord-message-format.component.scss', changeDetection: ChangeDetectionStrategy.OnPush})
export class DiscordMessageFormat {
  readonly boards = inject(MessageBoardService);
  readonly message = input.required<BoardMessage>();
  readonly communityInvite = computed(() => {
    const message = this.message();
    const uri = message.message.trim();
    return message.renderLinks === true && uri.length <= 12 * 1024 && /^https:\/\/pulchra\.mors\/join\/(?:central-v1\.[A-Za-z0-9_-]+|#[A-Za-z0-9_-]{21}[AQgw]|[a-z0-9-]{3,32})$/u.test(uri) ? uri : null;
  });
  readonly sharedServer = computed(() => this.message().renderLinks === true ? readServerConfiguration(this.message().message) : null);
  readonly sharedPost = computed(() => readSharedProfilePost(this.message().contentWarning));
  readonly sameUserAbove = input(false);
  readonly animateDisplayName = input(false);
  readonly editing = input(false);
  readonly awaitingServer = computed(() => {
    const message = this.message();
    return message.isOwnMessage && message.state === 'pending' && !message.localCommandState && !this.editing();
  });
  readonly messageSelected = output<string>();
  readonly parentMessage = computed(() => {
    const message = this.message();
    if (!message.parentMessageID) return null;
    return this.boards.messages().find(parent => parent.messageID === message.parentMessageID
      && parent.channelID === message.channelID) ?? null;
  });
  readonly replyFallback = computed(() => {
    const parent = this.parentMessage();
    if (parent?.embed) return 'Embed';
    const count = parent?.attachmentIDs?.length ?? 0;
    return `[${count} ${count === 1 ? 'attachment' : 'attachments'}]`;
  });
  readonly replyDescription = computed(() => {
    const parent = this.parentMessage();
    if (!parent) return 'Original message unavailable';
    const author = this.boards.userByID(parent.userID)?.displayName ?? 'Unknown user';
    return `${author}: ${parent.message.trim() || this.replyFallback()}`;
  });
}
