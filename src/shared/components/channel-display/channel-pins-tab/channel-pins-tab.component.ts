import {ChangeDetectionStrategy, Component, computed, inject, output, input, effect, untracked, viewChild, ElementRef} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmEmptyImports} from '@spartan-ng/helm/empty';
import {MessageBoardService} from '@core/services/message-board.service';
import {UserMessage} from '@shared/components/user-message/user-message.component';
import {ChannelEvent} from '@shared/components/channel-event/channel-event.component';
import {messageDisplayItems} from '../message-display-items';

@Component({
  selector: 'channel-pins-tab',
  imports: [HlmButtonImports, HlmEmptyImports, UserMessage, ChannelEvent],
  template: `
    <section class="empty-tab pinned-messages-tab">
      @for (item of displayItems(); track item.message.messageID) {
        @let message = item.message;
        @if (item.dateChangeEventName; as dateLabel) {
          <channel-event [eventName]="dateLabel" [showDivider]="true" />
        }
        <article class="pinned-message">
          <user-message [message]="message" />
          <div class="pinned-message-actions">
            <button hlmBtn type="button" variant="outline" size="sm" (click)="messageSelected.emit(message.messageID)">View in channel</button>
            @if (boards.canManagePins()) {
              <button hlmBtn type="button" variant="ghost" size="sm" (click)="boards.setPinned(message.messageID, false)">Unpin</button>
            }
          </div>
        </article>
      } @empty {
        @if (!boards.pinsLoading() && !boards.pinsError() && !boards.pinsPendingHistory()) {
        <div hlmEmpty>
          <div hlmEmptyHeader>
            <p hlmEmptyTitle>No pinned messages</p>
            <p hlmEmptyDescription>Pinned messages for this channel will appear here.</p>
          </div>
        </div>
        }
      }
      @if (boards.pinsLoading()) { <p role="status">Loading messages</p> }
      @if (boards.pinsError()) { <p role="alert">Message history is not available</p><button hlmBtn variant="outline" (click)="boards.loadMorePins()">Retry</button> }
      @if (boards.pinsPendingHistory()) { <p role="status">Message history is pending</p> }
      <span #continuation aria-hidden="true"></span>
    </section>
  `,
  styleUrl: '../channel-tab-empty.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelPinsTab {
  readonly boards = inject(MessageBoardService);
  readonly active = input(false);
  readonly channelID = input('');
  private readonly continuation = viewChild<ElementRef<HTMLElement>>('continuation');
  constructor() {
    effect(onCleanup=>{
      const scope=this.channelID();
      if(this.active()&&scope)onCleanup(untracked(()=>this.boards.openPins(scope)));
    });
    effect(onCleanup=>{
      const target=this.continuation()?.nativeElement;
      if(!this.active()||!target||this.boards.pinsLoading()||this.boards.pinsError())return;
      const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))void this.boards.loadMorePins();});
      observer.observe(target);onCleanup(()=>observer.disconnect());
    });
  }
  readonly displayItems = computed(() => messageDisplayItems(this.boards.pinnedMessages()));
  readonly messageSelected = output<string>();
}
