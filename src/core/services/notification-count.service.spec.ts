import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {filter, Subject} from 'rxjs';
import {ApiService} from './api.service';
import {LoginService} from './login.service';
import {RealtimeService} from './realtime.service';
import {centralConnectionRevision} from './standard-library-bridge';
import {NotificationCountService} from './notification-count.service';

describe('viewed notification acknowledgements', () => {
  beforeEach(()=>centralConnectionRevision.set(1));
  afterEach(()=>centralConnectionRevision.set(0));
  const settle = async () => {for (let n = 0; n < 5; n++) await Promise.resolve();};
  const item = (id: string, community = 'one') => ({id, kind: 'community_mention', resourceId: 'message', community: {id: community}, read: false});
  const setup = (items = [item('seen'), item('other-community', 'two')]) => {
    const authenticated = signal(true), session = signal('one');
    const events=new Subject<{type:string}>();
    const get = vi.fn(async () => ({items, cursor: null}));
    const patch = vi.fn(async (_path: string, _body: unknown) => ({}));
    TestBed.configureTestingModule({providers: [
      {provide: ApiService, useValue: {get, patch, sessionToken: session}},
      {provide: LoginService, useValue: {authenticated}},
      {provide: RealtimeService, useValue: {onEvent: (type:string) => events.pipe(filter(event=>event.type===type))}},
    ]});
    const service = TestBed.inject(NotificationCountService);TestBed.tick();
    return {service, authenticated, session, get, patch, events};
  };

  it('shows the direct-message indicator only for unread DM requests', async () => {
    const request = {...item('request'), kind:'dm_request'};
    const {service, get} = setup([item('mention'), request, {...request, id:'second'}]);
    await settle();
    expect(service.unreadDirectRequests()).toBe(2);
    get.mockResolvedValue({items:[item('mention'), {...request, read:true}], cursor:null});
    await service.refresh();
    expect(service.unreadDirectRequests()).toBe(0);
    expect(service.unread()).toBe(1);
  });

  it('stays idle between changes and reloads on notification events and resync', async()=>{
    vi.useFakeTimers();
    try {
      const {service,get,events}=setup([]);await settle();
      await vi.advanceTimersByTimeAsync(61000);
      expect(get).toHaveBeenCalledTimes(1);
      get.mockResolvedValue({items:[item('new')],cursor:null});
      events.next({type:'profile.notifications.changed'});
      await vi.advanceTimersByTimeAsync(200);await settle();
      expect(service.unread()).toBe(1);
      get.mockResolvedValue({items:[],cursor:null});
      events.next({type:'profile.resync'});
      await vi.advanceTimersByTimeAsync(200);await settle();
      expect(service.unread()).toBe(0);
      expect(get).toHaveBeenCalledTimes(3);
    } finally {TestBed.resetTestingModule();vi.useRealTimers();}
  });

  it('scopes the support dot and acknowledges only visible report submissions', async () => {
    const report = (id: string, community = 'one') => ({...item(id, community),kind:'community_report_sustained',resourceId:id});
    const {service, patch} = setup([report('seen'),report('offscreen'),report('elsewhere','two'),item('message')]);
    await settle();
    expect(service.unreadCommunityReports('one')).toBe(true);
    expect(service.unreadCommunityReports('three')).toBe(false);
    const stop = service.observe({kinds:['community_report_sustained'],resourceIds:['seen'],communityId:'one'});
    await settle();
    expect(patch).toHaveBeenCalledWith('/users/me/notifications',{read:true,ids:['seen']});
    expect(service.unreadCommunityReports('one')).toBe(true);
    service.observe({kinds:['community_report_sustained'],resourceIds:['offscreen'],communityId:'one'});
    await settle();
    expect(service.unreadCommunityReports('one')).toBe(false);
    expect(service.unreadCommunityReports('two')).toBe(true);
    expect(service.unread()).toBe(2);
    stop();
  });

  it('reads only matching visible references, preserving other unread notifications', async () => {
    const {service, patch} = setup();await settle();
    const stop = service.observe({kinds: ['community_mention', 'community_role_mention'], resourceId: 'message', communityId: 'one'});
    await settle();
    expect(patch).toHaveBeenCalledExactlyOnceWith('/users/me/notifications', {read: true, ids: ['seen']});
    expect(service.unread()).toBe(1);
    stop();
  });

  it('handles late notification arrival while visible, but not after leaving the target', async () => {
    const {service, patch, get} = setup([]);await settle();
    const stop = service.observe({kinds: ['community_mention'], resourceId: 'message', communityId: 'one'});
    get.mockResolvedValue({items: [item('late')], cursor: null});
    await service.refresh();await settle();
    expect(patch).toHaveBeenCalledWith('/users/me/notifications', {read: true, ids: ['late']});
    stop();patch.mockClear();
    get.mockResolvedValue({items: [item('later')], cursor: null});
    await service.refresh();await settle();
    expect(patch).not.toHaveBeenCalled();expect(service.unread()).toBe(1);
  });

  it('keeps unread state when persistence fails and retries on a fresh inbox read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    const {service, patch} = setup([item('seen')]);await settle();
    patch.mockRejectedValueOnce(new Error('Offline'));
    service.observe({kinds: ['community_mention'], resourceId: 'message', communityId: 'one'});await settle();
    expect(service.unread()).toBe(1);
    await service.refresh();await settle();
    expect(service.unread()).toBe(0);expect(patch).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });

  it('does not apply an old acknowledgement after the account locks', async () => {
    const {service, patch, authenticated} = setup([item('seen')]);await settle();
    let finish!: (value: object) => void;
    patch.mockImplementation(() => new Promise(resolve => {finish = resolve;}));
    service.observe({kinds: ['community_mention'], resourceId: 'message', communityId: 'one'});
    authenticated.set(false);TestBed.tick();
    finish({});await settle();
    expect(service.unread()).toBe(0);expect(patch).toHaveBeenCalledTimes(1);
  });
});
