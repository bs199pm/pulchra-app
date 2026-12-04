export interface LinkPreview {url: string; title: string; description: string; image_attachment_index: number | null;}
// Generated closed binding for app-api/0.5. Do not edit one copy independently.
export declare const APP_API_NAME: "app-api/0.5";
export declare const APP_API_SCHEMA_SHA256: "07b7ce1f97e443a56b756591b9e693da6c9c6f042e473b8b39919f6bfff33548";
export declare const PROTOCOL_PROFILE: "0.5.0";
export declare const WIRE_REGISTRY_REVISION: 12;
export declare const WIRE_REGISTRY_SHA256: "5273c137e9d2923bfe844b24ff01ba8ed61cb8ee366914746bc1f00f8bb8297a";
export declare const STORE_SCHEMA_ROOT_SHA256: "20d0339ebfd95853572f881c26047eaa81434001df67b84d1531e85f8a4e8cee";

declare const opaque: unique symbol;
type Opaque<Name extends string> = string & {readonly [opaque]: Name};

export type DecimalU64 = Opaque<"DecimalU64">;
export type OperationId = Opaque<"OperationIdV05">;
export type CommunityId = Opaque<"CommunityIdV05">;
export type ProfileId = Opaque<"ProfileIdV05">;
export type ChannelId = Opaque<"ChannelIdV05">;
export type ChannelGroupId = Opaque<"ChannelGroupIdV05">;
export type PostId = Opaque<"PostIdV05">;
export type AttachmentId = Opaque<"AttachmentIdV05">;
export type MediaSourceHandle = Opaque<"MediaSourceHandleV05">;
export type MediaPresentationHandle = Opaque<"MediaPresentationHandleV05">;
export type CoreInstanceId = Opaque<"CoreInstanceId">;
export type SubscriptionId = Opaque<"SubscriptionId">;
export type PageCursor = Opaque<"PageCursor">;

export type ProtocolFeature =
  | "channel_organization_v1"
  | "messaging_v1"
  | "moderation_v1"
  | "private_audience_v1"
  | "social_v1";

export type Capability =
  | "read_messaging"
  | "create_post"
  | "manage_channel"
  | "manage_channel_members"
  | "manage_pins"
  | "manage_media";

export type MembershipRole = "member" | "moderator" | "administrator" | "owner";
export type PermissionBits = number;

export interface HandshakeRequest {
  api_major: 0;
  api_minor: 5;
  schema_sha256: typeof APP_API_SCHEMA_SHA256;
  protocol_profile: typeof PROTOCOL_PROFILE;
  wire_registry_revision: typeof WIRE_REGISTRY_REVISION;
  wire_registry_sha256: typeof WIRE_REGISTRY_SHA256;
  store_schema_root_sha256: typeof STORE_SCHEMA_ROOT_SHA256;
  crypto_suite: 1;
  required_protocol_features: readonly [
    "channel_organization_v1",
    "messaging_v1",
    "moderation_v1",
    "private_audience_v1",
    "social_v1",
  ];
}

export interface ApiInfo {
  binding: HandshakeRequest;
  core_instance_id: CoreInstanceId;
  core_build_id: string;
  platform_capabilities: readonly Capability[];
  state_revision: DecimalU64;
}

export interface PageRequest {
  cursor: PageCursor | null;
  limit: number;
}

export interface Page<T> {
  rows: readonly T[];
  next_cursor: PageCursor | null;
  revision: DecimalU64;
}

