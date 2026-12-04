import {computed, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {describe, expect, it} from 'vitest';
import {ApiService} from './api.service';
import {ChannelService} from './channel.service';
import {MessageBoardService} from './message-board.service';
import {MessageDraftsService, type ConversationMessageDraft} from './message-drafts.service';
import {toUUIDv4, toUUIDv7} from '../utils/uuid.utils';

const channelID = toUUIDv4('00000000-0000-4000-8000-000000000001');
const otherID = toUUIDv4('00000000-0000-4000-8000-000000000002');
const replyToMessageID = toUUIDv7('00000000-0000-7000-8000-000000000003');

function setup() {
  const sessionChanged = new Subject<void>();
  const unlocked = signal(true);
  const profile = signal({identity_id: 'alice', device_id: 'device', network_id: 'network'});
  TestBed.configureTestingModule({providers: [
    {provide: ApiService, useValue: {sessionChanged}},
    {provide: ChannelService, useFactory: () => new ChannelService(TestBed.inject(ApiService))},
    {provide: MessageBoardService, useValue: {ui: {unlocked}, prototype: {profile}}},
  ]});
  const drafts = TestBed.inject(MessageDraftsService);
  const channels = TestBed.inject(ChannelService);
  const content: ConversationMessageDraft = {channelID, messageText: 'Unsent reply', replyToMessageID,
    silentMentions: true, attachments: [{file: new File(['photo'], 'photo.png'), spoilered: true}]};
  drafts.updateConversation(content);
  return {drafts, channels, sessionChanged, unlocked, profile, content};
}

describe('message draft ownership and scope', () => {
  it('restores personal text, attachment, reply and mention choices when returning to a channel', () => {
    const {drafts, content} = setup();
    const selected = signal(channelID);
    const displayed = computed(() => drafts.conversationSnapshot(selected()));
    expect(displayed()).toEqual(content);
    selected.set(otherID);
    expect(displayed()).toBeUndefined();
    drafts.updateConversation({...content, channelID: otherID, messageText: 'Other conversation'});
    expect(displayed()?.messageText).toBe('Other conversation');
    selected.set(channelID);
    expect(displayed()).toEqual(content);
    expect(displayed()?.attachments[0].file).toBe(content.attachments[0].file);
    expect(drafts.forBoard(channelID).isEmpty()).toBe(true);
  });

  it('discards personal drafts on session change and isolates a late acknowledgement from the new session', async () => {
    const {drafts, sessionChanged, content} = setup();
    const displayed = computed(() => drafts.conversationSnapshot(channelID));
    expect(displayed()).toEqual(content);
    const previous = drafts.forConversation(channelID);
    let finish!: (sent: boolean) => void;
    const sending = previous.send(previous.snapshot(), () => new Promise(resolve => {finish = resolve;}));
    sessionChanged.next();
    expect(displayed()).toBeUndefined();
    drafts.updateConversation({...content, messageText: 'New session'});
    finish(true); await sending;
    expect(displayed()?.messageText).toBe('New session');
    expect(drafts.forConversation(channelID)).not.toBe(previous);
  });

  it('discards a removed channel without affecting another, even if its old submission restores content', () => {
    const {drafts, channels, content} = setup();
    drafts.updateConversation({...content, channelID: otherID});
    const removed = drafts.forConversation(channelID);
    const snapshot = removed.snapshot();
    const displayed = computed(() => drafts.conversationSnapshot(channelID));
    expect(displayed()).toEqual(content);
    channels.removeChannel(channelID);
    removed.restore(snapshot);
    expect(displayed()).toBeUndefined();
    expect(drafts.conversationSnapshot(otherID)).toEqual({...content, channelID: otherID});
    channels.clearChannels();
    expect(drafts.conversationSnapshot(otherID)).toBeUndefined();
  });

  it('hides board drafts while locked and restores only the original identity/device/network scope', () => {
    const {drafts, unlocked, profile, sessionChanged} = setup();
    const scope = profile();
    const board = drafts.forBoard(channelID);
    board.text.set('Board draft'); board.silentMentions.set(true);
    unlocked.set(false); sessionChanged.next();
    expect(drafts.forBoard(channelID).isEmpty()).toBe(true);
    unlocked.set(true);
    expect(drafts.forBoard(channelID)).toBe(board);
    for (const change of [{identity_id: 'bob'}, {device_id: 'other'}, {network_id: 'other'}]) {
      profile.set({...scope, ...change});
      expect(drafts.forBoard(channelID).isEmpty()).toBe(true);
    }
    profile.set(scope);
    expect(drafts.forBoard(channelID).text()).toBe('Board draft');
    expect(drafts.forBoard(channelID).silentMentions()).toBe(true);
  });

  it('copies attachment metadata at the boundary and rejects invalid content without replacing a draft', () => {
    const {drafts, content} = setup();
    content.attachments[0].spoilered = false;
    const snapshot = drafts.conversationSnapshot(channelID)!;
    expect(snapshot.attachments[0].spoilered).toBe(true);
    snapshot.attachments.length = 0;
    expect(drafts.conversationSnapshot(channelID)?.attachments).toHaveLength(1);
    expect(() => drafts.updateConversation({...content, attachments: [{file: {} as File, spoilered: false}]}))
      .toThrow('must include a file');
    expect(drafts.conversationSnapshot(channelID)?.attachments[0].spoilered).toBe(true);
  });

  it('retains upload progress while hidden and resumes only in the original unlocked scope', async () => {
    const {drafts, unlocked, profile} = setup();
    const original = profile();
    const board = drafts.forBoard(channelID);
    board.importingAttachment.set(true);
    board.pendingAttachments.set([{id:'pending', displayName:'photo.png', spoilered:false, controller:new AbortController(), upload:async () => ({kind:'cancelled'})}]);
    unlocked.set(false);
    let resumed = false;
    const pending = drafts.waitForBoard(channelID, board).then(() => {resumed = true;});
    TestBed.tick(); await Promise.resolve();
    expect(drafts.forBoard(channelID).importingAttachment()).toBe(false);
    expect(resumed).toBe(false);
    profile.set({...original, identity_id:'someone-else'}); unlocked.set(true);
    TestBed.tick(); await Promise.resolve();
    expect(resumed).toBe(false);
    profile.set(original); TestBed.tick(); await pending;
    expect(drafts.forBoard(channelID)).toBe(board);
    expect(board.importingAttachment()).toBe(true);
    expect(board.pendingAttachments()[0]?.displayName).toBe('photo.png');
  });
});
