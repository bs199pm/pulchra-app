import {listenStandardLibrary} from './standard-library-events';
import {TestBed} from '@angular/core/testing';
import {LOCAL_HOST_ACCOUNT,PULCHRA_AUTHENTICATION_CLIENT,provideSdkAuthenticationClient} from './authentication-client';
import {refreshSession} from '@core/runtime/client.mjs';

describe('central account lifecycle presentation',()=>{
  it('observes full lock before a quick password login between watcher polls',async()=>{
    vi.useFakeTimers();let phase='authenticated',generation='a'.repeat(32)+':1';
    vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({phase,generation}),{headers:{'Content-Type':'application/json'}})));
    Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
    TestBed.configureTestingModule({providers:[...provideSdkAuthenticationClient(),{provide:LOCAL_HOST_ACCOUNT,useValue:()=>({
      lock:async()=>{phase='locked';generation='a'.repeat(32)+':2';return {kind:'locked'};},
      authenticate:async()=>{phase='authenticated';generation='a'.repeat(32)+':3';return {kind:'authenticated'};},
    })}]});
    const receive=vi.fn(),stop=await listenStandardLibrary('pulchra://session-invalidated',receive);
    try{
      await vi.advanceTimersByTimeAsync(0);
      const client=TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT);
      await client.lockAccount();
      expect(receive.mock.calls.map(([event])=>event.payload)).toEqual([null]);
      await client.authenticate('alice','Password example 42!',null);
      await vi.advanceTimersByTimeAsync(1000);
      expect(receive.mock.calls.map(([event])=>event.payload)).toEqual([null]);
    }finally{stop();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();vi.useRealTimers();}
  });
  it('discards an old in-flight watcher response after a transition read',async()=>{
    vi.useFakeTimers(); let calls=0,release!:()=>void;
    const response=(phase:string,id:number)=>new Response(JSON.stringify({phase,generation:'a'.repeat(32)+':'+id}),{headers:{'Content-Type':'application/json'}});
    vi.stubGlobal('fetch',vi.fn(async()=>{
      calls++;
      if(calls===1)return response('authenticated',1);
      if(calls===2){await new Promise<void>(resolve=>release=resolve);return response('authenticated',1);}
      return response('focus_required',2);
    }));
    Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
    const receive=vi.fn(),stop=await listenStandardLibrary('pulchra://session-invalidated',receive);
    try{
      await vi.advanceTimersByTimeAsync(1000);
      expect(calls).toBe(2);
      await refreshSession();release();await vi.advanceTimersByTimeAsync(0);
      expect(receive.mock.calls.map(([event])=>event.payload)).toEqual(['focus_required']);
    }finally{release?.();stop();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();vi.useRealTimers();}
  });
  it('does not sign out a successful focus unlock completed between watcher polls',async()=>{
    vi.useFakeTimers();let phase='authenticated',generation='a'.repeat(32)+':1',watchSignal:AbortSignal|undefined;
    vi.stubGlobal('fetch',vi.fn(async(_url:unknown,options?:RequestInit)=>{
      watchSignal=options?.signal??undefined;
      return new Response(JSON.stringify({phase,generation}),{headers:{'Content-Type':'application/json'}});
    }));
    Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
    TestBed.configureTestingModule({providers:[...provideSdkAuthenticationClient(),{provide:LOCAL_HOST_ACCOUNT,useValue:()=>({
      prepare:async()=>{expect(watchSignal?.aborted).toBe(true);phase='focus_required';generation='a'.repeat(32)+':2';return {kind:'focus_required',username:'alice',policy:{pin:true,windows_hello:false}};},
      focusPin:async()=>{phase='authenticated';generation='a'.repeat(32)+':3';return {kind:'authenticated'};},
    })}]});
    const receive=vi.fn(),stop=await listenStandardLibrary('pulchra://session-invalidated',receive);
    try{
      await vi.advanceTimersByTimeAsync(0);
      expect(await TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT).verifyFocusUnlock('2468')).toEqual({kind:'verified'});
      await vi.advanceTimersByTimeAsync(1000);
      expect(receive.mock.calls.map(([event])=>event.payload)).toEqual(['focus_required']);
    }finally{stop();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();vi.useRealTimers();}
  });
  it('preserves focus recovery but revokes full lock, replacement and failed observation',async()=>{
    vi.useFakeTimers();
    let phase='authenticated',generation='a'.repeat(32)+':1',failed=false;
    vi.stubGlobal('fetch',vi.fn(async()=>{
      if(failed)throw Error('Host unavailable');
      return new Response(JSON.stringify({phase,generation}),{headers:{'Content-Type':'application/json'}});
    }));
    Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
    const receive=vi.fn();const stop=await listenStandardLibrary('pulchra://session-invalidated',receive);
    const snapshot=async(next:string,id:number)=>{phase=next;generation='a'.repeat(32)+':'+id;await vi.advanceTimersByTimeAsync(1000);};
    try{
      await vi.advanceTimersByTimeAsync(0);
      await snapshot('focus_required',2);
      expect(receive).toHaveBeenLastCalledWith(expect.objectContaining({payload:'focus_required'}));
      await snapshot('locked',3);
      expect(receive).toHaveBeenCalledTimes(2);
      expect(receive).toHaveBeenLastCalledWith(expect.objectContaining({payload:null}));
      await snapshot('authenticated',4);
      await snapshot('authenticated',5);
      expect(receive).toHaveBeenCalledTimes(3);
      failed=true;await vi.advanceTimersByTimeAsync(1000);
      expect(receive).toHaveBeenCalledTimes(4);
    }finally{stop();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();vi.useRealTimers();}
  });
});
