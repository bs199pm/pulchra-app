import {UserService} from '@core/services/user.service';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ForwardedMessageCardComponent } from './forwarded-message-card';
import { ChannelService } from '@core/services/channel.service';
import { ApiService } from '@core/services/api.service';
import type { ForwardedMessage } from '@core/services/message.service';

const owner = 'a'.repeat(64);
const source = { restricted: false, channelID: '00000000-0000-4000-8000-000000000001',
  messageID: '00000000-0000-7000-8000-000000000002', profileUserID: owner, channelName: 'Original chat' };

function setup() {
  const session = signal('alice');
  const load = vi.fn(async () => []);
  const navigate = vi.fn(async () => true);
  TestBed.configureTestingModule({imports: [ForwardedMessageCardComponent], providers: [
    {provide: UserService, useValue: {getUserProfile: vi.fn(async()=>({username: 'source-owner'}))}},
    {provide: Router, useValue: {navigate}},
    {provide: ChannelService, useValue: {getChannelByID: () => undefined, loadChannelsFromApi: load}},
    {provide: ApiService, useValue: {sessionToken: () => session()}},
  ]});
  TestBed.overrideComponent(ForwardedMessageCardComponent, {set: {template: '', imports: []}});
  const fixture = TestBed.createComponent(ForwardedMessageCardComponent);
  fixture.componentRef.setInput('forwardedMessage', {message: 'Original', originalTimestamp: 100, source} as ForwardedMessage);
  return {fixture, session, load, navigate};
}

describe('forwarded profile-chat source navigation', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('opens a verified private source in the independent inbox', async () => {
    const {fixture, load, navigate} = setup();
    fixture.componentRef.setInput('forwardedMessage', {message:'Private snapshot', originalTimestamp:100,
      source:{restricted:false, channelID:source.channelID, messageID:source.messageID, channelName:'Friends', privateSource:true}});
    expect(fixture.componentInstance.sourceChannel()?.name).toBe('Friends');
    await fixture.componentInstance.jumpToSource(new MouseEvent('click'));
    expect(load).toHaveBeenCalledExactlyOnceWith({kind:'dm'});
    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/a/dm'], {queryParams:{selectedChannelID:source.channelID,
      channelTab:'messages', selectedMessageID:source.messageID}});
  });

  it('keeps restricted private sources unlinked', async () => {
    const {fixture, load, navigate} = setup();
    fixture.componentRef.setInput('forwardedMessage', {message:'Private snapshot', originalTimestamp:100, source:{restricted:true}});
    expect(fixture.componentInstance.sourceChannel()).toBeUndefined();
    expect(fixture.componentInstance.canJumpToSource()).toBe(false);
    await fixture.componentInstance.jumpToSource(new MouseEvent('click'));
    expect(load).not.toHaveBeenCalled(); expect(navigate).not.toHaveBeenCalled();
  });

  it('resolves the source owner before navigating to the original message', async () => {
    const {fixture, load, navigate} = setup();
    expect(fixture.componentInstance.sourceChannel()?.name).toBe('Original chat');
    await fixture.componentInstance.jumpToSource(new MouseEvent('click'));
    expect(load).toHaveBeenCalledExactlyOnceWith({kind: 'profile_chat', profileUserID: owner});
    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/a/u', 'source-owner'], {queryParams: {tab: 'chat', selectedMessageID: source.messageID}});
  });

  it('does not navigate after an account switch and presents source lookup failures', async () => {
    const {fixture, load, navigate, session} = setup();
    let finish!: () => void;
    load.mockImplementationOnce(() => new Promise(resolve => {finish = () => resolve([]);}));
    const opening = fixture.componentInstance.jumpToSource(new MouseEvent('click'));
    session.set('bob'); finish(); await opening;
    expect(navigate).not.toHaveBeenCalled();
    load.mockRejectedValueOnce(new Error('Owner unavailable'));
    await fixture.componentInstance.jumpToSource(new MouseEvent('click'));
    expect(fixture.componentInstance.sourceError()).toBe('Could not open the original message.');
  });
});
