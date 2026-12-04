import {TestBed} from '@angular/core/testing';
import {SessionService} from './session.service';
import {invalidateAccountWork} from './standard-library-bridge';
import {LOCAL_HOST_ACCOUNT, PULCHRA_AUTHENTICATION_CLIENT} from './authentication-client';

function configure(read: () => Promise<unknown>) {
  TestBed.configureTestingModule({providers:[
    {provide:LOCAL_HOST_ACCOUNT,useValue:()=>({session:read})},
    {provide:PULCHRA_AUTHENTICATION_CLIENT,useValue:{verifyFocusUnlock:async()=>{
      invalidateAccountWork();return {kind:'verified'};
    }}},
  ]});
}

describe('SessionService', () => {
  it('shares duplicate resume requests and discards a response overtaken by lock', async () => {
    let release!: (value: unknown) => void;
    const invoke = vi.fn(() => new Promise(resolve => { release = resolve; }));
    configure(invoke);
    const session = TestBed.inject(SessionService);
    const first = session.resume('focus');
    expect(session.resume('focus')).toBe(first);
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledTimes(1);
    session.invalidate();
    release({phase:'authenticated',generation:'test:1'});
    expect(await first).toEqual({kind:'sign_in_required'});
    expect(session.phase()).toBe('shielded');
  });

  it('rejects malformed ready state instead of exposing protected content', async () => {
    configure(async () => ({kind:'ready'}));
    const session = TestBed.inject(SessionService);
    await expect(session.resume('authenticated')).rejects.toThrow('Invalid native session response');
    expect(session.phase()).toBe('shielded');
  });

  it('ignores an old failure after a newer session becomes ready', async () => {
    let reject!: (error: Error) => void;
    const invoke = vi.fn().mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }))
      .mockResolvedValue({phase:'authenticated',generation:'test:2'});
    configure(invoke);
    const session = TestBed.inject(SessionService);
    const old = session.resume('focus');
    await Promise.resolve();
    session.invalidate();
    await session.resume('authenticated');
    reject(new Error('Old connection closed'));
    expect(await old).toEqual({kind:'sign_in_required'});
    expect(session.phase()).toBe('ready');
  });
});
