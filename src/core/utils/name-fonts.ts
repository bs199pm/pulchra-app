/** Stable IDs are persisted in profiles; append fonts without renaming existing IDs. */
export const NAME_FONTS = [
  {id: 'default', label: 'Default', family: 'var(--font-sans)', weight: null},
  {id: 'permanent-marker', label: 'Scribble', family: "'Pulchra Permanent Marker', var(--font-sans)", weight: 400},
  {id: 'unifrakturcook', label: 'Gothic', family: "'Pulchra UnifrakturCook', var(--font-sans)", weight: 700},
  {id: 'press-start-2p', label: 'Arcade', family: "'Pulchra Press Start 2P', var(--font-sans)", weight: 400},
] as const;
export type NameFont = typeof NAME_FONTS[number]['id'];
export function parseNameFont(value: unknown): NameFont {
  const font = NAME_FONTS.find(font => font.id === value);
  if (!font) throw new Error('Unsupported name font.');
  return font.id;
}
export function nameFontStyles(value: unknown): Record<string, string> {
  const font = NAME_FONTS.find(font => font.id === value);
  return font && font.id !== 'default' ? {'font-family': font.family, 'font-weight': String(font.weight)} : {};
}
