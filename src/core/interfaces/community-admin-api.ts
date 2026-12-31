/** Additive community-admin/1 IPC. Integers with durable identity use decimal strings. */
export interface CommunityRole {
  id: string;
  kind: 'custom' | 'bot' | 'everyone' | 'owner';
  name: string;
  description: string;
  color: string | null;
  icon_image?: string | null;
  position: number;
  permissions: string;
  mentionable: boolean;
  display_separately: boolean;
  revision: string;
}
export interface CommunityRoleCatalog {
  kind: 'roles';
  rows: CommunityRole[];
  policy_revision: string;
  governance_revision: string;
  can_manage: boolean;
  highest_position: number;
  delegable_permissions: string;
}
interface Mutation { operation_id: string; expected_policy_revision: string }
export type RolePlacement = {kind: 'above' | 'below'; role_id: string};
export type CreateCommunityRole = Omit<CommunityRole, 'position'> & {position?: number};
export type CommunityRoleOperation = {kind: 'list_roles'}
  | (Mutation & {kind: 'create_role'; role: CreateCommunityRole; placement?: RolePlacement})
  | (Mutation & {kind: 'update_role'; role: CommunityRole; expected_role_revision: string})
  | (Mutation & {kind: 'delete_role'; role_id: string; expected_role_revision: string})
  | (Mutation & {kind: 'reorder_roles'; roles: {id: string; expected_revision: string}[]});
export type CommunityAdminErrorCode = 'activation_required' | 'unauthorized' | 'conflict' | 'invalid_input'
  | 'role_in_use' | 'limit' | 'unavailable' | 'commit_ambiguous';
export type CommunityRoleResult = CommunityRoleCatalog
  | {kind: 'saved'; operation_id: string; policy_revision: string; exact_replay?: boolean}
  | {kind: 'error'; code: CommunityAdminErrorCode};

export const COMMUNITY_ADMIN_ERRORS: Record<CommunityAdminErrorCode, string> = {
  activation_required: 'Role management is not available for this community yet.',
  unauthorized: 'Your current membership or device does not allow this action.',
  conflict: 'Roles changed while you were editing. Reload roles and review your changes before saving again.',
  invalid_input: 'Check the role details and selected permissions.',
  role_in_use: 'Remove this role from its members and channel overrides before deleting it.',
  limit: 'A role or membership assignment limit has been reached.',
  unavailable: 'Role management could not be reached. Try again.',
  commit_ambiguous: 'The save could not be confirmed. Retry the same operation to check its result.',
};

// Positions match the versioned native permission catalog. BigInt prevents
// JavaScript's 32-bit bitwise operators from losing high permissions.
export const COMMUNITY_PERMISSIONS = [
  ['Channels & messages', 'View channels'], ['Channels & messages', 'Send messages'],
  ['Channels & messages', 'Manage own reactions'], ['Channels & messages', 'Manage pins'],
  ['Channels & messages', 'Manage channels'], ['Channels & messages', 'Manage channel members'],
  ['Channels & messages', 'Join calls'], ['Channels & messages', 'Share media'],
  ['Channels & messages', 'Moderate messages'], ['Community', 'View settings'],
  ['Community', 'Manage community profile'], ['Community', 'Manage discoverability'],
  ['Invites & admission', 'View invites'], ['Invites & admission', 'Create invites'],
  ['Invites & admission', 'Revoke invites'], ['Invites & admission', 'Manage invite policy'],
  ['Invites & admission', 'View join requests'], ['Invites & admission', 'Decide join requests'],
  ['Roles & members', 'View roles'], ['Roles & members', 'Manage roles'],
  ['Roles & members', 'Assign roles'], ['Roles & members', 'Manage channel overrides'],
  ['Roles & members', 'View members'],
  ['Moderation', 'Submit reports'], ['Moderation', 'View reports'], ['Moderation', 'Resolve reports'],
  ['Moderation', 'Manage offences'], ['Moderation', 'View punishments'], ['Moderation', 'Warn members'],
  ['Moderation', 'Restrict members'], ['Moderation', 'Remove members'], ['Moderation', 'Revoke punishments'],
  ['Moderation', 'Manage punishment defaults'], ['Moderation', 'Review appeals'], ['Moderation', 'View audit log'],
  ['Infrastructure', 'View storage'], ['Infrastructure', 'Manage storage policy'], ['Infrastructure', 'View network'],
  ['Community', 'Administrator'],
].map(([group, label], offset) => {
  // Bit 23 was removed; later permissions retain their native positions.
  const index = offset < 23 ? offset : offset + 1;
  return {group, label, index, bit: 1n << BigInt(index)};
})
  .concat([
    {group: 'Channels & messages', label: 'View call roster', index: 49, bit: 1n << 49n},
    {group: 'Channels & messages', label: 'Use bot commands', index: 41, bit: 1n << 41n},
    {group: 'Channels & messages', label: 'Interact with bot embeds', index: 42, bit: 1n << 42n},
    {group: 'Channels & messages', label: 'Bypass channel slowmode', index: 48, bit: 1n << 48n},
    {group: 'Channels & messages', label: 'Render links', index: 43, bit: 1n << 43n},
    {group: 'Channels & messages', label: 'Manage channel retention', index: 44, bit: 1n << 44n},
    {group: 'Channels & messages', label: 'Open channel', index: 45, bit: 1n << 45n},
    {group: 'Channels & messages', label: 'Use emoji reactions in VC', index: 46, bit: 1n << 46n},
    {group: 'Channels & messages', label: 'Use soundboard in VC', index: 47, bit: 1n << 47n},
  ]);

