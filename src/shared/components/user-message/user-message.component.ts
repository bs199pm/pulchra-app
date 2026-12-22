import {ChannelCapture} from '@core/directives/channel-capture.directive';
import {OnceGallery} from './once-gallery';
import {centralHost} from '@core/runtime/central-host.mjs';
import {CentralHostError} from '@pulchra/standard-library/central';
import {reportError} from '@core/services/report-error';
import {NgTemplateOutlet} from '@angular/common';
import {MessageActions} from '../message-actions/message-actions.component';
import {MessageSurface} from '../message-surface/message-surface.component';
import {MessageReaction} from '@shared/components/message-reaction/message-reaction.component';
import {MessageForwardingService} from '@core/services/message-forwarding';
import {LoginService} from '@core/services/login.service';
import {ForwardDestinationPickerComponent} from '../forward-destination-picker/forward-destination-picker.component';
import {ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, effect, inject, input, output, signal, TemplateRef, untracked, viewChild} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideSmilePlus} from '@ng-icons/lucide';
import {Clipboard} from '@angular/cdk/clipboard';
import {AppNotificationService} from '@core/services/app-notification.service';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';
import {HlmInputImports} from '@spartan-ng/helm/input';
import {ClickPopoverDirective, OverlayRef, OverlayService, type OverlayTemplateContext} from '../../overlay';
import {UserDisplay} from '@shared/components/user-display/user-display.component';
import {EmojiPanelComponent} from '../emoji-panel/emoji-panel';
import {EmojiDisplayComponent} from '../emoji-display/emoji-display';
import {SendMessage} from '@shared/components/send-message/send-message.component';
import type {PostId} from '@core/interfaces/app-api-0.5';
import type {BoardMessage} from '@core/interfaces/message-board';
import {CommunityEmojiService} from '@core/services/community-emoji.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {MediaDisplay} from '@shared/components/media-display/media-display.component';
import {DiscordMessageFormat} from './discord-message-format/discord-message-format.component';
import {CommunityReportFormComponent} from '../community-report-form/community-report-form.component';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {ReportTarget} from '@core/interfaces/community-reports-api';

