import {Component, inject, signal} from '@angular/core';
import {NgTemplateOutlet} from '@angular/common';
import {HeaderContent} from '@shared/layout/header/header-content.service';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {filter, Subject} from 'rxjs';
import {ApiService} from '@core/services/api.service';
import {LoginService} from '@core/services/login.service';
import {RealtimeService} from '@core/services/realtime.service';
import {UserService} from '@core/services/user.service';
import {CommunityJoinRequestsClient} from '@core/services/community-join-requests-client';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {NotificationsComponent} from './notifications.component';

@Component({
  imports:[NgTemplateOutlet, NotificationsComponent],
  template:'<div class="test-action-bar"><ng-container [ngTemplateOutlet]="header.search()" /></div><app-notifications />',
})
class NotificationSearchHost {
  readonly header = inject(HeaderContent);
}

describe('notification scrolling', () => {
  const row = (id: string) => ({id, kind:'dm_request', actorId:null, resourceId:'conversation',
    threshold:null, occurredAt:1, pending:false, read:false});
  const page = (id: string, cursor: string | null) => ({items:[row(id)], cursor});
  let intersect: (visible: boolean) => void;
  let disconnect: ReturnType<typeof vi.fn>;
  const get = vi.fn();
  let events:Subject<{type:string}>;

  beforeEach(() => {
    events=new Subject();
    get.mockReset().mockResolvedValue(page('first', 'next'));
    disconnect = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = visible => callback([{isIntersecting:visible} as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      }
      observe() {}
      disconnect = disconnect;
    });
    TestBed.configureTestingModule({providers:[
      provideRouter([]),
      {provide:CommunityJoinRequestsClient, useValue:{list:vi.fn()}},
      {provide:ApiService, useValue:{get, sessionToken:signal('session')}},
      {provide:LoginService, useValue:{authenticated:signal(true)}},
      {provide:RealtimeService, useValue:{onEvent:(type:string) => events.pipe(filter(event=>event.type===type))}},
      {provide:UserService, useValue:{loadMyUser:async () => true, loadUserSummaries:async () => {}, searchCachedUsers:() => []}},
      {provide:PrototypeCoordinator, useValue:{communities:() => []}},
    ]});
  });
  afterEach(() => {TestBed.resetTestingModule(); vi.unstubAllGlobals();});

  it('shows the approved community without requiring the moderator profile', async()=>{
    const communities=signal([{community_id:'garden',community_name:'Garden Club'}]);
    TestBed.overrideProvider(PrototypeCoordinator,{useValue:{communities}});
    get.mockResolvedValue({items:[{...row('1'),kind:'community_accepted',actorId:'moderator',community:{id:'garden'}}],cursor:null});
    const fixture=TestBed.createComponent(NotificationsComponent);
    await vi.waitFor(()=>expect(fixture.componentInstance.rows()).toHaveLength(1));
    await fixture.whenStable();
    const link=fixture.nativeElement.querySelector('a.notification');
    expect(link.textContent).toContain('Your request to join Garden Club was approved.');
    expect(link.querySelector('user-display')).toBeNull();
    communities.set([]);
    await fixture.whenStable();
    expect(link.textContent).toContain('Your community join request was approved.');
  });

  it('explains kicks and bans without needing access to the former community', async()=>{
    get.mockResolvedValue({items:[
      {...row('1'),kind:'community_removed',actorId:'moderator',community:{id:'old',name:'Garden Club'}},
      {...row('2'),kind:'community_banned',actorId:'moderator',community:{id:'unknown'}},
    ],cursor:null});
    const fixture=TestBed.createComponent(NotificationsComponent);
    await vi.waitFor(()=>expect(fixture.componentInstance.rows()).toHaveLength(2));
    await fixture.whenStable();
    const links=[...fixture.nativeElement.querySelectorAll('a.notification')] as HTMLAnchorElement[];
    expect(links.map(link=>link.getAttribute('href'))).toEqual(['/community-hub','/community-hub']);
    expect(links[0].textContent).toContain('You were kicked from Garden Club.');
    expect(links[1].textContent).toContain('You were banned from a community.');
  });

  it('does not poll and refreshes rendered notifications on changes and resync', async()=>{
    get.mockResolvedValue(page('first',null));
    vi.useFakeTimers();
    const fixture=TestBed.createComponent(NotificationsComponent);
    try {
      TestBed.tick();await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(61000);
      expect(get).toHaveBeenCalledTimes(1);
      for(const type of ['profile.notifications.changed','profile.resync']) {
        get.mockResolvedValue(page(type,null));events.next({type});
        await vi.advanceTimersByTimeAsync(200);TestBed.tick();
        expect(fixture.componentInstance.rows().map(row=>row.id)).toEqual([type]);
      }
      expect(get).toHaveBeenCalledTimes(3);
    } finally {fixture.destroy();vi.useRealTimers();}
  });

  it('coalesces inbox hints arriving during a page read and displays the newer result',async()=>{
    let finish!:(result:ReturnType<typeof page>)=>void;
    get.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;})).mockResolvedValue(page('new',null));
    const fixture=TestBed.createComponent(NotificationsComponent),inbox=fixture.componentInstance;
    TestBed.tick();
    await vi.waitFor(()=>expect(get).toHaveBeenCalledTimes(1));
    await inbox.load(false,true);await inbox.load(false,true);
    finish(page('old',null));
    await vi.waitFor(()=>expect(inbox.rows().map(row=>row.id)).toEqual(['new']));
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('filters from the action bar as the user types, searches older pages and clears the filter', async () => {
    get.mockResolvedValueOnce(page('first', 'next')).mockResolvedValueOnce({items:[{
      ...row('older'), kind:'community_accepted', community:{id:'garden',name:'Garden Club',channelId:null,roleName:null},
    }],cursor:null});
    const fixture = TestBed.createComponent(NotificationSearchHost);
    await fixture.whenStable();
    const input = fixture.nativeElement.querySelector('.test-action-bar input') as HTMLInputElement;
    expect(input.placeholder).toBe('Search notifications');
    input.value = '  GARDEN  '; input.dispatchEvent(new Event('input'));
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(get).toHaveBeenCalledTimes(2);
      const rows = fixture.nativeElement.querySelectorAll('li');
      expect(rows.length).toBe(1);
      expect(rows[0].textContent).toContain('Garden Club');
    });
    input.value = 'no such notification'; input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelectorAll('li').length).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('No notifications match your search.');
    input.value = ''; input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelectorAll('li').length).toBe(2);
    fixture.destroy();
    expect(TestBed.inject(HeaderContent).search()).toBeNull();
  });

  it('appends once when visible, stops at the last page and disconnects', async () => {
    const fixture = TestBed.createComponent(NotificationsComponent);
    await vi.waitFor(async () => {await fixture.whenStable(); expect(fixture.nativeElement.querySelector('.load-more-trigger')).not.toBeNull();});
    intersect(false);
    expect(get).toHaveBeenCalledTimes(1);
    let finish!: (value: ReturnType<typeof page>) => void;
    get.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    intersect(true); intersect(true);
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(get).toHaveBeenLastCalledWith('/users/me/notifications', {query:{limit:5, cursor:'next'}});
    finish(page('second', null));
    await vi.waitFor(async () => {await fixture.whenStable(); expect(fixture.componentInstance.rows().map(value => value.id)).toEqual(['first', 'second']);});
    expect(fixture.nativeElement.querySelector('.load-more-trigger')).toBeNull();
    intersect(true);
    expect(get).toHaveBeenCalledTimes(2);
    fixture.destroy();
    expect(disconnect).toHaveBeenCalled();
  });

  it('keeps existing notifications and stops automatic requests after an error', async () => {
    const fixture = TestBed.createComponent(NotificationsComponent);
    await vi.waitFor(async () => {await fixture.whenStable(); expect(fixture.nativeElement.querySelector('.load-more-trigger')).not.toBeNull();});
    get.mockRejectedValueOnce(new Error('Offline'));
    intersect(true);
    await vi.waitFor(async () => {await fixture.whenStable(); expect(fixture.componentInstance.error()).not.toBe('');});
    expect(fixture.componentInstance.rows().map(value => value.id)).toEqual(['first']);
    expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
    intersect(true);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('refreshes loaded pages atomically without flashing rows or toolbar states', async () => {
    const first = {items:Array.from({length:5}, (_, i) => row(String(i))), cursor:'next'};
    const second = {items:[row('older')], cursor:null};
    get.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const fixture = TestBed.createComponent(NotificationsComponent);
    await vi.waitFor(async () => {await fixture.whenStable(); expect(fixture.componentInstance.rows()).toHaveLength(5);});
    await fixture.componentInstance.load(true);
    await fixture.whenStable();
    const originalRows = fixture.componentInstance.rows();
    let finish!: (value: typeof second) => void;
    get.mockResolvedValueOnce(first).mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const refresh = fixture.componentInstance.load(false, true);
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(4));
    await fixture.whenStable();
    expect(fixture.componentInstance.loading()).toBe(false);
    expect(fixture.componentInstance.rows()).toBe(originalRows);
    expect([...fixture.nativeElement.querySelectorAll('header button')].every(button => !(button as HTMLButtonElement).disabled)).toBe(true);
    finish(second);
    await refresh;
    expect(fixture.componentInstance.rows()).toEqual(originalRows);
    get.mockRejectedValueOnce(new Error('Background read unavailable'));
    await fixture.componentInstance.load(false, true);
    expect(fixture.componentInstance.rows()).toEqual(originalRows);
    expect(fixture.componentInstance.error()).toBe('');
  });
});
