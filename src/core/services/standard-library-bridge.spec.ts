import {TestBed} from '@angular/core/testing';
import {SDK_REQUEST, accountTransition, invalidateAccountWork, missingStandardLibraryIntegration} from './standard-library-bridge';

describe('retired generic host operations',()=>{
  afterEach(()=>{vi.unstubAllGlobals();missingStandardLibraryIntegration.set(null);});
  it('fails locally without sending a request or changing accounts',async()=>{
    const transport=vi.fn();vi.stubGlobal('fetch',transport);
    const before=accountTransition, request=TestBed.inject(SDK_REQUEST);
    for(const command of ['social.request','message.events','account.lock']){
      await expect(request(command,{})).rejects.toMatchObject({code:'integration_missing'});
      expect(missingStandardLibraryIntegration()).toBe(command);
    }
    expect(accountTransition).toBe(before);
    expect(transport).not.toHaveBeenCalled();
    invalidateAccountWork();
    expect(accountTransition).toBe(before+1);
  });
});
