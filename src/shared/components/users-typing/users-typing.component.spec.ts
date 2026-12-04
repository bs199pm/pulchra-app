import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {describe, expect, it, vi} from 'vitest';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {UserService} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
import {UsersTyping} from './users-typing.component';

describe('typing indicator presentation', () => {
  it('shows up to three overlapping avatars and names, then the several-people label', async () => {
    TestBed.configureTestingModule({providers: [
      provideRouter([]),
      {provide: CommunityProfileService, useValue: {retain: () => vi.fn(), accountID: () => undefined}},
      {provide: UserService, useValue: {}},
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
