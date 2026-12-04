// This envelope travels in the signed community post's existing metadata field.
const PREFIX = 'silent:mentions:v1:';

export function silentMentionWarning(warning: string | null, silent: boolean): string | null {
  return silent ? PREFIX + (warning ?? '') : warning;
}

export function hasSilentMentions(warning: string | null | undefined): boolean {
  return warning?.startsWith(PREFIX) === true;
}

export function withoutSilentMentions(warning: string | null | undefined): string | null {
  return hasSilentMentions(warning) ? warning!.slice(PREFIX.length) || null : warning ?? null;
}