export type Command =
  | {kind: "create_channel_group"; args: {
      operation_id: OperationId; channel_group_id: ChannelGroupId; name: string; description: string;
    }}
  | {kind: "update_channel_group"; args: {
      operation_id: OperationId; channel_group_id: ChannelGroupId; expected_revision: DecimalU64;
      name: string; description: string;
    }}
  | {kind: "delete_channel_group"; args: {
      operation_id: OperationId; channel_group_id: ChannelGroupId; expected_revision: DecimalU64;
      delete_child_channels: boolean;
    }}
  | {kind: "set_channel_group_position"; args: {
      operation_id: OperationId; channel_group_id: ChannelGroupId; expected_revision: DecimalU64;
      position: DecimalU64;
    }}
  | {kind: "set_channel_placement"; args: {
      operation_id: OperationId; channel_id: ChannelId; expected_revision: DecimalU64;
      channel_group_id: ChannelGroupId | null; position: DecimalU64;
    }}
  | {kind: "create_channel"; args: {
      operation_id: OperationId; channel_id: ChannelId; channel_group_id: ChannelGroupId | null;
      name: string; description: string;
      nsfw: boolean; minimum_role: MembershipRole;
    }}
  | {kind: "update_channel"; args: {
      operation_id: OperationId; channel_id: ChannelId; expected_revision: DecimalU64;
      name: string; description: string; nsfw: boolean; minimum_role: MembershipRole;
    }}
  | {kind: "delete_channel"; args: {
      operation_id: OperationId; channel_id: ChannelId; expected_revision: DecimalU64;
    }}
  | {kind: "set_channel_member"; args: {
      operation_id: OperationId; channel_id: ChannelId; member_profile_id: ProfileId;
      permissions: PermissionBits | null; expected_revision: DecimalU64 | null;
    }}
  | {kind: "register_media"; args: {
      operation_id: OperationId; attachment_id: AttachmentId; channel_id: ChannelId;
      source_handle: MediaSourceHandle; display_name: string; media_type: string;
      declared_byte_length: DecimalU64;
    }}
  | {kind: "create_post"; args: {
      operation_id: OperationId; post_id: PostId; channel_id: ChannelId;
      reply_to_post_id: PostId | null; body: string; content_warning: string | null; render_links?: boolean; link_preview?: LinkPreview | null;
      attachments: readonly AttachmentId[]; mention_profile_ids: readonly ProfileId[];
    }}
  | {kind: "edit_post"; args: {
      operation_id: OperationId; post_id: PostId; expected_revision: DecimalU64;
      body: string; content_warning: string | null; render_links?: boolean; link_preview?: LinkPreview | null; attachments: readonly AttachmentId[];
    }}
  | {kind: "delete_post"; args: {
      operation_id: OperationId; post_id: PostId; expected_revision: DecimalU64;
    }}
  | {kind: "set_reaction"; args: {
      operation_id: OperationId; post_id: PostId; emoji: string; present: boolean;
    }}
  | {kind: "set_pin"; args: {
      operation_id: OperationId; post_id: PostId; pinned: boolean;
    }}
  | {kind: "mark_read"; args: {
      operation_id: OperationId; channel_id: ChannelId; last_read_post_id: PostId | null;
    }};

export interface CommandRequest {command: Command}

export type EntityRef =
  | {kind: "channel_group"; args: {channel_group_id: ChannelGroupId}}
  | {kind: "channel"; args: {channel_id: ChannelId}}
  | {kind: "post"; args: {post_id: PostId}}
  | {kind: "profile"; args: {profile_id: ProfileId}}
  | {kind: "attachment"; args: {attachment_id: AttachmentId}};

export interface MutationReceipt {
  operation_id: OperationId;
  revision: DecimalU64;
  entity: EntityRef;
  exact_replay: boolean;
}

export type CommandOutcome = {kind: "committed"; args: {receipt: MutationReceipt}};

export type Query =
  | {kind: "api_info"}
  | {kind: "channel_groups"; args: {page: PageRequest}}
  | {kind: "channels"; args: {page: PageRequest}}
  | {kind: "posts"; args: {channel_id: ChannelId; page: PageRequest}}
  | {kind: "channel_members"; args: {channel_id: ChannelId; page: PageRequest}}
  | {kind: "reactions"; args: {channel_id: ChannelId; page: PageRequest}}
  | {kind: "pins"; args: {channel_id: ChannelId; page: PageRequest}}
  | {kind: "unread_state"; args: {channel_id: ChannelId}}
  | {kind: "media_presentation"; args: {channel_id: ChannelId; attachment_id: AttachmentId}};

export interface QueryRequest {query: Query}

export interface ChannelRow {
  channel_id: ChannelId;
  internal: boolean;
  community_id: CommunityId;
  channel_group_id: ChannelGroupId | null;
  name: string;
  description: string;
  nsfw: boolean;
  position: DecimalU64;
  minimum_role: MembershipRole;
  revision: DecimalU64;
  permissions: PermissionBits;
}

export interface ChannelGroupRow {
  channel_group_id: ChannelGroupId;
  community_id: CommunityId;
  name: string;
  description: string;
  position: DecimalU64;
  revision: DecimalU64;
}

export interface PostRow {
  replicated?: boolean;
  post_id: PostId;
  channel_id: ChannelId;
  author_profile_id: ProfileId;
  reply_to_post_id: PostId | null;
  body: string;
  content_warning: string | null;
  revision: DecimalU64;
  created_at_ms: DecimalU64;
  updated_at_ms: DecimalU64;
  attachments: readonly AttachmentId[];
  render_links?: boolean; link_preview?: LinkPreview | null;
}