@Component({
  selector: 'user-message',
  imports: [ChannelCapture, OnceGallery, NgTemplateOutlet, MessageActions, MessageSurface, MessageReaction, NgIcon, HlmButtonImports,
    HlmDialogImports, HlmInputImports, ForwardDestinationPickerComponent, ClickPopoverDirective, EmojiPanelComponent, EmojiDisplayComponent,
    SendMessage, DiscordMessageFormat, MediaDisplay, UserDisplay, CommunityReportFormComponent],
  providers: [provideIcons({lucideSmilePlus})],
  templateUrl: './user-message.component.html',
  styleUrl: './user-message.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserMessage {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly appNotifications = inject(AppNotificationService);
  private readonly prototype = inject(PrototypeCoordinator);
  private readonly ui = inject(UiCoordinator);
  readonly reportContext = computed(() => {
    const message = this.message(), community = this.prototype.activeCommunity(), profile = this.prototype.profile(), session = this.ui.unlockReceipt();
    if (!this.boards.hasCommunityPermission(24) || !this.ui.unlocked() || profile?.state !== 'ready' || !community || message.state !== 'ready' || !/^op_[a-z2-7]{52}$/.test(message.messageID) || !/^scope_[a-z2-7]{52}$/.test(message.channelID) || !message.revision) return null;
    return {communityId: community.community_id, profile: `${profile.identity_id}:${profile.device_id}`, session,
      target: {kind: 'post', id: message.messageID, scope_id: message.channelID, expected_revision: message.revision} satisfies ReportTarget};
  }, {
    // Background projections replace objects without changing the report source.
    equal: (previous, current) => previous?.communityId === current?.communityId
      && previous?.profile === current?.profile && previous?.session === current?.session
      && previous?.target.id === current?.target.id
      && previous?.target.expected_revision === current?.target.expected_revision,
  });
  readonly reportOpen = signal(false);
  readonly reportPending = signal(false);
  readonly communityEmojis = inject(CommunityEmojiService);
  readonly boards = inject(MessageBoardService);
  private readonly clipboard = inject(Clipboard);
  readonly message = input.required<BoardMessage>();
  private readonly forwardView = signal<{source:BoardMessage;view:BoardMessage}|null>(null);
  readonly presentation = computed(() => {
    const source=this.message(),resolved=this.forwardView();
    return !this.forwardShielded()&&resolved?.source===source?resolved.view:source;
  });
  readonly protectedForward = computed(() => {
    const origin = this.presentation().forwardSource;
    if (!origin) return false;
    return this.boards.boardChannels().find(row => row.channelID === origin.channelID)?.captureProtection
      ?? origin.captureProtection;
  });
  readonly standaloneAttachments = computed(() => {
    const message = this.presentation(), managed = new Set<string>();
    const visit = (node: NonNullable<BoardMessage['embed']>) => {
      if (node.image && 'attachment_id' in node.image) managed.add(`attachment05_${node.image.attachment_id}`);
      node.children.forEach(visit);
    };
    if (message.embed) visit(message.embed);
    const index = message.linkPreview?.image_attachment_index;
    if (index !== null && index !== undefined && message.attachmentIDs?.[index]) managed.add(message.attachmentIDs[index]);
    return (message.attachmentIDs ?? []).filter(id => !managed.has(id));
  });
  readonly sameUserAbove = input(false);
  readonly sameUserBelow = input(false);
  readonly jumpHighlighted = input(false);
  readonly inPinsTab = input(false);

  openPinnedMessage(event: MouseEvent): void {
    if (!this.inPinsTab() || this.editing() || event.defaultPrevented) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest('button, a, input, textarea, select, audio, video, .reply-row, [role="button"], [role="link"], [contenteditable="true"]')) return;
    if (target.ownerDocument.getSelection()?.isCollapsed === false) return;
    this.messageSelected.emit(this.message().messageID);
  }
  readonly nameHovered = signal(false);
  readonly replyRequested = output<BoardMessage>();
  readonly messageSelected = output<string>();
  readonly privateReplyDismissed = output<string>();
  readonly editing = signal(false);
  readonly editText = signal('');
  readonly initialEditText = signal('');
  readonly actionPending = signal(false);
  readonly reactionFeedback = signal({emoji: '', revision: 0});
  readonly canEditMessage = computed(() => this.boards.canEditMessage(this.message()));
  readonly canReact = computed(() => this.boards.canReactToMessage(this.message()));
  readonly canReply = computed(() => this.boards.canReplyToMessage(this.message()));
  readonly canPin = computed(() => this.boards.canPinMessage(this.message()));
  readonly canDeleteMessage = computed(() => this.boards.canDeleteMessage(this.message()));
  private readonly overlays = inject(OverlayService);
  private readonly reactionDetailsTemplate = viewChild<TemplateRef<OverlayTemplateContext>>('reactionDetails');
  private reactionDetailsRef?: OverlayRef;
  readonly reactionEmoji = signal<string | null>(null);
  readonly reactionOptions = computed(() => this.boards.reactionSummaries(this.message().messageID));
  readonly totalReactions = computed(() => this.reactionOptions().reduce((total, reaction) => total + reaction.count, 0));
  private readonly reactionMessageKey = computed(() => JSON.stringify([this.message().channelID, this.message().messageID]));
  readonly activeReactionEmoji = computed(() => {
    const emoji = this.reactionEmoji();
    if (emoji === null) return null;
    const options = this.reactionOptions();
    return options.some(reaction => reaction.emoji === emoji) ? emoji : options[0]?.emoji ?? null;
  });
  readonly reactionUsers = computed(() => {
    const emoji = this.activeReactionEmoji();
    return emoji ? this.boards.reactionUsers(this.message().messageID, emoji) : [];
  });
  private reactionPress?: {pointerID: number; x: number; y: number; anchor: HTMLElement; timer: ReturnType<typeof setTimeout>};
  private suppressReactionClick = false;
  readonly forwardOpen = signal(false);
  readonly forwardShielded = inject(LoginService).shielded;
  readonly forwardPending = signal(false);
  readonly forwardDestination = signal('');
  readonly forwarding = inject(MessageForwardingService);
  readonly forwardError = signal('');
  private forwardAttempt?: {destination: string; source: string; session?:string; requestId?:string; binding?:string};


  // A refreshed history page can replace every input object. Named reactions
  // change only when their verified sequence advances. Forward sources and
  // older rows still require a fresh authorization/read on replacement.
  private readonly observedMessage = computed(() => this.message(), {equal:(a,b)=>
    a===b || (!a.forwardReference && !b.forwardReference && a.lastReactionSequence!=null
      && a.lastReactionSequence===b.lastReactionSequence && a.messageID===b.messageID
      && a.channelID===b.channelID && a.state===b.state)
  });

  constructor() {
    effect(onCleanup=>{
      const message=this.observedMessage(),shielded=this.forwardShielded();
      this.ui.unlockReceipt();
      this.forwardView.set(null);
      if(shielded||message.state!=='ready'||!message.messageID.startsWith('op_'))return;
      // A private bot reply isn't an object in the channel's reaction list.
      const needsReactions=!message.ephemeral && message.lastReactionSequence!=='0';
      if(!needsReactions&&!message.forwardReference)return;
      let controller:AbortController|undefined;
      const observer=new IntersectionObserver(entries=>{
        if(entries.some(entry=>entry.isIntersecting)){
          if(controller)return;
          controller=new AbortController();
          if(needsReactions)void this.boards.loadMessageReactions(message.channelID,message.messageID,controller.signal);
          if(message.forwardReference)void this.resolveForwardView(message,controller.signal);
        }else{controller?.abort();controller=undefined;this.forwardView.set(null);}
      });
      observer.observe(this.element.nativeElement);
      onCleanup(()=>{observer.disconnect();controller?.abort();});
    });
    effect(() => {this.reportContext(); untracked(() => {this.reportOpen.set(false); this.reportPending.set(false);});});
    effect(() => {
      this.reactionMessageKey();
      untracked(() => { this.cancelReactionPress(); this.reactionDetailsRef?.close(); });
    });
    inject(DestroyRef).onDestroy(() => { this.cancelReactionPress(); this.reactionDetailsRef?.close(); });
  }

  private async resolveForwardView(source:BoardMessage,signal:AbortSignal):Promise<void> {
    const receipt=this.ui.unlockReceipt();
    const current=()=>!signal.aborted&&!this.forwardShielded()&&this.message()===source&&this.ui.unlockReceipt()===receipt;
    try {
      const resolved=await centralHost().forward.resolve(source.forwardReference!,{signal});
      if(!current()||resolved.historyPending||!resolved.message)return;
      const message=resolved.message;
      if(!resolved.verified||message.operationId!==resolved.operationId||message.anonymous||message.forwardReference)throw Error('Invalid forward presentation.');
      this.forwardView.set({source,view:{...source,message:message.text,attachmentIDs:[...message.attachments],isForwarded:true,
        forwardSource:{captureProtection:resolved.captureProtection,userID:message.authorIdentity,channelID:resolved.scopeId,messageID:message.operationId,
          ...(resolved.acceptedAtMs==null?{}:{createdAtMs:resolved.acceptedAtMs}),
          displayName:this.boards.userByID(message.authorIdentity)?.displayName||'Unknown user'}}});
    }catch(error){
      if(current()&&!(error instanceof CentralHostError&&(error.status===403||error.status===404)))reportError(error,'user-message.forward-source');
    }
  }

  openReactionDetails(emoji: string, anchor: HTMLElement): void {
    const template = this.reactionDetailsTemplate();
    if (!template || !this.boards.reactionUsers(this.message().messageID, emoji).length) return;
    this.reactionDetailsRef?.close();
    this.reactionEmoji.set(emoji);
    const ref = this.overlays.openPopover(template, {anchor, placement: 'top', alignment: 'center',
      fallbackPlacements: ['bottom', 'left', 'right'], offset: 8, width: '300px',
      maxWidth: 'calc(100vw - 32px)', maxHeight: 'min(360px, calc(100dvh - 32px))',
      closeOnOutsideClick: true, closeOnEscape: true});
    this.reactionDetailsRef = ref;
    ref.afterClosed.subscribe(() => {
      if (this.reactionDetailsRef === ref) { this.reactionDetailsRef = undefined; this.reactionEmoji.set(null); }
    });
  }

  startReactionPress(event: PointerEvent, emoji: string): void {
    if (!event.isPrimary || event.button !== 0) return;
    this.cancelReactionPress();
    this.suppressReactionClick = false;
    const anchor = event.currentTarget as HTMLElement;
    anchor.setPointerCapture?.(event.pointerId);
    this.reactionPress = {pointerID: event.pointerId, x: event.clientX, y: event.clientY, anchor,
      timer: setTimeout(() => {
        this.suppressReactionClick = true;
        this.openReactionDetails(emoji, anchor);
      }, 500)};
  }

  moveReactionPress(event: PointerEvent): void {
    const press = this.reactionPress;
    if (press && event.pointerId === press.pointerID && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) {
      this.cancelReactionPress();
    }
  }

  cancelReactionPress(): void {
    const press = this.reactionPress;
    if (!press) return;
    this.reactionPress = undefined;
    clearTimeout(press.timer);
    if (press.anchor.hasPointerCapture?.(press.pointerID)) press.anchor.releasePointerCapture(press.pointerID);
  }

  reactionClick(event: MouseEvent, emoji: string): void {
    if (this.suppressReactionClick) { this.suppressReactionClick = false; event.preventDefault(); return; }
    void this.toggleReaction(emoji);
  }

  reactionContextMenu(event: MouseEvent, emoji: string): void {
    event.preventDefault(); this.cancelReactionPress();
    this.openReactionDetails(emoji, event.currentTarget as HTMLElement);
  }

  reactionKeydown(event: KeyboardEvent, emoji: string): void {
    this.suppressReactionClick = false;
    if ((event.shiftKey && event.key === 'Enter') || event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault(); this.openReactionDetails(emoji, event.currentTarget as HTMLElement);
    }
  }

  copyText(): void {
    if (!this.presentation().message) return;
    if (this.clipboard.copy(this.presentation().message)) this.appNotifications.sendAppNotification({level: 'success', message: 'Message text copied'});
    else this.appNotifications.sendAppNotification({level: 'error', message: 'The message text could not be copied.'});
  }

  openForward(): void {
    this.forwardDestination.set('');
    this.forwardError.set('');
    this.forwardAttempt = undefined;
    void this.forwarding.refresh();
    this.forwardOpen.set(true);
  }

  async forwardMessage(): Promise<void> {
    if (!this.forwardDestination() || this.forwardPending()) return;
    this.forwardPending.set(true);
    this.forwardError.set('');
    try {
      const destination = this.forwarding.destinations().find(item => item.id === this.forwardDestination());
      if (!destination) throw new Error('Choose an available destination.');
      const message = this.message();
      const source = JSON.stringify([message.channelID, message.messageID]);
      if (this.forwardAttempt?.destination !== destination.id || this.forwardAttempt.source !== source) {
        this.forwardAttempt = {destination: destination.id, source};
      }
      await this.forwarding.forwardMessage(message, destination.id, this.forwardAttempt);
      this.forwardOpen.set(false);
      this.appNotifications.sendAppNotification({level: 'success', message: 'Message forwarded'});
    } catch (error) {reportError(error,'user-message.component.ts:223');
      this.forwardError.set(error instanceof Error ? error.message : 'The message could not be forwarded. Try again.');
    } finally { this.forwardPending.set(false); }
  }

  async addReaction(emoji: string): Promise<void> {
    if (!this.boards.hasOwnReaction(this.message().messageID, emoji)) await this.toggleReaction(emoji);
  }

  beginEdit(): void {
    if (!this.canEditMessage()) return;
    this.editText.set(this.message().message);
    this.initialEditText.set(this.message().message);
    this.editing.set(true);
  }

  cancelEdit(): void {
    this.editing.set(false);
    this.editText.set('');
  }

  async saveEdit(): Promise<void> {
    if (!this.canEditMessage() || this.actionPending() || this.editText().trim().length === 0 || this.editText().length > 4096) return;
    this.actionPending.set(true);
    try {
      if (!await this.boards.editMessage(this.message().messageID as PostId, this.editText())) {
        this.appNotifications.sendAppNotification({level: 'error', message: 'The message could not be edited.', important: true});
        return;
      }
      this.cancelEdit();
    } finally {
      this.actionPending.set(false);
    }
  }

  async deleteMessage(): Promise<void> {
    if (this.actionPending() || !this.canDeleteMessage()) return;
    this.actionPending.set(true);
    try {
      if (!await this.boards.deleteMessage(this.message().messageID as PostId)) {
        this.appNotifications.sendAppNotification({level: 'error', message: 'The message could not be deleted.', important: true});
      }
    } finally {
      this.actionPending.set(false);
    }
  }

  async togglePin(): Promise<void> {
    if (!this.canPin()) return;
    if (!await this.boards.setPinned(
      this.message().messageID,
      !this.boards.isPinned(this.message().messageID),
    )) {
      this.appNotifications.sendAppNotification({level: 'error', message: 'The pin could not be updated.', important: true});
    }
  }

  async toggleReaction(emoji: string): Promise<void> {
    if (!this.canReact()) return;
    this.reactionFeedback.update(value => ({emoji, revision: value.revision + 1}));
    if (!await this.boards.setReaction(
      this.message().messageID,
      emoji,
      !this.boards.hasOwnReaction(this.message().messageID, emoji),
    )) {
      this.appNotifications.sendAppNotification({level: 'error', message: 'The reaction could not be updated.', important: true});
    }
  }
}
