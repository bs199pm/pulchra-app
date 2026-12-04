import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {UserService} from './user.service';
import {CommunityJoinRequestsClient,JOIN_REVIEW_HOST} from './community-join-requests-client';
import {invalidateAccountWork} from './standard-library-bridge';
const scope='scope_'+'a'.repeat(52),identity='pid_'+'a'.repeat(52),device='pdev_'+'a'.repeat(52),operation='op_'+'a'.repeat(52);
const row={scopeId:scope,identityId:identity,deviceId:device,operationId:operation,verified:true,expiresAtUnixMs:null,registeredAtUnixMs:1700000000000,decision:null};
describe('Central join review adapter',()=>{
 function setup(){const host={prekey:{publish:vi.fn().mockResolvedValue({})},history:{refresh:vi.fn().mockResolvedValue({scopeId:scope,status:'initial_key_granted',recipientDevice:device})},invite:{pending:vi.fn().mockResolvedValue({requests:[row],next:1,hasMore:false,canReview:true}),policy:vi.fn().mockResolvedValue({scopeId:scope,revision:'4'}),change:vi.fn().mockResolvedValue({scopeId:scope,revision:'5'})},identity:{get:vi.fn().mockRejectedValue(Error('unpublished'))},message:{sync:vi.fn().mockResolvedValue({hasMore:false})}};TestBed.configureTestingModule({providers:[{provide:JOIN_REVIEW_HOST,useValue:host},{provide:UserService,useValue:{getUserProfile:()=>host.identity.get()}}]});return {host,client:TestBed.inject(CommunityJoinRequestsClient)};}
 it('preserves no-expiry and recorded decisions without inventing a profile',async()=>{const {host,client}=setup();expect(await client.list(scope)).toMatchObject({can_review:true,rows:[{username:identity,profile:null,expires_at_unix_ms:null,identity_created_at_unix_ms:1700000000000,decision:null}]});expect(host.invite.pending.mock.calls[0][0]).toMatchObject({includeDecided:false});host.invite.pending.mockResolvedValue({requests:[{...row,decision:false}],next:1,hasMore:false,canReview:false});expect(await client.list(scope)).toMatchObject({can_review:false,rows:[{decision:false}]});});
 it('uses the committed approval without a frontend key-delivery loop',async()=>{
  const {host,client}=setup();const decision={host_device:device,request_id:operation,identity_id:identity,device_id:device,approve:true};
  expect(await client.review(scope,decision)).toBe(true);
  expect(host.history.refresh).not.toHaveBeenCalled();
  expect(host.invite.change).toHaveBeenCalledTimes(1);
 });
 it('offers the owner device key to the reviewed bot only after approval',async()=>{
  const {host,client}=setup();const decision={host_device:device,request_id:operation,identity_id:identity,device_id:device,approve:true,botPermissions:3};
  host.invite.change.mockRejectedValueOnce(Error('denied'));vi.spyOn(console,'error').mockImplementation(()=>{});
  expect(await client.review(scope,decision)).toBe(false);
  expect(host.prekey.publish).not.toHaveBeenCalled();
  expect(await client.review(scope,decision)).toBe(true);
  expect(host.prekey.publish).toHaveBeenCalledExactlyOnceWith({scopeId:scope,requestId:host.invite.change.mock.calls[1][0].requestId,senderIdentity:identity,senderDevice:device});
 });
 it('rejects duplicate and stale-account rows',async()=>{const {host,client}=setup();host.invite.pending.mockResolvedValueOnce({requests:[row,row],next:2,hasMore:false,canReview:true});expect(await client.list(scope)).toBeNull();host.identity.get.mockImplementation(async()=>{invalidateAccountWork();throw Error('locked');});expect(await client.list(scope)).toBeNull();});
 it('keeps exact decision identity across uncertainty and repeated confirmation',async()=>{const {host,client}=setup();vi.spyOn(console,'error').mockImplementation(()=>{});host.invite.change.mockRejectedValueOnce(Error('uncertain'));const decision={host_device:device,request_id:operation,identity_id:identity,device_id:device,approve:true};expect(await client.review(scope,decision)).toBe(false);expect(await client.review(scope,decision)).toBe(true);expect(await client.review(scope,decision)).toBe(true);expect(host.invite.change.mock.calls[0]).toEqual(host.invite.change.mock.calls[1]);expect(host.invite.change.mock.calls[1]).toEqual(host.invite.change.mock.calls[2]);});
});
