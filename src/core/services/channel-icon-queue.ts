import {signal} from '@angular/core';

// Leave room for foreground requests when a large sidebar mounts at login.
const pendingIcons: Array<() => void> = [];
const loadingChannelIcons = signal<Promise<void> | null>(null);
let releaseIcons: () => void;
export const channelIconsLoading = loadingChannelIcons.asReadonly();
let activeIcons = 0;
export async function readChannelIcon<T>(read: () => Promise<T>): Promise<T> {
  if (!activeIcons) loadingChannelIcons.set(new Promise<void>(resolve => { releaseIcons = resolve; }));
  if (activeIcons < 4) activeIcons++;
  else await new Promise<void>(resolve => pendingIcons.push(resolve));
  try {
    return await read();
  } finally {
    const next = pendingIcons.shift();
    if (next) next();
    else if (--activeIcons === 0) {
      loadingChannelIcons.set(null);
      releaseIcons();
    }
  }
}
