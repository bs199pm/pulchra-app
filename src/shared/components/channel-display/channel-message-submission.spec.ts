import {MessageDraftsService, type ConversationMessageDraft} from '@core/services/message-drafts.service';
import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {Subject} from 'rxjs';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ApiError, ApiService} from '@core/services/api.service';
import {ChannelService} from '@core/services/channel.service';
import {Message, MessageService} from '@core/services/message.service';
import {MediaService} from '@core/services/media.service';
import {UserService} from '@core/services/user.service';
import {toUUIDv4, toUUIDv7} from '@core/utils/uuid.utils';
import {ChannelDisplayComponent} from './channel-display';
import {ChannelMessageSubmissionService} from './channel-message-submission.service';
import {ComposerDraft} from '@core/services/composer-draft';

const channelID = toUUIDv4('00000000-0000-4000-8000-000000000001');
const mediaID = toUUIDv4('00000000-0000-4000-8000-000000000002');
const parentMessageID = toUUIDv7('00000000-0000-7000-8000-000000000003');
const messageID = toUUIDv7('00000000-0000-7000-8000-000000000004');
const userID = 'a'.repeat(64);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}

function setup(options: {anonymous?: boolean; noUser?: boolean} = {}) {
  const response = deferred<{message: unknown}>();
  const post = vi.fn(() => response.promise);
  const messages = new MessageService({post, sessionChanged: new Subject<void>()} as unknown as ApiService);
  const state = new ComposerDraft<ConversationMessageDraft['attachments'][number], NonNullable<ConversationMessageDraft['replyToMessageID']>>(
    (a, b) => a.file === b.file && a.spoilered === b.spoilered,
  );
  const draft = Object.assign(() => state.isEmpty() ? undefined : {
    channelID, messageText: state.text(), attachments: state.attachments(),
    replyToMessageID: state.replyTo() ?? undefined, silentMentions: state.silentMentions(),
  }, {set: (event: ConversationMessageDraft | undefined) => {
    if (!event) {state.clear(); return;}
    state.replace({text: event.messageText, attachments: event.attachments,
      replyTo: event.replyToMessageID ?? null, silentMentions: event.silentMentions ?? false});
  }});
  const channels = {
    getChannelByID: () => ({anonymousMode: options.anonymous ?? false}),
    advanceChannelLatestMessageSequence: vi.fn(),
  };
  const upload = vi.fn(async () => mediaID);
  const scroll = vi.fn();
  TestBed.configureTestingModule({providers: [
    ChannelMessageSubmissionService,
    {provide: MessageDraftsService, useValue: {forConversation: () => state}},
    {provide: ChannelService, useValue: channels},
    {provide: MessageService, useValue: messages},
    {provide: UserService, useValue: {myUser: () => options.noUser ? undefined : {userID}}},
    {provide: MediaService, useValue: {apiService: {sessionToken: () => 'test'}, uploadCentralFile: upload}},
  ]});
  const submission = TestBed.inject(ChannelMessageSubmissionService);
  const component = {
    submitMessage: (event: ConversationMessageDraft) => submission.submit(event, scroll),
    handleLocalMessageDelete: (message: Message) => submission.discardFailedMessage(message),
    clearLocalAttachmentPreviewUrls: () => submission.ngOnDestroy(),
  };
  const event: ConversationMessageDraft = {
    channelID, messageText: 'A reply', replyToMessageID: parentMessageID, silentMentions: true,
    attachments: [{file: new File(['image'], 'photo.png', {type: 'image/png'}), spoilered: true}],
  };
  const delivered = {channelID, messageID, userID, timestamp: 100, message: event.messageText,
    parentMessageID, attachmentIDs: [mediaID], silentMentions: true, messageSequence: 7,
    isEdited: false, deliveryStatus: 'delivered'};
  draft.set(event);
  return {component, submission, messages, draft, channels, upload, post, response, event, delivered, scroll};
}

