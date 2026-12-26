import {TestBed} from '@angular/core/testing';
import {CentralHostError} from '@pulchra/standard-library/browser';
import {AuthenticationBoundaryError, LOCAL_HOST_ACCOUNT, OBSERVE_ACCOUNT_TRANSITION, PULCHRA_AUTHENTICATION_CLIENT, provideSdkAuthenticationClient} from './authentication-client';
import {accountTransition, accountLockPending} from './standard-library-bridge';

function clientWith(account: Record<string, unknown>) {
  TestBed.configureTestingModule({providers: [...provideSdkAuthenticationClient(), {provide: LOCAL_HOST_ACCOUNT, useValue: () => account}, {provide: OBSERVE_ACCOUNT_TRANSITION, useValue: <T>(operation:()=>Promise<T>) => operation()}]});
  return TestBed.inject(PULCHRA_AUTHENTICATION_CLIENT);
}

describe('typed central SDK authentication adapter', () => {
  it('keeps the registration reason in the error and diagnostic operation', async () => {
    const cause = Object.assign(new CentralHostError('rejected'), {registrationReason:'challenge_expired',status:403});
    const client = clientWith({create:async()=>{throw cause;}});
    const log = vi.spyOn(console,'error').mockImplementation(()=>{});
    try {
      await expect(client.beginEnrollment('alice','Password example 42!',false,false,null))
        .rejects.toMatchObject({registrationReason:'challenge_expired'});
      expect(log).toHaveBeenCalledWith('Pulchra UI error','authentication.sdk.challenge_expired',expect.any(String));
      expect(JSON.stringify(log.mock.calls)).not.toContain('Password example');
    } finally { log.mockRestore(); }
  });
  it('continues an authenticated renderer without requiring a focus factor', async () => {
    const focusResume=vi.fn(),focusPin=vi.fn();
    const client=clientWith({prepare:async()=>({kind:'authenticated'}),info:async()=>({username:'alice'}),focusResume,focusPin});
    await expect(client.prepareRendererSession()).resolves.toEqual({kind:'authenticated',username:'alice'});
    await expect(client.focusUnlockPolicy()).resolves.toEqual({pin:false,windows_hello:false});
    await expect(client.verifyFocusUnlock(null)).resolves.toEqual({kind:'verified'});
    expect(focusResume).not.toHaveBeenCalled();expect(focusPin).not.toHaveBeenCalled();
  });
  it('retains the session shield until host lock settles',async()=>{
    let resolve!:(value:unknown)=>void;
    const lock=vi.fn(()=>new Promise(value=>{resolve=value;})),client=clientWith({lock});
    const pending=client.lockAccount();expect(accountLockPending()).toBe(true);
    resolve({kind:'locked'});await pending;expect(accountLockPending()).toBe(false);
  });
  it('maps existing enrollment fields to the SDK without legacy command envelopes', async () => {
    const create=vi.fn().mockResolvedValue({username:'alice',identityFingerprint:'a'.repeat(64)});
    const client=clientWith({create});
    await expect(client.beginEnrollment('alice','Correct horse battery staple 1!',false,false,'2468')).resolves.toEqual({kind:'configured'});
    expect(create).toHaveBeenCalledWith({username:'alice',passphrase:'Correct horse battery staple 1!',mfa:false,windows_hello:false,pin:'2468'});
  });
  it('preserves the existing MFA challenge and confirmation shapes',async()=>{
    const authenticate=vi.fn().mockResolvedValue({kind:'mfa_required'}),confirmMfa=vi.fn().mockResolvedValue({kind:'ready'});
    const client=clientWith({authenticate,confirmMfa});
    await expect(client.authenticate('alice','Password example 42!',null)).resolves.toEqual({kind:'mfa_required'});
    expect(authenticate).toHaveBeenCalledWith({username:'alice',passphrase:'Password example 42!',mfa_code:null});
    await expect(client.completeEnrollment('123456')).resolves.toEqual({kind:'ready'});
  });
  it('keeps renderer shielding metadata host-owned and invalidates stale account work',async()=>{
    const state={kind:'focus_required',username:'alice',policy:{pin:true,windows_hello:false}};
    const prepare=vi.fn().mockResolvedValue(state),client=clientWith({prepare});const before=accountTransition;
    await expect(client.prepareRendererSession()).resolves.toEqual(state);expect(accountTransition).toBe(before+1);
  });
  it('establishes host focus protection before returning its policy',async()=>{
    const prepare=vi.fn().mockResolvedValue({kind:'focus_required',username:'alice',policy:{pin:true,windows_hello:false}});
    const client=clientWith({helloAvailability:async()=>({kind:'not_configured'}),prepare});
    await expect(client.windowsHelloAvailability()).resolves.toEqual({kind:'not_configured'});
    await expect(client.focusUnlockPolicy()).resolves.toEqual({pin:true,windows_hello:false});
    expect(prepare).toHaveBeenCalledOnce();
    prepare.mockResolvedValue({kind:'locked'});
    await expect(client.focusUnlockPolicy()).rejects.toBeInstanceOf(AuthenticationBoundaryError);
  });
  it('does not turn locked metadata or denied PIN into a successful unlock',async()=>{
    const prepare=vi.fn().mockResolvedValue({kind:'locked'}),focusPin=vi.fn().mockRejectedValue(new CentralHostError('rejected'));
    const client=clientWith({prepare,focusPin});
    await expect(client.verifyFocusUnlock('2468')).resolves.toEqual({kind:'sign_in_required'});expect(focusPin).not.toHaveBeenCalled();
    prepare.mockResolvedValue({kind:'focus_required',username:'alice',policy:{pin:true,windows_hello:false}});
    await expect(client.verifyFocusUnlock(null)).resolves.toEqual({kind:'pin_required'});
    await expect(client.verifyFocusUnlock('0000')).resolves.toEqual({kind:'rejected'});
  });
  it('does not fake no-factor resume or session renewal',async()=>{
    const info=vi.fn().mockRejectedValue(new CentralHostError('rejected'));
    const client=clientWith({info,focusResume:info,prepare:async()=>({kind:'focus_required',username:'alice',policy:{pin:false,windows_hello:false}})});
    await expect(client.verifyFocusUnlock(null)).rejects.toMatchObject({code:'rejected'});
    await expect(client.keepSessionAlive()).rejects.toMatchObject({code:'rejected'});
  });
  it('rejects unexpected account response fields and oversized requests',async()=>{
    const status=vi.fn().mockResolvedValue({kind:'ready',secret:'forbidden'}),authenticate=vi.fn();const client=clientWith({status,authenticate});
    await expect(client.status()).rejects.toBeInstanceOf(AuthenticationBoundaryError);
    await expect(client.authenticate('alice','a'.repeat(3000),null)).rejects.toBeInstanceOf(AuthenticationBoundaryError);expect(authenticate).not.toHaveBeenCalled();
  });
  it('maps host rejection without exposing credential details',async()=>{
    const client=clientWith({authenticate:async()=>{throw new CentralHostError('rejected');}});
    await expect(client.authenticate('alice','Password example 42!',null)).rejects.toMatchObject({code:'unauthorized',message:'Local authentication failed'});
  });
});
