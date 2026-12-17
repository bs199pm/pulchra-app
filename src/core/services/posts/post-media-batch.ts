// Limit full-file reads and host staging to three at once. Only the first
// worker takes videos so a mixed draft never starts multiple encoders.
export async function forEachPostMedia<T extends {type: string}>(
  items: readonly T[], process: (item: T, index: number) => Promise<void>,
): Promise<void> {
  const pending = items.map((item, index) => ({item, index}));
  async function worker(allowVideo: boolean): Promise<void> {
    while (pending.length) {
      const next = allowVideo ? 0 : pending.findIndex(({item}) => item.type.startsWith('image/'));
      if (next < 0) return;
      const [{item, index}] = pending.splice(next, 1);
      await process(item, index);
    }
  }
  await Promise.all([worker(true), worker(false), worker(false)]);
}
