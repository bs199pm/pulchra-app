import {mediaDuration} from '@core/utils/gallery-duration';
import {newRequestId} from '@pulchra/standard-library/browser';
import {MessageDraftsService, type ConversationMessageDraft} from '@core/services/message-drafts.service';
import {inject, Injectable, OnDestroy} from '@angular/core';
import {ChannelService} from '@core/services/channel.service';
import {MessageService, type Message, type LocalMessageAttachmentPreview} from '@core/services/message.service';
import {UserService} from '@core/services/user.service';
import {MediaService} from '@core/services/media.service';
import {reportError} from '@core/services/report-error';
import {ApiError} from '@core/services/api.service';
import type {UUIDv4} from '@core/types/id.types';

/** Owns one channel view's outgoing messages and temporary attachment previews. */
@Injectable()
export class ChannelMessageSubmissionService implements OnDestroy {
  private readonly channelService = inject(ChannelService);
  private readonly drafts = inject(MessageDraftsService);
  private readonly messageService = inject(MessageService);
  private readonly userService = inject(UserService);
  private readonly mediaService = inject(MediaService);

  private readonly uploadRequests=new WeakMap<File,Map<string,string>>();
  private readonly localAttachmentPreviewUrls = new Set<string>();

  async submit(event: ConversationMessageDraft, onMessageVisible: () => void): Promise<void> {
    const draft = this.drafts.forConversation(event.channelID);
    const content = {text: event.messageText, attachments: event.attachments,
      replyTo: event.replyToMessageID ?? null, silentMentions: event.silentMentions ?? false};
    const pendingMessage = this.createPendingMessage(event);

    if (pendingMessage) {
      this.messageService.addMessage(pendingMessage);
      onMessageVisible();
    }

    try {
      await draft.send(content, async () => {
        const gallery = event.attachments.some(item => item.viewOnce);
        const viewOnce = gallery ? await Promise.all(event.attachments.map(item => mediaDuration(item.file))) : undefined;
        const attachmentIDs = await this.uploadMessageAttachments(event.channelID,event.attachments,gallery || !!event.expiresInSeconds);
        let linkPreview = gallery || event.expiresInSeconds ? undefined : event.linkPreview?.preview;
        if (linkPreview && event.linkPreview?.image && attachmentIDs.length < 20) {
          try {
            const [image] = await this.uploadMessageAttachments(event.channelID,[{file:event.linkPreview.image,spoilered:false}]);
            linkPreview = {...linkPreview,image_attachment_index:attachmentIDs.length};
            attachmentIDs.push(image);
          } catch { /* A thumbnail failure must not prevent the message. */ }
        }

        const deliveredMessage = await this.messageService.createMessageInApi(event.channelID, {
          message: event.messageText,
          ...(event.expiresInSeconds ? {expiresInSeconds:event.expiresInSeconds} : {}),
          ...(viewOnce ? {viewOnce} : {}),
          ...(linkPreview ? {linkPreview} : {}),
          ...(event.silentMentions ? {silentMentions: true} : {}),
          ...(attachmentIDs.length > 0 ? { attachmentIDs } : {}),
          ...(event.replyToMessageID ? { parentMessageID: event.replyToMessageID } : {})
        }, {
          upsert: !pendingMessage
        });

        if (pendingMessage) {
          this.messageService.replaceMessage(pendingMessage, deliveredMessage);
          this.releaseLocalAttachmentPreviews(pendingMessage);
        }
        if (deliveredMessage.messageSequence !== undefined) {
          this.channelService.advanceChannelLatestMessageSequence(
            event.channelID,
            deliveredMessage.messageSequence
          );
        }
        return true;
      });
      onMessageVisible();
    } catch (error) {reportError(error,'channel-message-submission');
      console.error('Failed to send message.', error);

      const storageRejected = error instanceof ApiError && error.status === 413 && error.statusText === 'rejected';
      if (storageRejected && draft.restore(content)) {
        if (pendingMessage) {
          this.messageService.removeLocalMessage(pendingMessage);
          this.releaseLocalAttachmentPreviews(pendingMessage);
        }
      } else if (pendingMessage) {
        this.messageService.setMessageDeliveryStatus(pendingMessage, 'failed');
      } else {
        draft.restore(content);
      }
    }
  }

