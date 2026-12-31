import {jsonByteLength} from '@core/services/sdk-json';
import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/browser';
import {accountTransition} from './standard-library-bridge';
import {reportError} from '@core/services/report-error';
import {inject, Injectable, InjectionToken} from '@angular/core';
export const COMMUNITY_OFFENCES_API = new InjectionToken<ReturnType<typeof centralHost>['offences']>('COMMUNITY_OFFENCES_API', {providedIn:'root',factory:()=>({read:(...args)=>centralHost().offences.read(...args),change:(...args)=>centralHost().offences.change(...args)})});

import {ModerationDefinition, ModerationOperation, ModerationResult} from '@core/interfaces/community-moderation-api';
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^(?:[0-9a-f]{64}|(?:offence|template)_[a-z2-7]{51}[aq])$/.test(v);
const decimal = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(v) && BigInt(v) <= 9223372036854775807n;
const version = (v: unknown): v is string => decimal(v) && v !== '0';
const text = (v: unknown, max: number): v is string => typeof v === 'string' && new TextEncoder().encode(v).length <= max;
const duration = (v: unknown) => v === null || decimal(v) && BigInt(v) >= 60n && BigInt(v) <= 31536000n;
export function isModerationDefinition(v: unknown): v is ModerationDefinition {
  if (!record(v) || !id(v['id']) || !version(v['version']) || !text(v['name'], 128) || !v['name'].trim() || !text(v['description'], 2048) || typeof v['enabled'] !== 'boolean' || !record(v['details'])) return false;
  const d = v['details'];
  if (d['kind'] === 'offence') return Array.isArray(d['targets']) && d['targets'].length > 0 && d['targets'].length <= 4
    && d['targets'].every(t => ['member', 'post', 'attachment', 'channel'].includes(t)) && new Set(d['targets']).size === d['targets'].length
    && (d['default'] === null || record(d['default']) && id(d['default']['id']) && version(d['default']['version']));
  if (d['kind'] !== 'default' || !text(d['public_reason'], 2048) || !text(d['private_guidance'], 4096) || !record(d['action'])) return false;
  const a = d['action'];
  if (['warning', 'hide_content', 'request_suspension', 'request_removal'].includes(String(a['kind']))) return true;
  if (a['kind'] === 'channel_ban') return (typeof a['channel']==='string'&&/^scope_[a-z2-7]{51}[aq]$/.test(a['channel'])) && duration(a['duration_seconds']);
  return a['kind'] === 'restriction' && decimal(a['denied']) && BigInt(a['denied']) > 0n && BigInt(a['denied']) < (1n << 40n)
    && duration(a['duration_seconds']) && (a['channel'] === null || (typeof a['channel']==='string'&&/^scope_[a-z2-7]{51}[aq]$/.test(a['channel'])));
}
function definitionId(value:string,kind:'offence'|'default'):string {
 const prefix=kind==='offence'?'offence_':'template_';
 if(value.startsWith(prefix)&&/^[a-z2-7]{51}[aq]$/.test(value.slice(prefix.length)))return value;
 if(!/^[0-9a-f]{64}$/.test(value))throw Error('Invalid offence identifier');
 let bits=0,buffer=0,result=prefix;const alphabet='abcdefghijklmnopqrstuvwxyz234567';
 for(let i=0;i<value.length;i+=2){buffer=(buffer<<8)|parseInt(value.slice(i,i+2),16);bits+=8;while(bits>=5){bits-=5;result+=alphabet[(buffer>>>bits)&31];}buffer&=(1<<bits)-1;}
 if(bits)result+=alphabet[(buffer<<(5-bits))&31];return result;
}
const counter=(value:string):number=>{const n=Number(value);if(!Number.isSafeInteger(n)||n<1||String(n)!==value)throw Error('Invalid definition version');return n;};
@Injectable({providedIn: 'root'})
export class CommunityModerationClient {
 private readonly api=inject(COMMUNITY_OFFENCES_API);
 private epoch=accountTransition;
 private readonly continuations=new Map<string,{contents:string;offset:number;revision:string}>();
 private readonly attempts=new Map<string,{fingerprint:string;requestId:string}>();
 async request(communityId:string,operation:ModerationOperation):Promise<ModerationResult>{
  const epoch=accountTransition;
  if(this.epoch!==epoch){this.epoch=epoch;this.attempts.clear();this.continuations.clear();}
  try{
   if(!/^scope_[a-z2-7]{51}[aq]$/.test(communityId)||jsonByteLength(operation)>16384)return {kind:'error',code:'invalid_input'};
   const kind=operation.kind==='save'?operation.value.details.kind:operation.definition_kind;
   // Private punishment defaults require a separate reviewer-only contract. Never
   // put their private guidance into the all-member encrypted offence stream.

   if(operation.kind==='save'){
    if(!isModerationDefinition(operation.value))return {kind:'error',code:'invalid_input'};
    const v=operation.value;
    if(BigInt(v.version)!==BigInt(operation.expected_version??'0')+1n)return {kind:'error',code:'conflict'};
    const fingerprint=JSON.stringify([communityId,operation]);let pending=this.attempts.get(operation.operation_id);
    if(pending&&pending.fingerprint!==fingerprint)return {kind:'error',code:'conflict'};
    if(!pending){if(this.attempts.size>=128)return {kind:'error',code:'limit'};pending={fingerprint,requestId:newRequestId()};this.attempts.set(operation.operation_id,pending);}
    if(v.details.kind==='default'){
     const saved=await centralHost().punishmentTemplates.change({requestId:pending.requestId,scopeId:communityId,revision:counter(operation.expected_policy_revision),definition:{id:definitionId(v.id,kind),version:counter(v.version),name:v.name,description:v.description,enabled:v.enabled,action:v.details.action,publicReason:v.details.public_reason,privateGuidance:v.details.private_guidance}});
     if(epoch!==accountTransition)return {kind:'error',code:'unauthorized'};
     if(saved.status!=='saved')return {kind:'error',code:'commit_ambiguous'};
     return {kind:'saved',operation_id:operation.operation_id,catalog_revision:operation.expected_catalog_revision,version:saved.version,exact_replay:false};
    }
    const saved=await this.api.change({requestId:pending.requestId,scopeId:communityId,revision:counter(operation.expected_policy_revision),definition:{id:definitionId(v.id,kind),version:counter(v.version),name:v.name,description:v.description,enabled:v.enabled,targets:v.details.targets,...(v.details.default ? {defaultTemplate:{id:definitionId(v.details.default.id,'default'),version:counter(v.details.default.version)}} : {})}});
    if(epoch!==accountTransition)return {kind:'error',code:'unauthorized'};
    return {kind:'saved',operation_id:operation.operation_id,catalog_revision:saved.revision,version:v.version,exact_replay:false};
   }
   let value:{scopeId:string;revision:string};
   let rows:ModerationDefinition[];
   if(kind==='default'){
    const templates=centralHost().punishmentTemplates;
    const page=operation.kind==='read_version'?await templates.version(communityId,definitionId(operation.reference.id,kind),counter(operation.reference.version)):await templates.read(communityId);
    value=page;rows=page.items.map(row=>({id:row.id,version:String(row.version),name:row.name,description:row.description,enabled:row.enabled,details:{kind:'default',action:row.action.kind==='restriction'?{...row.action,channel:row.action.channel??null,duration_seconds:row.action.duration_seconds??null}:row.action.kind==='channel_ban'?{...row.action,duration_seconds:row.action.duration_seconds??null}:row.action,public_reason:row.publicReason,private_guidance:row.privateGuidance}}));
   }else{
    const page=await this.api.read(communityId);
    value=page;rows=page.items.map(row=>({id:row.id,version:String(row.version),name:row.name,description:row.description,enabled:row.enabled,details:{kind:'offence',targets:row.targets as ('member'|'post'|'attachment'|'channel')[],default:row.defaultTemplate ? {id:row.defaultTemplate.id,version:String(row.defaultTemplate.version)} : null}}));
   }
   if(epoch!==accountTransition)return {kind:'error',code:'unauthorized'};
   if(value.scopeId!==communityId||rows.length>128)throw Error('Invalid moderation catalog');
   if(!rows.every(isModerationDefinition)||new Set(rows.map(row=>row.id)).size!==rows.length)throw Error('Invalid offence definitions');
   if(operation.kind==='read_version'){
    const row=rows.find(row=>row.id===definitionId(operation.reference.id,kind)&&row.version===operation.reference.version);
    return row?{kind:'version',value:row}:{kind:'error',code:'conflict'};
   }
   if(!Number.isInteger(operation.limit)||operation.limit<1||operation.limit>100)return {kind:'error',code:'invalid_input'};
   const selected=rows.filter(row=>operation.enabled===null||row.enabled===operation.enabled).sort((a,b)=>a.id.localeCompare(b.id));
   // Host reads include the entire catalog. Check the visible versions and links on each page.
   const contents=JSON.stringify([communityId,kind,operation.enabled,selected.map(row=>[row.id,row.version,row.details.kind==='offence'?row.details.default:null])]);
   const prior=operation.cursor?this.continuations.get(operation.cursor):undefined;
   if(operation.cursor&&prior?.contents!==contents)return {kind:'error',code:'conflict'};
   const start=prior?.offset??0,next=start+operation.limit,revision=prior?.revision??value.revision;
   const cursor=next<selected.length?newRequestId():null;
   if(cursor){
    if(this.continuations.size>=32)this.continuations.delete(this.continuations.keys().next().value!);
    this.continuations.set(cursor,{contents,offset:next,revision});
   }
   return {kind:'page',definition_kind:kind,catalog_revision:revision,policy_revision:revision,next_cursor:cursor,rows:selected.slice(start,next)};
  }catch(error){reportError(error,'community-moderation:central');const status=(error as {status?:number}).status;return {kind:'error',code:status===403?'unauthorized':status===409?'conflict':status===429?'limit':'unavailable'};}
 }
}
