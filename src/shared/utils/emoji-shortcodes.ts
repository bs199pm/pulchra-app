import twemoji from '@twemoji/api';

// The identifier is a shortcode name or an entire Unicode emoji sequence.
export interface EmojiShortcodePart {readonly text: string; readonly slug?: string;}

export function emojiQueryAt(value: string, caret: number): {start: number; end: number; query: string} | null {
  const before = value.slice(0, caret);
  const match = /(?:^|[\s([{]):([a-zA-Z0-9_]+)$/u.exec(before);
  if (!match || before.split('`').length % 2 === 0) return null;
  const start = caret - match[1].length - 1;
  // Replace the whole unfinished token when editing in its middle.
  const tail = /^[a-zA-Z0-9_]*:?/u.exec(value.slice(caret))![0];
  return {start, end: caret + tail.length, query: match[1]};
}

/** Only message text is scanned; URLs and explicitly literal shortcodes stay text. */
export function splitEmojiShortcodes(value: string): EmojiShortcodePart[] {
  const parts: EmojiShortcodePart[] = [];
  const appendText = (text: string) => {
    let start = 0;
    twemoji.replace(text, (emoji: string, _variant: string | undefined, offset: number) => {
      if (offset > start) parts.push({text: text.slice(start, offset)});
      parts.push({text: emoji, slug: emoji});
      start = offset + emoji.length;
      return emoji;
    });
    if (start < text.length) parts.push({text: text.slice(start)});
  };
  let offset = 0;
  for (const match of value.matchAll(/https?:\/\/\S+|`+[^`]*`+|\\:[a-zA-Z0-9_]+:|:([a-zA-Z0-9_]+):/gu)) {
    if (match.index > offset) appendText(value.slice(offset, match.index));
    parts.push({text: match[0], slug: match[1]});
    offset = match.index + match[0].length;
  }
  if (offset < value.length) appendText(value.slice(offset));
  return parts;
}