describe('channel message submission behavior', () => {
  beforeEach(() => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:message-preview');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => ({ok: true})));
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('shows an attachment reply immediately, then replaces it with the delivered message and clears its draft', async () => {
    const {component, messages, event, delivered, response, draft, upload, post, channels} = setup();
    const sending = component.submitMessage(event);
    expect(messages.messages()).toEqual([expect.objectContaining({deliveryStatus: 'pending',
      parentMessageID, silentMentions: true,
      localAttachmentPreviews: [expect.objectContaining({url: 'blob:message-preview', spoilered: true})]})]);
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    expect(upload).toHaveBeenCalledWith(channelID, event.attachments[0].file, expect.any(String));
    expect(post).toHaveBeenCalledWith(`/channels/${channelID}/messages`, {
      message: 'A reply', silentMentions: true, attachmentIDs: [mediaID], parentMessageID,
    }, undefined);
    response.resolve({message: delivered});
    await sending;
    expect(messages.messages()).toEqual([expect.objectContaining({messageID, deliveryStatus: 'delivered'})]);
    expect(draft()).toBeUndefined();
    expect(channels.advanceChannelLatestMessageSequence).toHaveBeenCalledWith(channelID, 7);
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:message-preview');
  });

  it('keeps a view-once DM in chat through a 503 and retries without touching the next draft', async () => {
    const {component, messages, event, draft, upload, post, response, delivered} = setup();
    const preparation = {scopeId: channelID, requestId: 'a'.repeat(32), cancel: vi.fn(),
      metadata: signal({filename: 'images.webp', mimeType: 'image/webp'})};
    const photo = {...event, silentMentions: false, attachments: [
      {file: new File(['photo'], 'images.jpg', {type: 'image/jpeg'}), spoilered: false, viewOnce: true, preparation},
    ]};
    draft.set(photo);
    upload.mockRejectedValueOnce(Object.assign(new Error('unavailable'), {status: 503}));
    const sending = component.submitMessage(photo);
    expect(messages.messages()).toMatchObject([{deliveryStatus: 'pending', message: photo.messageText, localGalleryCount: 1}]);
    expect(draft()).toBeUndefined();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    await sending;
    expect(messages.messages()).toMatchObject([{deliveryStatus: 'failed'}]);
    const next = {...event, messageText: 'Next draft'};
    draft.set(next);
    const failed = messages.messages()[0];
    const retry = failed.retryDelivery!;
    const retried = retry();
    await retry();
    expect(messages.messages()).toMatchObject([{deliveryStatus: 'pending'}]);
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(upload.mock.calls[1]).toEqual(upload.mock.calls[0]);
    expect(upload).toHaveBeenCalledWith(channelID, photo.attachments[0].file, preparation.requestId, undefined, true, undefined, true);
    expect(preparation.cancel).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({viewOnce: [0], attachmentIDs: [mediaID]}), undefined);
    response.resolve({message: {...delivered, attachmentIDs: undefined, galleryIDs: [mediaID], isOwnMessage: true}});
    await retried;
    expect(messages.messages()).toMatchObject([{deliveryStatus: 'delivered', galleryIDs: [mediaID], isOwnMessage: true}]);
    expect(draft()).toEqual(next);
  });

  it('does not restore a failed send after the session clears its messages', async () => {
    const {component, messages, event, response, post} = setup();
    const sending = component.submitMessage({...event, expiresInSeconds: 1800});
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    messages.clearMessages();
    response.reject(new Error('Offline'));
    await sending;
    expect(messages.messages()).toEqual([]);
  });

  it('keeps a newer draft when the previous send completes', async () => {
    const {component, event, response, delivered, draft} = setup();
    const sending = component.submitMessage(event);
    const newer = {...event, messageText: 'Next message'};
    draft.set(newer);
    response.resolve({message: delivered});
    await sending;
    expect(draft()).toEqual(newer);
  });

  it('retains a failed message and preview until the user deletes it', async () => {
    const {component, messages, event, response, post} = setup();
    const sending = component.submitMessage(event);
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    response.reject(new Error('Offline'));
    await sending;
    expect(messages.messages()[0].deliveryStatus).toBe('failed');
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    component.handleLocalMessageDelete(messages.messages()[0]);
    expect(messages.messages()).toEqual([]);
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:message-preview');
  });

  it.each([true, false])('restores a storage-rejected comment with cleared draft=%s for retry', async cleared => {
    const {component, messages, event, response, draft, post} = setup();
    const sending = component.submitMessage(event);
    if (cleared) draft.set(undefined);
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    response.reject(new ApiError('Storage is full.', 413, 'rejected', '', null));
    await sending;
    expect(draft()).toEqual(event);
    expect(messages.messages()).toEqual([]);
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:message-preview');
  });

  it('keeps newer text when an earlier comment is rejected for storage', async () => {
    const {component, messages, event, response, draft, post} = setup();
    const sending = component.submitMessage(event);
    const newer = {...event, messageText: 'Newer text'};
    draft.set(newer);
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    response.reject(new ApiError('Storage is full.', 413, 'rejected', '', null));
    await sending;
    expect(draft()).toEqual(newer);
    expect(messages.messages()[0].deliveryStatus).toBe('failed');
  });

  it('restores an unsent draft when no local author is available', async () => {
    const {component, messages, event, response, draft, post} = setup({noUser: true});
    const sending = component.submitMessage(event);
    draft.set(undefined);
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    response.reject(new Error('Offline'));
    await sending;
    expect(messages.messages()).toEqual([]);
    expect(draft()).toEqual(event);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('omits the author from an anonymous optimistic message', async () => {
    const {component, messages, event, response, delivered} = setup({anonymous: true});
    const sending = component.submitMessage(event);
    expect(messages.messages()[0]).toMatchObject({isAnonymous: true, isOwnMessage: true});
    expect(messages.messages()[0].userID).toBeUndefined();
    response.resolve({message: delivered});
    await sending;
  });

  it('releases previews on teardown without revoking them twice after a late acknowledgement', async () => {
    const {component, event, response, delivered} = setup();
    const sending = component.submitMessage(event);
    component.clearLocalAttachmentPreviewUrls();
    response.resolve({message: delivered});
    await sending;
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:message-preview');
  });

  it('routes an allowed component submission through the workflow and keeps scroll handling in the view', async () => {
    const {submission, channels, event, response, delivered, messages, scroll} = setup();
    const stopTyping = vi.fn();
    const view = Object.assign(Object.create(ChannelDisplayComponent.prototype), {
      submission, channelService: channels, typingService: {stopTyping},
      directMessageInteractionBlocked: () => false, scrollToLatestMessage: scroll,
    }) as ChannelDisplayComponent;
    view.handleMessageSubmit(event);
    expect(stopTyping).toHaveBeenCalledWith(channelID);
    expect(messages.messages()[0].deliveryStatus).toBe('pending');
    response.resolve({message: delivered});
    await vi.waitFor(() => expect(messages.messages()[0].messageID).toBe(messageID));
    expect(scroll).toHaveBeenCalledTimes(2);
  });
});
