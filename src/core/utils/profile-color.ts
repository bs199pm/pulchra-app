import {reportError} from '../services/report-error';
import Color from 'colorjs.io';

export const PROFILE_COLOR_ERROR = 'Enter a valid color, such as #ec4899, rgb(236, 72, 153), hsl(330 82% 60%), or hotpink.';

const avatarPalette = ['#7c3aed', '#2563eb', '#0f766e', '#15803d', '#b45309', '#be185d'] as const;

// Account identities are randomly generated. Every viewer can recover the same
// default, including before the account has published any profile settings.
export function defaultAvatarColor(identity: string): string {
  let hash = 0;
  for (const character of identity) hash = (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0;
  return avatarPalette[hash % avatarPalette.length];
}

/** Normalize pasted colors to the sRGB hex format accepted by the profile API. */
export function parseProfileColor(value: string): string | null {
  const input = value.trim().toLowerCase();
  if (!input || input.length > 256) return null;
  if (/^var\(--[a-z0-9-]{1,64}\)$/.test(input)) return input;

  const hex = input.startsWith('#') ? input.slice(1) : input;
  if (/^[0-9a-f]+$/.test(hex)) {
    if ([6, 8].includes(hex.length)) return `#${hex}`;
    if (input.startsWith('#') && [3, 4].includes(hex.length)) {
      return `#${[...hex].map(character => character.repeat(2)).join('')}`;
    }
  }

  try {
    const color = new Color(input);
    if (color.coords.some(channel => channel !== null && !Number.isFinite(channel))
      || (color.alpha !== null && !Number.isFinite(color.alpha))) return null;
    const normalized = color.to('srgb').toString({format: 'hex', collapse: false});
    return /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(normalized) ? normalized.toLowerCase() : null;
  } catch (caughtError) {reportError(caughtError,'profile-color.ts:25');
    return null;
  }
}
