import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ChannelService, type Channel} from '@core/services/channel.service';
import {MediaService, type ChannelMediaItem} from '@core/services/media.service';
import {MessageService} from '@core/services/message.service';
import {UserService, type User} from '@core/services/user.service';
import {toUUIDv4, toUUIDv7} from '@core/utils/uuid.utils';
import {OverlayService} from '../../overlay';
import {ReportDialogService} from '../report-dialog/report-dialog.service';
import {ChannelParticipants} from './channel-participants';
import {ChannelMedia} from './channel-media';

vi.mock('@spartan-ng/brain/sonner', () => ({toast: {success: vi.fn(), error: vi.fn()}}));
const channelID = toUUIDv4('00000000-0000-4000-8000-000000000001');
const mediaID = toUUIDv4('00000000-0000-4000-8000-000000000002');
const otherMediaID = toUUIDv4('00000000-0000-4000-8000-000000000003');
const messageID = toUUIDv7('00000000-0000-7000-8000-000000000004');
const alice = {userID: 'a'.repeat(64), username: 'alice', displayName: 'Alice'} as User;
const bob = {userID: 'b'.repeat(64), username: 'bob', displayName: 'Bob'} as User;
const channel = {channelID, kind: 'board', restricted: true} as Channel;

afterEach(() => {vi.restoreAllMocks(); vi.unstubAllGlobals();});

describe('channel participants', () => {
  function setup() {
    const audience = vi.fn(async () => [bob.userID]);
    const remove = vi.fn(async () => undefined);
    const closed = new Subject<boolean>();
    const dialog = vi.fn(() => ({afterClosed: closed}));
    TestBed.configureTestingModule({providers: [
      {provide: ChannelService, useValue: {loadChannelAudienceFromApi: audience,
        channelMembers: signal([]), removeChannelMemberFromApi: remove}},
      {provide: UserService, useValue: {users: signal([alice, bob]), myUser: () => alice,
        loadUserSummaries: vi.fn(async () => [])}},
      {provide: OverlayService, useValue: {openDialog: dialog}},
    ]});
    const canManage = signal(true);
    const participants = TestBed.runInInjectionContext(() => new ChannelParticipants(
      signal(channel), signal(alice.userID), canManage,
    ));
    return {participants, audience, remove, closed, dialog, canManage};
  }

  it('loads the board audience once and searches only the authorized users', async () => {
    const {participants, audience} = setup();
    participants.loadAudience(channelID);
    participants.loadAudience(channelID);
    expect(participants.loading()).toBe(true);
    await vi.waitFor(() => expect(participants.loading()).toBe(false));
    expect(audience).toHaveBeenCalledTimes(1);
    expect(participants.users()).toEqual([bob]);
    participants.setSearch(' ALICE ');
    expect(participants.filteredUsers()).toEqual([]);
    participants.setSearch(' BO ');
    expect(participants.filteredUsers()).toEqual([bob]);
    participants.invalidateAudience(channelID);
    expect(participants.users()).toEqual([]);
    participants.loadAudience(channelID);
    await vi.waitFor(() => expect(participants.loading()).toBe(false));
    expect(audience).toHaveBeenCalledTimes(2);
  });

  it('requires confirmation and management permission before removing a member', async () => {
    const {participants, remove, closed, dialog, canManage} = setup();
    participants.openConfirmation('kick', alice);
    expect(dialog).not.toHaveBeenCalled();
    participants.openConfirmation('kick', bob);
    expect(remove).not.toHaveBeenCalled();
    closed.next(true);
    await vi.waitFor(() => expect(participants.pendingUserID()).toBeUndefined());
    expect(remove).toHaveBeenCalledExactlyOnceWith(channelID, bob.userID);
    canManage.set(false);
    participants.openConfirmation('kick', bob);
    expect(dialog).toHaveBeenCalledTimes(1);
  });
});

describe('channel media', () => {
  function setup() {
    const update = vi.fn(async () => undefined);
    const deleteMessage = vi.fn(async () => undefined);
    const deleteAsset = vi.fn(async () => undefined);
    const removeAsset = vi.fn();
    const message = {message: 'Caption', attachmentIDs: [mediaID, otherMediaID]};
    TestBed.configureTestingModule({providers: [
      {provide: MediaService, useValue: {APIDeleteMediaAsset: deleteAsset, removeMediaAsset: removeAsset}},
      {provide: MessageService, useValue: {getMessageByID: () => message,
        updateMessageInApi: update, deleteMessageFromApi: deleteMessage}},
      {provide: UserService, useValue: {myUser: () => alice}},
      {provide: ReportDialogService, useValue: {open: vi.fn()}},
    ]});
    const gallery = TestBed.runInInjectionContext(() => new ChannelMedia(signal(channelID)));
    const media = {channelID, messageID, mediaID, userID: alice.userID} as ChannelMediaItem;
    return {gallery, media, message, update, deleteMessage, deleteAsset, removeAsset};
  }

  it('detaches only the selected attachment from a message that still has content', async () => {
    const {gallery, media, update, deleteMessage, deleteAsset} = setup();
    await gallery.deleteMedia(media);
    expect(update).toHaveBeenCalledExactlyOnceWith(channelID, messageID, {
      message: 'Caption', attachmentIDs: [otherMediaID],
    });
    expect(deleteMessage).not.toHaveBeenCalled();
    expect(deleteAsset).toHaveBeenCalledExactlyOnceWith(mediaID);
  });

  it('deletes an empty message when its last attachment is removed', async () => {
    const {gallery, media, message, update, deleteMessage, removeAsset} = setup();
    message.message = '';
    message.attachmentIDs = [mediaID];
    await gallery.deleteMedia(media);
    expect(deleteMessage).toHaveBeenCalledExactlyOnceWith(channelID, messageID);
    expect(update).not.toHaveBeenCalled();
    expect(removeAsset).toHaveBeenCalledExactlyOnceWith(mediaID);
  });

  it('does not delete another participant’s media', async () => {
    const {gallery, media, update, deleteMessage, deleteAsset} = setup();
    await gallery.deleteMedia({...media, userID: bob.userID});
    expect(update).not.toHaveBeenCalled();
    expect(deleteMessage).not.toHaveBeenCalled();
    expect(deleteAsset).not.toHaveBeenCalled();
  });
});
