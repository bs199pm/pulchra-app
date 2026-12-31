import {MessageDraftsService} from '@core/services/message-drafts.service';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {describe, expect, it, vi} from 'vitest';
import {ChannelService, type Channel, type UpdateChannelRequest} from '@core/services/channel.service';
import {MessageService} from '@core/services/message.service';
import {MediaService} from '@core/services/media.service';
import {UserService} from '@core/services/user.service';
import {BlockService} from '@core/services/block.service';
import {TypingService} from '@core/services/typing.service';
import {CallService} from '@core/services/call.service';
import {toUUIDv4} from '@core/utils/uuid.utils';
import {OverlayService} from '../../overlay';
import {ReportDialogService} from '../report-dialog/report-dialog.service';
import {ChannelDisplayComponent} from './channel-display';
import {PresenceService} from '@core/services/presence.service';
import {ActiveStories} from '@core/services/posts/active-stories';
import {UserDisplayComponent} from '../user-display/user-display';
import {provideRouter} from '@angular/router';

it('matches the sidebar unknown avatar in the deleted DM header and preserves the label', async () => {
  const channelID = toUUIDv4('scope_' + 'a'.repeat(52));
  const channel = {channelID, kind:'dm', dmType:'direct', archivedDirect:true, name:'Deleted account'};
  TestBed.configureTestingModule({providers:[
    provideRouter([]),
    {provide:ChannelService, useValue:{getChannelByID:()=>channel, dmChannels:()=>[channel],
      loadChannelByID:async()=>channel, directMessagePictureUserID:()=>undefined, loadChannelMembersFromApi:async()=>[]}},
    {provide:MessageService,useValue:{messagesForChannel:()=>signal([]),loadAllPinnedChannelMessagesFromApi:async()=>[]}},
    {provide:UserService,useValue:{myUser:()=>undefined}},
    {provide:ActiveStories,useValue:null},
    {provide:PresenceService,useValue:{}},
    {provide:MessageDraftsService,useValue:{}},
    {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
    {provide:MediaService,useValue:{}},
    {provide:ReportDialogService,useValue:{}},
    {provide:TypingService,useValue:{setViewedChannel:vi.fn()}},
    {provide:CallService,useValue:{joinedCall:signal(null),stopWatching:vi.fn()}},
    {provide:OverlayService,useValue:{openPrompt:()=>({close:vi.fn()})}}
  ]});
  const sidebar = TestBed.createComponent(UserDisplayComponent);
  sidebar.componentRef.setInput('profilePictureSize',35);
  sidebar.componentRef.setInput('showDisplayName',false);
  sidebar.componentRef.setInput('showUsername',false);
  sidebar.componentRef.setInput('clickable',false);
  const avatar = (root:HTMLElement) => {
    const picture = root.querySelector<HTMLElement>('.pfp--unknown')!;
    expect(picture.querySelector('ng-icon[name="lucideUserQuestionMark"]')).toBeTruthy();
    const {width,height,backgroundColor,borderRadius} = getComputedStyle(picture);
    return {width,height,backgroundColor,borderRadius};
  };
  await sidebar.whenStable();
  const sidebarAvatar = avatar(sidebar.nativeElement);
  const fixture = TestBed.createComponent(ChannelDisplayComponent);
  fixture.componentRef.setInput('channelID',channelID);
  fixture.componentRef.setInput('channelTab','pins');
  await fixture.whenStable();
  const header = fixture.nativeElement.querySelector('channel-header');
  expect(header.textContent).toContain('Deleted account');
  expect(header.querySelector('group-dm-icon')).toBeNull();
  expect(avatar(header)).toEqual(sidebarAvatar);
});

describe('rendered channel display settings', () => {
  it('retains a draft across tabs, saves through the real template, and resets when selecting another channel', async () => {
    const channelID = toUUIDv4('00000000-0000-4000-8000-000000000001');
    const otherID = toUUIDv4('00000000-0000-4000-8000-000000000002');
    const userID = 'a'.repeat(64);
    const channel = signal<Channel>({channelID, kind: 'profile_chat', name: 'Chat' as Channel['name'],
      ownerUserID: userID as Channel['ownerUserID'], callingEnabled: false, anonymousMode: false,
      nsfw: false, position: 0, creationTimestamp: 100 as Channel['creationTimestamp'],
      currentUserPermissions: ['channel.name.update', 'channel.description.update']});
    const update = vi.fn(async (_id: string, request: UpdateChannelRequest) => {
      channel.update(current => ({...current, ...request} as Channel));
    });
    TestBed.configureTestingModule({providers: [
      {provide: MessageDraftsService, useValue: {}},
      {provide: ChannelService, useValue: {getChannelByID: () => channel(),
        loadChannelByID: async () => channel(), updateChannelInApi: update}},
      {provide: MessageService, useValue: {messagesForChannel: () => signal([]), messages: signal([]),
        loadAllPinnedChannelMessagesFromApi: async () => []}},
      {provide: UserService, useValue: {myUser: () => ({userID})}},
      {provide: MediaService, useValue: {}},
      {provide: ReportDialogService, useValue: {}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
      {provide: TypingService, useValue: {setViewedChannel: vi.fn()}},
      {provide: CallService, useValue: {joinedCall: signal(null), stopWatching: vi.fn()}},
      {provide: OverlayService, useValue: {openPrompt: () => ({close: vi.fn()})}},
    ]});
    const fixture = TestBed.createComponent(ChannelDisplayComponent);
    fixture.componentRef.setInput('showHeader', false);
    fixture.componentRef.setInput('channelID', channelID);
    fixture.componentRef.setInput('channelTab', 'settings');
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const input = () => element.querySelector<HTMLInputElement>('#channel-settings-name')!;
    expect(input().value).toBe('Chat');
    input().value = 'Renamed';
    input().dispatchEvent(new Event('input'));
    await fixture.whenStable();
    fixture.componentRef.setInput('channelTab', 'pins');
    await fixture.whenStable();
    fixture.componentRef.setInput('channelTab', 'settings');
    await fixture.whenStable();
    expect(input().value).toBe('Renamed');
    element.querySelector<HTMLFormElement>('channel-settings-tab form')!.dispatchEvent(new Event('submit', {cancelable: true}));
    await fixture.whenStable();
    expect(update).toHaveBeenCalledExactlyOnceWith(channelID, {name: 'Renamed', description: null});
    expect(element.textContent).toContain('Channel settings saved.');
    input().value = 'Unsaved';
    input().dispatchEvent(new Event('input'));
    channel.set({...channel(), channelID: otherID, name: 'Other channel' as Channel['name']});
    // Public selection inputs preserve the host's channel-then-tab update order.
    fixture.componentRef.setInput('channelID', otherID);
    fixture.componentRef.setInput('channelTab', 'pins');
    fixture.componentRef.setInput('channelTab', 'settings');
    await fixture.whenStable();
    expect(input().value).toBe('Other channel');
    expect(element.textContent).not.toContain('Channel settings saved.');
    fixture.destroy();
  });
});
