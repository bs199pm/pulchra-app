import {splitEmojiShortcodes} from '@shared/utils/emoji-shortcodes';
import {tokenizeMessageMarkers} from '@shared/utils/message-markdown-tokens';
import {CANONICAL_MENTION_PATTERN} from '@shared/utils/message-mentions';
import { ROLE_COLOR_PATTERN } from '../constants/role.constants';
import {gifProvider} from './gif-links';

const KLIPY_GIF_URL =
  /^https:\/\/static[12]?\.klipy\.com\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\.gif$/i;
const WAVE_CHARACTER_DELAY_MS = 70;
const BLOOM_CHARACTER_DELAY_MS = 45;
const EXPLODE_CHARACTER_DELAY_MS = 30;
const EXPLODE_MAX_DELAY_MS = 360;
const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export type MarkdownTextEffectPlayback = 'once' | 'infinite';
export type UserMentionLabelResolver = (userID: string) => string | undefined;
export type ChannelMentionLabelResolver = (channelID: string) => string | undefined;
export type RoleMentionLabelResolver = (roleID: string) => string | undefined;
export type RoleMentionColorResolver = (roleID: string) => string | undefined;

export interface MarkdownTextEffectDefinition {
  readonly playback: MarkdownTextEffectPlayback;
  readonly className: string;
}

export const MARKDOWN_TEXT_EFFECTS = {
  shake: {
    playback: 'once',
    className: 'markdown-effect-shake',
  },
  wave: {
    playback: 'infinite',
    className: 'markdown-effect-wave',
  },
  explode: {
    playback: 'once',
    className: 'markdown-effect-explode',
  },
  bloom: {
    playback: 'once',
    className: 'markdown-effect-bloom',
  },
} as const satisfies Readonly<Record<string, MarkdownTextEffectDefinition>>;

export type MarkdownTextEffectName = keyof typeof MARKDOWN_TEXT_EFFECTS;
type CharacterTextEffectName = 'wave' | 'explode' | 'bloom';

type InlineDelimiter = '__' | '*' | '**' | '***' | '~' | '||';

interface TextToken {
  readonly kind: 'text';
  readonly value: string;
}

interface DelimiterToken {
  readonly kind: 'delimiter';
  readonly value: InlineDelimiter;
}

interface EffectToken {
  readonly kind: 'effect';
  readonly value: string;
  readonly name: MarkdownTextEffectName;
  readonly closing: boolean;
}

type MarkdownColorKind = 'fg' | 'bg';

interface ColorToken {
  readonly kind: 'color';
  readonly value: string;
  readonly colorKind: MarkdownColorKind;
  readonly color?: string;
  readonly closing: boolean;
}

interface LiteralToken {readonly kind: 'literal'; readonly value: string; readonly html: string}
type InlineToken = TextToken | DelimiterToken | EffectToken | ColorToken | LiteralToken;

/**
 * Converts the deliberately small message-markdown allowlist to HTML.
 *
 * Supported syntax:
 * - headings (`# ` through `###### `) at the start of a line
 * - bold (`**text**`), italic (`*text*`), underline (`__text__`), and strike (`~text~`)
 * - ordered/unordered lists and subtext (`-# `)
 * - click-to-reveal spoilers (`||text||`)
 * - HTTP(S) links, inline backtick code, and fenced code blocks
 * - allowlisted paired text effects (for example, `[shake]text[/shake]`)
 * - six-digit foreground and background colors (`[fg:#RRGGBB]text[/fg]`)
 * - any properly nested combination of those inline styles
 * - canonical user mentions (`<@USERID>`) resolved to current display names
 * - canonical board-channel mentions (`<#CHANNELID>`) resolved to accessible channel names
 * - canonical role mentions (`<@&ROLEID>`) resolved to current role display names
 * - supported Klipy, Giphy, and Tenor GIF media/share links
 *
 * Everything originating in the message is HTML-escaped. No general-purpose
 * Markdown or raw HTML is accepted.
 */
