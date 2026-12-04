import {Component, OnDestroy, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter, RouteReuseStrategy} from '@angular/router';
import {RouterTestingHarness} from '@angular/router/testing';
import {BoardManagementReuseStrategy} from './board-management-reuse-strategy';
import {MessageBoardService} from './message-board.service';
import {CommunityAccessEvents} from './community-access-events';
import type {PrototypeProfileState} from '@core/interfaces/prototype-api';

@Component({template: '<div>Loaded boards</div>'})
class BoardsPage implements OnDestroy {
  destroyed = false;
  ngOnDestroy(): void { this.destroyed = true; }
}
@Component({template: 'Management'})
class OtherPage {}

describe('boards retained during community management', () => {
  const lock = signal({phase: 'unlocked'});
  const community = signal({community_id: 'one'});
  const profile = signal({identity_id: 'identity', device_id: 'device', network_id: 'network'});
  const channel = signal({channelID: 'general', internal: false});
  beforeEach(() => {
    lock.set({phase: 'unlocked'}); community.set({community_id: 'one'});
    profile.set({identity_id: 'identity', device_id: 'device', network_id: 'network'});
    channel.set({channelID: 'general', internal: false});
    TestBed.configureTestingModule({providers: [
      provideRouter([{path: 'a/c/:communityId', component: BoardsPage},
        {path: 'profile', component: OtherPage},
        {path: 'a/u/:userID', component: OtherPage},
        {path: 'a/c/:communityId/community-management', component: OtherPage},
        {path: 'elsewhere', component: OtherPage}]),
      {provide: RouteReuseStrategy, useClass: BoardManagementReuseStrategy},
      {provide: MessageBoardService, useValue: {prototype: {profile, activeCommunity: community},
        ui: {view: {lock}}, selectedChannel: channel}},
    ]});
  });

  it('reattaches the same view repeatedly, then destroys it on leaving the flow', async () => {
    const harness = await RouterTestingHarness.create();
    const original = await harness.navigateByUrl('/a/c/one', BoardsPage);
    const element = harness.routeNativeElement;
    for (let n = 0; n < 2; n++) {
      await harness.navigateByUrl('/a/c/one/community-management');
      expect(original.destroyed).toBe(false);
      expect(await harness.navigateByUrl('/a/c/one', BoardsPage)).toBe(original);
      expect(harness.routeNativeElement).toBe(element);
    }
    await harness.navigateByUrl('/elsewhere');
    expect(original.destroyed).toBe(true);
  });

  it.each(['lock', 'community', 'account', 'channel', 'access', 'elsewhere'] as const)(
    'discards the detached view after %s changes', async reason => {
      const harness = await RouterTestingHarness.create();
      const original = await harness.navigateByUrl('/a/c/one', BoardsPage);
      await harness.navigateByUrl('/a/c/one/community-management');
      if (reason === 'lock') lock.set({phase: 'locked'});
      if (reason === 'community') community.set({community_id: 'two'});
      if (reason === 'account') profile.set({...profile(), identity_id: 'another'});
      if (reason === 'channel') channel.set({channelID: 'report', internal: true});
      if (reason === 'access') TestBed.inject(CommunityAccessEvents).publish(profile() as PrototypeProfileState, 'unauthorized');
      if (reason === 'elsewhere') await harness.navigateByUrl('/elsewhere');
      await harness.fixture.whenStable();
      expect(original.destroyed).toBe(true);
      lock.set({phase: 'unlocked'});
      expect(await harness.navigateByUrl('/a/c/one', BoardsPage)).not.toBe(original);
    });

  it('does not retain boards when opening another community management', async () => {
    const harness = await RouterTestingHarness.create();
    const original = await harness.navigateByUrl('/a/c/one', BoardsPage);
    await harness.navigateByUrl('/a/c/two/community-management');
    expect(original.destroyed).toBe(true);
  });

  it('retains the decoded board through own and other profile routes', async () => {
    const harness = await RouterTestingHarness.create();
    const original = await harness.navigateByUrl('/a/c/one', BoardsPage);
    for (const destination of ['/profile', '/a/u/someone']) {
      await harness.navigateByUrl(destination);
      expect(original.destroyed).toBe(false);
      expect(await harness.navigateByUrl('/a/c/one', BoardsPage)).toBe(original);
    }
  });
});
