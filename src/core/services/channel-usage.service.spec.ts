import {DOCUMENT} from '@angular/common';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Router} from '@angular/router';
import {EMPTY} from 'rxjs';
import {vi} from 'vitest';
import {ChannelUsageService, usagePlatform} from './channel-usage.service';
import {CallRuntimeService} from './call-runtime.service';
import {ADMIN_HOST} from './community-admin-client';
import {SDK_REQUEST} from './standard-library-bridge';
import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {UiCoordinator} from './orchestration/ui-coordinator';
import {PresenceVisibilityService} from './presence-visibility.service';
import {BotCommandTimelineService} from './bot-command-timeline.service';

describe('focused channel usage',()=>{
 it('separates desktop from browser reports and handles overlapping mobile user agents',()=>{
  expect(usagePlatform('win32','Windows NT',0)).toBe('windows');
  expect(usagePlatform('darwin','Macintosh',0)).toBe('macos');
  expect(usagePlatform('linux','Linux',0)).toBe('linux');
  expect(usagePlatform(undefined,'Windows NT',0)).toBe('windows_web');
  expect(usagePlatform(undefined,'Macintosh',0)).toBe('macos_web');
  expect(usagePlatform(undefined,'Macintosh',5)).toBe('ios_web');
  expect(usagePlatform(undefined,'Linux; Android',0)).toBe('android_web');
  expect(usagePlatform(undefined,'X11; Linux',0)).toBe('linux_web');
 });
 afterEach(()=>{TestBed.resetTestingModule();vi.useRealTimers();});
 it('does not publish usage again when metadata refreshes the same viewing session',async()=>{
  vi.useFakeTimers();vi.setSystemTime(Date.UTC(2026,10,6));
  const profile=signal({state:'ready',identity_id:'member'});
  const community=signal({community_id:'community'});
  const lock=signal({phase:'unlocked'});
  const document=new EventTarget();
  Object.assign(document,{hidden:false,hasFocus:()=>true,defaultView:new EventTarget()});
  const invoke=vi.fn(async(..._args:unknown[])=>({accepted:true}));
  TestBed.configureTestingModule({providers:[
   {provide:BotCommandTimelineService,useValue:{pending:signal(false)}},
   {provide:CallRuntimeService,useValue:{phase:signal('idle'),activeChannelID:signal(null)}},
   {provide:DOCUMENT,useValue:document},{provide:Router,useValue:{url:'/message-boards',events:EMPTY}},
   {provide:ADMIN_HOST,useValue:()=>({insights:{observe:invoke}})},{provide:SDK_REQUEST,useValue:invoke},
   {provide:PrototypeCoordinator,useValue:{activeCommunity:community,profile}},
   {provide:UiCoordinator,useValue:{view:{lock}}},
   {provide:PresenceVisibilityService,useValue:{visible:signal(true)}},
  ]});
  TestBed.inject(ChannelUsageService).view('scope_'+'a'.repeat(52));TestBed.tick();
  await vi.advanceTimersByTimeAsync(0);
  expect(invoke).toHaveBeenCalledTimes(0);
  for(let i=0;i<10;i++){
   await vi.advanceTimersByTimeAsync(100);
   profile.set({...profile()});community.set({...community()});lock.set({...lock()});
   TestBed.tick();await vi.advanceTimersByTimeAsync(0);
  }
  expect(invoke).toHaveBeenCalledTimes(0);
  await vi.advanceTimersByTimeAsync(59000);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke.mock.calls.at(-1)?.[0]).toMatchObject({endMs:Date.now(),startMs:Date.now()-60000});
  const beforeSwitch=invoke.mock.calls.length;
  community.set({community_id:'destination'});TestBed.tick();await vi.advanceTimersByTimeAsync(6000);
  expect(invoke.mock.calls.slice(beforeSwitch).every(call=>(call[0] as {scopeId:string}).scopeId==='scope_'+'a'.repeat(52))).toBe(true);
  const service=TestBed.inject(ChannelUsageService);
  invoke.mockRejectedValueOnce(Object.assign(new Error('denied'),{status:403}));
  const beforeDenied=invoke.mock.calls.length;
  service.view('scope_'+'b'.repeat(51)+'q');TestBed.tick();await vi.advanceTimersByTimeAsync(65000);
  expect(invoke.mock.calls.length).toBe(beforeDenied+1);
  expect(invoke.mock.calls.at(-1)?.[0]).toMatchObject({scopeId:'scope_'+'b'.repeat(51)+'q'});

 });
 it('stops time at blur, skips suspension, and pins each interval to its original channel',async()=>{
  vi.useFakeTimers();vi.setSystemTime(Date.UTC(2026,9,21,23,59,58));
  let focused=true;
  const view=new EventTarget(),document=new EventTarget();
  Object.assign(document,{hidden:false,hasFocus:()=>focused,defaultView:view});
  const invoke=vi.fn(async()=>({accepted:true}));
  const voicePhase=signal('idle'),voiceChannel=signal<string|null>(null);
  TestBed.configureTestingModule({providers:[
   {provide:BotCommandTimelineService,useValue:{pending:signal(false)}},
   {provide:CallRuntimeService,useValue:{phase:voicePhase,activeChannelID:voiceChannel}},
   {provide:DOCUMENT,useValue:document},{provide:Router,useValue:{url:'/message-boards',events:EMPTY}},
   {provide:ADMIN_HOST,useValue:()=>({insights:{observe:invoke}})},{provide:SDK_REQUEST,useValue:invoke},
   {provide:PrototypeCoordinator,useValue:{activeCommunity:signal({community_id:'community'}),profile:signal({state:'ready',identity_id:'member'})}},
   {provide:UiCoordinator,useValue:{view:{lock:signal({phase:'unlocked'})}}},
   {provide:PresenceVisibilityService,useValue:{visible:signal(true)}},
  ]});
  const service=TestBed.inject(ChannelUsageService),channel='scope_'+'a'.repeat(52);
  service.view(channel);TestBed.tick();await vi.advanceTimersByTimeAsync(5000);
  focused=false;view.dispatchEvent(new Event('blur'));await vi.advanceTimersByTimeAsync(0);
  const midnight=Date.UTC(2026,9,22);
  expect(invoke.mock.calls.some((call:any)=>call[0].startMs<midnight&&call[0].endMs>midnight)).toBe(true);
  focused=false;view.dispatchEvent(new Event('blur'));await vi.advanceTimersByTimeAsync(0);
  const count=invoke.mock.calls.length;await vi.advanceTimersByTimeAsync(20000);
  expect(invoke.mock.calls.length).toBe(count);
  focused=true;view.dispatchEvent(new Event('focus'));await vi.advanceTimersByTimeAsync(0);
  vi.setSystemTime(Date.now()+60000);await vi.advanceTimersByTimeAsync(5000);
  expect(invoke.mock.calls.every((call:any)=>call[0].endMs-call[0].startMs<=15000)).toBe(true);
  expect(invoke.mock.calls.every((call:any)=>call[0].scopeId===channel)).toBe(true);
  focused=false;view.dispatchEvent(new Event('blur'));
  voicePhase.set('active');voiceChannel.set(channel);TestBed.tick();
  await vi.advanceTimersByTimeAsync(5000);
  voicePhase.set('idle');voiceChannel.set(null);TestBed.tick();await vi.advanceTimersByTimeAsync(0);
  expect(invoke.mock.calls.some((call:any)=>call[0].voice===true&&call[0].endMs-call[0].startMs===5000)).toBe(true);
  voicePhase.set('idle');TestBed.tick();await vi.advanceTimersByTimeAsync(0);
  const afterLeave=invoke.mock.calls.length;await vi.advanceTimersByTimeAsync(10000);
  expect(invoke.mock.calls.length).toBe(afterLeave);
 });
});
