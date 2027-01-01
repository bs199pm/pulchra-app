import {jsonByteLength} from '@core/services/sdk-json';
import {administrationRequest, administrationResponse} from './administration-codec';
import {reportError} from '@core/services/report-error';
import {isRoleIcon, roleIconUrl} from '../interfaces/role-icon';
import {inject, Injectable, InjectionToken} from '@angular/core';
import {centralHost} from '@core/runtime/central-host.mjs';
import {accountTransition} from './standard-library-bridge';
import {newRequestId} from '@pulchra/standard-library/browser';
export const ADMIN_HOST=new InjectionToken<typeof centralHost>('ADMIN_HOST',{providedIn:'root',factory:()=>centralHost});
import {centralId,embedIdentityHex,embedProfileId} from '../utils/uuid.utils';
import {currentRoleAccess} from './current-role-access';
export function newCentralRoleId():string{return centralId('role_',crypto.getRandomValues(new Uint8Array(32)));}
const safeCounter=(value:string|number):number=>{const n=Number(value);if(!Number.isSafeInteger(n)||n<0||String(n)!==String(value))throw Error('Unsafe central counter');return n;};
export interface MemberRoleOptions {
  revision: string;
  options: {id: string; name: string; revision: string; assigned: boolean; managed: boolean; iconUrl: string | null}[];
}
function canAssignMemberRoles(mask: string, viewer: string, member: string, owner: string, rank: number, highest: number) {
  if ((BigInt(mask) & (1n << 20n)) === 0n) return false;
  if (member === owner) return viewer === owner && highest === 0xffffffff;
  return viewer !== member && rank < highest;
}
import {SDK_REQUEST} from './standard-library-bridge';

import {COMMUNITY_ADMIN_ERRORS, COMMUNITY_PERMISSION_MASK, CommunityRole, CommunityAssignmentOperation, CommunityRoleOperation, CommunityRoleResult, CommunityMember, CommunityMemberOperation, CommunityMemberResult, CommunityAdminOperation, CommunityAdminResult, CommunityAccessOperation, CommunityAccessResult, CommunityAccessPage, OverwriteSubject, OverwriteRow} from '@core/interfaces/community-admin-api';

