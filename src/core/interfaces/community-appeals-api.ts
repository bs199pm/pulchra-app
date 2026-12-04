import {CommunityAdminErrorCode} from './community-admin-api';
import {DefaultAction} from './community-moderation-api';
export interface CommunityAppeal {id: string; action_id: string | null; subject: string; information: string; submitted_ms: string; state: 'pending' | 'upheld' | 'overturned'; head: string; reason: string | null; can_decide: boolean; report_id?: string; action_reason?: string}
export interface CommunityNotice {action_id: string; action: DefaultAction; reason: string; starts_ms: string; expires_ms: string | null; state: 'active' | 'revoked' | 'expired' | 'pending'; reversal_reason: string | null; revision: string; received: boolean; appeal: CommunityAppeal | null; can_appeal: boolean}
export type AppealWrite = {kind: 'acknowledge'; operation_id: string; action_id: string; expected_revision: string}
  | {kind: 'submit'; operation_id: string; appeal_id: string; action_id: string; information: string}
  | {kind: 'submit_report'; operation_id: string; appeal_id: string; report_id: string; expected_head:string; information: string}
  | {kind: 'decide'; operation_id: string; appeal_id: string; expected_head: string; overturn: boolean; reason: string};
export type AppealOperation = AppealWrite | {kind: 'notices'; cursor: string | null; limit: number}
  | {kind: 'queue'; pending_only: boolean; cursor: string | null; limit: number};
export type AppealResult = {kind: 'notices'; rows: CommunityNotice[]; next_cursor: string | null}
  | {kind: 'queue'; rows: CommunityAppeal[]; next_cursor: string | null}
  | {kind: 'saved'; operation_id: string; action_id: string | null; report_id?: string | null; appeal_id: string | null; head: string; exact_replay: boolean}
  | {kind: 'error'; code: CommunityAdminErrorCode};
