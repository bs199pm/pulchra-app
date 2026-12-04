import {TestBed} from '@angular/core/testing';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';
import {provideSdkPrototypeClient} from './sdk-prototype-client';

describe('central connection adapter',()=>{
  afterEach(()=>{window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();});
  it('reads authenticated server state without a peer command or invented peer fields',async()=>{
    Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
    const requests:string[]=[];
    vi.stubGlobal('fetch',vi.fn(async(url:unknown)=>{
      const route=new URL(String(url)).pathname;requests.push(route);
      const body=route==='/v1/account/session'?{phase:'authenticated',generation:'a'.repeat(32)+':1'}:
        route==='/v1/server'?{serverUrl:'https://server.example',source:'process',pinnedNetworkId:'c'.repeat(64),wireVersion:1}:
        route==='/v1/server/session'?{identityId:'identity_'+'d'.repeat(64),deviceId:'device_'+'e'.repeat(64),authenticated:true,expiresAt:'9999999999'}:null;
      if(!body)throw Error('Unexpected route '+route);
      return new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});
    }));
    TestBed.configureTestingModule({providers:provideSdkPrototypeClient()});
    const state=await TestBed.inject(PROTOTYPE_CLIENT).nodeStatus();
    expect(state.phase).toBe('authenticated');
    expect(Object.keys(state).sort()).toEqual(['last_error','phase','server']);
    expect(requests).toEqual(['/v1/account/session','/v1/server','/v1/server/session']);
  });
});
