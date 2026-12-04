import {CommunityAdminErrorCode} from './community-admin-api';
export type DefinitionKind = 'offence' | 'default';
export type TargetKind = 'member' | 'post' | 'attachment' | 'channel';
export interface DefinitionReference {id: string; version: string}
export type DefaultAction = {kind: 'warning' | 'hide_content' | 'request_suspension' | 'request_removal'}
  | {kind: 'restriction'; denied: string; duration_seconds: string | null; channel: string | null}
  | {kind: 'channel_ban'; channel: string; duration_seconds: string | null};
export interface ModerationDefinition {id: string; version: string; name: string; description: string; enabled: boolean;
  details: {kind: 'offence'; targets: TargetKind[]; default: DefinitionReference | null}
    | {kind: 'default'; action: DefaultAction; public_reason: string; private_guidance: string};
}
export interface DefinitionPage {kind: 'page'; definition_kind: DefinitionKind; rows: ModerationDefinition[]; next_cursor: string | null; catalog_revision: string; policy_revision: string}
export interface SaveDefinition {kind: 'save'; operation_id: string; expected_policy_revision: string; expected_catalog_revision: string; expected_version: string | null; value: ModerationDefinition}
export type ModerationOperation = SaveDefinition
  | {kind: 'list'; definition_kind: DefinitionKind; enabled: boolean | null; cursor: string | null; limit: number}
  | {kind: 'read_version'; definition_kind: DefinitionKind; reference: DefinitionReference};
export type ModerationResult = DefinitionPage | {kind: 'version'; value: ModerationDefinition}
  | {kind: 'saved'; operation_id: string; catalog_revision: string; version: string; exact_replay: boolean}
  | {kind: 'error'; code: CommunityAdminErrorCode};
