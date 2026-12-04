import {TestBed} from '@angular/core/testing';
import {LOCAL_HOST_ACCOUNT, PULCHRA_AUTHENTICATION_CLIENT} from './authentication-client';
import {SessionService} from './session.service';

describe('central session resume',()=>{
  it('reads the actual host account phase without a removed Core command',async()=>{
    const read=vi.fn().mockResolvedValue({generation:'a'.repeat(32)+':1',phase:'authenticated'});
    TestBed.configureTestingModule({providers:[
      {provide:LOCAL_HOST_ACCOUNT,useValue:()=>({session:read})},
      {provide:PULCHRA_AUTHENTICATION_CLIENT,useValue:{verifyFocusUnlock:vi.fn()}},
    ]});
    await expect(TestBed.inject(SessionService).resume('authenticated')).resolves.toEqual({kind:'ready',api_info:null,node:null});
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('never resumes a full lock or a failed focus verification',async()=>{
    const read=vi.fn().mockResolvedValue({generation:'a'.repeat(32)+':2',phase:'locked'});
    const verifyFocusUnlock=vi.fn().mockResolvedValue({kind:'rejected'});
    TestBed.configureTestingModule({providers:[
      {provide:LOCAL_HOST_ACCOUNT,useValue:()=>({session:read})},
      {provide:PULCHRA_AUTHENTICATION_CLIENT,useValue:{verifyFocusUnlock}},
    ]});
    const session=TestBed.inject(SessionService);
    expect(await session.resume('authenticated')).toEqual({kind:'sign_in_required'});
    expect(await session.resume('focus','0000')).toEqual({kind:'rejected'});
    expect(verifyFocusUnlock).toHaveBeenCalledWith('0000');
    expect(read).toHaveBeenCalledTimes(1);
  });
});
