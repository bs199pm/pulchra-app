import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {EMPTY, Subject} from 'rxjs';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ApiService} from './api.service';
import {BlockService} from './block.service';
import {LoginService} from './login.service';
import {RealtimeService} from './realtime.service';
import {UserService} from './user.service';

describe('Profile block cache session isolation', () => {
  afterEach(() => {TestBed.resetTestingModule();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();});

  it('does not reuse a pending block check after the account session changes', async () => {
    const userID = 'a'.repeat(64);
    const sessionChanged = new Subject<void>();
    let rejectPrevious!: (reason: Error) => void;
    const previous = new Promise<unknown>((_resolve, reject) => { rejectPrevious = reject; });
    const block = {userID, isBlockedByMe: false, interactionBlocked: false};
    const get = vi.fn().mockReturnValueOnce(previous).mockResolvedValue({block});
    TestBed.configureTestingModule({providers: [
      {provide: ApiService, useValue: {get, sessionChanged}},
      {provide: LoginService, useValue: {isAuthenticated: async () => false, authStateChanges: EMPTY}},
      {provide: RealtimeService, useValue: {onEvent: () => EMPTY}},
      {provide: UserService, useValue: {myUser:signal(null)}},
    ]});
    const service = TestBed.inject(BlockService);
    const first = service.getBlockStatus(userID).catch(error => error);
    sessionChanged.next();
    await expect(service.getBlockStatus(userID)).resolves.toEqual(block);
    rejectPrevious(new Error('The previous session ended'));
    await first;
    expect(service.statusFor(userID)).toEqual(block);
    await service.getBlockStatus(userID);
    expect(get).toHaveBeenCalledTimes(2);
  });
  it('reads canonical blocked identities without inventing timestamps or profiles',async()=>{
    const identity='pid_'+'a'.repeat(52),blocked='pid_'+'b'.repeat(51)+'a';
    Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
    vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
      const route=new URL(String(url)).pathname;
      const data=route==='/v1/server/session'?{authenticated:true,expiresAt:'9999999999',identityId:identity,deviceId:'pdev_'+'a'.repeat(52)}:
        {items:[blocked],next:null,rescanOnChange:true,totalCount:"1"};
      if(route!=='/v1/server/session'){
        expect(route).toBe('/v1/social/edges');expect(JSON.parse(String(init?.body))).toEqual({identityId:identity,kind:'blocks',after:'',limit:4});
      }
      return new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
    }));
    TestBed.configureTestingModule({providers:[
      {provide:ApiService,useValue:{sessionChanged:new Subject<void>()}},
      {provide:LoginService,useValue:{isAuthenticated:async()=>false,authStateChanges:EMPTY}},
      {provide:RealtimeService,useValue:{onEvent:()=>EMPTY}},
      {provide:UserService,useValue:{myUser:signal(null)}},
    ]});
    const service=TestBed.inject(BlockService);
    expect(await service.listBlockedUsers()).toEqual({items:[{userID:blocked}],cursor:null,relationshipUserIDs:[]});
    expect(service.isBlockedByMe(blocked)).toBe(true);expect(service.isInteractionBlocked(blocked)).toBe(true);
  });

});
