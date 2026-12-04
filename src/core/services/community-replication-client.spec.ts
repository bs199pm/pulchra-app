import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {SDK_REQUEST} from './standard-library-bridge';

import {CommunityReplicationClient, ReplicationOperation} from './community-replication-client';
describe('Replication policy IPC',()=>{
 it('binds save receipts and rejects policies with no resource types',async()=>{
  const op:ReplicationOperation={kind:'save_replication_policy',operation_id:'a'.repeat(64),expected_policy_revision:'1',expected_revision:'0',value:{desired_copies:2,retention_days:90,include_attachments:true,include_community_resources:false}};
  const receipt={kind:'replication_policy_saved',operation_id:op.operation_id,revision:'1',release_requested:false,exact_replay:false};
  const invoke=vi.fn(async()=>({contract:'app-api/0.5',message:{kind:'administration_response',value:receipt}}));TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:invoke}]});const client=TestBed.inject(CommunityReplicationClient);
  expect(await client.request('alpha',op)).toEqual(receipt);receipt.operation_id='b'.repeat(64);expect((await client.request('alpha',op)).kind).toBe('error');
  op.value.include_attachments=false;expect(await client.request('alpha',op)).toEqual({kind:'error',code:'invalid_input'});expect(invoke).toHaveBeenCalledTimes(2);
 });
});
