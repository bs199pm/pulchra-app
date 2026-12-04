/** Casts conspicuously synthetic fixture identifiers into the branded API types. */
export function synthetic<T>(value: string): T {
  return value as unknown as T;
}
