import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {ApiService} from './api.service';
import {NsfwWarningPreferencesService} from './nsfw-warning-preferences.service';

const first = `scope_${'a'.repeat(52)}`;
const second = `scope_${'b'.repeat(51)}a`;
describe('NSFW warning preferences', () => {
  function setup(value: unknown = {disableAll: false, channelIDs: []}) {
    const session = signal('alice');
    const api = {sessionToken: session, sessionChanged: new Subject<void>(),
      get: vi.fn().mockResolvedValue(value), put: vi.fn().mockResolvedValue({})};
    TestBed.configureTestingModule({providers: [{provide: ApiService, useValue: api}]});
    return {service: TestBed.inject(NsfwWarningPreferencesService), api, switchAccount: () => {
      session.set('bob'); api.sessionChanged.next();
    }};
  }

  it('restores channel exemptions and keeps them across global enable/disable', async () => {
    const {service, api} = setup({disableAll: false, channelIDs: [first]});
    expect(service.skipsWarning(first)).toBe(false);
    await service.load(); await service.load();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(service.skipsWarning(first)).toBe(true);
    expect(service.skipsWarning(second)).toBe(false);
    await service.update({disableAll: true});
    expect(service.skipsWarning(second)).toBe(true);
    await service.update({disableAll: false});
    expect(service.skipsWarning(second)).toBe(false);
    expect(service.skipsWarning(first)).toBe(true);
    await service.update({channelID: first, disableChannel: false});
    expect(service.skipsWarning(first)).toBe(false);
    expect(api.put).toHaveBeenLastCalledWith('/users/me/preferences/nsfw-warnings', {disableAll: false, channelIDs: []});
  });

  it('never suppresses a warning for a failed save and can retry', async () => {
    const {service, api} = setup(); await service.load();
    api.put.mockRejectedValueOnce(new Error('disk full'));
    expect(await service.update({channelID: first, disableChannel: true})).toBe(false);
    expect(service.skipsWarning(first)).toBe(false);
    expect(service.error()).toContain('Could not save');
    expect(await service.update({channelID: first, disableChannel: true})).toBe(true);
    expect(service.skipsWarning(first)).toBe(true);
  });

  it('rejects malformed stored preferences without overwriting them', async () => {
    const {service, api} = setup({disableAll: true, channelIDs: ['bad']});
    expect(await service.load()).toBe(false);
    expect(service.skipsWarning(first)).toBe(false);
    expect(await service.update({disableAll: true})).toBe(false);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('ignores a read from a previous account', async () => {
    const {service, api, switchAccount} = setup();
    let finish!: (value: unknown) => void;
    api.get.mockReturnValueOnce(new Promise(resolve => finish = resolve));
    const read = service.load(); switchAccount();
    finish({disableAll: true, channelIDs: [first]});
    expect(await read).toBe(false);
    expect(service.skipsWarning(first)).toBe(false);
    await service.load();
    expect(service.preferences()).toEqual({disableAll: false, channelIDs: []});
  });

  it('ignores a pending read after its injector is destroyed', async () => {
    const {service, api} = setup();
    let finish!: (value: unknown) => void;
    api.get.mockReturnValueOnce(new Promise(resolve => finish = resolve));
    const read = service.load();
    TestBed.resetTestingModule();
    finish({disableAll: true, channelIDs: [first]});
    expect(await read).toBe(false);
    expect(service.ready()).toBe(false);
    expect(await service.load()).toBe(false);
    expect(await service.update({disableAll: true})).toBe(false);
  });

  it('serializes writes and ignores completion after an account switch', async () => {
    const {service, api, switchAccount} = setup(); await service.load();
    let finish!: () => void;
    api.put.mockReturnValueOnce(new Promise<void>(resolve => finish = resolve));
    const save = service.update({disableAll: true});
    expect(await service.update({channelID: first, disableChannel: true})).toBe(false);
    expect(service.skipsWarning(first)).toBe(false);
    switchAccount(); finish();
    expect(await save).toBe(false);
    expect(service.skipsWarning(first)).toBe(false);
    expect(service.saving()).toBe(false);
  });
});
