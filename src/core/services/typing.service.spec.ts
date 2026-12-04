import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {TypingService} from './typing.service';
import {ChannelService} from './channel.service';
import {RealtimeService, type RealtimeEvent} from './realtime.service';
import {UserService} from './user.service';

const channelID = '00000000-0000-4000-8000-000000000001';
function setup() {
  const events = new Subject<RealtimeEvent>();
  const closed = new Subject<void>();
  const send = vi.fn(() => true);
  const named = vi.fn();
  const channel = {anonymousMode: true};
  TestBed.configureTestingModule({providers: [
    {provide: RealtimeService, useValue: {isConnected: () => true, connectionOpened: new Subject<void>(),
      connectionClosed: closed, send, onEvent: () => events}},
    {provide: ChannelService, useValue: {getChannelByID: () => channel, clearAllTypingUsers: vi.fn(),
      clearChannelTypingUsers: vi.fn(), setUserTyping: named}},
    {provide: UserService, useValue: {myUser: () => ({userID: 'a'.repeat(64)})}},
  ]});
  const service = TestBed.inject(TypingService);
  service.setViewedChannel(channelID);
  return {service, events, closed, send, named, channel};
}

describe('anonymous typing presentation', () => {
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); });

  it('sends copied composer activity and renders expiring counts without named users', () => {
    vi.useFakeTimers();
    const {service, events, send, named} = setup();
    service.recordActivity(channelID);
    expect(send).toHaveBeenLastCalledWith({action: 'typing.update', channelID, active: true, revision: 1});
    events.next({type: 'typing.changed', channelID, occurredAt: 100, payload: {anonymous: true, count: 2}});
    expect(service.getAnonymousTypingCount(channelID)).toBe(2);
    events.next({type: 'typing.changed', channelID, occurredAt: 100,
      payload: {userID: 'b'.repeat(64), sourceID: channelID, active: true, revision: 1}});
    expect(named).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    expect(send).toHaveBeenLastCalledWith({action: 'typing.update', channelID, active: false, revision: 2});
    vi.advanceTimersByTime(5000);
    expect(service.getAnonymousTypingCount(channelID)).toBe(0);
  });

  it('ignores unrelated or non-anonymous channel counts and clears presentation on disconnect', () => {
    const {service, events, closed, channel} = setup();
    const event = {type: 'typing.changed', channelID, occurredAt: 100, payload: {anonymous: true, count: 1}};
    events.next({...event, channelID: '00000000-0000-4000-8000-000000000002'});
    expect(service.getAnonymousTypingCount(channelID)).toBe(0);
    channel.anonymousMode = false; events.next(event);
    expect(service.getAnonymousTypingCount(channelID)).toBe(0);
    channel.anonymousMode = true; events.next(event);
    expect(service.getAnonymousTypingCount(channelID)).toBe(1);
    closed.next();
    expect(service.getAnonymousTypingCount(channelID)).toBe(0);
  });
});
