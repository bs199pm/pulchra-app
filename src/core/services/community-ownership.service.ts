import {inject, Injectable, InjectionToken} from '@angular/core';
import {centralHost} from '@core/runtime/central-host.mjs';
import {accountTransition} from './standard-library-bridge';
export const OWNERSHIP_HOST=new InjectionToken<() => Pick<ReturnType<typeof centralHost>,'community'|'server'>>('OWNERSHIP_HOST',{providedIn:'root',factory:()=>centralHost});
import {newRequestId} from '@pulchra/standard-library/browser';

export interface CommunityOwnership {
  owner_id: string;
  governance_revision: string;
  can_transfer: boolean;
}

@Injectable({providedIn: 'root'})
export class CommunityOwnershipService {

  private readonly host = inject(OWNERSHIP_HOST);

  async status(community_id: string): Promise<CommunityOwnership> {
    const epoch=accountTransition,host=this.host();
    const [value,session]=await Promise.all([host.community.ownership(community_id),host.server.session()]);
    if(epoch!==accountTransition||!/^pid_[a-z2-7]{51}[aq]$/.test(value.owner)
      ||!/^[1-9][0-9]*$/.test(value.revision)||BigInt(value.revision)>9223372036854775807n){
      throw new Error('Community ownership is unavailable.');
    }
    // One current server revision; this view-model name does not add a peer clock.
    return {owner_id:value.owner,governance_revision:value.revision,can_transfer:value.ownerActive&&session.identityId===value.owner};
  }

  async transfer(community_id: string, target_member_id: string, expected: CommunityOwnership,
    authorization: string, confirmation: string): Promise<void> {
    const epoch=accountTransition,revision=Number(expected.governance_revision),host=this.host();
    if(confirmation!=='TRANSFER'||!expected.can_transfer||!Number.isSafeInteger(revision)||revision<1||String(revision)!==expected.governance_revision||!/^pid_[a-z2-7]{51}[aq]$/.test(target_member_id)||!/^[a-f0-9]{64}$/.test(authorization))throw Error('Invalid ownership transfer');
    const current=await this.status(community_id);
    if(!current.can_transfer||current.owner_id!==expected.owner_id||current.governance_revision!==expected.governance_revision||epoch!==accountTransition)throw Error('Ownership changed');
    const value=await host.community.transfer({requestId:newRequestId(),scopeId:community_id,revision,identityId:target_member_id,authorization});
    if(epoch!==accountTransition||value.revision!==String(revision+1))throw Error('Ownership transfer could not be confirmed.');
  }
}
