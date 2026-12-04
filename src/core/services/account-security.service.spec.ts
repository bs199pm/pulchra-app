import {TestBed} from '@angular/core/testing';
import {AccountSecurityService} from './account-security.service';
import {LOCAL_HOST_ACCOUNT} from './authentication-client';

describe('Account security focus preference', () => {
  it('does not carry a delayed preference response into a different account', async () => {
    let finish!: (value: unknown) => void;
    const invoke = vi.fn().mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}))
      .mockResolvedValue({mfa_enabled:false, windows_hello:false, pin:false, lock_on_blur:true});
    TestBed.configureTestingModule({providers:[{provide:LOCAL_HOST_ACCOUNT, useValue:()=>({security:invoke})}]});
    const service = TestBed.inject(AccountSecurityService);
    service.setAccount('first'); service.setAccount('second');
    await Promise.resolve();
    finish({mfa_enabled:false, windows_hello:false, pin:false, lock_on_blur:false});
    await Promise.resolve();
    expect(service.lockOnBlur()).toBe(true);
  });

  it('only applies a saved change and resets to locking on account changes', async () => {
    const invoke = vi.fn().mockRejectedValueOnce(new Error('wrong password')).mockResolvedValue({mfa_enabled:false,windows_hello:false,pin:false,lock_on_blur:false});
    TestBed.configureTestingModule({providers:[{provide:LOCAL_HOST_ACCOUNT, useValue:()=>({setLockOnBlur:invoke,security:async()=>({mfa_enabled:false,windows_hello:false,pin:false,lock_on_blur:true})})}]});
    const service = TestBed.inject(AccountSecurityService);
    await expect(service.setLockOnBlur(false,'wrong',null)).rejects.toThrow();
    expect(service.lockOnBlur()).toBe(true);
    await service.setLockOnBlur(false,'correct',null);
    expect(service.lockOnBlur()).toBe(false);
    invoke.mockResolvedValue({mfa_enabled:false, windows_hello:false, pin:false, lock_on_blur:true});
    service.setAccount('another');
    expect(service.lockOnBlur()).toBe(true);
  });
});
