import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {ApiService} from './api.service';
import {PinnedChannelsService} from './pinned-channels.service';
const first = `scope_${'a'.repeat(52)}`;
const second = `scope_${'b'.repeat(51)}a`;
const other = `scope_${'c'.repeat(51)}a`;
describe('personal pinned channels', () => {
  function setup(channelIDs: string[] = []) {
    const session = signal('alice');
    const api = {sessionToken: session, sessionChanged: new Subject<void>(),
      get: vi.fn().mockResolvedValue({channelIDs}), put: vi.fn().mockResolvedValue({})};
    TestBed.configureTestingModule({providers: [{provide: ApiService, useValue: api}]});
    return {service: TestBed.inject(PinnedChannelsService), api, switchAccount: () => {
      session.set('bob'); api.sessionChanged.next();
    }};
  }
  it('pins, reorders within a community without losing other pins, and unpins', async () => {
    const {service,api} = setup([first,other]); await service.load();
    await service.toggle(second); await service.reorder([second,first]);
    expect(service.preferences().channelIDs).toEqual([second,other,first]);
    await service.toggle(first);
    expect(api.put).toHaveBeenLastCalledWith('/users/me/preferences/pinned-channels', {channelIDs:[second,other]});
  });
  it('preserves saved pins on failure and ignores writes from a previous account', async () => {
    const {service,api,switchAccount} = setup([first]); await service.load();
    api.put.mockRejectedValueOnce(new Error('disk full'));
    expect(await service.toggle(first)).toBe(false);
    expect(service.isPinned(first)).toBe(true);
    let finish!: () => void;
    api.put.mockReturnValueOnce(new Promise<void>(resolve => finish = resolve));
    const pending = service.toggle(second);
    switchAccount(); finish();
    expect(await pending).toBe(false);
    expect(service.preferences().channelIDs).toEqual([]);
    expect(service.ready()).toBe(false);
  });
  it('ignores a stale account read', async () => {
    const {service,api,switchAccount} = setup();
    let finish!: (value: unknown) => void;
    api.get.mockReturnValueOnce(new Promise(resolve => finish = resolve));
    const pending = service.load(); switchAccount(); finish({channelIDs:[first]});
    expect(await pending).toBe(false);
    expect(service.isPinned(first)).toBe(false);
  });
});
