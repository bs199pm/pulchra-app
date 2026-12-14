import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {AccountPresenceService} from '@core/services/account-presence.service';
import {BlockService} from '@core/services/block.service';
import {PresenceService} from '@core/services/presence.service';
import {UserService} from '@core/services/user.service';
import {ChannelSettingsTabComponent} from './channel-settings-tab';

it('shows the peer avatar without a presence badge or cutout in Channel display', async () => {
  const peer = {userID: 'profile05_' + 'a'.repeat(64), displayName: 'River', username: 'river'};
  TestBed.configureTestingModule({providers: [
    provideRouter([]),
    {provide: UserService, useValue: {myUser: () => null, getUserByID: () => peer}},
    {provide: BlockService, useValue: {isInteractionBlocked: () => false}},
    {provide: PresenceService, useValue: {statusForUser: () => 'offline'}},
    {provide: AccountPresenceService, useValue: {retain: () => () => {}}},
  ]});
  const fixture = TestBed.createComponent(ChannelSettingsTabComponent);
  fixture.componentRef.setInput('channelSelected', true);
  fixture.componentRef.setInput('editable', true);
  fixture.componentRef.setInput('directMessageType', 'direct');
  fixture.componentRef.setInput('peerUserID', peer.userID);
  await fixture.whenStable();

  const preview = fixture.nativeElement.querySelector('.channel-icon-preview') as HTMLElement;
  const avatar = preview.querySelector<HTMLElement>('.pfp');
  expect(avatar).toBeTruthy();
  expect(preview.querySelector('.status-indicator')).toBeNull();
  expect(avatar!.style.clipPath).toBe('');
});