const decimal = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(v) && BigInt(v) <= 18446744073709551615n;
const permissions = (v: unknown): v is string => decimal(v) && (BigInt(v) & ~COMMUNITY_PERMISSION_MASK) === 0n;
const id = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const position = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 4294967295;
const role = (v: unknown): v is CommunityRole => record(v) && id(v['id'])
  && ['custom', 'bot', 'everyone', 'member', 'moderator', 'administrator', 'owner'].includes(String(v['kind']))
  && typeof v['name'] === 'string' && new TextEncoder().encode(v['name']).length <= 128
  && typeof v['description'] === 'string' && new TextEncoder().encode(v['description']).length <= 2048
  && (v['color'] === null || typeof v['color'] === 'string' && /^#[0-9a-fA-F]{6}$/.test(v['color']))
  && (v['icon_image'] == null || isRoleIcon(v['icon_image']))
  && position(v['position']) && permissions(v['permissions']) && decimal(v['revision'])
  && typeof v['mentionable'] === 'boolean' && typeof v['display_separately'] === 'boolean';

export function isCommunityRoleResult(v: unknown): v is CommunityRoleResult {
  if (!record(v)) return false;
  if (v['kind'] === 'error') return typeof v['code'] === 'string' && Object.hasOwn(COMMUNITY_ADMIN_ERRORS, v['code']);
  if (v['kind'] === 'saved') return id(v['operation_id']) && decimal(v['policy_revision']) && typeof v['exact_replay'] === 'boolean';
  if (v['kind'] !== 'roles' || !Array.isArray(v['rows']) || !v['rows'].every(role)) return false;
  const rows = v['rows'];
  return new Set(rows.map(row => row.id)).size === rows.length
    && rows.every((row, i) => i === 0 || row.position > rows[i - 1].position)
    && decimal(v['policy_revision']) && decimal(v['governance_revision']) && typeof v['can_manage'] === 'boolean'
    && position(v['highest_position']) && permissions(v['delegable_permissions']);
}

const member = (v: unknown): v is CommunityMember => record(v) && id(v['id'])
  && (v['admission_record'] == null || record(v['admission_record']) && id(v['admission_record']['event_id']) && (v['admission_record']['proposed_at_ms'] === null || decimal(v['admission_record']['proposed_at_ms']) && BigInt(v['admission_record']['proposed_at_ms']) > 0n && BigInt(v['admission_record']['proposed_at_ms']) <= 8640000000000000n))
  && typeof v['display_name'] === 'string' && new TextEncoder().encode(v['display_name']).length <= 128
  && ['active', 'suspended', 'removed'].includes(String(v['state'])) && typeof v['can_assign_roles'] === 'boolean' && (v['punishment_block_reason'] == null || ['self', 'owner'].includes(String(v['punishment_block_reason'])))
  && (v['can_block_ip'] === undefined || typeof v['can_block_ip'] === 'boolean')
  && (v['can_remove'] === undefined || typeof v['can_remove'] === 'boolean')
  && (v['banned'] === undefined || typeof v['banned'] === 'boolean')
  && Array.isArray(v['assignments']) && v['assignments'].length <= 32
  && v['assignments'].every(a => record(a) && id(a['role_id']) && decimal(a['revision']) && BigInt(a['revision']) > 0n)
  && new Set(v['assignments'].map(a => a['role_id'])).size === v['assignments'].length;
export function isCommunityAdminResult(v: unknown): v is CommunityAdminResult {
  if (isCommunityRoleResult(v) || isCommunityAccessResult(v)) return true;
  if (!record(v) || v['kind'] !== 'members' || !Array.isArray(v['rows']) || v['rows'].length > 100 || !v['rows'].every(member)) return false;
  return new Set(v['rows'].map(row => row.id)).size === v['rows'].length
    && (v['next_cursor'] === null || typeof v['next_cursor'] === 'string' && /^page_v05-[1-9][0-9]{0,19}$/.test(v['next_cursor']))
    && typeof v['total_matches'] === 'number' && Number.isInteger(v['total_matches']) && v['total_matches'] >= v['rows'].length && v['total_matches'] <= 1024
    && decimal(v['policy_revision']) && decimal(v['governance_revision']) && position(v['highest_position']) && permissions(v['delegable_permissions']);
}

@Injectable({providedIn: 'root'})
export class CommunityAdminClient {
  private readonly invoke = inject(SDK_REQUEST);
  private readonly host=inject(ADMIN_HOST);
  private epoch=accountTransition;
  private memberScan?: {epoch:number;scope:string;cursor:string;owner:string;total:number;
    snapshot:Awaited<ReturnType<CommunityAdminClient['roleCatalog']>>};
  private readonly pending=new Map<string,{fingerprint:string;input:Parameters<ReturnType<typeof centralHost>['roles']['change']>[0]|Parameters<ReturnType<typeof centralHost>['member']['remove']>[0]|Parameters<ReturnType<typeof centralHost>['channel']['access']>[0]|Parameters<ReturnType<typeof centralHost>['channel']['setPlacement']>[0]}>();
  private async roleCatalog(scope:string,sync=true){
    const epoch=accountTransition;
    if(sync){for(let i=0;i<8;i++){const page=await this.host().message.sync(scope,{catchUp:true});if(!('hasMore' in page))throw Error('Community is no longer available');if(!page.hasMore)break;if(i===7)throw Error('Role history is still pending');}}
    const access=await currentRoleAccess(this.host(),scope,scope);
    if(epoch!==accountTransition||!access)throw Error('Role authority changed or history is pending');
    const {roles,capabilities}=access;
    const rows:CommunityRole[]=Object.entries(roles.roles).map<CommunityRole>(([id,row])=>{
      if(!/^role_[a-z2-7]{51}[aq]$/.test(id)&&!['protected:1','protected:5'].includes(id)&&!/^bot:pid_[a-z2-7]{51}[aq]$/.test(id))throw Error('Invalid central role');
      const appearance=row.appearance;
      if(appearance.color===undefined||appearance.iconImage===undefined)throw Error('Incomplete role appearance');
      return {id,kind:id==='protected:1'?'everyone':id==='protected:5'?'owner':id.startsWith('bot:')?'bot':'custom',name:row.name,
        description:appearance.description,color:appearance.color,icon_image:appearance.iconImage,
        mentionable:appearance.mentionable,display_separately:appearance.displaySeparately,
        position:safeCounter(row.position),permissions:String(safeCounter(row.permissions)),revision:String(safeCounter(row.revision))};
    }).sort((a,b)=>a.position-b.position);
    if(rows.length>1282||rows.some((row,i)=>!permissions(row.permissions)||(i>0&&row.position===rows[i-1].position)))throw Error('Invalid role catalog');
    const mask=String(safeCounter(capabilities.permissions)),highest=safeCounter(capabilities.highestRolePosition);
    if(!permissions(mask)||highest>4294967295)throw Error('Invalid central capability');
    const catalog={kind:'roles' as const,rows,policy_revision:roles.revision,governance_revision:roles.revision,
      can_manage:(BigInt(mask)&(1n<<19n))!==0n,highest_position:highest,delegable_permissions:mask};
    return {catalog,roles};
  }
  roleIcon(input:Parameters<ReturnType<typeof centralHost>['asset']['roleIcon']>[0]){return this.host().asset.roleIcon(input);}
  async memberRoleOptions(scope: string, member: string): Promise<MemberRoleOptions | null> {
    const epoch = accountTransition;
    const {catalog, roles} = await this.roleCatalog(scope);
    const [ownership, session] = await Promise.all([this.host().community.ownership(scope), this.host().server.session()]);
    if (epoch !== accountTransition) return null;
    const assigned = catalog.rows.filter(role => role.kind !== 'everyone' && roles.roles[role.id].members.includes(member));
    const rank = Math.max(0, ...assigned.map(role => role.position));
    if (!canAssignMemberRoles(catalog.delegable_permissions, session.identityId, member, ownership.owner, rank, catalog.highest_position)) return null;
    const mask = BigInt(catalog.delegable_permissions);
    const options = catalog.rows.filter(role => role.kind === 'owner' ? member === ownership.owner : role.kind === 'bot' ? assigned.includes(role)
      : role.kind === 'custom' && role.position < catalog.highest_position
        && (assigned.includes(role) || (assigned.length < 32 && (BigInt(role.permissions) & ~mask) === 0n)))
      .map(role => ({id: role.id, name: role.name, revision: role.revision, assigned: role.kind === 'owner' || assigned.includes(role),
        managed: role.kind === 'owner' || role.kind === 'bot', iconUrl: roleIconUrl(role.icon_image)}));
    if (!options.some(role => !role.managed)) return null;
    return {revision: catalog.policy_revision, options};
  }
  async roles(communityId: string, operation: CommunityRoleOperation | CommunityAssignmentOperation): Promise<CommunityRoleResult> {
    const epoch=accountTransition;
    try{
      if(operation.kind==='list_roles')return (await this.roleCatalog(communityId)).catalog;
      if(this.epoch!==epoch){this.pending.clear();this.epoch=epoch;}
      const key=communityId+':'+operation.operation_id,fingerprint=JSON.stringify(operation);
      let saved=this.pending.get(key);
      if(saved&&saved.fingerprint!==fingerprint)return {kind:'error',code:'invalid_input'};
      if(!saved){
        const {catalog,roles}=await this.roleCatalog(communityId);
        // Check the affected roles below. Unrelated community writes can
        // advance the catalog while the user has the editor open.
        const expected=safeCounter(operation.expected_policy_revision);
        if(expected<1||expected>safeCounter(catalog.policy_revision))return {kind:'error',code:'conflict'};
        const assignment=operation.kind==='assign_role'||operation.kind==='unassign_role';
        if(assignment?(BigInt(catalog.delegable_permissions)&(1n<<20n))===0n:!catalog.can_manage)return {kind:'error',code:'unauthorized'};
        let change:Parameters<ReturnType<typeof centralHost>['roles']['change']>[0]['change'];
        if(operation.kind==='assign_role'||operation.kind==='unassign_role'){
          const prior=catalog.rows.find(row=>row.id===operation.role_id);
          if(!prior||prior.revision!==operation.expected_role_revision)return {kind:'error',code:'conflict'};
          if(prior.kind!=='custom'||prior.position>=catalog.highest_position)return {kind:'error',code:'unauthorized'};
          if(!/^pid_[a-z2-7]{51}[aq]$/.test(operation.member_id))return {kind:'error',code:'invalid_input'};
          const assigned=roles.roles[prior.id].members.includes(operation.member_id);
          if(operation.kind==='assign_role'?assigned:!assigned||safeCounter(operation.expected_assignment_revision)<1||safeCounter(operation.expected_assignment_revision)>expected)return {kind:'error',code:'conflict'};
          change={kind:operation.kind==='assign_role'?'assign':'unassign',roleId:prior.id,roleRevision:safeCounter(prior.revision),identityId:operation.member_id};
        }else if(operation.kind==='create_role'||operation.kind==='update_role'){
          const role=operation.role,appearance={description:role.description,color:role.color,iconImage:role.icon_image??null,mentionable:role.mentionable,displaySeparately:role.display_separately};
          const prior=catalog.rows.find(row=>row.id===role.id);
          if(operation.kind==='update_role'&&(!prior||prior.revision!==operation.expected_role_revision))return {kind:'error',code:'conflict'};
          if(operation.kind==='create_role'&&(prior||role.kind!=='custom'||operation.placement))return {kind:'error',code:'invalid_input'};
          if(role.kind==='everyone'||role.kind==='owner'){
            if(operation.kind!=='update_role'||role.position!==prior!.position||role.kind==='owner'&&role.permissions!==prior!.permissions)return {kind:'error',code:'invalid_input'};
            change={kind:'protected',roleKind:role.kind==='everyone'?1:5,roleRevision:safeCounter(prior!.revision),position:prior!.position,permissions:safeCounter(role.permissions),name:role.name,appearance};
          }else{
            let position=prior?.position??0;
            if(!prior){const ranks=[-1,...catalog.rows.map(row=>row.position).filter(rank=>rank<catalog.highest_position),catalog.highest_position].sort((a,b)=>a-b);let gap=0;for(let i=1;i<ranks.length;i++){if(ranks[i]-ranks[i-1]>gap){gap=ranks[i]-ranks[i-1];position=Math.floor((ranks[i]+ranks[i-1])/2);}}if(gap<2)return {kind:'error',code:'limit'};}
            if(position>=catalog.highest_position)return {kind:'error',code:'unauthorized'};
            change={kind:'put',roleId:role.id,roleRevision:prior?safeCounter(prior.revision):0,position,permissions:safeCounter(role.permissions),name:role.name,appearance};
          }
        }else if(operation.kind==='delete_role'){
          const prior=catalog.rows.find(row=>row.id===operation.role_id);
          if(!prior||prior.revision!==operation.expected_role_revision)return {kind:'error',code:'conflict'};
          if(prior.kind!=='custom')return {kind:'error',code:'unauthorized'};
          change={kind:'delete',roleId:prior.id,roleRevision:safeCounter(prior.revision)};
        }else if(operation.kind==='reorder_roles'){
          if(operation.roles.length<2||new Set(operation.roles.map(role=>role.id)).size!==operation.roles.length)return {kind:'error',code:'invalid_input'};
          const roles=[];
          for(const requested of operation.roles){
            const prior=catalog.rows.find(role=>role.id===requested.id);
            if(!prior||prior.revision!==requested.expected_revision)return {kind:'error',code:'conflict'};
            if(prior.kind==='owner'||prior.position>=catalog.highest_position||prior.kind==='bot'&&catalog.highest_position!==0xffffffff)return {kind:'error',code:'unauthorized'};
            roles.push({roleId:prior.id,roleRevision:safeCounter(prior.revision)});
          }
          change={kind:'reorder',roles};
        }else return {kind:'error',code:'invalid_input'};
        if(this.pending.size>=128)return {kind:'error',code:'limit'};
        // Preserve the observation point so the host can detect a later re-grant.
        const revision=operation.kind==='unassign_role'?safeCounter(operation.expected_assignment_revision):safeCounter(catalog.policy_revision);
        saved={fingerprint,input:{requestId:newRequestId(),scopeId:communityId,revision,change}};
        this.pending.set(key,saved);
      }
      if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
      if(!('change' in saved.input))return {kind:'error',code:'invalid_input'};
      const receipt=await this.host().roles.change(saved.input);
      const receiptScope=Uint8Array.from(atob(receipt.scope),character=>character.charCodeAt(0));
      // The host verifies the exact receipt against its signed base, which
      // can be newer than the catalog read above.
      if(epoch!==accountTransition||receiptScope.length!==32||centralId('scope_',receiptScope)!==communityId||safeCounter(receipt.revision)<=saved.input.revision)return {kind:'error',code:'unavailable'};
      return {kind:'saved',operation_id:operation.operation_id,policy_revision:receipt.revision};
    }catch(error){
      if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
      if((error as {status?:number}).status===403)return {kind:'error',code:'unauthorized'};
      if((error as {uncertain?:boolean}).uncertain)return {kind:'error',code:'commit_ambiguous'};
      reportError(error,'community-admin.central-roles');return {kind:'error',code:'unavailable'};
    }
  }
  private async moderate(communityId:string,operation:Extract<CommunityMemberOperation,{kind:'moderate_member'}>):Promise<CommunityMemberResult>{
    const epoch=accountTransition;
    try{
      if(this.epoch!==epoch){this.pending.clear();this.epoch=epoch;}
      const key=communityId+':'+operation.operation_id,fingerprint=JSON.stringify(operation);
      let saved=this.pending.get(key);
      if(saved&&saved.fingerprint!==fingerprint)return {kind:'error',code:'invalid_input'};
      if(!saved){
        if(operation.block_ip||!operation.reason.trim()||new TextEncoder().encode(operation.reason).length>2048||!/^pid_[a-z2-7]{51}[aq]$/.test(operation.member_id))return {kind:'error',code:'invalid_input'};
        const {catalog}=await this.roleCatalog(communityId);
        if((BigInt(catalog.delegable_permissions)&(1n<<31n))===0n)return {kind:'error',code:'unauthorized'};
        if(catalog.policy_revision!==operation.expected_policy_revision){
          const expected=safeCounter(operation.expected_policy_revision);
          if(expected<1||expected>safeCounter(catalog.policy_revision)||operation.action==='unban'||!operation.expected_joined_at_ms)return {kind:'error',code:'conflict'};
          // Members are ordered by their raw identity bytes. Seek immediately before
          // this identity so a removal needs one page, even in a large community.
          const id=BigInt('0x'+embedIdentityHex(operation.member_id));
          const after=id===0n?'':embedProfileId((id-1n).toString(16).padStart(64,'0'));
          const page=await this.host().community.members({scopeId:communityId,after});
          const target=page.items[0];
          if(epoch!==accountTransition||page.scopeId!==communityId||target?.identityId!==operation.member_id||
            target.state!=='active'||target.joinedAtMs!==operation.expected_joined_at_ms)return {kind:'error',code:'conflict'};
        }
        if(this.pending.size>=128)return {kind:'error',code:'limit'};
        saved={fingerprint,input:{requestId:newRequestId(),scopeId:communityId,revision:safeCounter(catalog.policy_revision),identityId:operation.member_id,action:operation.action,reason:operation.reason,blockIp:false}};
        this.pending.set(key,saved);
      }
      if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
      if(!('action' in saved.input))return {kind:'error',code:'invalid_input'};
      const receipt=await this.host().member.remove(saved.input);
      const bytes=Uint8Array.from(atob(receipt.scope),character=>character.charCodeAt(0));
      if(epoch!==accountTransition||bytes.length!==32||centralId('scope_',bytes)!==communityId||receipt.revision!==String(saved.input.revision+1))return {kind:'error',code:'unavailable'};
      return {kind:'saved',operation_id:operation.operation_id,policy_revision:receipt.revision};
    }catch(error){
      if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
      if((error as {uncertain?:boolean}).uncertain)return {kind:'error',code:'commit_ambiguous'};
      if((error as {status?:number}).status===403)return {kind:'error',code:'unauthorized'};
      reportError(error,'community-admin.central-moderation');return {kind:'error',code:'unavailable'};
    }
  }
  async approvedUsernames(scopeId:string, identities:ReadonlySet<string>, current:()=>boolean):Promise<Map<string,string>> {
    const epoch=accountTransition,names=new Map<string,string>();
    let after=0;
    try {
      while(current() && epoch===accountTransition && names.size<identities.size && after<=10000){
        const page=await this.host().invite.pending({scopeId,after,includeDecided:true});
        if(!current() || epoch!==accountTransition)return new Map();
        for(const request of page.requests){
          if(request.scopeId===scopeId && request.verified && request.decision===true && identities.has(request.identityId)
            && 'username' in request && typeof request.username==='string' && request.username){
            names.set(request.identityId,request.username);
          }
        }
        if(!page.hasMore || page.next<=after)break;
        after=page.next;
      }
    }catch(error){
      // Reading the member directory and reviewing join requests are separate permissions.
      if((error as {status?:number}).status!==403)reportError(error,'community-admin.approved-usernames');
    }
    return names;
  }
  async members(communityId: string, operation: CommunityMemberOperation): Promise<CommunityMemberResult> {
    if(operation.kind==='moderate_member')return this.moderate(communityId,operation);
    if(operation.kind==='assign_role'||operation.kind==='unassign_role'){const result=await this.roles(communityId,operation);return result.kind==='saved'||result.kind==='error'?result:{kind:'error',code:'unavailable'};}
    if(operation.kind!=='list_members'){const result=await this.request(communityId,operation);return result.kind==='members'||result.kind==='saved'||result.kind==='error'?result:{kind:'error',code:'unavailable'};}
    const epoch=accountTransition;
    try{
      const filter=operation.filter;
      if(filter.search||filter.state&&filter.state!=='active'||filter.sort_descending||filter.sort_by&&filter.sort_by!=='identity')return {kind:'error',code:'unavailable'};
      const cursor=operation.cursor?.match(/^central-members:([0-9]+):(pid_[a-z2-7]{51}[aq])$/);
      const scan=cursor?this.memberScan:undefined;
      if(operation.cursor&&(!scan||scan.epoch!==epoch||scan.scope!==communityId||scan.cursor!==operation.cursor))return {kind:'error',code:'conflict'};
      const snapshot=scan?.snapshot??await this.roleCatalog(communityId,false);
      const {catalog,roles}=snapshot;
      const canRemove=(BigInt(catalog.delegable_permissions)&(1n<<31n))!==0n;
      const [page,ownership,session]=await Promise.all([
        this.host().community.members({scopeId:communityId,after:cursor?.[2]??'',includeRemoved:canRemove && filter.state !== 'active',details:true}),this.host().community.ownership(communityId),this.host().server.session()
      ]);
      if(epoch!==accountTransition||page.scopeId!==communityId||scan&&(scan.owner!==ownership.owner||scan.total!==page.totalMatches))return {kind:'error',code:'conflict'};
      // Keep one assignment view for the table. Check for relevant changes before completing the scan.
      if(!page.hasMore&&(page.communityRevision!==catalog.policy_revision||ownership.revision!==catalog.policy_revision)){
        const latest=await this.roleCatalog(communityId);
        if(epoch!==accountTransition||BigInt(latest.catalog.policy_revision)<BigInt(page.communityRevision)||
          latest.catalog.highest_position!==catalog.highest_position||latest.catalog.delegable_permissions!==catalog.delegable_permissions||
          JSON.stringify(latest.roles.roles)!==JSON.stringify(roles.roles))return {kind:'error',code:'conflict'};
      }
      const selected=filter.role_id?catalog.rows.find(row=>row.id===filter.role_id):null;
      if(filter.role_id&&!selected)return {kind:'error',code:'invalid_input'};
      const rows:CommunityMember[]=page.items.map<CommunityMember>(member=>{
        if(member.state!=='active'&&member.state!=='removed')throw Error('Invalid central member state');
        const assignments=catalog.rows.filter(role=>role.kind==='owner'?member.identityId===ownership.owner:(role.kind==='custom'||role.kind==='bot')&&roles.roles[role.id].members.includes(member.identityId)).map(role=>({role_id:role.id,revision:catalog.policy_revision}));
        const rank=member.identityId===ownership.owner?4294967295:Math.max(0,...assignments.map(a=>catalog.rows.find(role=>role.id===a.role_id)!.position));
        return {id:member.identityId,display_name:member.profile?.displayName??member.profile?.username??member.identityId,state:member.state,assignments,joinedAtMs:member.joinedAtMs,lastActiveAtMs:member.lastActiveAtMs,isBot:member.isBot,managedBotRole:member.managedBotRole===true,banned:member.banned,can_block_ip:false,
          can_remove:canRemove&&member.identityId!==session.identityId&&rank<catalog.highest_position,
          punishment_block_reason:member.identityId===session.identityId?'self':member.identityId===ownership.owner?'owner':null,
          can_assign_roles:member.state==='active'&&canAssignMemberRoles(catalog.delegable_permissions,session.identityId,member.identityId,ownership.owner,rank,catalog.highest_position)};
      }).filter(member=>!selected||selected.kind==='everyone'||member.assignments.some(role=>role.role_id===selected.id));
      const total=selected&&selected.kind!=='everyone'?(selected.kind==='owner'?(ownership.ownerActive?1:0):roles.roles[selected.id].members.length):page.totalMatches;
      const next_cursor=page.hasMore?'central-members:'+catalog.policy_revision+':'+page.next:null;
      if(next_cursor)this.memberScan={epoch,scope:communityId,cursor:next_cursor,owner:ownership.owner,total:page.totalMatches,snapshot};
      else if(scan===this.memberScan)this.memberScan=undefined;
      return {kind:'members',rows,role_catalog:catalog,next_cursor,total_matches:total,
        policy_revision:catalog.policy_revision,governance_revision:catalog.policy_revision,highest_position:catalog.highest_position,delegable_permissions:catalog.delegable_permissions};
    }catch(error){
      if(epoch===accountTransition){
        if ((error as {status?:number}).status === 403) return {kind:'error',code:'unauthorized'};
        reportError(error,'community-admin.central-members');
      }
      return {kind:'error',code:'unavailable'};
    }
  }
  private async categoryPolicy(communityId:string,groupId:string){
    let after='';
    do{
      const page=await this.host().groups.read(communityId,after);
      if(page.items.some(group=>group.id===groupId))return {scopeId:groupId,confirmedThrough:page.communityRevision,overwrites:page.policies[groupId]??{},categorySynced:false,groupId:null,position:0,parentScopeId:communityId};
      if(page.next&&page.next<=after)throw Error('Invalid category cursor');
      after=page.next??'';
    }while(after);
    throw Error('Category no longer exists');
  }
  private async accessPage(communityId:string,channelId:string){
    const category=/^cg_[a-f0-9]{32}$/.test(channelId);
    if(!category&&!/^scope_[a-z2-7]{51}[aq]$/.test(channelId))throw Error('Invalid channel');
    const epoch=accountTransition,{catalog}=await this.roleCatalog(communityId);
    if(!category)for(let i=0;i<8;i++){const result=await this.host().message.sync(channelId);if(!('hasMore' in result))throw Error('Channel is unavailable');if(!result.hasMore)break;if(i===7)throw Error('Channel history remains pending');}
    const [policy,mode,capability,session]=await Promise.all([category?this.categoryPolicy(communityId,channelId):this.host().channel.policy(channelId),category?{scopeId:channelId,scopeRevision:catalog.policy_revision}:this.host().channel.postingMode(channelId),this.host().channel.capabilities(category?communityId:channelId),this.host().server.session()]);
    if(epoch!==accountTransition||policy.parentScopeId!==communityId||policy.scopeId!==channelId||category&&policy.confirmedThrough!==catalog.policy_revision||mode.scopeId!==channelId||capability.scopeId!==(category?communityId:channelId)||capability.communityRevision!==catalog.policy_revision)throw Error('Access authority changed');
    safeCounter(policy.confirmedThrough);safeCounter(mode.scopeRevision);
    const rows:OverwriteRow[]=[];
    for(const [encoded,value] of Object.entries(policy.overwrites)){
      const separator=encoded.indexOf(':'),kind=encoded.slice(0,separator),bytes=Uint8Array.from(atob(encoded.slice(separator+1)),v=>v.charCodeAt(0));
      if(bytes.length!==32)throw Error('Invalid overwrite subject');
      let target:OverwriteSubject;
      if(kind==='0'||kind==='1'){
        if(kind==='0'&&bytes.some(v=>v!==0))throw Error('Invalid everyone subject');
        const id=kind==='0'?'protected:1':centralId('role_',bytes),role=catalog.rows.find(row=>row.id===id);
        if(!role)throw Error('Overwrite role missing');target={kind:'role',id,revision:role.revision};
      }else if(kind==='2')target={kind:'member',id:centralId('pid_',bytes)};
      else throw Error('Invalid overwrite kind');
      const allow=String(safeCounter(value.allow)),deny=String(safeCounter(value.deny));
      if((BigInt(allow)|BigInt(deny))&~channelPermissions||BigInt(allow)&BigInt(deny))throw Error('Invalid overwrite permissions');
      rows.push({target,value:{allow,deny},revision:policy.confirmedThrough});
    }
    const mask=String(safeCounter(capability.permissions));
    const page:CommunityAccessPage={kind:'overwrites',scope:{kind:category?'category':'channel',id:channelId},scope_revision:mode.scopeRevision,category:policy.groupId?{id:policy.groupId,revision:catalog.policy_revision}:null,synced:policy.categorySynced,rows,next_cursor:null,
      policy_revision:catalog.policy_revision,governance_revision:catalog.policy_revision,can_manage:(BigInt(mask)&(1n<<21n))!==0n,
      highest_position:capability.highestRolePosition,delegable_permissions:mask,viewer_id:session.identityId};
    return {page,roles:catalog.rows,position:policy.position};
  }
  async access(communityId: string, operation: CommunityAccessOperation): Promise<CommunityAccessResult> {
    if(operation.kind==='list_scopes'&&operation.scope_kind==='category'){
      const epoch=accountTransition;
      try{
        if(operation.cursor&&!/^cg_[a-f0-9]{32}$/.test(operation.cursor)||!Number.isInteger(operation.limit)||operation.limit<1||operation.limit>100)return {kind:'error',code:'invalid_input'};
        const page=await this.host().groups.read(communityId,operation.cursor??'');
        if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
        const rows=page.items.slice(0,operation.limit).map(group=>({id:group.id,name:group.name,category_id:null}));
        return {kind:'scopes',scope_kind:'category',rows,next_cursor:page.items.length>rows.length?rows[rows.length-1].id:page.next??null};
      }catch{return {kind:'error',code:'unavailable'};}
    }
    if(operation.kind==='sync_channel'){
      const epoch=accountTransition;
      try{
        if(this.epoch!==epoch){this.pending.clear();this.epoch=epoch;}
        const key='sync:'+communityId+':'+operation.operation_id,fingerprint=JSON.stringify(operation);
        let saved=this.pending.get(key);
        if(saved&&saved.fingerprint!==fingerprint)return {kind:'error',code:'invalid_input'};
        if(!saved){
          const {page,position}=await this.accessPage(communityId,operation.channel_id);
          if(!page.can_manage)return {kind:'error',code:'unauthorized'};
          if(!page.category||page.category.revision!==operation.expected_category_revision||page.scope_revision!==operation.expected_scope_revision||page.policy_revision!==operation.expected_policy_revision)return {kind:'error',code:'conflict'};
          if(this.pending.size>=128)return {kind:'error',code:'limit'};
          saved={fingerprint,input:{requestId:newRequestId(),scopeId:operation.channel_id,groupId:page.category.id,position,revision:safeCounter(page.scope_revision),communityRevision:safeCounter(page.policy_revision),syncPermissions:operation.synced}};
          this.pending.set(key,saved);
        }
        if(epoch!==accountTransition||!('position' in saved.input))return {kind:'error',code:'unavailable'};
        const receipt=await this.host().channel.setPlacement(saved.input),bytes=Uint8Array.from(atob(receipt.scope),v=>v.charCodeAt(0));
        if(epoch!==accountTransition||bytes.length!==32||centralId('scope_',bytes)!==operation.channel_id||receipt.revision!==String(saved.input.revision+1))return {kind:'error',code:'unavailable'};
        return {kind:'saved',operation_id:operation.operation_id,policy_revision:operation.expected_policy_revision};
      }catch(error){return {kind:'error',code:(error as {uncertain?:boolean}).uncertain?'commit_ambiguous':'unavailable'};}
    }
    if(operation.kind==='list_scopes'&&operation.scope_kind==='channel'){
      const epoch=accountTransition;
      try{
        const after=operation.cursor===null?0:/^channel-offset:[1-9][0-9]*$/.test(operation.cursor)?safeCounter(operation.cursor.slice(15)):-1;
        if(after<0||after>4294967295||!Number.isInteger(operation.limit)||operation.limit<4||operation.limit>100)return {kind:'error',code:'invalid_input'};
        const page=await this.host().channel.list({parentScopeId:communityId,after});
        if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
        const rows=[];
        for(const row of page.channels){
          if(row.keyStatus!=='available')return {kind:'error',code:'unavailable'};
          rows.push({id:row.scopeId,name:row.name,category_id:row.groupId??null,icon:row.iconStillFileId??row.iconFileId??null});
        }
        if(page.hasMore&&page.next<=after||new Set(page.channels.map(row=>row.scopeId)).size!==page.channels.length)return {kind:'error',code:'unavailable'};
        return {kind:'scopes',scope_kind:'channel',rows,
          next_cursor:page.hasMore?'channel-offset:'+page.next:null};
      }catch(error){
        if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
        if((error as {status?:number}).status===403)return {kind:'error',code:'unauthorized'};
        reportError(error,'community-admin.central-channel-list');return {kind:'error',code:'unavailable'};
      }
    }
    if(operation.kind==='read_overwrites'||operation.kind==='set_overwrite'){
      const epoch=accountTransition;
      try{
        if(operation.kind==='read_overwrites'){
          const {page}=await this.accessPage(communityId,operation.scope.id);
          const offset=operation.cursor===null?0:/^access-offset:[1-9][0-9]*$/.test(operation.cursor)?safeCounter(operation.cursor.slice(14)):-1;
          if(offset<0||offset>256||!Number.isInteger(operation.limit)||operation.limit<1||operation.limit>100)return {kind:'error',code:'invalid_input'};
          const rows=operation.target?page.rows.filter(row=>row.target.kind===operation.target!.kind&&row.target.id===operation.target!.id):page.rows;
          if(operation.target?.kind==='role'&&rows.some(row=>row.target.kind==='role'&&row.target.revision!==(operation.target as Extract<OverwriteSubject,{kind:'role'}>).revision))return {kind:'error',code:'conflict'};
          return {...page,rows:rows.slice(offset,offset+operation.limit),next_cursor:offset+operation.limit<rows.length?'access-offset:'+(offset+operation.limit):null};
        }

        if(this.epoch!==epoch){this.pending.clear();this.epoch=epoch;}
        const key='access:'+communityId+':'+operation.operation_id,fingerprint=JSON.stringify(operation);
        let saved=this.pending.get(key);
        if(saved&&saved.fingerprint!==fingerprint)return {kind:'error',code:'invalid_input'};
        if(!saved){
          const {page,roles}=await this.accessPage(communityId,operation.scope_id);
          const prior=page.rows.find(row=>row.target.kind===operation.target.kind&&row.target.id===operation.target.id);
          // Detaching a synced channel copies the whole inherited policy. Other
          // edits replace only one subject, so compare that subject's old bits.
          const expected=operation.expected_value;
          const exact=page.policy_revision===operation.expected_policy_revision&&page.scope_revision===operation.expected_scope_revision
            &&(prior?.revision??null)===operation.expected_overwrite_revision;
          if((page.synced?page.category?.revision??null:null)!==operation.expected_category_revision
            ||(!exact&&(page.synced||expected===undefined||safeCounter(operation.expected_scope_revision)>safeCounter(page.scope_revision)
              ||safeCounter(operation.expected_policy_revision)>safeCounter(page.policy_revision)))
            ||(expected!==undefined&&(prior?.value.allow!==expected?.allow||prior?.value.deny!==expected?.deny)))return {kind:'error',code:'conflict'};
          if(!page.can_manage)return {kind:'error',code:'unauthorized'};
          let subject:Parameters<ReturnType<typeof centralHost>['channel']['access']>[0]['subject'];
          if(operation.target.kind==='role'){
            const role=roles.find(row=>row.id===operation.target.id);
            if(!role||role.revision!==operation.target.revision)return {kind:'error',code:'conflict'};
            if(role.position>=page.highest_position)return {kind:'error',code:'unauthorized'};
            subject=role.id==='protected:1'?{kind:'everyone'}:{kind:'role',roleId:role.id};
          }else{
            if(!/^pid_[a-z2-7]{51}[aq]$/.test(operation.target.id))return {kind:'error',code:'invalid_input'};
            if(operation.target.id===page.viewer_id)return {kind:'error',code:'unauthorized'};
            subject={kind:'member',identityId:operation.target.id};
          }
          const allow=safeCounter(operation.value?.allow??'0'),deny=safeCounter(operation.value?.deny??'0');
          if((BigInt(allow)|BigInt(deny))&~channelPermissions||BigInt(allow)&BigInt(deny))return {kind:'error',code:'invalid_input'};
          if((BigInt(allow)|BigInt(deny))&~BigInt(page.delegable_permissions))return {kind:'error',code:'unauthorized'};
          if(this.pending.size>=128)return {kind:'error',code:'limit'};
          saved={fingerprint,input:{requestId:newRequestId(),scopeId:operation.scope_id,revision:safeCounter(page.scope_revision),communityRevision:safeCounter(page.policy_revision),subject,allow,deny}};this.pending.set(key,saved);
        }
        if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
        if(!('subject' in saved.input))return {kind:'error',code:'invalid_input'};
        const input=saved.input,category=/^cg_[a-f0-9]{32}$/.test(operation.scope_id);
        const receipt=category?await this.host().groups.change({scopeId:communityId,requestId:input.requestId,revision:input.revision,change:{kind:'overwrite',groupId:operation.scope_id,subject:input.subject,allow:input.allow,deny:input.deny}}):await this.host().channel.access(input),bytes=Uint8Array.from(atob(receipt.scope),v=>v.charCodeAt(0));
        if(epoch!==accountTransition||bytes.length!==32||centralId('scope_',bytes)!==(category?communityId:operation.scope_id)||receipt.revision!==String(saved.input.revision+1))return {kind:'error',code:'unavailable'};
        return {kind:'saved',operation_id:operation.operation_id,policy_revision:String(input.communityRevision)};
      }catch(error){
        if(epoch!==accountTransition)return {kind:'error',code:'unavailable'};
        if((error as {uncertain?:boolean}).uncertain)return {kind:'error',code:'commit_ambiguous'};
        if((error as {status?:number}).status===403)return {kind:'error',code:'unauthorized'};
        reportError(error,'community-admin.central-channel-access');return {kind:'error',code:'unavailable'};
      }
    }
    const result = await this.request(communityId, operation);
    return result.kind === 'roles' || result.kind === 'members' ? {kind: 'error', code: 'unavailable'} : result;
  }
  private async request(communityId: string, operation: CommunityAdminOperation): Promise<CommunityAdminResult> {
    const body = ({community_id: communityId, operation});
    if (!communityId || jsonByteLength(body) > 65536) return {kind: 'error', code: 'invalid_input'};
    try {
      const raw: unknown = await this.invoke('permission.administration', administrationRequest(body));
      if (jsonByteLength(raw) > 3145728) return {kind: 'error', code: 'unavailable'};
      const result: unknown = administrationResponse(raw);
      if (!record(result) || !isCommunityAdminResult(result['value'])) return {kind: 'error', code: 'unavailable'};
      const value = result['value'];
      if (value.kind === 'error') return value;
      if (operation.kind === 'list_roles') return value.kind === 'roles' ? value : {kind: 'error', code: 'unavailable'};
      if (operation.kind === 'list_members') return value.kind === 'members' ? value : {kind: 'error', code: 'unavailable'};
      if (operation.kind === 'list_scopes') return value.kind === 'scopes' && value.scope_kind === operation.scope_kind ? value : {kind: 'error', code: 'unavailable'};
      if (operation.kind === 'read_overwrites') return value.kind === 'overwrites' && value.scope.id === operation.scope.id && value.scope.kind === operation.scope.kind
        && (!operation.target || value.rows.every(row => row.target.kind === operation.target!.kind && row.target.id === operation.target!.id)) ? value : {kind: 'error', code: 'unavailable'};
      if (operation.kind === 'inspect_access') return value.kind === 'inspection' && (!!value.after_conversion === (operation.convert_legacy_revision !== null)) ? value : {kind: 'error', code: 'unavailable'};
      return value.kind === 'saved' && value.operation_id === operation.operation_id ? value : {kind: 'error', code: 'unavailable'};
    } catch (caughtError) {reportError(caughtError,'community-admin-client.ts:80'); return {kind: 'error', code: 'unavailable'}; }
  }
}

const cursor = (v: unknown) => v === null || typeof v === 'string' && /^page_v05-[1-9][0-9]{0,19}$/.test(v);
const scope = (v: unknown) => record(v) && (v['kind'] === 'channel' || v['kind'] === 'category') && id(v['id']);
const subject = (v: unknown) => record(v) && id(v['id']) && (v['kind'] === 'member' || v['kind'] === 'role' && decimal(v['revision']));
const channelPermissions = 511n | (1n << 41n) | (1n << 42n) | (1n << 43n) | (1n << 45n) | (1n << 46n) | (1n << 47n) | (1n << 48n) | (1n << 49n);
const overwrite = (v: unknown) => record(v) && decimal(v['allow']) && decimal(v['deny'])
  && (BigInt(v['allow']) & ~channelPermissions) === 0n && (BigInt(v['deny']) & ~channelPermissions) === 0n
  && (BigInt(v['allow']) & BigInt(v['deny'])) === 0n;
const inspection = (v: unknown) => record(v) && permissions(v['effective']) && permissions(v['required'])
  && decimal(v['policy_revision']) && decimal(v['governance_revision']) && (v['denial'] === null || typeof v['denial'] === 'string' && v['denial'].length <= 128)
  && Array.isArray(v['steps']) && v['steps'].length <= 32 && v['steps'].every(step => record(step)
    && typeof step['stage'] === 'string' && step['stage'].length <= 64 && permissions(step['before']) && permissions(step['after'])
    && Array.isArray(step['sources']) && step['sources'].length <= 1024 && step['sources'].every(id));
function isCommunityAccessResult(v: unknown): v is CommunityAccessResult {
  if (!record(v)) return false;
  if (v['kind'] === 'inspection') return inspection(v['before']) && (v['after_conversion'] === null || inspection(v['after_conversion']));
  if (v['kind'] === 'scopes') return ['channel', 'category'].includes(String(v['scope_kind'])) && cursor(v['next_cursor'])
    && Array.isArray(v['rows']) && v['rows'].length <= 100 && v['rows'].every(row => record(row) && id(row['id'])
      && typeof row['name'] === 'string' && new TextEncoder().encode(row['name']).length <= 4096 && (row['category_id'] === null || id(row['category_id'])))
    && new Set(v['rows'].map(row => row['id'])).size === v['rows'].length;
  return v['kind'] === 'overwrites' && scope(v['scope']) && decimal(v['scope_revision'])
    && (v['category'] === null || record(v['category']) && id(v['category']['id']) && decimal(v['category']['revision']))
    && typeof v['synced'] === 'boolean'
    && cursor(v['next_cursor']) && Array.isArray(v['rows']) && v['rows'].length <= 100
    && v['rows'].every(row => record(row) && subject(row['target']) && overwrite(row['value']) && decimal(row['revision']))
    && new Set(v['rows'].map(row => `${row['target']['kind']}:${row['target']['id']}`)).size === v['rows'].length
    && decimal(v['policy_revision']) && decimal(v['governance_revision']) && typeof v['can_manage'] === 'boolean'
    && position(v['highest_position']) && permissions(v['delegable_permissions']) && id(v['viewer_id']);
}
