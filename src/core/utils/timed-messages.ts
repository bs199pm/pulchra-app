import {signal, untracked} from '@angular/core';

/** Reject stale pages synchronously. Only the earliest deadline needs a timer. */
export function timedMessages<T extends readonly {expiresAtMs?: number}[]>() {
  const rows = signal<T>([] as unknown as T);
  let timer: ReturnType<typeof setTimeout> | undefined;
  function set(incoming: T) {
    clearTimeout(timer);
    const now = Date.now();
    let next = Infinity;
    for (const row of incoming) next = Math.min(next, row.expiresAtMs ?? Infinity);
    if (next <= now) {
      set(incoming.filter(row => (row.expiresAtMs ?? Infinity) > now) as unknown as T);
      return;
    }
    if (Number.isFinite(next)) {
      timer = setTimeout(() => set(untracked(rows)), Math.min(next - now, 86400000));
    }
    rows.set(incoming);
  }
  return Object.assign(() => rows(), {
    asReadonly: () => rows.asReadonly(),
    set,
    update: (change: (current: T) => T) => set(change(untracked(rows))),
  });
}
