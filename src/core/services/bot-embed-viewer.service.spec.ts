import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {Subject} from 'rxjs';
import {BotEmbedViewerService} from './bot-embed-viewer.service';
import {BotCommandsService} from './bot-commands.service';
import {CommunityAccessEvents} from './community-access-events';
import {CommunityRoleCatalogService} from './community-role-catalog.service';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {MessageBoardService} from './message-board.service';
import type {EmbedViewer} from '../interfaces/bot-embed-visibility';

describe('Trusted embed viewer snapshots', () => {
  it('shares channel reads and fails closed across invalidation, stale responses, lock and community changes', async () => {
    const changes = new Subject<unknown>(), community = signal({community_id: 'first'}), unlocked = signal(true);
    const pending: ((value: EmbedViewer | null) => void)[] = [], release = vi.fn();
    const viewer = vi.fn((_channel:string,_community:string, _signal:AbortSignal) => new Promise<EmbedViewer | null>(done => pending.push(done)));
    const initial: EmbedViewer = {member_id: 'ab'.repeat(32), role_ids: ['cd'.repeat(32)], permissions: '129'};
    const refreshEpoch = signal(0);
    TestBed.configureTestingModule({providers: [
      {provide: BotCommandsService, useValue: {viewer}}, {provide: CommunityAccessEvents, useValue: {changes}},
      {provide: CommunityRoleCatalogService, useValue: {refreshEpoch}},
      {provide: PrototypeCoordinator, useValue: {activeCommunity: community, profile: () => ({state: 'ready', identity_id: 'me', device_id: 'device', network_id: 'network'})}},
      {provide: UiCoordinator, useValue: {unlocked, unlockReceipt: () => 'session'}},
      {provide: MessageBoardService, useValue: {watchManagementAccess: () => release}},
    ]});
    const service = TestBed.inject(BotEmbedViewerService), first = service.watch('channel'), second = service.watch('channel');
    TestBed.tick(); expect(viewer).toHaveBeenCalledTimes(1);
    pending.shift()!(initial); await Promise.resolve(); expect(service.forChannel('channel')).toEqual(initial);
    changes.next({reason: 'resync'}); expect(service.forChannel('channel')).toBeNull(); TestBed.tick();
    changes.next({reason: 'resync'});
    pending.shift()!(initial); await Promise.resolve(); expect(service.forChannel('channel')).toBeNull();
    TestBed.tick(); pending.shift()!({...initial, role_ids: [], permissions: '1'}); await Promise.resolve();
    expect(service.forChannel('channel')?.role_ids).toEqual([]);
    refreshEpoch.set(1); TestBed.tick();
    const superseded=viewer.mock.lastCall![2];
    expect(superseded.aborted).toBe(false);
    refreshEpoch.set(2);
    pending.shift()!(initial); await Promise.resolve();
    expect(service.forChannel('channel')).toBeNull();
    TestBed.tick();
    expect(superseded.aborted).toBe(true);
    expect(viewer.mock.lastCall![2].aborted).toBe(false);
    pending.shift()!(initial); await Promise.resolve();
    expect(service.forChannel('channel')?.role_ids).toEqual(initial.role_ids);
    unlocked.set(false); expect(service.forChannel('channel')).toBeNull(); TestBed.tick(); expect(release).toHaveBeenCalled();
    unlocked.set(true); TestBed.tick(); community.set({community_id: 'second'});
    pending.shift()!(initial); await Promise.resolve(); expect(service.forChannel('channel')).toBeNull();
    TestBed.tick(); pending.shift()!(null); await Promise.resolve(); expect(service.forChannel('channel')).toBeNull();
    first(); TestBed.tick(); const count = viewer.mock.calls.length; second(); TestBed.tick();
    expect(viewer).toHaveBeenCalledTimes(count);
  });
});
