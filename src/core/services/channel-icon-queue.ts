import {signal} from '@angular/core';

export type ChannelIconView = {
  readonly state: 'ready';
  readonly kind: 'image';
  readonly url: string;
  readonly displayName: string;
  readonly mediaType: string;
  readonly byteLength: number;
  readonly blob: Blob;
};

// Only unmounted, successfully decoded channel icons live here. Taking an
// entry transfers URL ownership back to the mounted renderers.
export class ChannelIconCache {
  private readonly idle = new Map<string, ChannelIconView>();
  private bytes = 0;

  constructor(readonly session: (channelID: string, mediaID: string) => string | null) {}

  take(key: string): ChannelIconView | undefined {
    const view = this.idle.get(key);
    if (view) {
      this.idle.delete(key);
      this.bytes -= view.blob.size;
    }
    return view;
  }

  keep(key: string, view: ChannelIconView): void {
    const previous = this.take(key);
    if (previous) URL.revokeObjectURL(previous.url);
    this.idle.set(key, view);
    this.bytes += view.blob.size;
    while (this.idle.size > 128 || this.bytes > 16 * 1024 * 1024) {
      URL.revokeObjectURL(this.take(this.idle.keys().next().value!)!.url);
    }
  }

  clear(): void {
    for (const view of this.idle.values()) URL.revokeObjectURL(view.url);
    this.idle.clear();
    this.bytes = 0;
  }
}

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
