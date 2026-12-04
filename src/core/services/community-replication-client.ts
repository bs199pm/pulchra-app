import {jsonByteLength} from '@core/services/sdk-json';
import {administrationRequest, administrationResponse} from './administration-codec';
import {reportError} from '@core/services/report-error';
import {inject, Injectable} from '@angular/core';
import {SDK_REQUEST} from './standard-library-bridge';

import {COMMUNITY_ADMIN_ERRORS, CommunityAdminErrorCode} from '@core/interfaces/community-admin-api';
export interface ReplicationPolicy {desired_copies:number; retention_days:number; include_attachments:boolean; include_community_resources:boolean}
export interface ReplicationPolicyState {value:ReplicationPolicy; revision:string; reconciled_revision:string; policy_revision:string; updated_ms:string; can_manage:boolean}
export type ReplicationOperation = {kind:'read_replication_policy'} | {kind:'save_replication_policy';operation_id:string;expected_policy_revision:string;expected_revision:string;value:ReplicationPolicy};
export type ReplicationResult = {kind:'replication_policy';value:ReplicationPolicyState} | {kind:'replication_policy_saved';operation_id:string;revision:string;release_requested:boolean;exact_replay:boolean} | {kind:'error';code:CommunityAdminErrorCode};
const record=(v:unknown):v is Record<string,unknown>=>!!v && typeof v==='object' && !Array.isArray(v);
const decimal=(v:unknown):v is string=>typeof v==='string' && /^(0|[1-9][0-9]{0,18})$/.test(v) && BigInt(v)<=9223372036854775807n;
export const validReplicationPolicy=(v:unknown):v is ReplicationPolicy=>record(v) && Number.isInteger(v['desired_copies']) && Number(v['desired_copies'])>=1 && Number(v['desired_copies'])<=3 && Number.isInteger(v['retention_days']) && Number(v['retention_days'])>=30 && Number(v['retention_days'])<=3650 && typeof v['include_attachments']==='boolean' && typeof v['include_community_resources']==='boolean' && (v['include_attachments'] || v['include_community_resources']);
@Injectable({providedIn:'root'})
export class CommunityReplicationClient {
  private readonly invoke=inject(SDK_REQUEST);
  async request(id:string,op:ReplicationOperation):Promise<ReplicationResult> {
    if (op.kind==='save_replication_policy' && !validReplicationPolicy(op.value)) return {kind:'error',code:'invalid_input'};
    try {
      const raw:unknown=await this.invoke('permission.administration',administrationRequest(({community_id:id,operation:op})));
      if (jsonByteLength(raw) >8192) return {kind:'error',code:'unavailable'};
      const envelope:unknown=administrationResponse(raw);
      if (!record(envelope)||!record(envelope['value'])) return {kind:'error',code:'unavailable'};
      const value=envelope['value'];
      if (value['kind']==='error' && typeof value['code']==='string' && Object.hasOwn(COMMUNITY_ADMIN_ERRORS,value['code'])) return value as unknown as ReplicationResult;
      if (op.kind==='save_replication_policy' && value['kind']==='replication_policy_saved' && value['operation_id']===op.operation_id && decimal(value['revision']) && BigInt(value['revision'])===BigInt(op.expected_revision)+1n && typeof value['release_requested']==='boolean' && typeof value['exact_replay']==='boolean') return value as unknown as ReplicationResult;
      const state=value['value'];
      if (op.kind==='read_replication_policy' && value['kind']==='replication_policy' && record(state) && validReplicationPolicy(state['value']) && decimal(state['revision']) && decimal(state['reconciled_revision']) && BigInt(state['reconciled_revision'])<=BigInt(state['revision']) && decimal(state['policy_revision']) && decimal(state['updated_ms']) && typeof state['can_manage']==='boolean') return value as unknown as ReplicationResult;
      return {kind:'error',code:'unavailable'};
    } catch (caughtError) {reportError(caughtError,'community-replication-client.ts:27');return {kind:'error',code:'unavailable'};}
  }
}
