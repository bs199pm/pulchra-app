import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {AccountPresenceService,ACCOUNT_PRESENCE_HOST,ACCOUNT_PRESENCE_EVENTS} from './account-presence.service';

describe('Visible account presence',()=>{
 const identity='pid_'+'a'.repeat(52);
 function setup(){
  const signals:AbortSignal[]=[];
  let fail:()=>void=()=>{},resume:()=>void=()=>{};
  let session:(event:{payload:{generation:string;authenticated:boolean}})=>void=()=>{};
  const listen=async(_name:string,receive:(event:{event:string;id:number;payload:unknown})=>void)=>{
   if(_name==='pulchra-notification-session')session=event=>receive({...event,event:_name,id:0});return ()=>{};
  };
  const watch=vi.fn(async function*(input:{scopeId:string},options:{signal:AbortSignal;onError:(error:unknown)=>void}){
   signals.push(options.signal);
   fail=()=>options.onError(new Error('Snapshot unavailable'));
   yield {items:[{identityId:input.scopeId,presence:'online',remainingSeconds:30}],next:null};
   await new Promise<void>(resolve=>{resume=resolve;options.signal.addEventListener('abort',()=>resolve(),{once:true});});
   if(options.signal.aborted)return;
   yield {items:[{identityId:input.scopeId,presence:'busy',remainingSeconds:30}],next:null};
   await new Promise<void>(resolve=>options.signal.addEventListener('abort',()=>resolve(),{once:true}));
  });
  TestBed.configureTestingModule({providers:[{provide:ACCOUNT_PRESENCE_HOST,useValue:()=>({signals:{watch}})},{provide:ACCOUNT_PRESENCE_EVENTS,useValue:listen}]});
  const service=TestBed.inject(AccountPresenceService);
  session({payload:{generation:'account-session',authenticated:true}});
  return {service,watch,signals,fail:()=>fail(),resume:()=>resume(),session:(authenticated:boolean)=>session({payload:{generation:'account-session',authenticated}})};
 }
 it('shares one reader for duplicate visible accounts and releases the last view',async()=>{
  const {service,watch,signals}=setup();
  expect(watch).not.toHaveBeenCalled();
  const first=service.retain(identity),second=service.retain(identity);
  await vi.waitFor(()=>expect(service.status(identity)).toBe('online'));
  expect(watch).toHaveBeenCalledTimes(1);
  expect(watch.mock.calls[0][0]).toEqual({scopeId:identity,kind:'presence'});
  first();expect(signals[0].aborted).toBe(false);
  second();
  await new Promise(resolve=>setTimeout(resolve,0));
  const profile=service.retain(identity);
  expect(service.status(identity)).toBe('online');
  expect(watch).toHaveBeenCalledTimes(1);
  profile();
  await vi.waitFor(()=>expect(signals[0].aborted).toBe(true));
  expect(service.status(identity)).toBe('unknown');
 });
 it('clears presence and cancels readers when the account locks',async()=>{
  const {service,signals,session}=setup();
  const release=service.retain(identity);
  await vi.waitFor(()=>expect(service.status(identity)).toBe('online'));
  session(false);
  expect(signals[0].aborted).toBe(true);
  expect(service.status(identity)).toBe('unknown');
  session(true);
  await vi.waitFor(()=>expect(service.status(identity)).toBe('online'));
  expect(signals).toHaveLength(2);
  release();
 });
 it('clears failed snapshots without timed reads and recovers on the retained subscription',async()=>{
  const {service,watch,fail,resume}=setup();
  const release=service.retain(identity);
  await vi.waitFor(()=>expect(service.status(identity)).toBe('online'));
  vi.useFakeTimers();
  try{
   fail();expect(service.status(identity)).toBe('unknown');
   await vi.advanceTimersByTimeAsync(300_000);
   expect(service.status(identity)).toBe('unknown');expect(watch).toHaveBeenCalledTimes(1);
   resume();await vi.advanceTimersByTimeAsync(0);
   expect(service.status(identity)).toBe('busy');expect(watch).toHaveBeenCalledTimes(1);
  }finally{release();vi.useRealTimers();}
 });
});
