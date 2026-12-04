import type { Message } from '@core/services/message.service';

export interface ChannelMessageDisplayItem {
  message: Message;
  sameUserAbove: boolean;
  sameUserBelow: boolean;
  dateChangeEventName?: string;
}
