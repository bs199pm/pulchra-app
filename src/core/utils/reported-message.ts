import type {ReportSource} from '@core/interfaces/community-reports-api';
import type {BoardMessage} from '@core/interfaces/message-board';
import {spoilerAttachmentIDs} from '@core/services/attachment-spoilers';
import {forwardedSource, isForwardedCopy} from '@core/services/forwarded-message';

export function reportedMessage(source: ReportSource): BoardMessage | null {
  const snapshot = source.message;
  if (!snapshot || !source.channel || !source.subject || (source.target.kind !== 'post' && source.target.kind !== 'attachment')) return null;
  const attachments = snapshot.attachments.map(id => `attachment05_${id}`);
  return {
    messageID: `post05_${source.target.kind === 'attachment' ? source.target.post : source.target.id}`,
    channelID: `channel05_${source.channel}`, userID: `profile05_${source.subject}`,
    message: source.text ?? '', state: 'ready', validationState: 'committed',
    revision: source.revision, createdAtMs: Number(snapshot.created_ms),
    attachmentIDs: attachments, spoilerAttachmentIDs: spoilerAttachmentIDs(snapshot.content_warning, attachments),
    contentWarning: snapshot.content_warning ?? undefined, renderLinks: snapshot.render_links,
    linkPreview: snapshot.link_preview ?? undefined,
    embed: snapshot.embed ? {...snapshot.embed, attributes: {...snapshot.embed.attributes, inert: 'inert'}} : undefined,
    isForwarded: isForwardedCopy(snapshot.content_warning), forwardSource: forwardedSource(snapshot.content_warning),
  };
}

export function reportedAttachments(message: BoardMessage): string[] {
  const managed = new Set<string>();
  const visit = (node: NonNullable<BoardMessage['embed']>) => {
    if (node.image && 'attachment_id' in node.image) managed.add(`attachment05_${node.image.attachment_id}`);
    node.children.forEach(visit);
  };
  if (message.embed) visit(message.embed);
  const preview = message.linkPreview?.image_attachment_index;
  if (preview != null && message.attachmentIDs?.[preview]) managed.add(message.attachmentIDs[preview]);
  return (message.attachmentIDs ?? []).filter(id => !managed.has(id));
}