export function markdownToHtml(
  message: string,
  resolveUserMention: UserMentionLabelResolver = () => undefined,
  resolveChannelMention: ChannelMentionLabelResolver = () => undefined,
  resolveRoleMention: RoleMentionLabelResolver = () => undefined,
  resolveRoleMentionColor: RoleMentionColorResolver = () => undefined,
  resolveEmoji: (slug: string) => string | undefined = () => undefined
): string {
  if (!message) {
    return '';
  }

  const lines = message.replace(/\r\n?/g, '\n').split('\n');
  const output: string[] = [];
  let plainLines: string[] = [];
  let codeLines: string[] | undefined;
  let codeLanguage = '';
  let listTag: 'ul' | 'ol' | undefined;
  const closeList = (): void => { if (listTag) output.push(`</${listTag}>`); listTag = undefined; };
  const inline = (line: string): string => renderInlineMarkdown(line, resolveUserMention,
    resolveChannelMention, resolveRoleMention, resolveRoleMentionColor, resolveEmoji);

  const flushPlainLines = (): void => {
    if (plainLines.length === 0) {
      return;
    }

    output.push(
      plainLines
        .map(line => renderInlineMarkdown(
          line,
          resolveUserMention,
          resolveChannelMention,
          resolveRoleMention,
          resolveRoleMentionColor,
          resolveEmoji
        ))
        .join('<br>')
    );
    plainLines = [];
  };

  for (const line of lines) {
    if (/^```(?:[a-zA-Z0-9_+-]+)?\s*$/u.test(line) && (!codeLines || /^```\s*$/u.test(line))) {
      flushPlainLines();
      closeList();
      if (codeLines) {output.push(`<pre class="markdown-code-block" data-language="${codeLanguage}"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`); codeLines = undefined;}
      else {codeLines = []; codeLanguage = line.slice(3).trim();}
      continue;
    }
    if (codeLines) {codeLines.push(line); continue;}
    const item = /^(?:([-+*]) |(\d+)\. )(\S.*)$/u.exec(line);
    if (item) {
      flushPlainLines();
      const tag = item[2] ? 'ol' : 'ul';
      if (listTag !== tag) {
        closeList();
        output.push(tag === 'ol' ? `<ol class="markdown-list" start="${Number(item[2])}">` : '<ul class="markdown-list">');
        listTag = tag;
      }
      output.push(`<li>${inline(item[3])}</li>`);
      continue;
    }
    closeList();
    if (/^-# \S/u.test(line)) {
      flushPlainLines();
      output.push(`<div class="markdown-subtext">${inline(line.slice(3))}</div>`);
      continue;
    }
    const heading = /^(#{1,6}) (\S.*)$/.exec(line);

    if (!heading) {
      plainLines.push(line);
      continue;
    }

    flushPlainLines();
    const level = heading[1].length;
    output.push(
      `<h${level}>${renderInlineMarkdown(
        heading[2],
        resolveUserMention,
        resolveChannelMention,
        resolveRoleMention,
        resolveRoleMentionColor,
        resolveEmoji
      )}</h${level}>`
    );
  }

  flushPlainLines();
  closeList();
  if (codeLines) output.push(`<pre class="markdown-code-block" data-language="${codeLanguage}"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  return output.join('');
}

export function isKlipyGifUrl(message: string): boolean {
  return KLIPY_GIF_URL.test(message);
}

/**
 * Renders message Markdown as safe plain text for compact UI such as previews.
 * This deliberately goes through the same allowlisted parser as the full
 * renderer so formatting syntax is removed only when it is valid and canonical
 * mentions never expose their stored identifiers.
 */
export function markdownToPlainText(
  message: string,
  resolveUserMention: UserMentionLabelResolver = () => undefined,
  resolveChannelMention: ChannelMentionLabelResolver = () => undefined,
  resolveRoleMention: RoleMentionLabelResolver = () => undefined
): string {
  if (isKlipyGifUrl(message)) {
    return 'Klipy GIF';
  }

  const renderedHtml = markdownToHtml(
    message,
    resolveUserMention,
    resolveChannelMention,
    resolveRoleMention
  );

  return renderedHtml
    .replace(/<br>/g, '\n')
    .replace(/<\/(?:h[1-6]|li|div|pre)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39);/g, entity => {
      switch (entity) {
        case '&amp;':
          return '&';
        case '&lt;':
          return '<';
        case '&gt;':
          return '>';
        case '&quot;':
          return '"';
        default:
          return "'";
      }
    })
    .trim();
}

export function userMentionsToDisplayText(
  message: string,
  resolveUserMention: UserMentionLabelResolver,
  resolveChannelMention: ChannelMentionLabelResolver = () => undefined,
  resolveRoleMention: RoleMentionLabelResolver = () => undefined
): string {
  return message.replace(
    CANONICAL_MENTION_PATTERN,
    (_token, roleID: string | undefined, kind: '@' | '#' | undefined, uuid: string) => {
      if (roleID) {
        return `@${resolveRoleMention(roleID) ?? 'Unknown role'}`;
      }
      const mentionID = uuid.toLowerCase();
      return kind === '@'
        ? `@${resolveUserMention(mentionID) ?? 'Unknown user'}`
        : `#${resolveChannelMention(mentionID) ?? 'private channel'}`;
    }
  );
}

