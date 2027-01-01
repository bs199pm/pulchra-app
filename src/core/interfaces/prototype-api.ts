import { InjectionToken } from '@angular/core';
import type {ApprovedFileHandle, DecimalU64} from './app-api';

export type PrototypeProfilePhase = 'missing' | 'locked' | 'ready';
export type PrototypeRelaySetupPhase =
  | 'not_configured'
  | 'registration_verified'
  | 'authorization_export_required'
  | 'authorization_exported'
  | 'provisioned';
export type PrototypeNodePhase =
  'locked' | 'offline' | 'connecting' | 'authenticated' | 'syncing' | 'converged' | 'failed';
export type PrototypeTransportKind = 'quic_v1' | 'tcp_noise_yamux' | 'circuit_relay_v2';
export type PrototypeRelayPhase =
  | 'not_configured'
  | 'authorization_required'
  | 'authorizing'
  | 'adjacent_authenticated'
  | 'reserving'
  | 'circuit_ready'
  | 'expired'
  | 'unavailable'
  | 'failed';
export type PrototypeBootstrapPhase =
  | 'not_started'
  | 'offer_ready'
  | 'awaiting_join_request'
  | 'join_request_ready'
  | 'awaiting_final_approval'
  | 'final_approval_ready'
  | 'complete'
  | 'failed';
export type PrototypeBootstrapNextAction =
  | 'choose_create_or_import_offer'
  | 'export_offer'
  | 'import_join_request'
  | 'export_final_approval'
  | 'import_offer'
  | 'export_join_request'
  | 'import_final_approval'
  | 'unlock_profile'
  | 'complete';
export type PrototypeErrorCode =
  | 'invalid_endpoint'
  | 'invalid_peer_id'
  | 'unavailable'
  | 'authentication_failed'
  | 'sync_failed'
  | 'resource_limit';

export interface PrototypeProfileState {
  state: PrototypeProfilePhase;
  disposable: boolean;
  community_name: string | null;
  /** Historical presentation name for the selected community scope ID.
   * Deployment identity is exposed separately by node.server.network_id. */
  network_id: string | null;
  identity_id: string | null;
  device_id: string | null;
  default_channel_id: string | null;
  /** Historical fixture fields; central account presentation has no relay. */
  relay_configured?: boolean;
  relay_setup?: PrototypeRelaySetupPhase;
}

export interface CommunitySummary {
  /** Stable invitation identity; community_id identifies the local saved membership. */
  network_id?: string;
  presence_counts?: Record<'online' | 'away' | 'busy' | 'offline', number>;
  admission_state: 'active' | 'pending' | 'syncing' | 'unavailable';
  community_id: string;
  community_name: string;
  description: string;
  created_at_unix_ms: number | null;
  has_avatar: boolean;
  has_banner: boolean;
  active: boolean;
  member_count: number | null;
  unread_count: number | null;
  /** Presentation fields populated after the bounded native summary is validated. */
  avatar_url?: string | null;
  banner_url?: string | null;
  visibility?: 'private' | 'public';
  branding_revision?: string;
  theme_color?: string | null;
  can_edit_branding?: boolean;
}

export interface CommunityBrandingUpdate {
  theme_color?: string;
  community_id: string;
  expected_revision: string;
  name: string;
  description: string;
  avatar: CommunityImageReference | null;
  banner: CommunityImageReference | null;
  keep_avatar: boolean;
  keep_banner: boolean;
}

export interface DeviceMessageSync {
  device_id: string;
  state: 'syncing' | 'matched' | 'different' | 'failed';
  started_at_unix_ms: number;
  checked_at_unix_ms: number | null;
  received_records: string | null;
}
export interface SyncProgress {
  phase: 'unknown' | 'discovering' | 'syncing' | 'up_to_date' | 'waiting';
  completed: string;
  total: string | null;
  checked_at_unix_ms: number | null;
}
export interface DeviceSyncStatus {
  device_id: string;
  reported_at_unix_ms: number;
  messages: SyncProgress;
  directory: SyncProgress;
  settings: SyncProgress;
  profiles: SyncProgress;
  media: SyncProgress;
}
export interface CommunityRealtimeProfile {
  sync_status?: DeviceSyncStatus[];
  message_sync?: DeviceMessageSync[];
  identity_id: string;
  is_bot?: boolean;
  account_profile_id?: string | null;
  joined_at_ms?: number | null;
  registered_at_ms?: number | null;
  profile_revision?: string | null;
  username: string;
  display_name?: string;
  presence: 'online' | 'away' | 'busy' | 'offline' | 'unknown';
  last_observed_at_unix_ms?: number | null;
  last_active_at_unix_ms?: number | null;
  typing_channel_ids: string[];
  viewing_channel_id?: string | null;
  departed: boolean;
}

