import {CommunityAdminErrorCode} from './community-admin-api';
import {DefaultAction, DefinitionReference, TargetKind} from './community-moderation-api';
export type ReportTarget = {kind: 'member'; id: string}
  | {kind: 'post' | 'channel'; id: string; scope_id?: string; expected_revision: string}
  | {kind: 'attachment'; post: string; id: string; scope_id?: string; expected_revision: string};
export type ReportState = 'pending' | 'sustained' | 'dismissed';
export interface ReportOffence {id: string; version: string; name: string; description: string; targets: TargetKind[]}
export const REPORT_APPEAL_STATUSES = {not_appealable: 'Not appealable', not_appealed: 'Not appealed', pending: 'Appeal pending', upheld: 'Upheld', overturned: 'Overturned'} as const;
export type ReportAppealStatus = keyof typeof REPORT_APPEAL_STATUSES;
export interface ReportRow {case_key: string; reporter: string | null; id: string; subject: string | null; offence: {id: string; version: string}; offence_name: string; submitted_ms: string; state: ReportState; appeal_status: ReportAppealStatus; appealed_ms?: string | null; head: string}
export interface ReportImage {index: number; display_name: string; media_type: 'image/png' | 'image/webp'; byte_length: number}
export interface ReportImageSource {source_file?: File; source_handle?: string; declared_size: string; display_name: string; media_type: 'image/png' | 'image/webp'}
export interface ReportMessageSnapshot {created_ms: string; content_warning: string | null; attachments: string[]; render_links: boolean; link_preview: import('@core/utils/link-preview').LinkPreview | null; embed: import('./bot-embed').BotEmbedNode | null}
export interface ReportSource {target: ReportTarget; channel: string | null; subject: string | null; revision: string; text: string | null; message?: ReportMessageSnapshot | null}
export interface ReportDetail {kind: 'detail'; own_appeal_information?: string | null; case_report_id: string; case_head: string; row: ReportRow; reporter: string | null; information: string | null;
  images: ReportImage[];
  sources: ReportSource[];
  notes: {actor: string; created_ms: string; text: string}[]; decision_reason: string | null; can_review: boolean; punishment_block_reason?: 'self' | 'owner' | null}
export interface ReportPage {kind: 'cases'; rows: ReportRow[]; next_cursor: string | null; catalog_revision: string | null}
export type ReviewAction = {kind: 'note'; text: string} | {kind: 'resolve'; sustained: boolean; reason: string};
export type ReportWrite = {kind: 'submit'; operation_id: string; report_id: string; offence: {id: string; version: string}; target: ReportTarget; information: string; evidence: ReportTarget[]; images?: ReportImageSource[]}
  | {kind: 'review'; operation_id: string; report_id: string; expected_head: string; action: ReviewAction};
export interface CasePunishment {id: string; report_id: string | null; actor: string; subject: string; action: DefaultAction; reason: string; private_note: string; default: DefinitionReference | null; starts_ms: string; expires_ms: string | null; state: 'active' | 'revoked' | 'expired' | 'pending'; head: string; reversal_reason: string | null}
export interface CasePunishments {can_revoke?: boolean; kind: 'punishments'; report_id: string; rows: CasePunishment[]; policy_revision: string; revision: string}
export type PunishmentWrite = {kind: 'apply_punishment'; operation_id: string; action_id: string; report_id: string | null; expected_head: string | null; subject?: string; expected_policy_revision: string; action: DefaultAction; reason: string; private_note: string; default: DefinitionReference | null}
  | {kind: 'revoke_punishment'; operation_id: string; action_id: string; expected_head: string; reason: string};
export interface PunishmentPage {kind: 'punishment_page'; rows: CasePunishment[]; next_cursor: string | null; revision: string}
export type ReportOperation = {kind: 'image'; report_id: string; index: number; offset: number} | ReportWrite | PunishmentWrite | {kind: 'punishment_page'; state: CasePunishment['state'] | null; subject: string | null; cursor: string | null; limit: number} | {kind: 'punishments'; report_id: string} | {kind: 'offences'; target_kind: TargetKind}
  | {kind: 'discussion'; report_id: string; operation_id: string}
  | {kind: 'list'; related_to?: string; subject?: string | null; mine: boolean; state: ReportState | null; cursor: string | null; limit: number} | {kind: 'detail'; report_id: string};
export type ReportResult = {kind: 'image'; report_id: string; index: number; offset: number; total: number; bytes: number[]} | ReportPage | ReportDetail | CasePunishments | PunishmentPage | {kind: 'offences'; rows: ReportOffence[]}
  | {kind: 'discussion'; report_id: string; channel_id: string}
  | {kind: 'action_saved'; operation_id: string; action_id: string; head: string; revision: string; exact_replay: boolean}
  | {kind: 'saved'; operation_id: string; report_id: string; head: string; catalog_revision: string; exact_replay: boolean}
  | {kind: 'error'; code: CommunityAdminErrorCode};
export const reportOperationId = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
export const REPORT_STATES: Record<ReportState, string> = {pending: 'Pending', sustained: 'Sustained', dismissed: 'Dismissed'};
export const REPORT_ERRORS: Record<CommunityAdminErrorCode, string> = {
  activation_required: 'Community reports are not available for this community yet.',
  unauthorized: 'Your current access does not allow this action or case.',
  conflict: 'The case, source, or offence changed. Reload and review it before trying again.',
  invalid_input: 'Check the selected offence, source and text. Text is limited to 4,096 bytes.',
  limit: 'The report, note or community storage limit has been reached.',
  unavailable: 'Reports could not be reached. Retry an unconfirmed action to check its result.',
  commit_ambiguous: 'This action could not be confirmed. Retry it to check the same operation.',
  role_in_use: 'This operation is not available.',
};
