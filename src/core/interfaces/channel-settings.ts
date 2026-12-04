import type {AttachmentId, ChannelId, Command, MediaPresentation} from './app-api-0.5';

export interface ChannelSidebar extends ChannelSettings {
  unread_count: string;
  icon_presentation: MediaPresentation | null;
}

export interface ChannelSettings {
  anonymous_enabled?: boolean;
  channel_id: ChannelId;
  icon: AttachmentId | null;
  icon_still: AttachmentId | null;
  calling_enabled: boolean;
  slowmode_seconds?: number;
  nsfw_message: string;
  mention_color?: string | null;
}

export type ChannelSettingsUpdate = Extract<Command, {kind: 'update_channel'}>['args'] & {
  icon: AttachmentId | null;
  icon_still: AttachmentId | null;
  calling_enabled: boolean;
  slowmode_seconds?: number;
  nsfw_message: string;
  mention_color?: string | null;
};
