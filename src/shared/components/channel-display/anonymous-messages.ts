import {VoiceHistoryEvent} from './voice-history-event.component';
import {channelVoiceHistory, pinHistoryEvent} from './channel-voice-history';
import {newRequestId} from '@pulchra/standard-library';
import {messageDisplayItems} from './message-display-items';
import {ChannelEvent} from '../channel-event/channel-event.component';
import {MessageSurface} from '../message-surface/message-surface.component';
import {MessageRow} from '../message-row/message-row.component';
import {MessageActions} from '../message-actions/message-actions.component';
import {UserDisplay} from '../user-display/user-display.component';
import {MarkdownRenderer} from '../markdown-renderer/markdown-renderer.component';
import {HlmEmptyImports} from '@spartan-ng/helm/empty';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideHash} from '@ng-icons/lucide';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import {reportError} from '@core/services/report-error';
import {afterRenderEffect, ChangeDetectionStrategy, Component, computed, DOCUMENT, ElementRef, inject, input, signal, viewChildren} from '@angular/core';
import {LoginService} from '@core/services/login.service';
import {MessageComposer} from '@shared/components/message-composer/message-composer.component';
import {AnonymousBoardService, type AnonymousPost} from '@core/services/anonymous-board.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {DiscordMessageFormat} from '@shared/components/user-message/discord-message-format/discord-message-format.component';

@Component({
  selector: 'anonymous-messages',
  host: {'(document:visibilitychange)': 'visible.set(!document.hidden)'},
  imports: [VoiceHistoryEvent,ChannelEvent, MessageSurface, MessageRow, MessageActions, UserDisplay, MarkdownRenderer, MessageComposer, HlmEmptyImports, NgIcon, MediaDisplay, DiscordMessageFormat],
  templateUrl: './anonymous-messages.html',
  providers: [provideIcons({lucideHash})],
  styleUrls: ['./message-presentation.css', './channel-messages-tab/channel-messages-tab.component.scss', './anonymous-messages.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AnonymousMessages {
  readonly active = input(true);
  protected readonly document = inject(DOCUMENT);
  protected readonly visible = signal(!this.document.hidden);
  private readonly login = inject(LoginService);
  private readonly postRows = viewChildren('postRow', {read: ElementRef<HTMLElement>});
  readonly boards = inject(MessageBoardService);
  readonly channel = this.boards.selectedChannel;
  readonly namedHistory = computed(() => this.boards.messages().filter(message => message.channelID === this.boards.selectedChannel()?.channelID));
  readonly anonymous = inject(AnonymousBoardService);
  private readonly latestPostID = computed(() => this.anonymous.state()?.posts.at(-1)?.id);

  constructor() {
    afterRenderEffect(cleanup => {
      const channel = this.channel()?.channelID, id = this.latestPostID();
      if (!channel || !id || !this.active() || !this.visible() || this.login.shielded()
          || !this.boards.unreadCountForChannel(channel)) return;
      const row = this.postRows().find(ref => ref.nativeElement.id === id)?.nativeElement;
      if (!row) return;
      const observer = new IntersectionObserver(entries => {
        if (entries.at(-1)?.isIntersecting && row.isConnected && this.active() && !this.document.hidden
            && !this.login.shielded() && channel === this.channel()?.channelID && id === this.latestPostID()) {
          void this.boards.markChannelRead(channel, id);
        }
      });
      observer.observe(row);
      cleanup(() => observer.disconnect());
    });
  }
  readonly history = channelVoiceHistory(() => this.anonymous.state() ? this.channel()?.channelID ?? null : null);
  readonly displayItems = computed(() => messageDisplayItems(this.history.timeline((this.anonymous.state()?.posts ?? []).map(post => ({
    ...post, createdAtMs: post.sent_at_ms ?? undefined,
    // Anonymous posts never imply that two different posts have the same author.
    userID: post.id,
  })), this.boards.pinEvents().map(pinHistoryEvent))));
  async jumpToPin(id:string):Promise<void> {
    const scope=this.channel()?.channelID;
    while(scope===this.channel()?.channelID){
      const target=document.getElementById(id);
      if(target){target.closest('details')?.setAttribute('open','');target.scrollIntoView({block:'center'});return;}
      if(!this.boards.hasOlderMessages() || this.boards.olderMessagesLoading())return;
      await this.boards.loadOlderMessages();
      if(this.boards.olderMessagesError())return;
      await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
    }
  }
  readonly text = signal('');
  readonly pending = signal(false);
  readonly error = signal('');
  readonly reply = signal<AnonymousPost | null>(null);
  readonly editing = signal<AnonymousPost | null>(null);
  readonly maySend = computed(() => this.anonymous.state()?.can_post && this.anonymous.state()?.keys_ready && !this.anonymous.unavailable());
  private retry: {text: string; reply: string | null; operation: string} | null = null;

  beginReply(post: AnonymousPost): void { this.reply.set(post); this.editing.set(null); }
  beginEdit(post: AnonymousPost): void { this.editing.set(post); this.reply.set(null); this.text.set(post.text ?? ''); }
  cancel(): void { this.editing.set(null); this.reply.set(null); this.text.set(''); }

  async send(): Promise<void> {
    const text = this.text();
    if (this.pending() || !this.maySend() || !text.trim()) return;
    if (new TextEncoder().encode(text).length > 8192) { this.error.set('Use at most 8 KB of text.'); return; }
    this.pending.set(true); this.error.set('');
    try {
      const editing = this.editing();
      if (editing) { await this.anonymous.revise(editing, text); }
      else {
        const reply = this.reply()?.id ?? null;
        if (this.retry?.text !== text || this.retry?.reply !== reply) {
          const operation = newRequestId();
          this.retry = {text, reply, operation};
        }
        await this.anonymous.create(text, reply, this.retry.operation);
        this.retry = null;
      }
      this.cancel();
    } catch (error) {reportError(error,'anonymous-messages.ts:51'); this.error.set(error instanceof Error ? error.message : 'The message could not be queued. Your text is still here.'); }
    finally { this.pending.set(false); }
  }

  async remove(post: AnonymousPost): Promise<void> {
    if (this.pending() || !this.maySend()) return;
    this.pending.set(true); this.error.set('');
    try { await this.anonymous.revise(post, null); }
    catch (error) {reportError(error,'anonymous-messages.ts:59'); this.error.set(error instanceof Error ? error.message : 'The deletion could not be queued.'); }
    finally { this.pending.set(false); }
  }
}
