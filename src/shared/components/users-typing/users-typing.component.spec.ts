import {MediaService} from '@core/services/media.service';
﻿import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {describe, expect, it, vi} from 'vitest';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {UserService} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
import {UsersTyping} from './users-typing.component';
import {NO_ERRORS_SCHEMA} from '@angular/core';
import {NotificationSeenDirective} from '@core/directives/notification-seen.directive';
import {ChannelMessagesTabComponent} from '../channel-display/channel-messages-tab/channel-messages-tab';
import {SendMessageComponent} from '../send-message/send-message';
import {UserDisplayComponent} from '../user-display/user-display';
import {MediaDisplayComponent} from '../media-display/media-display';

describe('typing indicator presentation', () => {
  it('shows the DM peer above the composer and hides their avatar when typing stops', async () => {
    const peer = {userID: 'a'.repeat(64), username: 'alice', displayName: 'Alice', displayNameStyle: {font:'unifrakturcook'}, typingIndicator: 'venting',
      profilePicture: {imageMediaID: 'alice-avatar'}};
    const retain = vi.fn();
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide:MediaService,useValue:{getMediaAssetByID:()=>undefined}},
      {provide: CommunityProfileService, useValue: {retain}},
      {provide: UserService, useValue: {getUserByID: () => peer, myUser: () => undefined}},
      {provide: PresenceService, useValue: {}},
      {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    ]});
    TestBed.overrideComponent(ChannelMessagesTabComponent, {
      remove: {imports: [SendMessageComponent, NotificationSeenDirective]},
      add: {schemas: [NO_ERRORS_SCHEMA]},
    });
    TestBed.overrideComponent(UserDisplayComponent, {
      remove: {imports: [MediaDisplayComponent]},
      add: {schemas: [NO_ERRORS_SCHEMA]},
    });
    const fixture = TestBed.createComponent(ChannelMessagesTabComponent);
    fixture.componentRef.setInput('channel', {kind: 'dm'});
    fixture.componentRef.setInput('typingUserIDs', [peer.userID]);
    await fixture.whenStable();
    const area = (fixture.nativeElement as HTMLElement).querySelector('.send-message-area')!;
    const picture = area.querySelector('.typing-avatar pm-user-display media-display');
    expect(picture).toHaveProperty('mediaID', peer.profilePicture.imageMediaID);
    expect(picture).toHaveProperty('avatarOwner', peer.userID);
    expect(picture).toHaveProperty('loadImmediately', true);
    expect(area.querySelector('[role="status"]')?.textContent).toContain('Alice is venting…');
    expect(area.querySelector('p span')?.getAttribute('style')).toContain('Pulchra UnifrakturCook');
    expect(retain).not.toHaveBeenCalled();
    fixture.componentRef.setInput('typingUserIDs', []);
    await fixture.whenStable();
    expect(area.querySelector('.typing-avatar')).toBeNull();
    expect(area.querySelector('.channel-typing-row + send-message')).not.toBeNull();
    fixture.componentRef.setInput('anonymousTypingCount', 2);
    await fixture.whenStable();
    expect(area.textContent).toContain('2 anonymous users are typing');
    expect(area.querySelector('.typing-avatar')).toBeNull();
  });
  it('shows up to three overlapping avatars and names, then the several-people label', async () => {
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide: CommunityProfileService, useValue: {retain: () => vi.fn(), accountID: () => undefined}},
      {provide: UserService, useValue: {myUser: () => undefined}},
      {provide: PresenceService, useValue: {}},
      {provide: BlockService, useValue: {}},
    ]});
    const fixture = TestBed.createComponent(UsersTyping);
    const users = ['Alice', 'Bob', 'Carol', 'Dan'].map((username, index) => ({
      identity_id: String(index).repeat(64), username, presence: 'online' as const,
      typing_channel_ids: [], departed: false,
    }));
    const labels = ['', 'Alice is typing…', '2 people are typing…',
      '3 people are typing…', 'Several people are typing…'];
    for (let count = 0; count <= 4; count++) {
      fixture.componentRef.setInput('users', users.slice(0, count));
      await fixture.whenStable();
      const root: HTMLElement = fixture.nativeElement;
      expect(root.querySelector('p')?.textContent ?? '').toBe(labels[count]);
      expect(root.querySelectorAll('.typing-avatar')).toHaveLength(Math.min(count, 3));
      expect(root.querySelectorAll('typing-indicator, .typing-indicator')).toHaveLength(0);
    }
  });
  it('uses the profile word only when one person is typing', () => {
    TestBed.configureTestingModule({providers: [
      {provide: CommunityProfileService, useValue: {retain: () => vi.fn(), accountID: () => 'alice'}},
      {provide: UserService, useValue: {getUserByID: () => ({displayName:'Alice', typingIndicator:'venting'})}},
    ]});
    const fixture = TestBed.createComponent(UsersTyping);
    const user = {identity_id:'a'.repeat(64), username:'Alice', presence:'online', typing_channel_ids:[], departed:false};
    fixture.componentRef.setInput('users', [user]);
    expect(fixture.componentInstance.label()).toBe('Alice is venting\u2026');
    fixture.componentRef.setInput('users', [user, {...user, identity_id:'b'.repeat(64)}]);
    expect(fixture.componentInstance.label()).toBe('2 people are typing\u2026');
  });

});