export interface ChannelMemberRow {
  channel_id: ChannelId;
  profile_id: ProfileId;
  role: MembershipRole;
  permissions: PermissionBits;
  revision: DecimalU64;
}

export interface ReactionRow {
  post_id: PostId;
  profile_id: ProfileId;
  emoji: string;
  created_at_ms: DecimalU64;
}

export interface PinRow {
  channel_id: ChannelId;
  post_id: PostId;
  pinned_by_profile_id: ProfileId;
  position: DecimalU64;
  pinned_at_ms: DecimalU64;
}

export interface UnreadState {
  channel_id: ChannelId;
  last_read_post_id: PostId | null;
  unread_count: DecimalU64;
  mention_count: DecimalU64;
  revision: DecimalU64;
}

export interface MediaPresentation {
  attachment_id: AttachmentId;
  display_name: string;
  media_type: string;
  byte_length: DecimalU64;
  presentation_handle: MediaPresentationHandle;
  expires_at_ms: DecimalU64;
}

export type QueryResult =
  | {kind: "api_info"; args: {value: ApiInfo}}
  | {kind: "channel_groups"; args: {value: Page<ChannelGroupRow>}}
  | {kind: "channels"; args: {value: Page<ChannelRow>}}
  | {kind: "posts"; args: {value: Page<PostRow>}}
  | {kind: "channel_members"; args: {value: Page<ChannelMemberRow>}}
  | {kind: "reactions"; args: {value: Page<ReactionRow>}}
  | {kind: "pins"; args: {value: Page<PinRow>}}
  | {kind: "unread_state"; args: {value: UnreadState}}
  | {kind: "media_presentation"; args: {value: MediaPresentation}};

export interface SubscribeRequest {
  subscription_id: SubscriptionId;
  after_revision: DecimalU64;
  maximum_events: number;
}

export interface ProjectionRef {
  domain: number;
  entity_id: string;
  change_kind: number;
  sequence: DecimalU64;
}

export type Event =
  | {kind: "projection_changed"; args: {resources: readonly ProjectionRef[]}}
  | {kind: "resync_required"; args: {earliest_available: DecimalU64}}
  | {kind: "subscription_closed"; args: {
      reason: "cancelled" | "locked" | "authorization_changed" | "queue_overflow";
    }};

export interface EventEnvelope {
  subscription_id: SubscriptionId;
  revision: DecimalU64;
  event: Event;
}

export interface EventBatch {events: readonly EventEnvelope[]}

export type CancelTarget =
  | {kind: "operation"; args: {operation_id: OperationId}}
  | {kind: "subscription"; args: {subscription_id: SubscriptionId}};

export interface CancelRequest {target: CancelTarget}
export type CancellationOutcome = "cancelled" | "already_terminal" | "not_found";

export type RetryClass = "never" | "retry" | "retry_after" | "requery_operation";
export type ApiErrorCategory =
  | "invalid_input"
  | "target_unavailable"
  | "unauthorized"
  | "conflict"
  | "slowmode"
  | "idempotency_conflict"
  | "storage_unavailable"
  | "commit_ambiguous"
  | "cursor_rejected"
  | "locked";

export interface ApiError {category: ApiErrorCategory; retry: RetryClass}

export type ApiMessage =
  | {kind: "handshake_request"; args: {value: HandshakeRequest}}
  | {kind: "handshake_response"; args: {value: ApiInfo}}
  | {kind: "command_request"; args: {value: CommandRequest}}
  | {kind: "command_outcome"; args: {value: CommandOutcome}}
  | {kind: "query_request"; args: {value: QueryRequest}}
  | {kind: "query_result"; args: {value: QueryResult}}
  | {kind: "subscribe_request"; args: {value: SubscribeRequest}}
  | {kind: "event_batch"; args: {value: EventBatch}}
  | {kind: "cancel_request"; args: {value: CancelRequest}}
  | {kind: "cancel_outcome"; args: {value: CancellationOutcome}}
  | {kind: "error"; args: {value: ApiError}};

export interface ApiEnvelope {
  contract: typeof APP_API_NAME;
  message: ApiMessage;
}

export interface PulchraV05AppClient {
  handshake(request: HandshakeRequest): Promise<ApiInfo>;
  command(request: CommandRequest): Promise<CommandOutcome>;
  query(request: QueryRequest): Promise<QueryResult>;
  events(request: SubscribeRequest): Promise<EventBatch>;
  cancel(request: CancelRequest): Promise<CancellationOutcome>;
}
