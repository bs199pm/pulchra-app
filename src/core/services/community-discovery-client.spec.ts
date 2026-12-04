import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {CommunityDiscoveryClient,DISCOVERY_HOST} from './community-discovery-client';
const scope='scope_'+'a'.repeat(52);
describe('Central discovery boundary',()=>{
 const capabilities=vi.fn(),policy=vi.fn(),sync=vi.fn(),change=vi.fn(),publication=vi.fn(),get=vi.fn();
 beforeEach(()=>{
  for(const fn of [capabilities,policy,sync,change,publication,get])fn.mockReset();
  capabilities.mockResolvedValue({permissions:2**39});sync.mockResolvedValue({hasMore:false});
  policy.mockResolvedValue({listed:false,listingRevision:'0',revision:'4',policy:{enabled:true,approval:true,defaultDuration:null,defaultUses:null}});
  change.mockResolvedValue({});
  TestBed.configureTestingModule({providers:[{provide:DISCOVERY_HOST,useValue:()=>({channel:{capabilities},message:{sync},invite:{policy,change},community:{publication,get}})}]});
 });
 it('uses real unlisted revision and rejects a stale write before creating an invitation',async()=>{
  const client=TestBed.inject(CommunityDiscoveryClient);
  expect(await client.request(scope,{kind:'read_discovery_settings'})).toEqual({kind:'discovery_settings',value:{public:false,policy_revision:'0',can_manage:true,manual_admission:true}});
  expect(await client.request(scope,{kind:'set_discovery_policy',operation_id:'a'.repeat(32),expected_policy_revision:'1',public:true})).toEqual({kind:'error',code:'conflict'});
  expect(change).not.toHaveBeenCalled();expect(publication).not.toHaveBeenCalled();
 });
 it('retains both request identities after an uncertain publication and rejects an unrelated receipt',async()=>{
  const client=TestBed.inject(CommunityDiscoveryClient),op={kind:'set_discovery_policy' as const,operation_id:'a'.repeat(32),expected_policy_revision:'0',public:true};
  const quiet=vi.spyOn(console,'error').mockImplementation(()=>{});
  try{
   publication.mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce({scopeId:scope,revision:'1'}).mockResolvedValueOnce({scopeId:'other',revision:'1'});
   expect(await client.request(scope,op)).toEqual({kind:'error',code:'unavailable'});
   expect(await client.request(scope,op)).toEqual({kind:'saved',operation_id:op.operation_id,policy_revision:'1'});
   expect(change.mock.calls[1][0]).toEqual(change.mock.calls[0][0]);expect(publication.mock.calls[1][0]).toEqual(publication.mock.calls[0][0]);
   expect(await client.request(scope,op)).toEqual({kind:'error',code:'unavailable'});
  }finally{quiet.mockRestore();}
 });
 it('does not request privileged policy data for a reader or permit their mutation',async()=>{
  capabilities.mockResolvedValue({permissions:1});get.mockResolvedValue({visibility:'private'});const client=TestBed.inject(CommunityDiscoveryClient);
  expect(await client.request(scope,{kind:'read_discovery_settings'})).toEqual({kind:'discovery_settings',value:{public:false,policy_revision:null,can_manage:false,manual_admission:null}});
  expect(await client.request(scope,{kind:'set_discovery_policy',operation_id:'a'.repeat(32),expected_policy_revision:'0',public:true})).toEqual({kind:'error',code:'unauthorized'});
  expect(policy).not.toHaveBeenCalled();expect(change).not.toHaveBeenCalled();expect(publication).not.toHaveBeenCalled();
 });
});
