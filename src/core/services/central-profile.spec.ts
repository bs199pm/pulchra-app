import {TestBed} from '@angular/core/testing';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';
import {provideSdkPrototypeClient} from './sdk-prototype-client';

describe('central account presentation',()=>{
 afterEach(()=>{window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();});
 it('reads missing account state through the installed SDK instead of the removed profile command',async()=>{
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
  const requests:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
   const route=new URL(String(url)).pathname;requests.push(route);
   const body=JSON.parse(String(init?.body));expect(route).toBe('/v1/control');expect(body).toEqual({id:expect.any(String),method:'account.status',params:{}});
   return new Response(JSON.stringify({id:body.id,result:{kind:'enrollment_required'}}),{headers:{'Content-Type':'application/json'}});
  }));
  TestBed.configureTestingModule({providers:provideSdkPrototypeClient()});
  const state=await TestBed.inject(PROTOTYPE_CLIENT).profileState();
  expect(state.state).toBe('missing');expect(state.identity_id).toBeNull();expect(state.community_name).toBeNull();
  expect(requests).toEqual(['/v1/control']);
 });
 it.each(['locked','focus_required','authenticated'] as const)('uses the real %s account phase without selecting a community',async phase=>{
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
  vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
   const route=new URL(String(url)).pathname;
   if(route==='/v1/control'){const body=JSON.parse(String(init?.body));return new Response(JSON.stringify({id:body.id,result:{kind:'ready'}}),{headers:{'Content-Type':'application/json'}});}
   if(route==='/v1/communities')return new Response(JSON.stringify({communities:[]}),{headers:{'Content-Type':'application/json'}});
   if(route==='/v1/community-selection')return new Response(JSON.stringify({scopeId:null}),{headers:{'Content-Type':'application/json'}});
   expect(route).toBe('/v1/account/session');return new Response(JSON.stringify({phase,generation:'a'.repeat(32)+':1'}),{headers:{'Content-Type':'application/json'}});
  }));
  TestBed.configureTestingModule({providers:provideSdkPrototypeClient()});
  const state=await TestBed.inject(PROTOTYPE_CLIENT).profileState();
  expect(state.state).toBe(phase==='authenticated'?'ready':'locked');expect(state.community_name).toBeNull();expect(state.default_channel_id).toBeNull();
  expect(Object.hasOwn(state,'relay_configured')).toBe(false);
 });
 it('rejects private extra fields at the actual SDK response boundary',async()=>{
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
  vi.stubGlobal('fetch',vi.fn(async(_url:unknown,init?:RequestInit)=>{
   const body=JSON.parse(String(init?.body));
   return new Response(JSON.stringify({id:body.id,result:{kind:'ready',relay_private_key:'test-only-forbidden-field'}}),{headers:{'Content-Type':'application/json'}});
  }));
  TestBed.configureTestingModule({providers:provideSdkPrototypeClient()});
  await expect(TestBed.inject(PROTOTYPE_CLIENT).profileState()).rejects.toBeDefined();
 });
});
