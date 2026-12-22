import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {ApiService,LOCAL_PREFERENCES} from './api.service';
import {LoginService} from './login.service';
import {RealtimeService} from './realtime.service';

const host={server:{session:vi.fn()},profile:{contributions:vi.fn()}};

describe('Own identity across navigation',()=>{
 const first='pid_'+'a'.repeat(52),second='pid_'+'b'.repeat(51)+'a';
 const account=signal('first'),sessionActive=signal(true);
 afterEach(()=>{window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();});
 beforeEach(()=>{
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
  vi.stubGlobal('fetch',vi.fn(async(url:unknown)=>{
   const route=new URL(String(url)).pathname;let value;
   if(route==='/v1/server/session')value={...await host.server.session(),deviceId:'pdev_'+'a'.repeat(52),authenticated:true,expiresAt:String(Math.floor(Date.now()/1000)+300)};
   else if(route.endsWith('/contributions'))value=await host.profile.contributions(route.split('/')[3],{signal:undefined});
   else throw Error('Unexpected request '+route);
   return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  }));
  account.set('first');sessionActive.set(true);
  host.server.session.mockReset().mockResolvedValue({identityId:first});
  host.profile.contributions.mockReset().mockResolvedValue({visibility:'all',items:[]});
  TestBed.configureTestingModule({providers:[
   {provide:LOCAL_PREFERENCES,useValue:()=>({})},
   {provide:LoginService,useValue:{account,sessionActive,authenticated:sessionActive}},
   {provide:RealtimeService,useValue:{setTransport:vi.fn(),setTypingTransport:vi.fn(),setSession:vi.fn()}},
  ]});
 });
 it('catches up to an accepted view-once DM before reading it back without resending',async()=>{
  const api=TestBed.inject(ApiService);TestBed.tick();
  const scopeId='scope_'+'a'.repeat(52),attachment='blob_'+'a'.repeat(52);
  const routes:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:unknown)=>{
   const route=new URL(String(url)).pathname;
   routes.push(route);
   const firstSync=routes.filter(path=>path==='/v1/sync').length===1;
   const row={sequence:'9',operationId:'op_'+'a'.repeat(52),authorIdentity:first,acceptedAtMs:100000,
    authorDevice:'pdev_'+'a'.repeat(52),anonymous:false,anonymousOwned:false,keyEpoch:1,objectRevision:'1',
    text:'Caption',viewOnce:[0],attachments:[attachment]};
   const value=route==='/v1/server/session'?{identityId:first,deviceId:'pdev_'+'a'.repeat(52),authenticated:true,expiresAt:String(Math.floor(Date.now()/1000)+300)}
    :route==='/v1/messages'?{scopeId,operationId:row.operationId,requestId:'a'.repeat(32),status:'accepted',sequence:'9'}
    :route==='/v1/sync'?{scopeId,cursor:firstSync?'7':'9',received:firstSync?4:2,hasMore:firstSync}
    :route==='/v1/messages/page'?{scopeId,localThrough:'9',nextAfter:'9',hasMoreCached:false,messages:[row],
     coverage:'local_verified_records',serverHistoryComplete:false,rescanOnChange:true,maxRowsOpened:4}
    :{items:[],counts:{},countsArePageLocal:true,rescanOnChange:true};
   return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  }));
  const response=await api.post('/channels/'+scopeId+'/messages',{message:'Caption',viewOnce:[0],attachmentIDs:[attachment]});
  expect(response).toMatchObject({message:{messageSequence:9,galleryIDs:[attachment]}});
  expect(routes.slice(1,5)).toEqual(['/v1/messages','/v1/sync','/v1/sync','/v1/messages/page']);
 });

 it('shares identity lookup across reads while still authorizing each profile request',async()=>{
  const api=TestBed.inject(ApiService);TestBed.tick();
  await Promise.all([api.get('/users/me/contributions'),api.get('/users/me/contributions/breakdown')]);
  await api.get('/users/me/contributions');
  expect(host.server.session).toHaveBeenCalledTimes(1);
  expect(host.profile.contributions).toHaveBeenCalledTimes(3);
  account.set('second');TestBed.tick();host.server.session.mockResolvedValue({identityId:second});
  await api.get('/users/me/contributions');
  expect(host.server.session).toHaveBeenCalledTimes(2);
  expect(host.profile.contributions).toHaveBeenLastCalledWith(second,{signal:undefined});
 });
 it('rejects a late identity from the previous account before requesting its profile',async()=>{
  let finish!:(value:{identityId:string})=>void;
  host.server.session.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const api=TestBed.inject(ApiService);TestBed.tick();
  const pending=api.get('/users/me/contributions');pending.catch(()=>{});
  await vi.waitFor(()=>expect(finish).toBeTypeOf('function'));
  account.set('second');TestBed.tick();finish({identityId:first});
  await expect(pending).rejects.toThrow('Conversation read superseded');
  expect(host.profile.contributions).not.toHaveBeenCalled();
 });
});
