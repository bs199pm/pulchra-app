/** PM account IDs and native community IDs use the same canonical mention syntax. */
const communityRoleId = 'role_[a-z2-7]{51}[aq]|protected:[15]|[0-9a-f]{64}';
const roleId = communityRoleId + '|[a-z][a-z0-9_]{2,49}';
const communityRolePattern = new RegExp(`^(?:${communityRoleId})$`, 'i');
export function isCommunityRoleID(id: string): boolean {
  return communityRolePattern.test(id);
}
const targetId = '(?:pid|scope)_[a-z2-7]{51}[aq]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?:profile|channel)05_[0-9a-f]{64}';
export const CANONICAL_MENTION_PATTERN = new RegExp(`<@&(${roleId})>|<([@#])(${targetId})>`, 'gi');
export const MENTION_SPLIT_PATTERN = new RegExp(`(<@&(?:${roleId})>|<[@#](?:${targetId})>)`, 'gi');

export interface MentionQuery { kind: '@' | '#'; query: string; start: number; end: number; completed: boolean; }
export const DEFAULT_CHANNEL_MENTION_COLOR = '#60a5fa';
export function channelMentionColor(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/iu.test(value) ? value.toLowerCase() : undefined;
}

/** Opaque fills preserve contrast over any community wallpaper without changing the chosen text color. */
export function channelMentionPalette(value: unknown): {color: string; background: string; hoverBackground: string} | undefined {
  const color = channelMentionColor(value);
  if (!color) return undefined;
  const rgb = [1, 3, 5].map(offset => parseInt(color.slice(offset, offset + 2), 16));
  const luminance = (channels: number[]) => channels.reduce((sum, channel, index) => {
    const srgb = channel / 255;
    const linear = srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4;
    return sum + linear * [.2126, .7152, .0722][index];
  }, 0);
  const textLuminance = luminance(rgb);
  const contrast = (channels: number[]) => {
    const background = luminance(channels);
    return (Math.max(textLuminance, background) + .05) / (Math.min(textLuminance, background) + .05);
  };
  const endpoint = contrast([255, 255, 255]) > contrast([0, 0, 0]) ? 255 : 0;
  const mix = (amount: number) => rgb.map(channel => Math.round(channel + (endpoint - channel) * amount));
  // Search quantized output colors, with a small margin above WCAG's 4.5:1 minimum.
  let low = 0, high = 1;
  for (let iteration = 0; iteration < 20; iteration++) {
    const middle = (low + high) / 2;
    if (contrast(mix(middle)) >= 4.55) high = middle;
    else low = middle;
  }
  const hex = (amount: number) => '#' + mix(amount).map(channel => channel.toString(16).padStart(2, '0')).join('');
  // Bright text keeps a subdued dark tint. Dark text gets only as much light fill as it needs.
  const amount = endpoint === 0 ? Math.max(.86, high) : high;
  const hover = endpoint === 0 ? Math.max(.76, high) : Math.min(1, high + .06);
  return {color, background: hex(amount), hoverBackground: hex(hover)};
}
export function mentionQueryAt(value: string, caret: number): MentionQuery | null {
  const before = value.slice(0, caret);
  const match = /(^|[^\p{L}\p{N}@#<\\/:])([@#])([^@#<>\r\n`]{0,80})$/u.exec(before);
  if (!match || (before.match(/`/g)?.length ?? 0) % 2 !== 0) return null;
  const raw = match[3];
  const query = raw.replace(/[\s.,!?;:)\]}]+$/u, '');
  if (/^\s/u.test(raw)) return null;
  return {kind: match[2] as '@' | '#', query, start: caret - raw.length - 1,
    end: caret - raw.length + query.length, completed: raw.length > query.length};
}

export function communityMentionIDs(value: string): string[] {
  return [...new Set([...value.matchAll(/<@(profile05_[0-9a-f]{64})>/g)].map(match => match[1]))];
}
