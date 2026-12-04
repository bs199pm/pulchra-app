import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {CommunityCapabilitiesClient,READ_SCOPE_CAPABILITIES} from './community-capabilities-client';
import {invalidateAccountWork} from './standard-library-bridge';
const capabilities=vi.fn();

describe('central community navigation capabilities',()=>{
  beforeEach(()=>{capabilities.mockReset();TestBed.configureTestingModule({providers:[{provide:READ_SCOPE_CAPABILITIES,useValue:capabilities}]});});
  it('reads explicit scope through typed SDK and preserves all fifty permission bits',async()=>{
    const permissions=Number(((1n<<50n)-1n)&~(1n<<23n)&~(1n<<40n));
    capabilities.mockResolvedValue({scopeId:'scope',permissions,highestRolePosition:4294967295,communityRevision:'12'});
    expect(await TestBed.inject(CommunityCapabilitiesClient).read('scope')).toEqual({kind:'capabilities',effective_permissions:String(permissions),policy_revision:'12'});
    expect(capabilities).toHaveBeenCalledExactlyOnceWith('scope');
  });
  it('does not publish a permission read from a replaced account',async()=>{
    let finish!:(v:unknown)=>void;capabilities.mockImplementation(()=>new Promise(resolve=>finish=resolve));
    const pending=TestBed.inject(CommunityCapabilitiesClient).read('scope');
    invalidateAccountWork();finish({scopeId:'scope',permissions:3,highestRolePosition:0});
    expect(await pending).toEqual({kind:'error',code:'unavailable'});
  });
  it('keeps denied or unavailable reads distinct from a permission grant',async()=>{
    capabilities.mockRejectedValue(Object.assign(new Error('Denied'),{status:403}));
    expect(await TestBed.inject(CommunityCapabilitiesClient).read('scope')).toEqual({kind:'error',code:'unavailable'});
  });
});
