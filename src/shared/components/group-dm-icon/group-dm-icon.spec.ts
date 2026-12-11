import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {ApiService} from '@core/services/api.service';
import {ChannelService} from '@core/services/channel.service';
import {UserService} from '@core/services/user.service';
import {toUUID} from '@core/utils/uuid.utils';
import {GroupDMIconComponent} from './group-dm-icon';

it('shows the invited peer, the opposite avatar for each viewer, and a grid for three participants', async () => {
  const alice = toUUID('pid_' + 'a'.repeat(52));
  const bob = toUUID('pid_' + 'b'.repeat(51) + 'a');
  const cara = toUUID('pid_' + 'c'.repeat(51) + 'a');
  const viewer = signal(alice);
  const colors = new Map([[alice, 'red'], [bob, 'blue'], [cara, 'green']]);
  TestBed.configureTestingModule({providers: [
    {provide: ApiService, useValue: {sessionChanged: new Subject(), post: async () => ({invitation: {pending: true, userID: bob}})}},
    {provide: ChannelService, useFactory: () => new ChannelService(TestBed.inject(ApiService))},
    {provide: UserService, useValue: {myUser: () => ({userID: viewer()}),
      getUserByID: (id: typeof alice) => ({profilePicture: {backgroundColor: colors.get(id)}})}},
  ]});
  const channels = TestBed.inject(ChannelService);
  const channel = channels.createChannel({channelID: 'scope_' + 'a'.repeat(52), kind: 'dm', dmType: 'direct',
    restricted: true, name: 'Conversation', ownerUserID: alice});
  channels.upsertChannel(channel);
  const fixture = TestBed.createComponent(GroupDMIconComponent);
  fixture.componentRef.setInput('channelID', channel.channelID);
  const pictures = async () => {
    await fixture.whenStable();
    return Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.participant-picture')).map(p => p.style.backgroundColor);
  };
  await channels.addChannelMemberInApi(channel.channelID, {userID: bob});
  expect(await pictures()).toEqual(['blue']);
  channels.upsertChannel({...channel, directPeerUserID: bob});
  expect(await pictures()).toEqual(['blue']);
  viewer.set(bob);
  channels.upsertChannel({...channel, directPeerUserID: alice});
  expect(await pictures()).toEqual(['red']);
  channels.upsertChannel({...channel, dmType: 'group', groupPictureUserIDs: [alice, bob, cara]});
  expect(await pictures()).toEqual(['red', 'blue', 'green']);
});
