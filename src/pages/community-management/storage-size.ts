/** Decimal storage units, rounded for display only. */
export function storageSize(bytes: bigint): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
  const magnitude = bytes < 0n ? -bytes : bytes;
  let unit = 0, divisor = 1n;
  while (unit < units.length - 1 && (magnitude * 100n + divisor / 2n) / divisor >= 100_000n) {
    divisor *= 1000n;
    unit++;
  }
  const rounded = Number((magnitude * 100n + divisor / 2n) / divisor) / 100;
  return `${bytes < 0n ? '-' : ''}${rounded.toLocaleString(undefined, {maximumFractionDigits: 2})} ${units[unit]}`;
}