function renderInlineMarkdown(
  value: string,
  resolveUserMention: UserMentionLabelResolver,
  resolveChannelMention: ChannelMentionLabelResolver,
  resolveRoleMention: RoleMentionLabelResolver,
  resolveRoleMentionColor: RoleMentionColorResolver,
  resolveEmoji: (slug: string) => string | undefined
): string {
  const tokens = tokenizeInlineMarkdown(value);
  const matchingDelimiters = new Map<number, number>();
  const openDelimiters: number[] = [];

  tokens.forEach((token, index) => {
    if (token.kind === 'text' || token.kind === 'literal') {
      return;
    }

    const lastOpenIndex = openDelimiters.at(-1);
    const lastOpen = lastOpenIndex === undefined ? undefined : tokens[lastOpenIndex];

    if (token.kind === 'delimiter') {
      if (
        lastOpenIndex !== undefined
        && lastOpen?.kind === 'delimiter'
        && lastOpen.value === token.value
      ) {
        matchingDelimiters.set(lastOpenIndex, index);
        openDelimiters.pop();
        return;
      }

      openDelimiters.push(index);
      return;
    }

    if (token.closing) {
      if (
        lastOpenIndex !== undefined
        && lastOpen
        && tokensFormPair(lastOpen, token)
      ) {
        matchingDelimiters.set(lastOpenIndex, index);
        openDelimiters.pop();
      }

      return;
    }

    openDelimiters.push(index);
  });

  return renderTokenRange(
    tokens,
    matchingDelimiters,
    0,
    tokens.length,
    resolveUserMention,
    resolveChannelMention,
    resolveRoleMention,
    resolveRoleMentionColor,
    resolveEmoji
  );
}

function tokensFormPair(open: InlineToken, close: EffectToken | ColorToken): boolean {
  if (open.kind === 'effect' && close.kind === 'effect') {
    return !open.closing && open.name === close.name;
  }

  return open.kind === 'color'
    && close.kind === 'color'
    && !open.closing
    && open.colorKind === close.colorKind;
}

