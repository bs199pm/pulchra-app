import {ChangeDetectionStrategy, Component, inject, input} from '@angular/core';
import type {BoardMessage} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {UserDisplay} from '../user-display/user-display.component';

@Component({
  selector: 'bot-command-attribution',
  imports: [UserDisplay],
  template: `
    <user-display [userID]="invocation().userID" [userSnapshot]="boards.userByID(invocation().userID)"
      [profilePictureSize]="16" [showUsername]="false" [showActivityStatus]="false"
      displayNameSize="text-xs" [contentGap]="0.25" />
    <span>used</span><span class="command-name">/{{ invocation().name }}</span>
  `,
  styles: [`
    :host { position: relative; display: flex; align-items: center; flex-wrap: wrap; gap: .25rem;
      min-width: 0; margin: 0 0 .25rem 52px; min-height: 20px; color: var(--muted-foreground); font-size: .75rem; }
    :host::before { content: ''; position: absolute; left: -32px; top: 10px; width: 25px; height: 16px;
      border-top: 2px solid var(--border); border-left: 2px solid var(--border); border-top-left-radius: 6px; }
    user-display { min-width: 0; max-width: 100%; }
    .command-name { color: var(--primary); overflow-wrap: anywhere; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BotCommandAttribution {
  readonly boards = inject(MessageBoardService);
  readonly invocation = input.required<NonNullable<BoardMessage['commandInvocation']>>();
}
