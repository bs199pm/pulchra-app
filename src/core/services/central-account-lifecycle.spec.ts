import {listenStandardLibrary} from './standard-library-events';
import {TestBed} from '@angular/core/testing';
import {LOCAL_HOST_ACCOUNT,PULCHRA_AUTHENTICATION_CLIENT,provideSdkAuthenticationClient} from './authentication-client';
import {refreshSession} from '@core/runtime/client.mjs';

import {centralHost} from '@core/runtime/central-host.mjs';

describe('central account lifecycle presentation',()=>{
  type State = Awaited<ReturnType<ReturnType<typeof centralHost>['account']['session']>>;
  let state: State;
  let notify: () => void;
  let disconnected: () => void;
  let watchSignal: AbortSignal | undefined;
  let stop: () => void;
  const receive = vi.fn();
  const payloads = () => receive.mock.calls.map(([event])=>event.payload);
  function publish(phase:State['phase'],id:number){
    state={phase,generation:'a'.repeat(32)+':'+id};
    notify?.();
  }
  beforeEach(async()=>{
    vi.useFakeTimers();
    receive.mockClear();
    vi.stubGlobal('pulchraDesktop',{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)});
    const host=centralHost();
    vi.spyOn(host.inbox,'changes').mockImplementation(async function*(){});
    vi.spyOn(host.conversation,'watchRequests').mockImplementation(async function*(){});
    vi.spyOn(host.account,'session').mockImplementation(async()=>state);
    vi.spyOn(host.account,'watch').mockImplementation(async function*(options){
      watchSignal=options?.signal;
      disconnected=()=>options?.onError?.(Error('Offline'));
      while(!options?.signal?.aborted){
        const change=new Promise<void>(resolve=>{notify=resolve;});
        yield state;
        await change;
      }
    });
    publish('authenticated',1);
    stop=await listenStandardLibrary('pulchra://session-invalidated',receive);
    await vi.advanceTimersByTimeAsync(0);
  });
  afterEach(()=>{
    stop?.(); notify?.();
    vi.restoreAllMocks();
    window.dispatchEvent(new Event('pagehide'));
    vi.unstubAllGlobals();vi.useRealTimers();
  });
  it('observes full lock before a quick password login',async()=>{
    TestBed.configureTestingModule({providers:[...provideSdkAuthenticationClient(),{provide:LOCAL_HOST_ACCOUNT,useValue:()=>({
      lock:async()=>{publish('locked',2);return {kind:'locked'};},
      authenticate:async()=>{publish('authenticated',3);return {kind:'authenticated'};},
    })}]});
    const client=TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT);
    await client.lockAccount();
    expect(payloads()).toEqual([null]);
    await client.authenticate('alice','Password example 42!',null);
    expect(payloads()).toEqual([null]);
  });
  it('cancels the old watcher before reading a transition',async()=>{
    const previous=watchSignal;
    state={phase:'focus_required',generation:'a'.repeat(32)+':2'};
    await refreshSession();
    expect(previous?.aborted).toBe(true);
    expect(payloads()).toEqual(['focus_required']);
  });
  it('does not sign out a successful focus unlock',async()=>{
    TestBed.configureTestingModule({providers:[...provideSdkAuthenticationClient(),{provide:LOCAL_HOST_ACCOUNT,useValue:()=>({
      prepare:async()=>{expect(watchSignal?.aborted).toBe(true);publish('focus_required',2);return {kind:'focus_required',username:'alice',policy:{pin:true,windows_hello:false}};},
      focusPin:async()=>{publish('authenticated',3);return {kind:'authenticated'};},
    })}]});
    expect(await TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT).verifyFocusUnlock('2468')).toEqual({kind:'verified'});
    expect(payloads()).toEqual(['focus_required']);
  });
  it('preserves focus recovery but revokes full lock, replacement and failed observation',async()=>{
    for(const [i,phase] of (['focus_required','locked','authenticated','authenticated'] as const).entries()){
      publish(phase,i+2);await vi.advanceTimersByTimeAsync(0);
    }
    expect(payloads()).toEqual(['focus_required',null,null]);
    disconnected();
    expect(payloads()).toEqual(['focus_required',null,null,null]);
  });
});