  private createPendingMessage(event: ConversationMessageDraft): Message | undefined {
    if (event.expiresInSeconds || event.attachments.some(item => item.viewOnce)) return undefined;
    const myUser = this.userService.myUser();

    if (!myUser) {
      return undefined;
    }

    const localAttachmentPreviews = this.createLocalAttachmentPreviews(event.attachments);
    const isAnonymous = this.channelService.getChannelByID(event.channelID)?.anonymousMode ?? false;

    try {
      return this.messageService.createMessage({
        channelID: event.channelID,
        ...(isAnonymous
          ? { isAnonymous: true, isOwnMessage: true }
          : { userID: myUser.userID }),
        message: event.messageText,
        deliveryStatus: 'pending',
        ...(event.silentMentions ? {silentMentions: true} : {}),
        ...(localAttachmentPreviews.length > 0 ? { localAttachmentPreviews } : {}),
        ...(event.replyToMessageID ? { parentMessageID: event.replyToMessageID } : {})
      });
    } catch (error) {reportError(error,'channel-message-submission');
      this.releaseLocalAttachmentPreviewUrls(localAttachmentPreviews);
      throw error;
    }
  }

  private createLocalAttachmentPreviews(
    attachments: readonly ConversationMessageDraft['attachments'][number][]
  ): LocalMessageAttachmentPreview[] {
    const previews: LocalMessageAttachmentPreview[] = [];

    try {
      attachments.forEach(attachment => {
        const { file, spoilered } = attachment;
        const url = URL.createObjectURL(file);
        this.localAttachmentPreviewUrls.add(url);
        previews.push({
          url,
          mimeType: file.type,
          fileName: file.name,
          spoilered
        });
      });
    } catch (error) {reportError(error,'channel-message-submission');
      this.releaseLocalAttachmentPreviewUrls(previews);
      throw error;
    }

    return previews;
  }

  private releaseLocalAttachmentPreviews(message: Message): void {
    this.releaseLocalAttachmentPreviewUrls(message.localAttachmentPreviews ?? []);
  }

  private releaseLocalAttachmentPreviewUrls(
    previews: readonly LocalMessageAttachmentPreview[]
  ): void {
    previews.forEach(preview => {
      if (!this.localAttachmentPreviewUrls.delete(preview.url)) {
        return;
      }

      URL.revokeObjectURL(preview.url);
    });
  }

  ngOnDestroy(): void {
    this.localAttachmentPreviewUrls.forEach(url => URL.revokeObjectURL(url));
    this.localAttachmentPreviewUrls.clear();
  }

  private async uploadMessageAttachments(
    scopeId: string, attachments: ConversationMessageDraft['attachments'], gallery=false
  ): Promise<UUIDv4[]> {
    if (attachments.length === 0) {
      return [];
    }

    const session=this.mediaService.apiService.sessionToken();
    const current=()=>{if(session!==this.mediaService.apiService.sessionToken())throw Error('The attachment account session changed.');};
    const ids:UUIDv4[]=[];
    for(const attachment of attachments){
      current();
      let scopes=this.uploadRequests.get(attachment.file);
      if(!scopes){scopes=new Map();this.uploadRequests.set(attachment.file,scopes);}
      const key=gallery ? 'gallery:'+scopeId : scopeId;
      let requestId=scopes.get(key);if(!requestId){requestId=newRequestId();scopes.set(key,requestId);}
      const id = gallery
        ? await this.mediaService.uploadCentralFile(scopeId,attachment.file,requestId,undefined,true,undefined,true)
        : await this.mediaService.uploadCentralFile(scopeId,attachment.file,requestId);
      ids.push(id as UUIDv4);
      current();
    }
    return ids;
  }

  discardFailedMessage(message: Message): void {
    if (message.messageID || message.deliveryStatus !== 'failed') {
      return;
    }

    this.messageService.removeLocalMessage(message);
    this.releaseLocalAttachmentPreviews(message);
  }
}
