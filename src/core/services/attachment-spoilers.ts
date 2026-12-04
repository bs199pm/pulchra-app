import {originalContentWarning} from './forwarded-message';
import {withoutSilentMentions} from './silent-mentions';
// Content warnings travel in the signed post, alongside its ordered attachment
// list. Positions keep the warning within the protocol's 512-character limit.
const PREFIX = 'spoiler:attachments:v1:';
const MAX_ATTACHMENTS = 32;

export function attachmentSpoilerWarning(attachments: readonly string[], spoilers: readonly string[]): string | null {
  if (spoilers.some(id => !attachments.includes(id)) || attachments.length > MAX_ATTACHMENTS) {
    throw new Error('Invalid attachment spoiler selection');
  }
  const selected = new Set(spoilers);
  const positions = attachments.flatMap((id, position) => selected.has(id) ? [position] : []);
  return positions.length ? PREFIX + positions.join(',') : null;
}

export function spoilerAttachmentIDs(warning: string | null | undefined, attachments: readonly string[]): readonly string[] {
  warning = withoutSilentMentions(originalContentWarning(warning));
  if (!warning?.startsWith('spoiler:attachments:')) return [];
  // Unknown or malformed spoiler warnings hide all media rather than reveal it.
  if (!warning.startsWith(PREFIX) || warning.length > 512) return attachments;
  const encoded = warning.slice(PREFIX.length);
  if (!/^(0|[1-9][0-9]?)(,(0|[1-9][0-9]?))*$/.test(encoded)) return attachments;
  const positions = encoded.split(',').map(Number);
  if (positions.some((value, index) => value >= attachments.length || value >= MAX_ATTACHMENTS ||
      (index > 0 && value <= positions[index - 1]))) return attachments;
  return positions.map(position => attachments[position]);
}
