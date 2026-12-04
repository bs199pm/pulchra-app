import {
  Component,
  ElementRef,
  EventEmitter,
  Input,
  Output,
  ViewChild,
} from '@angular/core';

import type { Message } from '@core/services/message.service';
import { ChannelEventComponent } from '../../channel-event/channel-event';
import { UserMessageComponent } from '../../user-message/user-message';
import type {
  UserMessageReplyActionClickEvent,
  UserMessageReplyClickEvent,
} from '../../user-message/user-message-format-base';
import type { ChannelMessageDisplayItem } from '../channel-display.models';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { GoogleIconComponent } from '../../google-icon/google-icon';
import { Skeleton } from '../../skeleton/skeleton';

@Component({
  selector: 'channel-pins-tab',
  templateUrl: './channel-pins-tab.html',
  styleUrl: './channel-pins-tab.css',
  imports: [
    ChannelEventComponent,
    GoogleIconComponent,
    UserMessageComponent,
    HlmAlertImports,
    HlmButtonImports,
    HlmEmptyImports,
    Skeleton,
  ],
})
export class ChannelPinsTabComponent {
  readonly loadingPlaceholders = [0, 1, 2, 3, 4];

  @Input() displayItems: readonly ChannelMessageDisplayItem[] = [];
  @Input() messagesLoaded = false;
  @Input() messagesLoadError?: string;

  @Output() readonly retryMessagesLoad = new EventEmitter<void>();
  @Output() readonly replyClick = new EventEmitter<UserMessageReplyClickEvent>();
  @Output() readonly replyActionClick =
    new EventEmitter<UserMessageReplyActionClickEvent>();
  @Output() readonly localMessageDelete = new EventEmitter<Message>();
  @Output() readonly messageJump = new EventEmitter<Message>();

  @ViewChild('messageArea', { read: ElementRef })
  private readonly messageAreaRef?: ElementRef<HTMLElement>;

  get messageArea(): HTMLElement | undefined {
    return this.messageAreaRef?.nativeElement;
  }
}
