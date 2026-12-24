import {ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal} from '@angular/core';
import type {Story} from '@core/services/posts/active-stories';
import {MessageComposer} from '@shared/components/message-composer/message-composer.component';
import {CHANNEL_NAME_MAX_LENGTH} from '@core/constants/channel.constants';
import {ApiService} from '@core/services/api.service';
import {ChannelService} from '@core/services/channel.service';
import {MessageService} from '@core/services/message.service';
import {UserService, type User} from '@core/services/user.service';

@Component({
  selector: 'app-story-reply',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MessageComposer],
  template: `
    <message-composer ariaLabel="Reply to story" placeholder="Reply to story…"
      [value]="draft()" [disabled]="sending()" [canAddAttachments]="false"
      [maxTextLength]="limit" [canSend]="!!draft().trim() && draft().length <= limit"
      (focusin)="editing.emit(true)" (focusout)="leave($event)"
      (valueChange)="draft.set($event); feedback.set('')" (messageSubmit)="send($event)">
      <span composer-extra-actions role="status" class="text-xs empty:hidden">{{ feedback() }}</span>
    </message-composer>
  `,
})
export class StoryReplyComponent {
  readonly author = input.required<User>();
  readonly story = input.required<Story>();
  readonly editing = output<boolean>();
  private readonly recipientID = computed(() => this.story().identityId);
  protected readonly draft = linkedSignal({source:this.recipientID, computation:() => ''});
  protected readonly feedback = linkedSignal({source:this.story, computation:() => ''});
  protected readonly sending = signal(false);
  protected readonly prefix = 'Replied to your story:\n';
  protected readonly limit = 4096 - this.prefix.length;
  private readonly channels = inject(ChannelService);
  private readonly messages = inject(MessageService);
  private readonly api = inject(ApiService);
  private readonly users = inject(UserService);

  protected leave(event: FocusEvent): void {
    if (event.relatedTarget instanceof Element && event.relatedTarget.closest('emoji-panel, gif-picker')) return;
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null) && !this.sending()) {
      this.editing.emit(false);
    }
  }

  protected async send(message: string): Promise<void> {
    const text = message.trim();
    const recipient = this.author();
    const story = this.story();
    const viewer = this.users.myUser()?.userID;
    const session = this.api.sessionToken();
    if (!text || message.length > this.limit || !viewer || viewer === recipient.userID || this.sending()) return;
    if (recipient.userID !== story.identityId) return;
    if (Date.now() >= story.expires) {
      this.feedback.set('Story expired');
      return;
    }
    const current = () => session === this.api.sessionToken() && viewer === this.users.myUser()?.userID;
    const find = () => this.channels.channels().find(channel =>
      this.channels.directMessagePictureUserID(channel, viewer) === recipient.userID);
    this.sending.set(true);
    this.editing.emit(true);
    this.feedback.set('Sending…');
    try {
      let dm = find();
      if (!dm) {
        await this.channels.refreshDirectChannels({backgroundReadStates:true});
        if (!current()) return;
        dm = find();
      }
      if (!dm) {
        dm = await this.channels.createChannelInApi({
          kind:'dm', dmType:'direct', restricted:true,
          name:recipient.displayName?.slice(0, CHANNEL_NAME_MAX_LENGTH).trim() || 'Direct message',
        });
        if (!current()) return;
        try {
          await this.channels.addChannelMemberInApi(dm.channelID, {
            userID:recipient.userID, historyAccess:{mode:'all'},
          });
        } catch (error) {
          if (current()) await this.channels.deleteChannelFromApi(dm.channelID);
          throw error;
        }
      } else if (dm.currentUserAccepted === false || dm.currentUserIgnoredAtMessageSequence !== undefined) {
        await this.channels.acceptChannelMembershipInApi(dm.channelID);
      }
      if (!current()) return;
      if (Date.now() >= story.expires) throw new Error('Story expired');
      const sent = await this.messages.createMessageInApi(dm.channelID, {message:this.prefix + text});
      if (!current()) return;
      if (sent.messageSequence !== undefined) {
        this.channels.advanceChannelLatestMessageSequence(dm.channelID, sent.messageSequence);
      }
      this.draft.set('');
      this.feedback.set('Sent');
    } catch {
      this.feedback.set(Date.now() >= story.expires ? 'Story expired' : 'Couldn’t send. Try again.');
    } finally {
      this.sending.set(false);
      this.editing.emit(false);
    }
  }
}
