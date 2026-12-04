import {inject,Injectable,InjectionToken} from '@angular/core';
import {centralHost} from '@core/runtime/central-host.mjs';
import {accountTransition} from './standard-library-bridge';
import {CentralHostError,newRequestId} from '@pulchra/standard-library/browser';
import {reportError} from './report-error';
import type {CommunityAdminErrorCode} from '@core/interfaces/community-admin-api';
export interface DiscoverySettings {public:boolean|null;policy_revision:string|null;can_manage:boolean;manual_admission:boolean|null}
export type DiscoveryOperation={kind:'read_discovery_settings'}|{kind:'set_discovery_policy';public:boolean;operation_id:string;expected_policy_revision:string};
export type DiscoveryResult={kind:'discovery_settings';value:DiscoverySettings}|{kind:'saved';operation_id:string;policy_revision:string}|{kind:'error';code:CommunityAdminErrorCode};
export const DISCOVERY_HOST=new InjectionToken<typeof centralHost>('DISCOVERY_HOST',{providedIn:'root',factory:()=>centralHost});
type Host=ReturnType<typeof centralHost>;
type Pending={epoch:typeof accountTransition;fingerprint:string;invite:Parameters<Host['invite']['change']>[0]|null;publication:Parameters<Host['community']['publication']>[0]};
const decimal=(v:string)=>/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=BigInt(Number.MAX_SAFE_INTEGER);
@Injectable({providedIn:'root'})
export class CommunityDiscoveryClient {
 private readonly host=inject(DISCOVERY_HOST);
 private pending:Pending|null=null;
 async request(id:string,op:DiscoveryOperation):Promise<DiscoveryResult>{
  const epoch=accountTransition,host=this.host();
  if(!/^scope_[a-z2-7]{51}[aq]$/.test(id))return {kind:'error',code:'unavailable'};
  try{
   if(op.kind==='read_discovery_settings'){
    const capabilities=await host.channel.capabilities(id);
    const canManage=(BigInt(capabilities.permissions)&(1n<<39n))!==0n;
    let value:DiscoverySettings;
    if(canManage){
     const state=await host.invite.policy(id);
     value={public:state.listed,policy_revision:state.listingRevision,can_manage:true,manual_admission:!!state.policy?.enabled&&!!state.policy.approval};
    }else{
     const community=await host.community.get(id);
     value={public:community.visibility==='public'?true:community.visibility==='private'?false:null,policy_revision:null,can_manage:false,manual_admission:null};
    }
    return epoch===accountTransition?{kind:'discovery_settings',value}:{kind:'error',code:'unavailable'};
   }
   if(!/^[a-f0-9]{32}$/.test(op.operation_id)||!decimal(op.expected_policy_revision))return {kind:'error',code:'unavailable'};
   const fingerprint=JSON.stringify([id,op]);
   if(this.pending?.epoch!==epoch||this.pending.fingerprint!==fingerprint){
    const capabilities=await host.channel.capabilities(id);
    if((BigInt(capabilities.permissions)&(1n<<39n))===0n)return {kind:'error',code:'unauthorized'};
    await host.message.sync(id);
    const state=await host.invite.policy(id);
    if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
    if(state.listingRevision!==op.expected_policy_revision)return {kind:'error',code:'conflict'};
    if(op.public&&(!state.policy?.enabled||!state.policy.approval))return {kind:'error',code:'unauthorized'};
    const invite=op.public?{requestId:newRequestId(),scopeId:id,revision:Number(state.revision),change:{kind:'create' as const,automatic:false,duration:state.policy!.defaultDuration,maxUses:state.policy!.defaultUses}}:null;
    this.pending={epoch,fingerprint,invite,publication:{requestId:op.operation_id,scopeId:id,revision:Number(op.expected_policy_revision),listed:op.public,inviteRequestId:invite?.requestId??null}};
   }
   const pending=this.pending;
   if(pending.invite)await host.invite.change(pending.invite);
   if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
   const receipt=await host.community.publication(pending.publication);
   if(epoch!==accountTransition||receipt.scopeId!==id||receipt.revision!==String(Number(op.expected_policy_revision)+1))return {kind:'error',code:'unavailable'};
   return {kind:'saved',operation_id:op.operation_id,policy_revision:receipt.revision};
  }catch(error){
   reportError(error,'community-discovery-client:central');
   return {kind:'error',code:error instanceof CentralHostError&&error.status===403?'unauthorized':'unavailable'};
  }
 }
}