export type CommunityPresence = 'online' | 'away' | 'busy' | 'offline';

export type CommunityInvitePolicy = 'one_time' | 'reusable_until_expiry' | 'registration_limit';
export type CommunityInviteRouteScope = 'internet' | 'local_network';
export type CommunityInviteApprovalMode = 'approval_required' | 'automatic';



export interface CommunityInviteSummary {
  creator_identity?: string;
  creator_name?: string;
  approval_mode: CommunityInviteApprovalMode;
  invite_id: string;
  invite_uri: string;
  policy: CommunityInvitePolicy;
  issued_at_unix_ms: number;
  expires_at_unix_ms: number | null;
  use_count: number;
  use_limit: number | null;
  revoked: boolean;
  route_scope: CommunityInviteRouteScope;
}

export type CommunityImageContent =
  | {kind: 'available'; data_url: string}
  | {kind: 'unavailable'};

export interface CommunityImageReference {
  content_base64: string;
}

export type CommunityImagePickResult =
  | ({kind: 'selected'; preview_data_url: string} & CommunityImageReference)
  | {kind: 'cancelled'}
  | {kind: 'unavailable'};

export interface CreateLocalCommunityInput {
  display_name: string;
  description: string;
  visibility: 'private' | 'public';
  avatar: CommunityImageReference | null;
  banner: CommunityImageReference | null;
}

export interface PrototypePublicError {
  code: PrototypeErrorCode;
  retryable: boolean;
}

export type DirectConnectionStage =
  | 'idle'
  | 'listening'
  | 'searching'
  | 'connecting'
  | 'verifying'
  | 'connected'
  | 'listener_unavailable'
  | 'discovery_unavailable'
  | 'other_computer_not_found'
  | 'connection_failed'
  | 'verification_failed';

export interface DirectConnectionDiagnostics {
  stage: DirectConnectionStage;
  listener_ready: boolean;
  other_computer_found: boolean;
  worker_running: boolean;
  attempt_count: number;
  last_attempt_started_unix_ms: number | null;
  last_attempt_finished_unix_ms: number | null;
  last_failure: DirectConnectionStage | null;
}

export interface PrototypeNodeStatus {
  phase: PrototypeNodePhase;
  last_error: PrototypePublicError | null;
  server?: {url:string|null; network_id:string|null; identity_id:string|null; device_id:string|null};
  /** Historical component fixtures only; the central adapter never emits these. */
  transport?: PrototypeTransportKind | null;
  local_peer_id?: string;
  listen_endpoint?: string | null;
  peer_configured?: boolean;
  relay?: {
    phase: PrototypeRelayPhase;
    expires_at_unix_ms: number | null;
  };
  bootstrap?: {
    phase: PrototypeBootstrapPhase;
    next_action: PrototypeBootstrapNextAction;
    disposable: boolean;
  };
}

export interface InvitationTransferResult {
  outcome: 'completed' | 'cancelled' | 'rejected';
  network_id: string | null;
  invited_identity_id: string | null;
}

export interface RelayTransferResult {
  outcome: 'completed' | 'cancelled' | 'rejected';
}

export type AutomaticSetupPhase =
  | 'unavailable'
  | 'invite_ready'
  | 'invite_preview'
  | 'waiting_for_join'
  | 'approval_required'
  | 'relay_authorization_required'
  | 'waiting_for_approval'
  | 'complete';

export interface AutomaticSetupState {
  phase: AutomaticSetupPhase;
  invite_uri: string | null;
  expires_at_unix_ms: number | null;
  preview: CommunityJoinPreview | null;
  pending_request: PendingJoinRequest | null;
}

export interface CommunityJoinPreview {
  approval_required: boolean;
  community_id: string;
  community_name: string;
  description: string;
  created_at_unix_ms: number | null;
  approximate_member_count: number | null;
  avatar_data_url: string | null;
  banner_data_url: string | null;
}

export interface CommunityJoinRequest {
  request_id: string;
  state: AutomaticSetupState | null;
}
export interface PendingCommunitySummary extends Omit<CommunityJoinPreview, 'created_at_unix_ms'> {
  created_at_unix_ms: number | null;
  request_id: string;
  unavailable: boolean;
}

export interface PendingJoinRequest {
  username: string | null;
  identity_id: string;
  device_id: string;
  identity_created_at_unix_ms: number | null;
}

export interface PrototypeSyncEvidence {
  received_records: string;
  hasMore?: boolean;
  /** Older standalone component fixtures. */
  status?: PrototypeNodeStatus;
  retained_records?: string;
  converged_root?: string;
}

export interface PublicCommunityListing {
  listing_id: string;
  community_name: string;
  description: string;
  member_count: number;
  created_at_unix_ms: number;
}
export interface PublicCommunitySearch { listings: PublicCommunityListing[]; }

