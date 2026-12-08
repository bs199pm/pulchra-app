import type {UserID} from '../types/id.types';
import {reportError} from '@core/services/report-error';
import {inject,Injectable,InjectionToken} from '@angular/core';
import {centralHost} from '@core/runtime/central-host.mjs';
import {accountTransition} from './standard-library-bridge';
import {newRequestId} from '@pulchra/standard-library/browser';
import {UserService, type DisplayNameStyle, type UserProfilePicture} from './user.service';
export const JOIN_REVIEW_HOST=new InjectionToken<ReturnType<typeof centralHost>>('JOIN_REVIEW_HOST',{providedIn:'root',factory:centralHost});
export interface JoinProfilePreview {
  userID?:UserID;
  display_name:string;
  display_name_style:DisplayNameStyle|null;
  profilePicture?:UserProfilePicture;
}

export interface PendingCommunityJoin {
  profile?:JoinProfilePreview|null;
  bot_channel?:string|null;
  bot_role?:{name:string;permissions:string}|null;
  host_device:string; request_id:string; identity_id:string; device_id:string; username:string;
  identity_created_at_unix_ms:number|null; expires_at_unix_ms:number|null; decision:boolean|null;
}
export interface PendingCommunityJoins {rows:readonly PendingCommunityJoin[]; can_review:boolean}
export function isPendingJoin(decision:boolean|null|undefined, expires:number|null|undefined):boolean {
 return decision===null && (expires===null || (expires!==undefined && expires>Date.now()));
}

/** One live request is sufficient for the menu indicator. No applicant profiles are needed. */
export async function firstPendingJoinExpiry(host:ReturnType<typeof centralHost>,scope:string,signal:AbortSignal):Promise<number> {
 let after=0;
 for(let pageNumber=0;pageNumber<256;pageNumber++){
  const page=await host.invite.pending({scopeId:scope,after,includeDecided:false},{signal});
  const pending=page.requests.find(row=>row.scopeId===scope && row.verified && isPendingJoin(row.decision,row.expiresAtUnixMs));
  if(pending)return pending.expiresAtUnixMs??Infinity;
  if(!page.hasMore || page.next<=after)break;
  after=page.next;
 }
 return 0;
}
export type JoinDecision = Pick<PendingCommunityJoin,'host_device'|'request_id'|'identity_id'|'device_id'> & {approve:boolean;botPermissions?:number};
@Injectable({providedIn:'root'})
export class CommunityJoinRequestsClient {
 private readonly host=inject(JOIN_REVIEW_HOST);
 private readonly profiles=inject(UserService);
 private epoch=accountTransition;
 private readonly pending=new Map<string,Parameters<ReturnType<typeof centralHost>['invite']['change']>[0]>();
 async list(scope:string):Promise<PendingCommunityJoins|null>{
  const epoch=accountTransition,rows:PendingCommunityJoin[]=[],seen=new Set<string>();let after=0,canReview=true;
  try{
   for(let i=0;i<256;i++){
    const page=await this.host.invite.pending({scopeId:scope,after,includeDecided:false});
    if(epoch!==accountTransition||page.requests.length>4||page.next!==after+page.requests.length)return null;
    canReview&&=page.canReview;
    for(const request of page.requests){
     if(request.scopeId!==scope||!request.verified||seen.has(request.operationId)||request.expiresAtUnixMs===undefined||request.registeredAtUnixMs===undefined||request.decision===undefined)return null;
     seen.add(request.operationId);
     let profile:JoinProfilePreview|null=null,username='username' in request && typeof request.username==='string' ? request.username : request.identityId;
     try {
       const applicant=await this.profiles.getUserProfile(request.identityId);
       if(applicant.userID!==request.identityId || !applicant.username || !applicant.displayName)return null;
       username=applicant.username;
       profile={userID:applicant.userID,display_name:applicant.displayName,display_name_style:applicant.displayNameStyle??null,profilePicture:applicant.profilePicture};
     } catch { /* An unpublished profile can still be reviewed by its verified applicant ID. */ }
     if(epoch!==accountTransition)return null;
     rows.push({...(request.botPermissions===undefined ? {} : {bot_channel:scope,bot_role:{name:username,permissions:String(request.botPermissions)}}),host_device:request.deviceId,request_id:request.operationId,identity_id:request.identityId,device_id:request.deviceId,username,profile,identity_created_at_unix_ms:request.registeredAtUnixMs,expires_at_unix_ms:request.expiresAtUnixMs,decision:request.decision});
    }
    if(!page.hasMore)return {rows,can_review:canReview};
    if(page.next<=after)return null;after=page.next;
   }
  }catch(error){if(epoch===accountTransition)reportError(error,'community-join-requests.central-list');}
  return null;
 }
 async review(scope:string,request:JoinDecision):Promise<boolean>{
  const epoch=accountTransition;
  if(!/^pid_[a-z2-7]{52}$/.test(request.identity_id)||!/^pdev_[a-z2-7]{52}$/.test(request.device_id)||!/^op_[a-z2-7]{52}$/.test(request.request_id)||request.host_device!==request.device_id||typeof request.approve!=='boolean')return false;
  if(this.epoch!==epoch){this.pending.clear();this.epoch=epoch;}
  const key=JSON.stringify([scope,request]);
  try{
   let input=this.pending.get(key);
   if(!input){
    if(this.pending.size>=32)return false;
    const sync=await this.host.message.sync(scope);if('hasMore' in sync&&sync.hasMore)return false;
    const policy=await this.host.invite.policy(scope),revision=Number(policy.revision);
    if(epoch!==accountTransition||policy.scopeId!==scope||!Number.isSafeInteger(revision)||revision<1)return false;
    input={requestId:newRequestId(),scopeId:scope,revision,change:{kind:'decide',identityId:request.identity_id,deviceId:request.device_id,operationId:request.request_id,approve:request.approve,...(request.botPermissions===undefined?{}:{botPermissions:request.botPermissions})}};this.pending.set(key,input);
   }
   const receipt=await this.host.invite.change(input);
   if(epoch!==accountTransition||!('revision' in receipt)||receipt.scopeId!==scope||receipt.revision!==String(input.revision+1))return false;
   if(request.approve){
    if(request.botPermissions!==undefined){
     try{
      await this.host.prekey.publish({scopeId:scope,requestId:input.requestId,senderIdentity:request.identity_id,senderDevice:request.device_id});
     }catch(error){reportError(error,'community-join-requests.bot-catalog-key');}
     if(epoch!==accountTransition)return false;
    }

   }
   // Keep the bounded identity until account transition: repeated confirmations
   // of the same displayed decision reuse the already committed host receipt.
   return true;
  }catch(error){if(epoch===accountTransition)reportError(error,'community-join-requests.central-review');return false;}
 }
}
