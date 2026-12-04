import twemoji from '@twemoji/api';
import {splitEmojiShortcodes} from './emoji-shortcodes';

/** Enlarge complete emoji messages, without treating markup or unknown names as emoji. */
export function isEmojiOnly(value: string, knownShortcode: (slug: string) => boolean): boolean {
  let found = false;
  for (const part of splitEmojiShortcodes(value)) {
    if (part.slug && knownShortcode(part.slug)) { found = true; continue; }
    const remaining = twemoji.replace(part.text, () => { found = true; return ''; });
    if (remaining.trim()) return false;
  }
  return found;
}
