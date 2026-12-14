import {reportError} from '@core/services/report-error';
import {inject, Injectable} from '@angular/core';
import {accountTransition} from './standard-library-bridge';
import {ADMIN_HOST} from './community-admin-client';

import {CommunityAdminErrorCode} from '@core/interfaces/community-admin-api';

export interface CleanupRequest {
  recurring?: boolean;
  kind: 'request_cleanup'; operation_id: string; expected_policy_revision: string;
  kinds: number; channel_id: string | null; requested_ms: string; older_than_days: number | null;
}
export interface CleanupSettings {kind: 'cleanup'; policy_revision: string; observed_ms: string; channels: {id: string; name: string}[]; retention_days?: Record<string, number | null>}
type Result = CleanupSettings | {kind: 'saved'; operation_id: string} | {kind: 'error'; code: CommunityAdminErrorCode};
@Injectable({providedIn: 'root'})
export class CommunityCleanupClient {
  private readonly host = inject(ADMIN_HOST);
  async request(community: string, operation: CleanupRequest | {kind: 'read_cleanup'} | {kind: 'read_channel_retention'; channel_id: string}): Promise<Result> {
    const epoch=accountTransition;
    try {
      let result: Result;
      if(operation.kind==='read_channel_retention'){
        const policy=await this.host().channel.retention(operation.channel_id);
        if(policy.days===undefined)throw Error('Incomplete retention policy');
        if(!policy.canManage)return {kind:'error',code:'unauthorized'};
        result={kind:'cleanup',policy_revision:policy.scopeRevision,observed_ms:'0',channels:[],retention_days:{[operation.channel_id]:policy.days}};
      }else if(operation.kind==='read_cleanup'){
        const authority=await this.host().channel.capabilities(community);
        const required=(1n<<39n)|(1n<<37n);
        if((BigInt(authority.permissions)&required)!==required)return {kind:'error',code:'unauthorized'};
        const channels:CleanupSettings['channels']=[];let after=0;
        for(let i=0;i<4096;i++){
          const page=await this.host().channel.list({parentScopeId:community,after});
          for(const row of page.channels){if(row.keyStatus!=='available')throw Error('Channel keys are pending');channels.push({id:row.scopeId,name:row.name});}
          if(channels.length>4096)throw Error('Channel catalog exceeds bound');
          if(!page.hasMore)break;
          if(page.next<=after||i===4095)throw Error('Invalid channel continuation');after=page.next;
        }
        result={kind:'cleanup',policy_revision:authority.communityRevision,observed_ms:'0',channels};
      }else{
        const revision=Number(operation.expected_policy_revision);
        if(!/^[0-9a-f]{32}$/.test(operation.operation_id)||!Number.isSafeInteger(revision)||revision<1)return {kind:'error',code:'invalid_input'};
        if(operation.recurring){
          if(!operation.channel_id)return {kind:'error',code:'invalid_input'};
          await this.host().channel.setRetention({requestId:operation.operation_id,scopeId:operation.channel_id,revision,days:operation.older_than_days});
        }else{
          await this.host().cleanup.prepare({requestId:operation.operation_id,communityId:community,scopeId:operation.channel_id??community,expectedRevision:revision,kinds:operation.kinds,olderThanDays:operation.older_than_days,allChannels:operation.channel_id===null});
          if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
          await this.host().cleanup.submit({requestId:operation.operation_id});
        }
        result={kind:'saved',operation_id:operation.operation_id};
      }
      return epoch===accountTransition?result:{kind:'error',code:'unavailable'};
    }catch(error){
      if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
      const status=(error as {status?:number}).status;
      if(status===403)return {kind:'error',code:'unauthorized'};
      if(status===409)return {kind:'error',code:'conflict'};
      reportError(error,'community-cleanup.central');return {kind:'error',code:'unavailable'};
    }
  }
}
