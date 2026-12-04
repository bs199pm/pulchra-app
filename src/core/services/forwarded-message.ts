import {reportError} from '@core/services/report-error';
import type {BoardForwardSource} from '@core/interfaces/message-board';

// Attribution travels inside the signed copy, not a device-local lookup table.
// It is the forwarder's attribution, not proof of the original author's signature.
const PREFIX = 'forwarded:copy:v1:';
// Keep the v1 prefix and original spoiler warning first. Older clients still
// recognize forwards and conservatively hide media for extended spoiler warnings.
const SOURCE = '|forwarded:source:v1:';
const bytes = (value: string) => new TextEncoder().encode(value).length;

export function parseCommunityForwardSource(value: unknown): BoardForwardSource | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid community attribution.');
  const row = value as Record<string, unknown>;
  for (const [key, prefix] of [['userID', 'profile05_'], ['channelID', 'channel05_'], ['messageID', 'post05_']]) {
    if (typeof row[key] !== 'string' || !new RegExp(`^${prefix}[0-9a-f]{64}$`).test(row[key])) throw new Error('Invalid community source ID.');
  }
  if (typeof row['createdAtMs'] !== 'number' || !Number.isSafeInteger(row['createdAtMs']) || row['createdAtMs'] < 0 ||
    row['createdAtMs'] > 8_640_000_000_000_000 || typeof row['displayName'] !== 'string' || !row['displayName'].trim() ||
    bytes(row['displayName']) > 512 || /[\u0000-\u001f\u007f-\u009f]/u.test(row['displayName'])) throw new Error('Invalid community attribution.');
  return {userID: row['userID'] as string, channelID: row['channelID'] as string, messageID: row['messageID'] as string,
    createdAtMs: row['createdAtMs'], displayName: row['displayName']};
}

function sourceRecord(warning: string | null | undefined): {source: BoardForwardSource; warning: string} | null {
  if (!isForwardedCopy(warning) || !warning!.includes(SOURCE) || bytes(warning!) > 512) return null;
  const index = warning!.indexOf(SOURCE);
  try {
    const row: unknown = JSON.parse(warning!.slice(index + SOURCE.length));
    if (!Array.isArray(row) || row.length !== 5 ||
      !['profile05_', 'channel05_', 'post05_'].every((prefix, i) =>
        typeof row[i] === 'string' && new RegExp(`^${prefix}[0-9a-f]{64}$`).test(row[i])) ||
      !Number.isSafeInteger(row[3]) || row[3] < 0 || row[3] > 8_640_000_000_000_000 ||
      typeof row[4] !== 'string' || !row[4].trim() || /[\u0000-\u001f\u007f]/u.test(row[4])) return null;
    return {source: {userID: row[0], channelID: row[1], messageID: row[2], createdAtMs: row[3], displayName: row[4]},
      warning: warning!.slice(PREFIX.length, index)};
  } catch (caughtError) {reportError(caughtError,'forwarded-message.ts:37'); return null; }
}

export function forwardedSource(warning: string | null | undefined): BoardForwardSource | undefined {
  return sourceRecord(warning)?.source;
}
export function isForwardedCopy(warning: string | null | undefined): boolean {
  return warning?.startsWith(PREFIX) === true;
}
export function originalContentWarning(warning: string | null | undefined): string | null {
  if (isForwardedCopy(warning) && warning!.includes(SOURCE)) {
    // Malformed metadata must never reveal potentially spoilered attachments.
    const record = sourceRecord(warning);
    return record ? record.warning || null : 'spoiler:attachments:invalid';
  }
  return isForwardedCopy(warning) ? warning!.slice(PREFIX.length) || null : warning ?? null;
}
export function forwardedCopyWarning(warning: string | null | undefined, source?: BoardForwardSource): string {
  if (isForwardedCopy(warning) && warning!.includes(SOURCE) && !sourceRecord(warning)) {
    throw new Error('Forwarded source is invalid.');
  }
  // Never attribute an old, source-less forward to the person who copied it.
  const origin = isForwardedCopy(warning) ? forwardedSource(warning) : source;
  let value = PREFIX + (originalContentWarning(warning) ?? '');
  if (origin) {
    const name = Array.from(origin.displayName.replace(/[\u0000-\u001f\u007f]/gu, ' ').trim() || 'Unknown user');
    const encode = () => value + SOURCE + JSON.stringify([origin.userID, origin.channelID, origin.messageID, origin.createdAtMs, name.join('')]);
    // Identity and spoiler data are never truncated to make a display label fit.
    while (name.length > 1 && bytes(encode()) > 512) name.pop();
    value = encode();
    if (!sourceRecord(value)) throw new Error('Forwarded source is invalid or too large.');
  }
  if (bytes(value) > 512) throw new Error('Content warning is too long to forward.');
  return value;
}
