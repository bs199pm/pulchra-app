// The stream announces progress even when every new sequence was already
// delivered as a message. Edits, deletions and control records leave gaps.
export function messageProgress(after: string) {
  let cursor = BigInt(after);
  let gap = false;
  let appended = 0;
  return {
    appended(sequence: string) {
      const next = BigInt(sequence);
      gap ||= next !== cursor + 1n;
      cursor = next;
      appended++;
    },
    needsHistory(through: string) {
      const end = BigInt(through);
      // Periodically rebase long-running timelines on bounded host history.
      const refresh = gap || cursor !== end || appended >= 64;
      cursor = end;
      gap = false;
      if (refresh) appended = 0;
      return refresh;
    },
  };
}