function tokenizeInlineMarkdown(value: string): InlineToken[] {
  return value.split(/(`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s<>"')]+\)|https?:\/\/[^\s<>"']+)/u).filter(Boolean).flatMap((part): InlineToken[] => {
    if (part.startsWith('`') && part.endsWith('`')) return [{kind: 'literal', value: part, html: `<code class="markdown-code">${escapeHtml(part.slice(1, -1))}</code>`}];
    const link = /^\[([^\]\n]+)\]\((https?:\/\/[^\s<>"')]+)\)$/u.exec(part);
    const url = link?.[2] ?? (/^https?:\/\//u.test(part) ? part : undefined);
    if (url) {
      const provider = gifProvider(url);
      const label = escapeHtml(link?.[1] ?? url);
      const content = provider
        ? `<img class="markdown-gif" data-gif-url="${escapeHtml(url)}" alt="${provider} GIF" referrerpolicy="no-referrer">`
          + `<span class="markdown-gif-fallback">${label}</span>`
          + (provider === 'Klipy' ? '<img class="markdown-klipy-watermark" src="/images/KLIPY%20Light%20with%20logo.svg" alt="Powered by KLIPY" draggable="false">' : '')
        : label;
      return [{kind: 'literal', value: part, html: `<a class="markdown-link${provider ? ' markdown-gif-frame' : ''}" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${content}</a>`}];
    }
    return tokenizeMessageMarkers(part).map((token): InlineToken => {
      const paired = readEffectToken(token, 0) ?? readColorToken(token, 0);
      if (paired?.value === token) return paired;
      if (/^(?:\*{1,2}|__|~|\|\|)$/u.test(token)) return {kind: 'delimiter', value: token as InlineDelimiter};
      return {kind: 'text', value: token};
    });
  });
}

function readEffectToken(value: string, index: number): EffectToken | undefined {
  if (value[index] !== '[') {
    return undefined;
  }

  const match = /^\[(\/)?([a-z][a-z0-9-]*)\]/.exec(value.slice(index));
  const name = match?.[2];

  if (!match || !name || !isMarkdownTextEffectName(name)) {
    return undefined;
  }

  return {
    kind: 'effect',
    value: match[0],
    name,
    closing: !!match[1],
  };
}

function isMarkdownTextEffectName(value: string): value is MarkdownTextEffectName {
  return Object.prototype.hasOwnProperty.call(MARKDOWN_TEXT_EFFECTS, value);
}

function readColorToken(value: string, index: number): ColorToken | undefined {
  if (value[index] !== '[') {
    return undefined;
  }

  const source = value.slice(index);
  const closingMatch = /^\[\/(fg|bg)\]/.exec(source);

  if (closingMatch) {
    return {
      kind: 'color',
      value: closingMatch[0],
      colorKind: closingMatch[1] as MarkdownColorKind,
      closing: true,
    };
  }

  const openingMatch = /^\[(fg|bg):#([0-9A-Fa-f]{6})\]/.exec(source);

  if (!openingMatch) {
    return undefined;
  }

  return {
    kind: 'color',
    value: openingMatch[0],
    colorKind: openingMatch[1] as MarkdownColorKind,
    color: `#${openingMatch[2].toUpperCase()}`,
    closing: false,
  };
}

function renderTokenRange(
  tokens: readonly InlineToken[],
  matchingDelimiters: ReadonlyMap<number, number>,
  start: number,
  end: number,
  resolveUserMention: UserMentionLabelResolver,
  resolveChannelMention: ChannelMentionLabelResolver,
  resolveRoleMention: RoleMentionLabelResolver,
  resolveRoleMentionColor: RoleMentionColorResolver,
  resolveEmoji: (slug: string) => string | undefined
): string {
  let html = '';

  for (let index = start; index < end;) {
    const token = tokens[index];

    if (token.kind === 'literal') {html += token.html; index += 1; continue;}

    if (token.kind === 'text') {
      html += renderText(
        token.value,
        resolveUserMention,
        resolveChannelMention,
        resolveRoleMention,
        resolveRoleMentionColor,
        resolveEmoji
      );
      index += 1;
      continue;
    }

    const closingIndex = matchingDelimiters.get(index);

    if (closingIndex === undefined || closingIndex >= end) {
      html += escapeHtml(token.value);
      index += 1;
      continue;
    }

    const content = renderTokenRange(
      tokens,
      matchingDelimiters,
      index + 1,
      closingIndex,
      resolveUserMention,
      resolveChannelMention,
      resolveRoleMention,
      resolveRoleMentionColor,
      resolveEmoji
    );

    if (token.kind === 'delimiter') {
      html += wrapInlineContent(token.value, content);
    } else if (token.kind === 'effect') {
      html += wrapTextEffect(token.name, content);
    } else {
      html += wrapColor(token.colorKind, token.color ?? '', content);
    }

    index = closingIndex + 1;
  }

  return html;
}

function wrapColor(kind: MarkdownColorKind, color: string, content: string): string {
  const className = kind === 'fg'
    ? 'markdown-color-foreground'
    : 'markdown-color-background';
  const property = kind === 'fg' ? 'color' : 'background-color';

  return `<span class="markdown-color ${className}" style="${property}: ${color}">${content}</span>`;
}

function wrapTextEffect(name: MarkdownTextEffectName, content: string): string {
  const effect = MARKDOWN_TEXT_EFFECTS[name];
  const renderedContent = isCharacterTextEffect(name)
    ? wrapEffectCharacters(name, content)
    : content;

  return `<span class="markdown-effect ${effect.className}" data-effect="${name}" data-playback="${effect.playback}">${renderedContent}</span>`;
}

function isCharacterTextEffect(name: MarkdownTextEffectName): name is CharacterTextEffectName {
  return name === 'wave' || name === 'explode' || name === 'bloom';
}

function wrapEffectCharacters(name: CharacterTextEffectName, content: string): string {
  const htmlTokenPattern = /(<[^>]+>|&(?:#\d+|#x[\da-f]+|[a-z][a-z0-9]+);)/gi;
  let html = '';
  let lastIndex = 0;
  let characterIndex = 0;

  for (const match of content.matchAll(htmlTokenPattern)) {
    const characters = splitGraphemes(content.slice(lastIndex, match.index));
    html += wrapEffectText(name, characters, characterIndex);
    characterIndex += characters.length;

    const token = match[0];
    if (token.startsWith('<img class="markdown-emoji"')) {
      html += wrapEffectCharacter(name, token, characterIndex);
      characterIndex += 1;
    } else if (token.startsWith('<')) {
      html += token;
    } else {
      html += wrapEffectCharacter(name, token, characterIndex);
      characterIndex += 1;
    }

    lastIndex = match.index + token.length;
  }

  html += wrapEffectText(name, splitGraphemes(content.slice(lastIndex)), characterIndex);
  return html;
}

function splitGraphemes(value: string): string[] {
  return Array.from(GRAPHEME_SEGMENTER.segment(value), part => part.segment);
}

function wrapEffectText(
  name: CharacterTextEffectName,
  characters: readonly string[],
  startIndex: number
): string {
  return characters.map((character, offset) => {
    if (/\s/u.test(character)) {
      return character;
    }

    return wrapEffectCharacter(name, character, startIndex + offset);
  }).join('');
}

function wrapEffectCharacter(
  name: CharacterTextEffectName,
  character: string,
  index: number
): string {
  const style = getCharacterEffectStyle(name, index);

  return `<span class="markdown-effect-${name}-character" style="${style}">${character}</span>`;
}

function getCharacterEffectStyle(name: CharacterTextEffectName, index: number): string {
  switch (name) {
    case 'wave': {
      const delay = index === 0 ? '0ms' : `-${index * WAVE_CHARACTER_DELAY_MS}ms`;
      return `--markdown-effect-delay: ${delay}`;
    }
    case 'bloom':
      return `--markdown-effect-delay: ${index * BLOOM_CHARACTER_DELAY_MS}ms`;
    case 'explode': {
      const directions = [
        ['-0.65em', '-0.5em', '-14deg'],
        ['-0.15em', '-0.8em', '7deg'],
        ['0.55em', '-0.55em', '13deg'],
        ['0.7em', '0.25em', '10deg'],
        ['-0.5em', '0.35em', '-9deg'],
        ['0.2em', '0.55em', '6deg'],
      ] as const;
      const [x, y, rotation] = directions[index % directions.length];
      const delay = Math.min(index * EXPLODE_CHARACTER_DELAY_MS, EXPLODE_MAX_DELAY_MS);

      return `--markdown-effect-delay: ${delay}ms; --markdown-explode-x: ${x}; `
        + `--markdown-explode-y: ${y}; --markdown-explode-rotation: ${rotation}`;
    }
  }
}

function wrapInlineContent(delimiter: InlineDelimiter, content: string): string {
  switch (delimiter) {
    case '__':
      return `<u>${content}</u>`;
    case '*':
      return `<em>${content}</em>`;
    case '**':
      return `<strong>${content}</strong>`;
    case '***':
      return `<strong><em>${content}</em></strong>`;
    case '~':
      return `<del>${content}</del>`;
    case '||':
      return '<button type="button" class="markdown-spoiler" aria-expanded="false" '
        + 'aria-label="Reveal spoiler">'
        + `<span class="markdown-spoiler-content" aria-hidden="true">${content}</span>`
        + '</button>';
  }
}

function renderText(
  value: string,
  resolveUserMention: UserMentionLabelResolver,
  resolveChannelMention: ChannelMentionLabelResolver,
  resolveRoleMention: RoleMentionLabelResolver,
  resolveRoleMentionColor: RoleMentionColorResolver,
  resolveEmoji: (slug: string) => string | undefined
): string {
  let html = '';
  let lastIndex = 0;

  for (const match of value.matchAll(CANONICAL_MENTION_PATTERN)) {
    const mentionStart = match.index;
    const roleID = match[1];
    const kind = match[2] as '@' | '#' | undefined;
    const mentionID = (roleID ?? match[3]).toLowerCase();

    html += renderEmojiText(value.slice(lastIndex, mentionStart), resolveEmoji);

    if (roleID) {
      const roleName = resolveRoleMention(mentionID) ?? 'Unknown role';
      const resolvedColor = resolveRoleMentionColor(mentionID);
      const colorStyle = resolvedColor && ROLE_COLOR_PATTERN.test(resolvedColor)
        ? ` style="--role-mention-color:${resolvedColor.toUpperCase()}"`
        : '';
      html += '<span class="markdown-mention markdown-role-mention" '
        + `data-role-id="${mentionID}"${colorStyle}>@${escapeHtml(roleName)}</span>`;
    } else if (kind === '@') {
      const displayName = resolveUserMention(mentionID) ?? 'Unknown user';
      html += `<span class="markdown-mention" data-user-id="${mentionID}">`
        + `${escapeHtml(displayName)}</span>`;
    } else {
      const channelName = resolveChannelMention(mentionID);
      html += channelName
        ? '<span class="markdown-mention markdown-channel-mention" '
          + `data-channel-id="${mentionID}">#${escapeHtml(channelName)}</span>`
        : '<span class="markdown-mention markdown-channel-mention '
          + 'markdown-channel-mention-private">#private channel</span>';
    }

    lastIndex = mentionStart + match[0].length;
  }

  return html + renderEmojiText(value.slice(lastIndex), resolveEmoji);
}

function renderEmojiText(value: string, resolveEmoji: (slug: string) => string | undefined): string {
  return splitEmojiShortcodes(value).map(part => part.slug && resolveEmoji(part.slug) !== undefined
    ? `<img class="markdown-emoji" data-emoji-slug="${part.slug}" alt="${part.text}" draggable="false">`
    : escapeHtml(part.text)).join('');
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return character;
    }
  });
}
