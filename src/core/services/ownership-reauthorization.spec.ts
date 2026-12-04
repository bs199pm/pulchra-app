import {TestBed} from '@angular/core/testing';
import {AccountSecurityService} from './account-security.service';
import {LOCAL_HOST_ACCOUNT, OBSERVE_ACCOUNT_TRANSITION} from './authentication-client';

const host = {community:{authorizeTransfer:vi.fn()}};

describe('ownership password observation', () => {
  const context={scopeId:'scope_'+'a'.repeat(52),revision:3,identityId:'pid_'+'b'.repeat(51)+'a'};
  afterEach(()=>{window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();});
  function setup(after:()=>void=()=>{}) {
    host.community.authorizeTransfer.mockReset().mockResolvedValue({authorization:'a'.repeat(64)});
    Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
    vi.stubGlobal('fetch',vi.fn(async(url:unknown,options:RequestInit)=>{
      expect(new URL(String(url)).pathname).toBe('/v1/communities/transfer-authorize');
      const value=await host.community.authorizeTransfer(JSON.parse(String(options.body)));
      return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
    }));
    const observe=vi.fn(async (operation:()=>Promise<unknown>)=>{const value=await operation();after();return value;});
    TestBed.configureTestingModule({providers:[
      {provide:OBSERVE_ACCOUNT_TRANSITION,useValue:observe},
      {provide:LOCAL_HOST_ACCOUNT,useValue:()=>({security:async()=>({mfa_enabled:false,windows_hello:false,pin:false,lock_on_blur:true})})},
    ]});
    return {service:TestBed.inject(AccountSecurityService),observe};
  }
  it('uses the existing account observation boundary during password verification', async () => {
    const {service,observe}=setup();
    expect(await service.authorize('password',null,'transfer-ownership',context)).toBe('a'.repeat(64));
    expect(observe).toHaveBeenCalledOnce();
    expect(host.community.authorizeTransfer).toHaveBeenCalledExactlyOnceWith({...context,passphrase:'password',code:null});
  });
  it('rejects a grant if the authoritative post-operation session changes account', async () => {
    let service:AccountSecurityService;
    ({service}=setup(()=>service.setAccount('another')));
    await expect(service.authorize('password',null,'transfer-ownership',context)).rejects.toThrow();
  });
  it('retains failed password verification and never invents a grant', async () => {
    const {service,observe}=setup();
    host.community.authorizeTransfer.mockRejectedValue(Error('denied'));
    await expect(service.authorize('wrong',null,'transfer-ownership',context)).rejects.toThrow();
    expect(observe).toHaveBeenCalledOnce();
  });
});
