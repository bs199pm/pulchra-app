import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {ApiService,LOCAL_PREFERENCES} from './api.service';
import {LoginService} from './login.service';
import {RealtimeService} from './realtime.service';
import {centralHost} from '@core/runtime/central-host.mjs';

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
 it('opens a bare profile with one simultaneous relationship read for access and follow details',async()=>{
  const api=TestBed.inject(ApiService);TestBed.tick();
  const social=centralHost().social;
  let release!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;});
  const pair=vi.spyOn(social,'pair').mockImplementationOnce(async()=>{
   await pending;
   return {blockedByMe:false,following:false} as never;
  });
  const edges=vi.spyOn(social,'edges').mockResolvedValue({items:[],totalCount:'0'} as never);
  try {
   const path='/users/'+second;
   const reads=Promise.all([api.get(path+'/block'),api.get(path+'/follow')]);
   await vi.waitFor(()=>expect(edges).toHaveBeenCalledTimes(2));
   release();
   const [access,details]=await reads;
   expect(access).toMatchObject({block:{interactionBlocked:false}});
   expect(details).toMatchObject({follow:{followerCount:0,followingCount:0}});
   expect(pair).toHaveBeenCalledOnce();
   pair.mockResolvedValue({blockedByMe:true} as never);
   expect(await api.get(path+'/block')).toMatchObject({block:{interactionBlocked:true}});
  }finally{release();pair.mockRestore();edges.mockRestore();}
 });
 it('delivers a view-once DM from its receipt without resending or waiting for history',async()=>{
  const api=TestBed.inject(ApiService);TestBed.tick();
  const scopeId='scope_'+'a'.repeat(52),attachment='blob_'+'a'.repeat(52);
  const routes:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
   const route=new URL(String(url)).pathname;
   routes.push(route);
   let value;
   if(route==='/v1/server/session'){
    value={identityId:first,deviceId:'pdev_'+'a'.repeat(52),authenticated:true,expiresAt:String(Math.floor(Date.now()/1000)+300)};
   }else if(route==='/v1/messages'){
    const {requestId}=JSON.parse(String(init?.body));
    value={scopeId,operationId:btoa('\0'.repeat(32)),requestId,status:'accepted',sequence:'9'};
   }else throw Error('Unexpected request '+route);
   return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  }));
  const response=await api.post('/channels/'+scopeId+'/messages',{message:'Caption',viewOnce:[0],attachmentIDs:[attachment]});
  expect(response).toMatchObject({message:{messageID:'op_'+'a'.repeat(52),messageSequence:9,galleryIDs:[attachment],deliveryStatus:'delivered'}});
  expect(routes).toEqual(['/v1/server/session','/v1/messages']);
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
