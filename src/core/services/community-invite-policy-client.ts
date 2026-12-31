import {reportError} from '@core/services/report-error';
import {inject,Injectable,InjectionToken} from '@angular/core';
import {centralHost} from '@core/runtime/central-host.mjs';
import {accountTransition} from './standard-library-bridge';
import type {CommunityAdminErrorCode} from '@core/interfaces/community-admin-api';
export const INVITE_POLICY_HOST=new InjectionToken<ReturnType<typeof centralHost>>('INVITE_POLICY_HOST',{providedIn:'root',factory:centralHost});
export interface InvitePolicy {enabled:boolean;allow_approval_required:boolean;allow_automatic:boolean;maximum_duration_ms:number|null;maximum_uses:number|null;default_duration_ms:number|null;default_uses:number|null;allow_no_expiry:boolean;allow_unlimited_uses:boolean}
export interface InvitePolicyState {value:InvitePolicy;policy_revision:string;can_manage:boolean;public:boolean|null;listing_revision?:string}
export type InvitePolicyOperation={kind:'read_invite_policy'}|{kind:'set_invite_policy';operation_id:string;expected_policy_revision:string;value:InvitePolicy;make_private:boolean;expected_listing_revision?:string};
export type InvitePolicyResult=({kind:'invite_policy'}&InvitePolicyState)|{kind:'saved';operation_id:string;policy_revision:string;exact_replay?:boolean}|{kind:'error';code:CommunityAdminErrorCode};
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const decimal=(v:unknown):v is string=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
export function validInvitePolicy(v:unknown):v is InvitePolicy {
 if(!record(v)||!['enabled','allow_approval_required','allow_automatic','allow_no_expiry','allow_unlimited_uses'].every(k=>typeof v[k]==='boolean')||(v['enabled']&&!v['allow_approval_required']&&!v['allow_automatic']))return false;
 for(const [max,def,allow] of [['maximum_duration_ms','default_duration_ms','allow_no_expiry'],['maximum_uses','default_uses','allow_unlimited_uses']]){
  const m=v[max],d=v[def];if(![m,d].every(n=>n===null||(Number.isSafeInteger(n)&&Number(n)>0))||(!v[allow]&&(m===null||d===null))||(m!==null&&d!==null&&Number(d)>Number(m)))return false;
 }
 return true;
}
export function invitePermitted(p:InvitePolicy,automatic:boolean,issued:number,expiry:number|null,uses:number|null):boolean {
 return p.enabled&&(automatic?p.allow_automatic:p.allow_approval_required)&&(expiry===null?p.allow_no_expiry:expiry>issued&&(p.maximum_duration_ms===null||expiry-issued<=p.maximum_duration_ms))&&(uses===null?p.allow_unlimited_uses:uses>0&&(p.maximum_uses===null||uses<=p.maximum_uses));
}
@Injectable({providedIn:'root'})
export class CommunityInvitePolicyClient {
 private readonly host=inject(INVITE_POLICY_HOST);
 async request(id:string,op:InvitePolicyOperation):Promise<InvitePolicyResult>{
  const session=accountTransition;
  if(op.kind==='set_invite_policy'&&(!validInvitePolicy(op.value)||!decimal(op.expected_policy_revision)||!Number.isSafeInteger(Number(op.expected_policy_revision))||Number(op.expected_policy_revision)<1||!/^[a-f0-9]{64}$/.test(op.operation_id)))return {kind:'error',code:'invalid_input'};
  try{
   if(op.kind==='read_invite_policy'){
    const state=await this.host.invite.policy(id);
    if(session!==accountTransition||state.scopeId!==id||!decimal(state.revision))return {kind:'error',code:'unavailable'};
    const p=state.policy;
    const numberOrInvalid=(value:number|null|undefined):number|null=>value===undefined?NaN:value;
    const milliseconds=(value:number|null|undefined)=>value===null?null:numberOrInvalid(value)!*1000;
    // An absent policy disables joining. These editable defaults grant nothing
    // until the owner explicitly saves through the signed host operation.
    const value:InvitePolicy=p?{enabled:p.enabled,allow_approval_required:p.approval,allow_automatic:p.automatic,maximum_duration_ms:milliseconds(p.maxDuration),maximum_uses:numberOrInvalid(p.maxUses),default_duration_ms:milliseconds(p.defaultDuration),default_uses:numberOrInvalid(p.defaultUses),allow_no_expiry:p.noExpiry,allow_unlimited_uses:p.unlimited}:{enabled:false,allow_approval_required:true,allow_automatic:false,maximum_duration_ms:null,maximum_uses:null,default_duration_ms:86400000,default_uses:1,allow_no_expiry:true,allow_unlimited_uses:true};
    if(!validInvitePolicy(value))return {kind:'error',code:'unavailable'};
    return {kind:'invite_policy',value,policy_revision:state.revision,can_manage:state.canManage,public:state.listed,listing_revision:state.listingRevision};
   }
   if(op.make_private&&(!op.expected_listing_revision||!decimal(op.expected_listing_revision)||!Number.isSafeInteger(Number(op.expected_listing_revision))||Number(op.expected_listing_revision)<1))return {kind:'error',code:'invalid_input'};
   const p=op.value;
   if([p.maximum_duration_ms,p.default_duration_ms].some(v=>v!==null&&v%1000!==0))return {kind:'error',code:'invalid_input'};
   const seconds=(v:number|null)=>v===null?null:v/1000;
   const receipt=await this.host.invite.change({requestId:op.operation_id.slice(0,32),scopeId:id,revision:Number(op.expected_policy_revision),...(op.make_private?{withdrawListingRevision:Number(op.expected_listing_revision)}:{}),change:{kind:'policy',enabled:p.enabled,approval:p.allow_approval_required,automatic:p.allow_automatic,maxDuration:seconds(p.maximum_duration_ms),maxUses:p.maximum_uses,defaultDuration:seconds(p.default_duration_ms),defaultUses:p.default_uses,noExpiry:p.allow_no_expiry,unlimited:p.allow_unlimited_uses}});
   if(session!==accountTransition||!('revision' in receipt)||receipt.scopeId!==id||!receipt.revision||!decimal(receipt.revision)||!Number.isSafeInteger(Number(receipt.revision))||BigInt(receipt.revision)<=BigInt(op.expected_policy_revision))return {kind:'error',code:'unavailable'};
   // The host returns the same receipt on replay; the UI needs only confirmed
   // success, not an invented indication of whether this call committed it.
   return {kind:'saved',operation_id:op.operation_id,policy_revision:receipt.revision};
  }catch(caughtError){
   if(session!==accountTransition)return {kind:'error',code:'unavailable'};
   reportError(caughtError,'community-invite-policy.central');
   if(op.kind==='set_invite_policy'&&typeof caughtError==='object'&&caughtError!==null&&'status' in caughtError&&caughtError.status===403){
    try{const current=await this.host.invite.policy(id);if(session!==accountTransition)return {kind:'error',code:'unavailable'};if(!current.canManage)return {kind:'error',code:'unauthorized'};if(current.revision!==op.expected_policy_revision)return {kind:'error',code:'conflict'};}catch{/* A hidden/failed read cannot prove the rejection reason. */}
   }
   return {kind:'error',code:'unavailable'};
  }
 }
}
