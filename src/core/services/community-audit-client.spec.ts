import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {ADMIN_HOST} from './community-admin-client';
import {CommunityAuditClient} from './community-audit-client';

describe('Central community history',()=>{
  const read=vi.fn();
  const item={actor:'pid_'+'a'.repeat(52),operation:'op_'+'b'.repeat(52),action:'invite.create',target:'Invitation',acceptedMs:'1000'};
  beforeEach(()=>{read.mockReset();TestBed.configureTestingModule({providers:[{provide:ADMIN_HOST,useValue:()=>({audit:{read}})}]});});
  it('reads authorized pages and applies the actor and category filters',async()=>{
    read.mockResolvedValueOnce({items:[{...item,action:'channel.create'}],next:'42'}).mockResolvedValueOnce({items:[item],next:null});
    const result=await TestBed.inject(CommunityAuditClient).read('scope',{actor_id:item.actor,category:'invites'});
    expect(read.mock.calls).toEqual([['scope',null],['scope','42']]);
    expect(result).toMatchObject({kind:'audit',total_matches:1,rows:[{actor_id:item.actor,acceptedMs:1000,target_label:'Invitation'}]});
  });
  it('surfaces revoked access and rejects invalid identities',async()=>{
    const service=TestBed.inject(CommunityAuditClient);
    read.mockRejectedValue({status:403});
    expect(await service.read('scope',{actor_id:null,category:'all'})).toEqual({kind:'error',code:'unauthorized'});
    expect(await service.read('scope',{actor_id:'bad',category:'all'})).toEqual({kind:'error',code:'invalid_input'});
    expect(read).toHaveBeenCalledTimes(1);
  });
});
