import {VoiceHistoryEvent} from '../voice-history-event.component';
import {pinHistoryEvent, type VoiceEvent} from '../channel-voice-history';
import type {ConversationMessageDraft} from '@core/services/message-drafts.service';
import {MessageArrivalsDirective} from '../message-arrivals.directive';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input, inject,
  OnDestroy,
  Output,
  ViewChild,
} from '@angular/core';

import type {Channel} from '@core/services/channel.service';
import type { Message } from '@core/services/message.service';
import type { UUIDv4, UUIDv7 } from '@core/types/id.types';
import { UserService, type UserID } from '@core/services/user.service';
import { ChannelEventComponent } from '../../channel-event/channel-event';
import { GoogleIconComponent } from '../../google-icon/google-icon';
import { GroupDMIconComponent } from '../../group-dm-icon/group-dm-icon';
import { MediaDisplayComponent } from '../../media-display/media-display';
import { Skeleton } from '../../skeleton/skeleton';
import {
  SendMessageComponent,
  type ChannelTypingActivityEvent,
} from '../../send-message/send-message';
import { UserMessageComponent } from '../../user-message/user-message';
import type {
  UserMessageReplyActionClickEvent,
  UserMessageReplyClickEvent,
} from '../../user-message/user-message-format-base';
import { UsersTyping } from '../../users-typing/users-typing.component';
import type { ChannelMessageDisplayItem } from '../channel-display.models';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';

export type DirectMessageAcceptanceAction = 'accept' | 'ignore';

@Component({
  selector: 'channel-messages-tab',
  templateUrl: './channel-messages-tab.html',
  styleUrls: ['../message-presentation.css', './channel-messages-tab.css'],
  imports: [
    VoiceHistoryEvent, MessageArrivalsDirective,
    NotificationSeenDirective,
    ChannelEventComponent,
    GoogleIconComponent,
    GroupDMIconComponent,
    MediaDisplayComponent,
    SendMessageComponent,
    UserMessageComponent,
    UsersTyping,
    HlmAlertImports,
    HlmButtonImports,
    HlmEmptyImports,
    HlmSpinnerImports,
    Skeleton,
  ],
})
export class ChannelMessagesTabComponent implements AfterViewInit, OnDestroy {
  readonly initialLoadingPlaceholders = [0, 1, 2, 3, 4, 5];
  readonly paginationLoadingPlaceholders = [0, 1];

  @Input() channelID?: UUIDv4;
  @Input() channel?: Channel;
  @Input() highlightedMessageID?: UUIDv7;
  @Input() messageDraft?: ConversationMessageDraft;
  @Input() displayItems: readonly ChannelMessageDisplayItem[] = [];
  @Input() typingUserIDs: UserID[] = [];
  @Input() anonymousTypingCount = 0;
  @Input() messagesLoaded = false;
  @Input() messagesLoading = false;
  @Input() messagesLoadingNewer = false;
  @Input() messagesLoadError?: string;
  @Input() fileDragActive = false;
  @Input() directMessageInteractionBlocked = false;
  @Input() directMessageAcceptanceRequired = false;
  @Input() directMessageSenderName = 'this user';
  @Input() directMessageAcceptanceAction?: DirectMessageAcceptanceAction;
  @Input() directMessageAcceptanceError?: string;

  readonly users = inject(UserService);
  systemEvent(message: Message): VoiceEvent | undefined {
    if (message.membership && message.userID && message.messageID) {
      const {action, userIDs} = message.membership;
      if (action === 'left') {
        return {
          system: true, id: message.messageID, messageID: message.messageID,
          starter: message.userID, text: 'left the chat.', icon: 'lucideLogOut',
        };
      }
      return {
        system: true, id: message.messageID, messageID: message.messageID,
        starter: message.userID, members: userIDs, historyDays:message.membership.historyDays, text: action,
        icon: action === 'added' ? 'lucideUserPlus' : 'lucideUserX',
      };
    }
    return message.pinTarget && message.userID && message.messageID ? pinHistoryEvent({
      operationId:message.messageID, messageId:message.pinTarget, actorIdentity:message.userID, acceptedAtMs:message.timestamp*1000,
    }) : undefined;
  }
  @Output() readonly pinSelected = new EventEmitter<UUIDv7>();
  @Output() readonly messageAreaScroll = new EventEmitter<void>();
  @Output() readonly messageContentResize = new EventEmitter<void>();
  @Output() readonly retryMessagesLoad = new EventEmitter<void>();
  @Output() readonly replyClick = new EventEmitter<UserMessageReplyClickEvent>();
  @Output() readonly replyActionClick =
    new EventEmitter<UserMessageReplyActionClickEvent>();
  @Output() readonly localMessageDelete = new EventEmitter<Message>();
  @Output() readonly draftChange = new EventEmitter<ConversationMessageDraft>();
  @Output() readonly typingActivity = new EventEmitter<ChannelTypingActivityEvent>();
  @Output() readonly messageSubmit = new EventEmitter<ConversationMessageDraft>();
  @Output() readonly directMessageAccept = new EventEmitter<void>();
  @Output() readonly directMessageIgnore = new EventEmitter<void>();

  @ViewChild('messageArea', { read: ElementRef })
  private readonly messageAreaRef?: ElementRef<HTMLElement>;
  @ViewChild('messageContent', { read: ElementRef })
  private readonly messageContentRef?: ElementRef<HTMLElement>;
  @ViewChild(SendMessageComponent)
  private readonly sendMessageComponent?: SendMessageComponent;
  private messageContentResizeObserver?: ResizeObserver;

  get messageArea(): HTMLElement | undefined {
    return this.messageAreaRef?.nativeElement;
  }

  ngAfterViewInit(): void {
    const messageContent = this.messageContentRef?.nativeElement;

    if (!messageContent || typeof ResizeObserver === 'undefined') {
      return;
    }

    this.messageContentResizeObserver = new ResizeObserver(() => {
      this.messageContentResize.emit();
    });
    this.messageContentResizeObserver.observe(messageContent);
  }

  ngOnDestroy(): void {
    this.messageContentResizeObserver?.disconnect();
  }

  isMessageHighlighted(message: Message): boolean {
    return message.messageID !== undefined
      && message.messageID === this.highlightedMessageID;
  }

  isMessagePending(message: Message): boolean {
    return message.deliveryStatus === 'pending';
  }

  addSelectedAttachments(files: FileList | null): void {
    this.sendMessageComponent?.addSelectedAttachments(files);
  }
}