// Match the native closed catalog; bits 23 and 40 are not community grants.
export const COMMUNITY_PERMISSION_MASK = COMMUNITY_PERMISSIONS.reduce((mask, permission) => mask | permission.bit, 0n);

export type CommunityMemberState = 'active' | 'suspended' | 'removed';
export interface CommunityMember {
  joinedAtMs?: number | null;
  lastActiveAtMs?: number | null;
  isBot?: boolean;
  managedBotRole?: boolean;
  admission_record?: {event_id: string; proposed_at_ms: string | null} | null;
  id: string;
  display_name: string;
  state: CommunityMemberState;
  assignments: {role_id: string; revision: string}[];
  /** Active recipient and caller has Assign Roles; authorize the specific role separately. */
  can_assign_roles: boolean;
  can_remove?: boolean; can_block_ip?: boolean;
  banned?: boolean;
  punishment_block_reason?: 'self' | 'owner' | null;
}
export interface CommunityMemberFilter { sort_by?: 'identity' | 'member' | 'membership' | 'roles'; sort_descending?: boolean; search: string; search_labels?: {member_id: string; text: string}[]; role_id: string | null; state: CommunityMemberState | null }
export interface CommunityMemberPage {
  role_catalog?: CommunityRoleCatalog;
  kind: 'members'; rows: CommunityMember[]; next_cursor: string | null; total_matches: number;
  policy_revision: string; governance_revision: string; highest_position: number; delegable_permissions: string;
}
export type CommunityAssignmentOperation = Mutation & {role_id: string; member_id: string; expected_role_revision: string}
  & ({kind: 'assign_role'} | {kind: 'unassign_role'; expected_assignment_revision: string});
export type CommunityRemovalOperation = Mutation & {kind: 'moderate_member'; member_id: string; expected_joined_at_ms?: number; action: 'kick' | 'ban' | 'unban'; reason: string; block_ip: boolean};
export type CommunityMemberOperation = {kind: 'list_members'; filter: CommunityMemberFilter; cursor: string | null; limit: number} | CommunityAssignmentOperation | CommunityRemovalOperation;
export type CommunityMemberResult = CommunityMemberPage | Exclude<CommunityRoleResult, CommunityRoleCatalog>;
export type CommunityAdminOperation = CommunityRoleOperation | CommunityMemberOperation | CommunityAccessOperation;
export type CommunityAdminResult = CommunityRoleResult | CommunityMemberPage | CommunityAccessPage | CommunityScopePage | CommunityInspectionResult;

export interface AccessScope { kind: 'channel' | 'category'; id: string }
export interface CommunityScopePage { kind: 'scopes'; scope_kind: AccessScope['kind']; rows: {id: string; name: string; category_id: string | null; icon?: string | null}[]; next_cursor: string | null }
export type OverwriteSubject = {kind: 'role'; id: string; revision: string} | {kind: 'member'; id: string};
export interface PermissionOverwrite { allow: string; deny: string }
export interface OverwriteRow { target: OverwriteSubject; value: PermissionOverwrite; revision: string }
export interface CommunityAccessPage {
  kind: 'overwrites'; scope: AccessScope; scope_revision: string; category: {id: string; revision: string} | null;
  synced: boolean; rows: OverwriteRow[]; next_cursor: string | null;
  policy_revision: string; governance_revision: string; can_manage: boolean; highest_position: number;
  delegable_permissions: string; viewer_id: string;
}
export interface AccessInspection { effective: string; required: string; policy_revision: string; governance_revision: string; denial: string | null;
  steps: {stage: string; before: string; after: string; sources: string[]}[] }
export interface CommunityInspectionResult {kind: 'inspection'; before: AccessInspection; after_conversion: AccessInspection | null}
export type CommunityAccessMutation = Mutation & (
  {kind: 'set_overwrite'; scope_id: string; expected_scope_revision: string; expected_category_revision: string | null;
   target: OverwriteSubject; expected_overwrite_revision: string | null; expected_value?: PermissionOverwrite | null; value: PermissionOverwrite | null}
  | {kind: 'sync_channel'; channel_id: string; expected_scope_revision: string; expected_category_revision: string; synced: boolean}
  | {kind: 'convert_channel'; channel_id: string; expected_scope_revision: string});
export type CommunityAccessOperation = CommunityAccessMutation
  | {kind: 'list_scopes'; scope_kind: AccessScope['kind']; cursor: string | null; limit: number}
  | {kind: 'read_overwrites'; scope: AccessScope; target: OverwriteSubject | null; cursor: string | null; limit: number}
  | {kind: 'inspect_access'; channel_id: string; target: {member_id: string; device_id: string} | null; convert_legacy_revision: string | null};
export type CommunityAccessResult = CommunityAccessPage | CommunityScopePage | CommunityInspectionResult | Exclude<CommunityRoleResult, CommunityRoleCatalog>;
