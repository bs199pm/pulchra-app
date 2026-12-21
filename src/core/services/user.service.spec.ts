import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {filter, Subject} from 'rxjs';
import {describe, expect, it, vi} from 'vitest';
import {ApiService} from './api.service';
import {LoginService} from './login.service';
import {UserService} from './user.service';
import {RealtimeService, type RealtimeEvent} from './realtime.service';
import {toUUID} from '../utils/uuid.utils';
import {centralHost} from '@core/runtime/central-host.mjs';

describe('Profile refresh ordering', () => {
  const id = 'b'.repeat(64);
  const profile = (displayName: string) => ({profile: {userID: id, username: 'person', displayName,
    creationTimestamp: 1700000000, profilePicture: {backgroundColor: '#64748b'}}});

  function setup(authenticated = false) {
    const events = new Subject<RealtimeEvent>();
    const authStateChanges = new Subject<boolean>();
    const sessionActive = signal(true);
    const requests: ((value: ReturnType<typeof profile>) => void)[] = [];
    const batches: ((value: {items: ReturnType<typeof profile>['profile'][]}) => void)[] = [];
    const get = vi.fn((path: string) => path === '/users/me'
      ? Promise.resolve({profile: {...profile('Owner').profile, userID: 'a'.repeat(64)}})
      : new Promise<ReturnType<typeof profile>>(resolve => requests.push(resolve)));
    TestBed.configureTestingModule({providers: [
      {provide: ApiService, useValue: {get, post: vi.fn(() => new Promise(resolve => batches.push(resolve))), sessionChanged: new Subject<void>()}},
      {provide: LoginService, useValue: {authenticated: signal(authenticated), authStateChanges, sessionActive}},
      {provide: RealtimeService, useValue: {onEvent: (type: string) => events.pipe(filter(event => event.type === type))}},
    ]});
    const service = TestBed.inject(UserService);
    get.mockClear();
    return {service, get, requests, batches, events, authStateChanges, sessionActive};
  }

  it('opens a selected search result without another directory or public profile request', async () => {
    const {service, get} = setup();
    const person = profile('Available person').profile;
    vi.mocked(TestBed.inject(ApiService).get)
      .mockResolvedValueOnce({items: [person], cursor: null})
      .mockRejectedValueOnce(new Error('Unexpected second directory request'));
    const {items} = await service.searchUserProfiles('available', {limit: 2});
    const selected = await service.resolveProfileUsername(items[0].username!);
    expect(selected).toBe(id);
    expect((await service.getUserProfile(selected!)).displayName).toBe(person.displayName);
    expect(get).toHaveBeenCalledTimes(1);
    service.removeUser(toUUID(id));
    await expect(service.resolveProfileUsername('person')).rejects.toThrow('Unexpected second directory request');
  });

  it('recovers the profile used for presence after the host is busy at unlock', async () => {
    vi.stubGlobal('pulchraDesktop', {hostOrigin: 'http://127.0.0.1:43210', hostToken: 'a'.repeat(64)});
    const read = vi.spyOn(centralHost().account, 'profile')
      .mockRejectedValueOnce({status: 503})
      .mockResolvedValue({phase: 'published', identityId: 'pid_' + 'a'.repeat(52),
        registeredAtUnixMs: 1700000000000, username: 'owner', avatarState: 'absent',
        profile: {identityId: 'pid_' + 'a'.repeat(52), keyBindingVerified: true, username: 'owner', displayName: 'Owner'}
      } as Awaited<ReturnType<ReturnType<typeof centralHost>['account']['profile']>>);
    try {
      const {service} = setup(true);
      expect((await service.loadMyUser())?.username).toBe('owner');
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      read.mockRestore();
      centralHost().disconnect();
      vi.unstubAllGlobals();
    }
  });

  it('retains cached identities behind the focus shield and clears them on session loss', async () => {
    const {service, get, requests, authStateChanges, sessionActive} = setup();
    const pending = service.getUserProfile(id);
    const loaded = {profile:{...profile('Retained name').profile,
      profilePicture:{backgroundColor:'#64748b',imageMediaID:'cccccccc-cccc-4ccc-8ccc-cccccccccccc'}}};
    requests[0](loaded);
    await pending;
    await service.loadMyUser();
    const user = service.getUserByID(toUUID(id));
    const owner = service.myUser();
    get.mockClear();
    authStateChanges.next(false);
    expect(service.getUserByID(toUUID(id))).toBe(user);
    expect(service.myUser()).toBe(owner);
    authStateChanges.next(true);
    expect(get).not.toHaveBeenCalled();
    expect(service.getUserByID(toUUID(id))).toBe(user);
    sessionActive.set(false);
    authStateChanges.next(false);
    expect(service.getUserByID(toUUID(id))).toBeUndefined();
    expect(service.myUser()).toBeNull();
  });

  it('renders an authenticated discovery before the batch finishes and retains it over an older batch row', async () => {
    const {service, batches, events} = setup();
    let completed = false;
    const pending = service.loadUserSummaries([id]).then(() => {completed = true;});
    events.next({type: 'user.updated', occurredAt: 1, payload: profile('Available person')});
    expect(completed).toBe(false);
    expect(service.getUserByID(toUUID(id))?.displayName).toBe('Available person');
    batches[0]({items: [profile('Older batch row').profile]});
    await pending;
    expect(service.getUserByID(toUUID(id))?.displayName).toBe('Available person');
  });

  it('retains presence visibility through remote profile reads and later realtime updates', async () => {
    const {service, requests, events} = setup();
    const pending = service.getUserProfile(id);
    requests[0]({profile: {...profile('Private person').profile, ...{presenceVisible: false}}});
    await pending;
    expect(service.getUserByID(toUUID(id))?.presenceVisible).toBe(false);
    events.next({type:'user.updated', occurredAt:1,
      payload:{profile:{...profile('Visible person').profile, presenceVisible:true}}});
    expect(service.getUserByID(toUUID(id))?.presenceVisible).toBe(true);
  });

  it('forces a new read and ignores an older response that arrives after the update', async () => {
    const {service, get, requests} = setup();
    const old = service.getUserProfile(id);
    const fresh = service.getUserProfile(id, undefined, {force: true});
    expect(get).toHaveBeenCalledTimes(2);
    requests[1](profile('New name'));
    await fresh;
    requests[0](profile('Old name'));
    await old;
    expect(service.getUserByID(toUUID(id))?.displayName).toBe('New name');
  });

  it('does not restore a removed profile from an earlier in-flight read', async () => {
    const {service, requests} = setup();
    const pending = service.getUserProfile(id);
    service.removeUser(toUUID(id));
    requests[0](profile('Removed person'));
    await pending;
    expect(service.getUserByID(toUUID(id))).toBeUndefined();
  });

  it('does not restore a removed person from an earlier follower-summary batch', async () => {
    const {service, batches} = setup();
    const pending = service.loadUserSummaries([id]);
    service.removeUser(toUUID(id));
    batches[0]({items: [profile('Removed person').profile]});
    await pending;
    expect(service.getUserByID(toUUID(id))).toBeUndefined();
  });
});
