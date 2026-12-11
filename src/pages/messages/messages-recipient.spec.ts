import {TestBed} from '@angular/core/testing';
import {Component, input} from '@angular/core';
import {provideRouter} from '@angular/router';
import {RouterTestingHarness} from '@angular/router/testing';
import {UserService} from '@core/services/user.service';
import {ApiService} from '@core/services/api.service';
import {LoginService} from '@core/services/login.service';
import {BlockService} from '@core/services/block.service';
import {ChannelService} from '@core/services/channel.service';
import {PresenceService} from '@core/services/presence.service';
import {AccountPresenceService} from '@core/services/account-presence.service';
import {ChannelListComponent} from '@shared/components/channel-list/channel-list';
import {MessagesComponent} from './messages';

@Component({selector: 'channel-list', template: ''})
class EmptyChannelList { readonly kind = input<string>(); }

it('opens the DM starter with the mini profile recipient selected', async () => {
  const recipient = 'pid_' + 'b'.repeat(51) + 'a';
  const getUserProfile = vi.fn().mockResolvedValue({userID: recipient, displayName: 'Alice', username: 'alice'});
  TestBed.configureTestingModule({providers: [
    provideRouter([{path: 'a/dm', component: MessagesComponent}]),
    {provide: ApiService, useValue: {sessionToken: () => undefined}},
    {provide: LoginService, useValue: {authenticated: () => false}},
    {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
    {provide: AccountPresenceService, useValue: {}},
    {provide: ChannelService, useValue: {dmChannels: () => [], hasUnreadChannels: () => false, selectedChannel: () => undefined, clearSelectedChannel: vi.fn()}},
    {provide: UserService, useValue: {myUser: () => undefined, getUserByID: () => undefined, getUserProfile}},
  ]});
  TestBed.overrideComponent(MessagesComponent, {remove: {imports: [ChannelListComponent]}, add: {imports: [EmptyChannelList]}});
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/a/dm?recipient=' + recipient, MessagesComponent);
  await harness.fixture.whenStable();
  expect(getUserProfile).toHaveBeenCalledWith(recipient);
  expect(harness.routeNativeElement?.querySelector('button[aria-label="Remove Alice"]')).toBeTruthy();
  expect(harness.routeNativeElement?.querySelector('.messages-new-dm-selection-row')?.textContent).toContain('Alice');
});
