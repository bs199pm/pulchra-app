import {computed} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {ApiService} from './api.service';
import {ChannelNotificationPreferencesService} from './channel-notification-preferences.service';

const channelID = `scope_${'a'.repeat(52)}`;
const otherID = `scope_${'b'.repeat(51)}a`;
const communityID = `scope_${'c'.repeat(51)}a`;
describe('channel notification preferences', () => {
  function setup(mutes: Record<string, number> = {}) {
    let session = 'alice';
    const sessionChanged = new Subject<void>();
    const api = {sessionToken: () => session, sessionChanged,
      get: vi.fn().mockResolvedValue({mutes}), put: vi.fn().mockResolvedValue({})};
    TestBed.configureTestingModule({providers: [{provide: ApiService, useValue: api}]});
    return {service: TestBed.inject(ChannelNotificationPreferencesService), api,
      switchAccount: () => { session = 'bob'; sessionChanged.next(); }};
  }
  afterEach(() => { TestBed.resetTestingModule(); vi.useRealTimers(); });
  it('refreshes a desktop mute before the next in-app edit so it is not overwritten', async () => {
    const {service,api}=setup();await service.load();
    api.get.mockResolvedValue({mutes:{[communityID]:0}});
    await service.refresh();expect(service.isCommunityMuted(communityID)).toBe(true);
    await service.setMute(channelID,0);
    expect(api.put).toHaveBeenLastCalledWith('/users/me/preferences/channel-notifications',{mutes:{[channelID]:0,[communityID]:0}});
  });

  it('restores mutes once, expires timed mutes reactively, and retains indefinite mutes', async () => {
    vi.useFakeTimers(); vi.setSystemTime(100_000);
    const {service, api} = setup({[channelID]: 160_000, [otherID]: 0});
    await service.load(); await service.load();
    const muted = computed(() => service.isMuted(channelID));
    expect(muted()).toBe(true);
    expect(api.get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(muted()).toBe(false);
    expect(service.isMuted(otherID)).toBe(true);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('persists the deadline, enables notifications immediately, and rolls back failed saves', async () => {
    vi.useFakeTimers(); vi.setSystemTime(100_000);
    const {service, api} = setup(); await service.load();
    await service.setMute(channelID, 3600_000);
    expect(service.mutedUntil(channelID)).toBe(3700_000);
    expect(api.put).toHaveBeenLastCalledWith('/users/me/preferences/channel-notifications', {mutes: {[channelID]: 3700_000}});
    api.put.mockRejectedValueOnce(new Error('disk full'));
    expect(await service.setMute(channelID, null)).toBe(false);
    expect(service.isMuted(channelID)).toBe(true);
    expect(service.error()).toContain('Could not save');
    await service.setMute(channelID, null);
    expect(service.isMuted(channelID)).toBe(false);
    expect(api.put).toHaveBeenLastCalledWith('/users/me/preferences/channel-notifications', {mutes: {}});
  });

  it('rejects malformed persisted state and does not overwrite it', async () => {
    const {service, api} = setup({bad: -1});
    expect(await service.load()).toBe(false);
    expect(await service.setMute(channelID, 0)).toBe(false);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('saves community mutes alongside channel mutes, expires them, and restores independent channel settings', async () => {
    vi.useFakeTimers(); vi.setSystemTime(100_000);
    const {service, api, switchAccount} = setup({[channelID]: 0});
    await service.load();
    await service.setCommunityMute(communityID, 3600_000);
    const muted = computed(() => service.isCommunityMuted(communityID));
    expect(muted()).toBe(true);
    expect(api.put).toHaveBeenLastCalledWith('/users/me/preferences/channel-notifications', {
      mutes: {[channelID]: 0, [communityID]: 3700_000},
    });
    await vi.advanceTimersByTimeAsync(3600_000);
    expect(muted()).toBe(false);
    expect(service.isMuted(channelID)).toBe(true);
    await service.setCommunityMute(communityID, 0);
    api.put.mockRejectedValueOnce(new Error('disk full'));
    expect(await service.setCommunityMute(communityID, null)).toBe(false);
    expect(muted()).toBe(true);
    await service.setCommunityMute(communityID, null);
    expect(muted()).toBe(false);
    expect(service.isMuted(channelID)).toBe(true);
    await service.setCommunityMute(communityID, 0);
    switchAccount();
    expect(service.isCommunityMuted(communityID)).toBe(false);
  });

  it('restores community preferences and retains them when a channel mute changes', async () => {
    const {service, api} = setup();
    api.get.mockResolvedValueOnce({mutes: {[communityID]: 0}});
    await service.load();
    expect(service.isCommunityMuted(communityID)).toBe(true);
    await service.setMute(channelID, 0);
    expect(api.put).toHaveBeenLastCalledWith('/users/me/preferences/channel-notifications', {
      mutes: {[channelID]: 0, [communityID]: 0},
    });
    expect(await service.setCommunityMute(channelID, 0)).toBe(true);
  });

  it.each([null, [], {bad:0}, {[communityID]: -1}])('rejects invalid persisted scope mutes: %j', async mutes => {
    const {service, api} = setup();api.get.mockResolvedValueOnce({mutes});
    expect(await service.load()).toBe(false);expect(await service.setCommunityMute(communityID,0)).toBe(false);expect(api.put).not.toHaveBeenCalled();
  });

  it('isolates accounts and ignores a previous account read', async () => {
    const {service, api, switchAccount} = setup();
    let resolve!: (value: unknown) => void;
    api.get.mockReturnValueOnce(new Promise(done => {resolve = done;}));
    const loading = service.load();
    switchAccount(); resolve({mutes: {[channelID]: 0}});
    expect(await loading).toBe(false);
    expect(service.isMuted(channelID)).toBe(false);
    await service.load();
    expect(service.isMuted(channelID)).toBe(false);
  });
});