export interface PrototypeClient {
  updateCommunityBranding?(update: CommunityBrandingUpdate): Promise<void>;
  searchPublicCommunities?(query: string): Promise<PublicCommunitySearch>;
  joinPublicCommunity?(listingId: string): Promise<AutomaticSetupState>;
  profileState(selectedScope?: string, selectedCard?: CommunitySummary): Promise<PrototypeProfileState>;
  listCommunities(selectedScope?: string, forLogin?: boolean, onSelection?: (scope:string)=>void): Promise<CommunitySummary[]>;
  loginBranding?(card: CommunitySummary): Promise<CommunitySummary> | undefined;
  restoreBoard?(communityId: string): Promise<CommunitySummary[]>;
  communityImage(
    communityId: string,
    kind: 'avatar' | 'banner',
  ): Promise<CommunityImageContent>;
  selectCommunity(communityId: string, card?: CommunitySummary): Promise<CommunitySummary>;
  listCommunityInvites(communityId: string): Promise<CommunityInviteSummary[]>;
  createCommunityInvite(
    communityId: string,
    useLimit: number | null,
    expiresAtUnixMs: number | null,
    approvalMode?: CommunityInviteApprovalMode,
    slug?: string,
  ): Promise<CommunityInviteSummary[]>;
  revokeCommunityInvite(communityId: string, inviteId: string): Promise<CommunityInviteSummary[]>;
  removeCommunityInvite(communityId: string, inviteId: string): Promise<CommunityInviteSummary[]>;
  deleteCommunity(communityId: string): Promise<CommunitySummary[]>;
  leaveCommunity(communityId: string): Promise<CommunitySummary[]>;
  communityRealtimeSnapshot(selectedScope?: string): Promise<CommunityRealtimeProfile[]>;
  updateCommunityTyping(channelId: string, active: boolean): Promise<void>;
  updateCommunityPresence(presence: CommunityPresence, channelID?: string | null): Promise<void>;
  beginAddCommunity(): Promise<PrototypeProfileState>;
  createLocalCommunity(input: CreateLocalCommunityInput): Promise<PrototypeProfileState>;
  pickCommunityImage(kind: 'avatar' | 'banner', onPreparing?: () => void): Promise<CommunityImagePickResult>;
  cancelSetup(): Promise<PrototypeProfileState>;
  joinAutomaticInvite(inviteUri: string): Promise<AutomaticSetupState>;
  previewCommunityInvite(inviteUri: string): Promise<CommunityJoinPreview>;
  confirmAutomaticJoin(): Promise<AutomaticSetupState>;
  cancelAutomaticJoin(): Promise<PrototypeProfileState>;
  listJoinRequests(loadCatalog?: () => Promise<readonly CommunitySummary[]>): Promise<CommunityJoinRequest[]>;
  cancelJoinRequest(requestId: string): Promise<{cancelled: string}>;
  pollAutomaticSetup(): Promise<AutomaticSetupState>;
  importInvitation(): Promise<string | null>;
  nodeStatus(signal?:AbortSignal): Promise<PrototypeNodeStatus>;
  connect(signal?:AbortSignal): Promise<PrototypeNodeStatus>;
  requestSync(): Promise<PrototypeSyncEvidence>;
}

const unavailable = async <T>(): Promise<T> => Promise.reject(new Error('Prototype unavailable'));

/** Fail-closed default for browser fixtures; production explicitly replaces it with Sdk IPC. */
export const PROTOTYPE_CLIENT = new InjectionToken<PrototypeClient>('PROTOTYPE_CLIENT', {
  providedIn: 'root',
  factory: () => ({
    profileState: unavailable,
    listCommunities: unavailable,
    communityImage: unavailable,
    selectCommunity: unavailable,
    listCommunityInvites: unavailable,
    createCommunityInvite: unavailable,
    revokeCommunityInvite: unavailable,
    removeCommunityInvite: unavailable,
    deleteCommunity: unavailable,
    leaveCommunity: unavailable,
    communityRealtimeSnapshot: unavailable,
    updateCommunityTyping: unavailable,
    updateCommunityPresence: unavailable,
    beginAddCommunity: unavailable,
    createLocalCommunity: unavailable,
    pickCommunityImage: unavailable,
    cancelSetup: unavailable,
    joinAutomaticInvite: unavailable,
    previewCommunityInvite: unavailable,
    confirmAutomaticJoin: unavailable,
    cancelAutomaticJoin: unavailable,
    listJoinRequests: unavailable,
    cancelJoinRequest: unavailable,
    pollAutomaticSetup: unavailable,
    importInvitation: unavailable,
    nodeStatus: unavailable,
    connect: unavailable,
    requestSync: unavailable,
  }),
});
