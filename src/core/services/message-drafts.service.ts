import {DestroyRef, effect, inject, Injectable, Injector, signal} from '@angular/core';
import type {AttachmentUpload} from './file-access/opaque-handle-picker';
import type {BoardMessage} from '../interfaces/message-board';
import type {ComposerAttachment} from '../../shared/components/message-composer/message-composer.component';
import type {BotCommand, BotCommandSubmission} from './bot-commands.service';
import {MessageBoardService} from './message-board.service';
import {ComposerDraft, ComposerDraftStore} from './composer-draft';
import {ChannelService} from './channel.service';
import type {UUIDv4, UUIDv7} from '../types/id.types';
import {toUUIDv4, toUUIDv7} from '../utils/uuid.utils';

export interface ConversationDraftAttachment {
  preparation?: ReturnType<import('./media.service').MediaService['prepareConversationMedia']>;
  viewOnce?: boolean;
  file: File;
  spoilered: boolean;
}

/** A snapshot of unsent composer content, also captured when submitting. */
export interface ConversationMessageDraft {
  expiresInSeconds?: number;
  linkPreview?: import("@core/utils/link-preview").LinkPreviewDraft;
  channelID: UUIDv4;
  messageText: string;
  attachments: ConversationDraftAttachment[];
  silentMentions?: boolean;
  replyToMessageID?: UUIDv7;
}

export interface PendingBoardAttachment extends AttachmentUpload {
  id: string;
  uploadProgress?: number;
  uploadStatus?: string;
  spoilered: boolean;
  controller: AbortController;
}

export class BoardMessageDraft extends ComposerDraft<ComposerAttachment, BoardMessage> {
  readonly expiresInSeconds = signal<number | undefined>(undefined);
  readonly viewOnce = signal(false);
  readonly importingAttachment = signal(false);
  readonly pickingAttachments = signal(false);
  readonly pendingAttachments = signal<readonly PendingBoardAttachment[]>([]);
  readonly command = signal<BotCommand | null>(null);
  readonly commandValues = signal<Partial<Record<string, string>>>({});
  readonly focusedCommandOption = signal<string | null>(null);
  pendingCommand: BotCommandSubmission | null = null;
}

/** Owns all unsent message drafts in memory; nothing is persisted to browser storage. */
@Injectable({providedIn: 'root'})
export class MessageDraftsService {
  private readonly injector = inject(Injector);
  private readonly boards = inject(MessageBoardService);
  private readonly boardDrafts = new ComposerDraftStore(() => new BoardMessageDraft());
  private readonly conversationDrafts = new ComposerDraftStore(() =>
    new ComposerDraft<ConversationDraftAttachment, UUIDv7>((a, b) => a.file === b.file && a.preparation === b.preparation && a.spoilered === b.spoilered && a.viewOnce === b.viewOnce),
  );

  constructor() {
    // Conversation sessions discard drafts; channel removal discards only that channel.
    const subscription = inject(ChannelService).cacheInvalidated.subscribe(change => {
      if (change.kind === 'reset') this.conversationDrafts.clear();
      else this.conversationDrafts.delete(change.channelID);
    });
    inject(DestroyRef).onDestroy(() => subscription.unsubscribe());
  }

  /** Board lock hides drafts; unlocking the same identity/device/network restores them. */
  forBoard(channelID: string): BoardMessageDraft {
    const profile = this.boards.prototype.profile();
    if (!this.boards.ui.unlocked() || !profile?.identity_id || !profile.device_id || !profile.network_id) {
      return new BoardMessageDraft();
    }
    const key = JSON.stringify([profile.identity_id, profile.device_id, profile.network_id, channelID]);
    return this.boardDrafts.get(key);
  }

  /** A hidden composer may finish uploading, but only its original unlocked scope may register the result. */
  waitForBoard(channelID: string, draft: BoardMessageDraft): Promise<void> {
    if (this.forBoard(channelID) === draft) return Promise.resolve();
    return new Promise(resolve => {
      const watcher = effect(() => {
        if (this.forBoard(channelID) !== draft) return;
        watcher.destroy();
        resolve();
      }, {injector: this.injector});
    });
  }

  forConversation(channelID: UUIDv4): ComposerDraft<ConversationDraftAttachment, UUIDv7> {
    return this.conversationDrafts.get(toUUIDv4(channelID));
  }

  updateConversation(value: ConversationMessageDraft): void {
    const channelID = toUUIDv4(value.channelID);
    const replyTo = value.replyToMessageID === undefined ? null : toUUIDv7(value.replyToMessageID);
    if (typeof value.messageText !== 'string') throw new Error('Draft text must be a string.');
    if (!Array.isArray(value.attachments)) throw new Error('Draft attachments must be an array.');
    const attachments = value.attachments.map(attachment => {
      if (!(attachment?.file instanceof File)) throw new Error('Draft attachments must include a file.');
      if (typeof attachment.spoilered !== 'boolean') throw new Error('Draft attachment spoilered flags must be booleans.');
      return {...attachment};
    });
    const draft = this.forConversation(channelID);
    draft.replace({text: value.messageText, attachments, replyTo, silentMentions: value.silentMentions ?? false});
    if (draft.isEmpty()) draft.clear();
  }

  conversationSnapshot(channelID: UUIDv4): ConversationMessageDraft | undefined {
    const draft = this.forConversation(channelID);
    if (draft.isEmpty()) return undefined;
    const content = draft.snapshot();
    return {channelID, messageText: content.text, attachments: content.attachments.map(attachment => ({...attachment})),
      ...(content.silentMentions ? {silentMentions: true} : {}),
      ...(content.replyTo ? {replyToMessageID: content.replyTo} : {})};
  }
}
