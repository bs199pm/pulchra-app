import type {ResourceId} from '@core/interfaces/app-api';
import type {AttachmentId, PostId, ProfileId} from '@core/interfaces/app-api-0.5';

export type PresenceStatus = 'online' | 'away' | 'busy' | 'offline' | 'unknown';

export interface BoardChannel {
  channelID: ResourceId | string;
  internal?: boolean;
  kind: 'board';
  name: string;
  description: string | null;
  nsfw: boolean | null;
  nsfwMessage?: string;
  captureProtection?: boolean;
  mentionColor?: string | null;
  channelGroupID?: string | null;
  position?: number;
  revision?: string;
  mediaID?: ResourceId | AttachmentId;
  stillMediaID?: ResourceId | AttachmentId;
  callingEnabled?: boolean;
  anonymousEnabled?: boolean;
  slowmodeSeconds?: number;
  historyDays?: number | null;
  settingsAvailable?: boolean;
  permissions?: number;
}

export interface BoardChannelGroup {
  channelGroupID: string;
  name: string;
  description: string | null;
  position: number;
  revision: string;
}

export interface BoardUser {
  userID: string | ProfileId;
  username: string;
  displayName: string;
  status: PresenceStatus;
  profilePicture?: {imageMediaID?: ResourceId | AttachmentId; backgroundColor?: string};
}

export interface BoardMessage {
  expiresAtMs?: number;
  galleryIDs?: readonly string[];
  lastReactionSequence?:string;
  sequence?: string;
  pinState?: {revision:string;active:boolean};
  sendError?: string;
  renderLinks?: boolean;
  linkPreview?: import("@core/utils/link-preview").LinkPreview;
  /** Invoker-only transient timeline row; never part of the channel projection. */
  ephemeral?: boolean;
  botReplyScope?: string;
  localCommandState?: 'pending' | 'expired' | 'unconfirmed' | 'failed';
  embed?: import('./bot-embed').BotEmbedNode;
  pendingBotCard?: boolean;
  commandInvocation?: {userID: string; name: string};
  messageID: ResourceId | PostId | string;
  channelID: ResourceId | string;
  userID: string;
  message: string;
  state: 'ready' | 'pending' | 'partial' | 'conflict' | 'failed';
  validationState: string | null;
  replicated?: boolean;
  revision?: string;
  createdAtMs?: number;
  parentMessageID?: PostId | string;
  contentWarning?: string;
  attachmentIDs?: (AttachmentId | string)[];
  /** Authorized type hints reserve attachment frames before their bytes arrive. */
  attachmentMediaTypes?: Readonly<Record<string, string>>;
  spoilerAttachmentIDs?: readonly string[];
  isOwnMessage?: boolean;
  isEdited?: boolean;
  isForwarded?: boolean;
  forwardReference?: {token:string;digest:string};
  forwardSource?: BoardForwardSource;
}

/** Attribution recorded by the forwarder, not an independent author proof. */
export interface BoardForwardSource {
  captureProtection?: boolean;
  userID: string;
  channelID: string;
  messageID: string;
  createdAtMs?: number;
  displayName: string;
}
