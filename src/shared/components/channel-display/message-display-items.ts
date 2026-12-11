import type {BoardMessage} from '@core/interfaces/message-board';

/** PM timeline grouping uses local calendar days, not elapsed 24-hour periods. */
export function messageDisplayItems<T extends Partial<Pick<BoardMessage, 'userID' | 'createdAtMs'>> & {ephemeral?: boolean}>(messages: readonly T[], now = new Date()) {
  const dates = messages.map(message => messageDate(message.createdAtMs));
  const dayKeys = dates.map(date => date?.toDateString() ?? null);
  const today = now.toDateString();
  return messages.map((message, index) => {
    const date = dates[index];
    const previous = messages[index - 1];
    const next = messages[index + 1];
    const dayChanged = index > 0 && date !== null && dayKeys[index - 1] !== null
      && dayKeys[index - 1] !== dayKeys[index];
    return {
      message,
      sameUserAbove: !!message.userID && !!previous && previous.userID === message.userID
        && !!previous.ephemeral === !!message.ephemeral
        && dayKeys[index - 1] === dayKeys[index],
      sameUserBelow: !!message.userID && !!next && next.userID === message.userID
        && !!next.ephemeral === !!message.ephemeral
        && dayKeys[index + 1] === dayKeys[index],
      dateChangeEventName: dayChanged && date
        ? dayKeys[index] === today ? 'Today' : `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`
        : null,
    };
  });
}

function messageDate(value: number | undefined): Date | null {
  if (value === undefined || !Number.isSafeInteger(value) || value < 0) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}
