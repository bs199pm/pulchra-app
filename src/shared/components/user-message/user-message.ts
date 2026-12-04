import {Component} from '@angular/core';
import {DiscordMessageFormatComponent} from './discord-message-format/discord-message-format';
import {UserMessageFormatBaseComponent} from './user-message-format-base';

@Component({
  selector: 'user-message',
  templateUrl: './user-message.html',
  styleUrl: './user-message.css',
  imports: [DiscordMessageFormatComponent],
})
export class UserMessageComponent extends UserMessageFormatBaseComponent {}
