import {Injectable,InjectionToken,inject} from '@angular/core';
import {centralHost} from '@core/runtime/central-host.mjs';
import {accountTransition} from './standard-library-bridge';
import {reportError} from './report-error';
import type {CommunityAdminErrorCode} from '@core/interfaces/community-admin-api';

export const READ_SCOPE_CAPABILITIES=new InjectionToken<ReturnType<typeof centralHost>['channel']['capabilities']>('READ_SCOPE_CAPABILITIES',{providedIn:'root',factory:()=> (scope,options)=>centralHost().channel.capabilities(scope,options)});

export type ManagementCapabilities = {kind:'capabilities';effective_permissions:string;policy_revision:string} | {kind:'error';code:CommunityAdminErrorCode};

/** Presentation hint from current server authority. Every write is authorized again. */
@Injectable({providedIn:'root'})
export class CommunityCapabilitiesClient {
  private readonly capabilities=inject(READ_SCOPE_CAPABILITIES);
  async read(communityId:string):Promise<ManagementCapabilities>{
    const session=accountTransition;
    try {
      const value=await this.capabilities(communityId);
      if(session!==accountTransition)return {kind:'error',code:'unavailable'};
      return {kind:'capabilities',effective_permissions:String(value.permissions),policy_revision:value.communityRevision};
    }catch(caughtError){
      if(session===accountTransition)reportError(caughtError,'community-capabilities-client.ts:read');
      return {kind:'error',code:'unavailable'};
    }
  }
}
