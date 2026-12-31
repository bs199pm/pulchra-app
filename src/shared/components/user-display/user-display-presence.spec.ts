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
 fixture.componentRef.setInput('showActivityStatus',false);
 fixture.componentRef.setInput('userID',second);await fixture.whenStable();
 expect(retain).not.toHaveBeenCalled();
 fixture.componentRef.setInput('showActivityStatus',true);await fixture.whenStable();
 expect(retain).toHaveBeenCalledExactlyOnceWith(second);
 own.set({userID:second});await fixture.whenStable();
 expect(release).toHaveBeenCalledOnce();expect(retain).toHaveBeenCalledTimes(1);
 fixture.destroy();
});

it('leaves the unknown DM avatar intact until the contact resolves',async()=>{
 const id='pid_'+'a'.repeat(52);
 const contact=signal<{userID:string;displayName:string}|undefined>(undefined);
 TestBed.configureTestingModule({providers:[provideRouter([]),
  {provide:UserService,useValue:{myUser:signal(null),getUserByID:()=>contact()}},
  {provide:PresenceService,useValue:{statusForUser:()=> 'offline'}},
  {provide:AccountPresenceService,useValue:{retain:()=>()=>{}}},
  {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
 ]});
 const fixture=TestBed.createComponent(UserDisplayComponent);
 fixture.componentRef.setInput('userID',id);
 fixture.componentRef.setInput('profilePictureSize',35);
 fixture.componentRef.setInput('clickable',false);
 fixture.componentRef.setInput('showDisplayName',false);
 fixture.componentRef.setInput('showUsername',false);
 await fixture.whenStable();
 const root:HTMLElement=fixture.nativeElement;
 expect(root.querySelector<HTMLElement>('.pfp--unknown')!.style.clipPath).toBe('');
 expect(root.querySelector('.status-indicator')).toBeNull();
 contact.set({userID:id,displayName:'Taylor'});
 await fixture.whenStable();
 expect(root.querySelector('.status-indicator')?.getAttribute('data-status')).toBe('offline');
});

it('shows an active story ring with the presence cutout unless opted out',async()=>{
 const id='pid_'+'a'.repeat(52);
 const authorIDs=signal(new Set<string>());
 TestBed.configureTestingModule({providers:[provideRouter([]),
  {provide:ActiveStories,useValue:{authorIDs,viewedAuthors:signal(new Set()),enteringAuthors:signal(new Set())}},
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
 for (const size of [16,28,40,64,96,128]) {
  await set('profilePictureSize',size);
  expect(ring()!.getBoundingClientRect().width).toBe(size);
  expect(getComputedStyle(ring()!).maskImage).toContain('90.625%');
 }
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
 TestBed.configureTestingModule({animationsEnabled:true,providers:[provideRouter([]),ActiveStories,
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
 const ring = avatars.find(f=>f.nativeElement.isConnected)!.nativeElement.querySelector('.story-ring') as HTMLElement;
 expect(ring.classList.contains('story-ring-enter')).toBe(true);
 expect(getComputedStyle(ring).animationName).toBe('story-ring-fill');
 const fill = ring.getAnimations()[0];
 expect(fill).toBeTruthy();
 fill.pause();
 fill.currentTime = 300;
 expect(getComputedStyle(ring).getPropertyValue('--story-sweep')).toBe('180deg');
 expect(getComputedStyle(ring).maskImage).toContain('conic-gradient');
 const picture = ring.nextElementSibling as HTMLElement;
 const photo = picture.firstElementChild!;
 const shrink = picture.getAnimations()[0];
 shrink.pause();
 shrink.currentTime = 0;
 const full = photo.getBoundingClientRect().width;
 expect(shrink.effect!.getTiming().duration).toBe(240);
 shrink.currentTime = 120;
 const halfway = photo.getBoundingClientRect().width;
 shrink.finish();
 expect(halfway).toBeLessThan(full);
 expect(photo.getBoundingClientRect().width).toBeLessThan(halfway);
 expect(getComputedStyle(ring).maskImage.match(/radial-gradient/g)).toHaveLength(3);
 const filled = new Promise<void>(resolve => ring.addEventListener('animationend', () => resolve(), {once:true}));
 fill.finish();
 await filled;
 expect(getComputedStyle(ring).getPropertyValue('--story-sweep')).toBe('360deg');
 listStories.mockResolvedValue([]);
 TestBed.inject(ActiveStories).refresh();
 await vi.waitFor(()=>expect(ring.classList.contains('story-ring-leave')).toBe(true));
 expect(getComputedStyle(ring).animationDirection).toBe('reverse');
 const empty = ring.getAnimations()[0];
 const expand = picture.getAnimations()[0];
 empty.pause();
 expand.pause();
 empty.currentTime = 300;
 expand.currentTime = 480;
 expect(getComputedStyle(ring).getPropertyValue('--story-sweep')).toBe('180deg');
 expect(photo.getBoundingClientRect().width).toBeCloseTo(halfway);
 expand.finish();
 empty.finish();
 await vi.waitFor(()=>expect(rings()).toBe(0),{timeout:2000});
 expect(photo.getBoundingClientRect().width).toBeCloseTo(full);
 session.set('second');
 await vi.waitFor(()=>expect(rings()).toBe(0));
});
