/** Canonical paths match native validation: at most 16 segments of 32 ASCII characters. */
export const isBotCommandPath = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9_]{1,32}( [a-z0-9_]{1,32}){0,15}$/.exec(value)?.[0] === value;

/** A picker query may end at a group boundary or contain a partial final segment. */
export function botCommandQuery(text: string): string | null {
  return /^\/(?:[a-z0-9_]{1,32} ){0,15}[a-z0-9_]{0,32}$/.exec(text)?.[0] === text ? text.slice(1) : null;
}
