import {EMPTY, Subject} from 'rxjs';
import {ApiService} from '@core/services/api.service';
import {LoginService} from '@core/services/login.service';
import {RealtimeService} from '@core/services/realtime.service';
import {PostService} from '@core/services/posts/post.service';
import {ActiveStories} from '@core/services/posts/active-stories';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {UserDisplayComponent} from './user-display';
import {UserService} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {AccountPresenceService} from '@core/services/account-presence.service';
import {BlockService} from '@core/services/block.service';

it('uses local self presence and releases the remote watch when that account becomes local',async()=>{
 const first='pid_'+'a'.repeat(52),second='pid_'+'b'.repeat(51)+'a';
 const own=signal({userID:first}),release=vi.fn(),retain=vi.fn(()=>release);
 TestBed.configureTestingModule({providers:[provideRouter([]),
  {provide:UserService,useValue:{myUser:own,getUserByID:()=>undefined}},
  {provide:PresenceService,useValue:{statusForUser:()=> 'online'}},
  {provide:AccountPresenceService,useValue:{retain}},
  {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
 ]});
 const fixture=TestBed.createComponent(UserDisplayComponent);
 fixture.componentRef.setInput('showProfilePicture',false);
 fixture.componentRef.setInput('userID',first);await fixture.whenStable();
 expect(retain).not.toHaveBeenCalled();
 fixture.componentRef.setInput('userID',second);await fixture.whenStable();
 expect(retain).toHaveBeenCalledExactlyOnceWith(second);
 own.set({userID:second});await fixture.whenStable();
 expect(release).toHaveBeenCalledOnce();expect(retain).toHaveBeenCalledTimes(1);
 fixture.destroy();
});

it('shows an active story ring with the presence cutout unless opted out',async()=>{
 const id='pid_'+'a'.repeat(52);
 const authorIDs=signal(new Set<string>());
 TestBed.configureTestingModule({providers:[provideRouter([]),
  {provide:ActiveStories,useValue:{authorIDs}},
  {provide:UserService,useValue:{myUser:signal(null),getUserByID:()=>undefined}},
  {provide:PresenceService,useValue:{statusForUser:()=> 'offline'}},
  {provide:AccountPresenceService,useValue:{retain:()=>()=>{}}},
  {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
 ]});
 const fixture=TestBed.createComponent(UserDisplayComponent);
 const user={userID:id,displayName:'Taylor',profileTheme:{storyRing:{start:'#456789',end:'#fedcba',angle:125}}};
 const set=async(name:string,value:unknown)=>{fixture.componentRef.setInput(name,value);await fixture.whenStable();};
 const root:HTMLElement=fixture.nativeElement;
 const ring=()=>root.querySelector<HTMLElement>('.story-ring');
 await set('userSnapshot',user);
 expect(ring()).toBeNull();
 authorIDs.set(new Set([id]));await fixture.whenStable();
 expect(ring()?.style.background).toContain('125deg');
 expect(ring()?.style.clipPath).toBe(root.querySelector<HTMLElement>('.pfp')!.style.clipPath);
 await set('showStoryRing',false);
 expect(ring()).toBeNull();
 expect(root.querySelector('.status-indicator')).toBeTruthy();
 await set('showStoryRing',true);
 await set('showActivityStatus',false);
 expect(ring()).toBeNull();
 await set('showActivityStatus',true);
 await set('userSnapshot',{...user,presenceVisible:false});
 expect(ring()).toBeNull();
 await set('userSnapshot',user);
 expect(ring()).toBeTruthy();
 authorIDs.set(new Set());await fixture.whenStable();
 expect(ring()).toBeNull();
});

it('shares story lookups across avatars and drops expired and previous-session rings',async()=>{
 const id='pid_'+'a'.repeat(52);
 const session=signal('first');
 const resync=new Subject<void>();
 const story={identityId:id,operationId:'one',expires:Date.now()+60000};
 const listStories=vi.fn().mockResolvedValue([story]);
 TestBed.configureTestingModule({providers:[provideRouter([]),ActiveStories,
  {provide:ApiService,useValue:{sessionToken:session}},
  {provide:LoginService,useValue:{authenticated:signal(true)}},
  {provide:RealtimeService,useValue:{onEvent:(name:string)=>name==='profile.resync'?resync:EMPTY}},
  {provide:PostService,useValue:{listStories}},
  {provide:UserService,useValue:{myUser:signal(null),getUserByID:()=>undefined}},
  {provide:PresenceService,useValue:{statusForUser:()=> 'online'}},
  {provide:AccountPresenceService,useValue:{retain:()=>()=>{}}},
  {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
 ]});
 const avatars=[TestBed.createComponent(UserDisplayComponent), TestBed.createComponent(UserDisplayComponent)];
 for (const fixture of avatars) fixture.componentRef.setInput('userSnapshot',{userID:id,displayName:'Taylor'});
 const rings=()=>avatars.filter(f=>f.nativeElement.querySelector('.story-ring')).length;
 await vi.waitFor(()=>expect(rings()).toBe(2));
 expect(listStories).toHaveBeenCalledOnce();
 listStories.mockResolvedValueOnce([{...story,expires:Date.now()-1}]);
 resync.next();
 await vi.waitFor(()=>expect(rings()).toBe(0),{timeout:2000});
 TestBed.inject(ActiveStories).refresh();
 await vi.waitFor(()=>expect(rings()).toBe(2));
 listStories.mockResolvedValue([]);
 session.set('second');
 await vi.waitFor(()=>expect(rings()).toBe(0));
});
