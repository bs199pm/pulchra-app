import {TestBed} from '@angular/core/testing';
import {CommunityJoinRequestsClient, JOIN_REVIEW_HOST} from './community-join-requests-client';

import {UserService} from './user.service';
import {defaultAvatarColor} from '../utils/profile-color';

describe('central pending join pagination',()=>{
  const scope='scope_'+'a'.repeat(52);
  it('keeps verified identity previews and follows bounded pages for the same scope',async()=>{
    const row={scopeId:scope,verified:true,operationId:'op_'+'a'.repeat(52),identityId:'pid_'+'a'.repeat(52),deviceId:'pdev_'+'a'.repeat(52),expiresAtUnixMs:null,registeredAtUnixMs:null,decision:null};
    const pending=vi.fn().mockResolvedValueOnce({requests:[row],next:1,hasMore:true,canReview:true}).mockResolvedValue({requests:[],next:1,hasMore:false,canReview:true});
    const host={invite:{pending}};
    const profilePicture={backgroundColor:defaultAvatarColor(row.identityId),imageMediaID:'blob_'+'b'.repeat(52)};
    const profiles={getUserProfile:vi.fn().mockResolvedValue({userID:row.identityId,username:'River',displayName:'River',profilePicture})};
    TestBed.configureTestingModule({providers:[{provide:UserService,useValue:profiles},{provide:JOIN_REVIEW_HOST,useValue:host}]});
    const client=TestBed.inject(CommunityJoinRequestsClient);
    expect(await client.list(scope)).toMatchObject({can_review:true,rows:[{request_id:row.operationId,profile:{display_name:'River',profilePicture},expires_at_unix_ms:null}]});
    expect(pending.mock.calls).toEqual([[{scopeId:scope,after:0,includeDecided:false}],[{scopeId:scope,after:1,includeDecided:false}]]);
    pending.mockResolvedValueOnce({requests:[{...row,scopeId:'other'}],next:1,hasMore:false,canReview:true});
    expect(await client.list(scope)).toBeNull();
    pending.mockResolvedValueOnce({requests:[row],next:0,hasMore:true,canReview:true});
    expect(await client.list(scope)).toBeNull();
  });
});
