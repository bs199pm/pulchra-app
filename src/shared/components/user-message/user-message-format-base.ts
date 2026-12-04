import { computed, Directive, EventEmitter, Input, Output, signal } from '@angular/core';

import { Message } from '@core/services/message.service';
import { UUIDv7 } from '@core/types/id.types';
import { toUUIDv7 } from '@core/utils/uuid.utils';

export interface UserMessageReplyClickEvent {
  messageID: UUIDv7;
  parentMessageID: UUIDv7;
  originalEvent: MouseEvent;
}

export interface UserMessageReplyActionClickEvent {
  messageID: UUIDv7;
  originalEvent: MouseEvent;
}

@Directive()
export abstract class UserMessageFormatBaseComponent {
  private readonly messageIDSignal = signal<UUIDv7 | undefined>(undefined);
  private readonly messageSignal = signal<Message | undefined>(undefined);

  @Input('message') set messageInput(value: Message | null | undefined) {
    const previousMessageID = this.selectedMessageID();

    this.messageSignal.set(value ?? undefined);

    const nextMessageID = this.selectedMessageID();

    if (nextMessageID !== previousMessageID) {
      this.onMessageIDChanged(previousMessageID, nextMessageID);
    }
  }

  @Input() set messageID(value: string | UUIDv7 | null | undefined) {
    const previousMessageID = this.selectedMessageID();
    const nextMessageID = value ? toUUIDv7(value) : undefined;

    this.messageIDSignal.set(nextMessageID);

    if (nextMessageID !== previousMessageID) {
      this.onMessageIDChanged(previousMessageID, nextMessageID);
    }
  }

  @Input() sameUserAbove: boolean = false;
  @Input() sameUserBelow: boolean = false;
  @Input() isHighlighted = false;

  @Output() readonly replyClick = new EventEmitter<UserMessageReplyClickEvent>();
  @Output() readonly replyActionClick =
    new EventEmitter<UserMessageReplyActionClickEvent>();
  @Output() readonly localMessageDelete = new EventEmitter<Message>();

  readonly selectedMessage = computed(() => this.messageSignal());
  readonly selectedMessageID = computed(() => this.messageSignal()?.messageID ?? this.messageIDSignal());

  emitReplyClick(event: UserMessageReplyClickEvent): void {
    this.replyClick.emit(event);
  }

  emitReplyActionClick(event: UserMessageReplyActionClickEvent): void {
    this.replyActionClick.emit(event);
  }

  emitLocalMessageDelete(message: Message): void {
    this.localMessageDelete.emit(message);
  }

  protected onMessageIDChanged(
    _previousMessageID: UUIDv7 | undefined,
    _nextMessageID: UUIDv7 | undefined
  ): void {}
}
