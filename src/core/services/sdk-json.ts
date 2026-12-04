const encoder = new TextEncoder();

/** Size of a JSON value on the wire; unrepresentable values fail bounded checks. */
export function jsonByteLength(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    return typeof json === 'string' ? encoder.encode(json).byteLength : Infinity;
  } catch {
    return Infinity;
  }
}
