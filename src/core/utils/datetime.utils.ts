import { DateTime } from 'luxon';

const MIN_EPOCH_SECOND = 0;
const MAX_EPOCH_SECOND = 4102444800; // 2100-01-01 UTC

export function toEpochSecond(value: number | DateTime): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Invalid timestamp.');
    }

    return validateEpochSecond(Math.floor(value));
  }

  const dateTime = value.toUTC();

  if (!dateTime.isValid) {
    throw new Error(`Invalid timestamp. ${dateTime.invalidExplanation ?? ''}`);
  }

  return validateEpochSecond(Math.floor(dateTime.toSeconds()));
}

function validateEpochSecond(epochSecond: number): number {
  if (!Number.isSafeInteger(epochSecond)) {
    throw new Error(`Invalid timestamp. Expected safe epoch seconds. Received: ${epochSecond}`);
  }

  if (epochSecond < MIN_EPOCH_SECOND || epochSecond > MAX_EPOCH_SECOND) {
    throw new Error(
      `Invalid timestamp. Expected epoch seconds between ${MIN_EPOCH_SECOND} and ${MAX_EPOCH_SECOND}. Received: ${epochSecond}`
    );
  }

  return epochSecond;
}

export function nowEpochSecond(): number {
  return toEpochSecond(DateTime.utc());
}

export function epochSecondToDateTime(timestamp: number, zone = 'utc'): DateTime {
  const epochSecond = toEpochSecond(timestamp);

  return DateTime.fromSeconds(epochSecond, { zone });
}

export function epochSecondToISO(timestamp: number): string {
  const iso = epochSecondToDateTime(timestamp, 'utc').toISO();

  if (!iso) {
    throw new Error(`Failed to convert epoch second to ISO: ${timestamp}`);
  }

  return iso;
}
